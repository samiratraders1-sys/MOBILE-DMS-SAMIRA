import { doc, setDoc } from "firebase/firestore";
import { db } from "./firebase";
import type {
  ApprovalStatus,
  CashTransferRecord,
  CashTransferType,
  CollectionCustodyStage,
  LedgerEntry,
} from "../types";
import {
  buildLedgerIndex,
  generateCashLedger,
  generateDsrLedger,
  generateManagerLedger,
  isPostedLedgerEntry,
  NewLedgerEntryInput,
  postLedgerEntries,
  reverseLedgerEntriesByReference,
} from "./ledgerEngine";

function roundCurrency(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function sanitizeId(raw: string): string {
  return String(raw || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
}

const isDemoModeActive = (): boolean =>
  typeof window !== "undefined" && localStorage.getItem("demo_user_session") !== null;

const getDefaultCompanyId = (): string => {
  if (typeof window !== "undefined") {
    const stored = localStorage.getItem("companyId");
    if (stored && stored.trim()) return stored.trim();
  }
  return "samira-traders";
};

/**
 * Deterministic idempotent document upsert (works in both Live Firestore and Demo mode).
 * Prevents duplicate downstream records when a settlement or approval is re-run.
 */
export async function upsertCollectionDoc(
  collectionName: string,
  docId: string,
  data: Record<string, any>,
  options: { companyId?: string; isDemoMode?: boolean } = {}
): Promise<string> {
  const safeId = sanitizeId(docId);
  const companyId = String(data?.companyId || options.companyId || getDefaultCompanyId());
  const nowIso = new Date().toISOString();

  const cleanPayload: Record<string, any> = {};
  Object.entries(data || {}).forEach(([k, v]) => {
    if (v !== undefined) cleanPayload[k] = v;
  });
  cleanPayload.companyId = companyId;
  if (!cleanPayload.createdAt) cleanPayload.createdAt = nowIso;
  cleanPayload.updatedAt = nowIso;

  const useDemo = options.isDemoMode ?? isDemoModeActive();
  if (useDemo) {
    if (typeof window !== "undefined") {
      const storageKey = `demo_coll_${collectionName}`;
      const existingRaw = localStorage.getItem(storageKey);
      const existing: any[] = existingRaw ? JSON.parse(existingRaw) : [];
      const next = Array.isArray(existing) ? [...existing] : [];
      const idx = next.findIndex((item) => item?.id === safeId);
      const record = { id: safeId, ...cleanPayload };
      if (idx >= 0) {
        next[idx] = { ...next[idx], ...record };
      } else {
        next.unshift(record);
      }
      localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent("local-db-change", { detail: { collectionName } }));
    }
    return safeId;
  }

  if (!db) {
    throw new Error("Firestore is not initialized");
  }
  await setDoc(doc(db, collectionName, safeId), cleanPayload, { merge: true });
  return safeId;
}

function normalizeDate(dateVal?: any): string {
  if (typeof dateVal === "string" && dateVal.trim()) {
    return dateVal.trim().split("T")[0];
  }
  return new Date().toISOString().split("T")[0];
}

function formatTimeFromEntry(entry: any): string {
  const ts = Number(entry?.timestamp || 0);
  if (ts > 0) {
    const d = new Date(ts);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString("bn-BD", { hour: "numeric", minute: "numeric", hour12: true });
    }
  }
  if (entry?.createdAt) {
    const d = new Date(entry.createdAt);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString("bn-BD", { hour: "numeric", minute: "numeric", hour12: true });
    }
  }
  return "N/A";
}

// ============================================================================
// 1. ACCOUNT & CUSTODY RESOLVERS
// ============================================================================

export function deduplicateAccounts(accounts: any[] = []): any[] {
  const seen = new Set<string>();
  const sorted = [...(accounts || [])].sort((a, b) => {
    const aTime = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
    return aTime - bTime;
  });

  return sorted.filter((acc) => {
    if (!acc?.id) return false;
    const key = (acc.name || acc.id || "").trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function classifyAccountRole(acc: any): "MANAGER" | "ADMIN" | "COLLECTOR" | "BANK" | "MOBILE" {
  const type = String(acc?.type || "Cash").toLowerCase();
  const name = String(acc?.name || "").toLowerCase();
  const ownerRole = String(acc?.ownerRole || "").toLowerCase();
  if (type === "bank") return "BANK";
  if (type.includes("mobile") || name.includes("bkash") || name.includes("বিকাশ") || name.includes("nagad") || name.includes("নগদ")) {
    return "MOBILE";
  }
  if (ownerRole === "admin" || name.includes("অ্যাডমিন") || name.includes("admin") || name.includes("main cash") || name.includes("মেইন ক্যাশ")) {
    return "ADMIN";
  }
  if (ownerRole === "manager" || name.includes("ম্যানেজার") || name.includes("manager")) {
    return "MANAGER";
  }
  if (ownerRole === "collector" || name.includes("কালেক্টর") || name.includes("collector") || (acc?.ownerEmail && !name.includes("ম্যানেজার") && !name.includes("manager"))) {
    return "COLLECTOR";
  }
  return "MANAGER";
}

export function findManagerCashAccount(accounts: any[] = []): any | undefined {
  const uniqueAccounts = deduplicateAccounts(accounts);
  return (
    uniqueAccounts.find((a) => (a.type || "Cash") === "Cash" && classifyAccountRole(a) === "MANAGER") ||
    uniqueAccounts.find((a) => (a.type || "Cash") === "Cash")
  );
}

export function findAdminCashAccount(accounts: any[] = []): any | undefined {
  const uniqueAccounts = deduplicateAccounts(accounts);
  return uniqueAccounts.find((a) => (a.type || "Cash") === "Cash" && classifyAccountRole(a) === "ADMIN");
}

/**
 * Ensures any payment-receiving user (Admin, Manager, Collector/Staff) has ONE single Cash account
 * linked deterministically to their user identity, and returns it.
 */
export async function resolveOrCreateUserCashAccount(params: {
  userEmail?: string;
  userId?: string;
  userName?: string;
  role?: string;
  accounts?: any[];
  companyId?: string;
  isDemoMode?: boolean;
}): Promise<{ accountId: string; accountName: string; role: "MANAGER" | "ADMIN" | "COLLECTOR" }> {
  const uniqueAccounts = deduplicateAccounts(params.accounts || []);
  const emailLower = String(params.userEmail || "").trim().toLowerCase();
  const uid = String(params.userId || "").trim();
  const roleLower = String(params.role || "").trim().toLowerCase();

  // 1. Exact owner match on Cash account
  const owned = uniqueAccounts.find((a) => {
    if ((a.type || "Cash") !== "Cash") return false;
    const accEmail = String(a.ownerEmail || "").trim().toLowerCase();
    const accUid = String(a.ownerUserId || "").trim();
    return (uid && accUid && accUid === uid) || (emailLower && accEmail && accEmail === emailLower);
  });
  if (owned) {
    const r = classifyAccountRole(owned);
    return {
      accountId: owned.id,
      accountName: owned.name || owned.id,
      role: r === "ADMIN" || r === "COLLECTOR" ? r : "MANAGER",
    };
  }

  // 2. Role-level canonical single Cash box for Admin / Manager
  if (roleLower === "admin") {
    const adminAcc = findAdminCashAccount(uniqueAccounts);
    if (adminAcc) {
      return { accountId: adminAcc.id, accountName: adminAcc.name, role: "ADMIN" };
    }
    const adminId = "cash_admin_main";
    const adminName = "অ্যাডমিন মেইন ক্যাশ";
    await upsertCollectionDoc(
      "accounts",
      adminId,
      {
        name: adminName,
        type: "Cash",
        ownerRole: "admin",
        ownerEmail: emailLower || undefined,
        ownerUserId: uid || undefined,
        openingBalance: 0,
        currentBalance: 0,
        remarks: "অ্যাডমিন একক ক্যাশ অ্যাকাউন্ট",
      },
      { companyId: params.companyId, isDemoMode: params.isDemoMode }
    );
    return { accountId: adminId, accountName: adminName, role: "ADMIN" };
  }

  if (roleLower === "manager") {
    const mgrAcc = uniqueAccounts.find(
      (a) => (a.type || "Cash") === "Cash" && classifyAccountRole(a) === "MANAGER"
    );
    if (mgrAcc) {
      return { accountId: mgrAcc.id, accountName: mgrAcc.name, role: "MANAGER" };
    }
    const mgrId = "cash_manager_main";
    const mgrName = "ম্যানেজার ক্যাশ";
    await upsertCollectionDoc(
      "accounts",
      mgrId,
      {
        name: mgrName,
        type: "Cash",
        ownerRole: "manager",
        ownerEmail: emailLower || undefined,
        ownerUserId: uid || undefined,
        openingBalance: 0,
        currentBalance: 0,
        remarks: "ম্যানেজার একক ক্যাশ অ্যাকাউন্ট",
      },
      { companyId: params.companyId, isDemoMode: params.isDemoMode }
    );
    return { accountId: mgrId, accountName: mgrName, role: "MANAGER" };
  }

  // 3. Payment-receiving non-manager/non-admin user (Collector / DSR / Cashier)
  const identityKey = emailLower || uid;
  if (identityKey) {
    const userAccId = `cash_user_${sanitizeId(identityKey)}`;
    const existingById = uniqueAccounts.find((a) => a.id === userAccId);
    if (existingById) {
      return {
        accountId: existingById.id,
        accountName: existingById.name,
        role: "COLLECTOR",
      };
    }
    const displayLabel = String(params.userName || (emailLower ? emailLower.split("@")[0] : uid) || "কালেক্টর").trim();
    const accName = `${displayLabel} ক্যাশ`;
    await upsertCollectionDoc(
      "accounts",
      userAccId,
      {
        name: accName,
        type: "Cash",
        ownerRole: "collector",
        ownerEmail: emailLower || undefined,
        ownerUserId: uid || undefined,
        ownerName: displayLabel,
        openingBalance: 0,
        currentBalance: 0,
        remarks: "ইউজার / কালেকশন একক ক্যাশ অ্যাকাউন্ট",
      },
      { companyId: params.companyId, isDemoMode: params.isDemoMode }
    );
    return { accountId: userAccId, accountName: accName, role: "COLLECTOR" };
  }

  // Fallback to manager cash
  const fallbackMgr = findManagerCashAccount(uniqueAccounts);
  return {
    accountId: fallbackMgr?.id || "cash",
    accountName: fallbackMgr?.name || "ম্যানেজার ক্যাশ",
    role: "MANAGER",
  };
}

/**
 * Maps canonical ledger bucket aliases ("cash", "default", "bkash", "bank", "manager_cash_box")
 * deterministically to a single Firestore account ID so balances never double-count or go missing.
 */
export function resolveCashAccountId(rawAccountId: string | undefined, accounts: any[] = []): string {
  const uniqueAccounts = deduplicateAccounts(accounts);
  const raw = String(rawAccountId || "").trim();
  if (raw && uniqueAccounts.some((a) => a.id === raw)) {
    return raw;
  }

  const lower = raw.toLowerCase();
  const managerAcc = uniqueAccounts.find((a) => {
    const n = String(a.name || "").toLowerCase();
    return (a.type || "Cash") === "Cash" && (a.ownerRole === "manager" || n.includes("ম্যানেজার") || n.includes("manager"));
  });
  const adminAcc = uniqueAccounts.find((a) => {
    const n = String(a.name || "").toLowerCase();
    return (a.type || "Cash") === "Cash" && (a.ownerRole === "admin" || n.includes("অ্যাডমিন") || n.includes("admin"));
  });
  const firstCash = uniqueAccounts.find((a) => (a.type || "Cash") === "Cash");
  const firstBank = uniqueAccounts.find((a) => a.type === "Bank");
  const firstMobile = uniqueAccounts.find((a) => a.type === "Mobile Banking");

  if (!lower || lower === "cash" || lower === "default" || lower === "default_cash" || lower === "manager_cash_box") {
    return managerAcc?.id || firstCash?.id || adminAcc?.id || uniqueAccounts[0]?.id || "cash";
  }
  if (lower === "admin" || lower === "admin_cash") {
    return adminAcc?.id || firstCash?.id || "admin_cash";
  }
  if (lower === "bkash" || lower === "nagad" || lower === "rocket" || lower === "mobile") {
    const named = uniqueAccounts.find((a) => String(a.name || "").toLowerCase().includes(lower));
    return named?.id || firstMobile?.id || firstBank?.id || "bkash";
  }
  if (lower === "bank") {
    return firstBank?.id || firstMobile?.id || firstCash?.id || "bank";
  }

  return raw || managerAcc?.id || firstCash?.id || "cash";
}

// ============================================================================
// 2. ACCOUNT BALANCE & CASH BOOK ENGINE (Single Source of Truth: ledger_entries)
// ============================================================================

export interface AccountBalanceSnapshot {
  id: string;
  name: string;
  type: string;
  accountNo: string;
  remarks: string;
  role: "MANAGER" | "ADMIN" | "COLLECTOR" | "BANK" | "MOBILE";
  ownerEmail?: string;
  ownerUserId?: string;
  openingBalance: number;
  inflow: number;
  outflow: number;
  balance: number;
  storedBalance: number;
  drift: number;
}

export function computeAccountBalancesFromLedger(
  rawLedgerEntries: any[],
  rawAccounts: any[] = [],
  options: { endDate?: string } = {}
): AccountBalanceSnapshot[] {
  const uniqueAccounts = deduplicateAccounts(rawAccounts);
  const cashResult = generateCashLedger(rawLedgerEntries, {
    endDate: options.endDate,
  });

  const inflowByAcc = new Map<string, number>();
  const outflowByAcc = new Map<string, number>();

  cashResult.entries.forEach((entry) => {
    const resolvedId = resolveCashAccountId(entry.accountId || entry.partyId, uniqueAccounts);
    inflowByAcc.set(resolvedId, roundCurrency((inflowByAcc.get(resolvedId) || 0) + entry.debit));
    outflowByAcc.set(resolvedId, roundCurrency((outflowByAcc.get(resolvedId) || 0) + entry.credit));
  });

  return uniqueAccounts.map((acc) => {
    const openingBalance = roundCurrency(Number(acc.openingBalance || 0));
    const inflow = inflowByAcc.get(acc.id) || 0;
    const outflow = outflowByAcc.get(acc.id) || 0;
    const balance = roundCurrency(openingBalance + inflow - outflow);
    const storedBalance = roundCurrency(Number(acc.currentBalance ?? acc.balance ?? openingBalance));
    return {
      id: acc.id,
      name: acc.name || acc.id,
      type: acc.type || "Cash",
      accountNo: acc.accountNo || "",
      remarks: acc.remarks || "",
      role: classifyAccountRole(acc),
      ownerEmail: acc.ownerEmail,
      ownerUserId: acc.ownerUserId,
      openingBalance,
      inflow,
      outflow,
      balance,
      storedBalance,
      drift: roundCurrency(balance - storedBalance),
    };
  });
}

export interface CashBookRow {
  id: string;
  type: "payment" | "transfer" | "settlement" | "claim" | "reversal" | "other";
  entryType: string;
  category: string;
  desc: string;
  amount: number;
  time: string;
  accId: string;
  accName: string;
  entity: string;
  custodyStage: string;
}

export interface CashBookReport {
  date: string;
  activeAccounts: AccountBalanceSnapshot[];
  openingBalance: number;
  totalInflow: number;
  totalOutflow: number;
  closingBalance: number;
  inflowList: CashBookRow[];
  outflowList: CashBookRow[];
  rawInflowList: CashBookRow[];
  rawOutflowList: CashBookRow[];
  availableCategories: string[];
  sevenDaysTrend: Array<{
    dateStr: string;
    label: string;
    closingBalance: number;
    threshold: number;
  }>;
  custodySummary: {
    collectorHolding: number;
    managerHolding: number;
    adminHolding: number;
    bankHolding: number;
    mobileHolding: number;
    liquidCashInHand: number;
    totalAllAccounts: number;
  };
}

function mapLedgerEntryCategory(entry: LedgerEntry): string {
  if (entry.entryType === "REVERSAL") return "রিভার্সাল / সমন্বয়";
  if (entry.referenceType === "settlement") return "ডেলিভারি কালেকশন (Settled)";
  if (entry.entryType === "TRANSFER" || entry.entryType === "MANAGER_HANDOVER" || entry.entryType === "BANK_DEPOSIT") {
    return entry.debit > 0 ? "তহবিল স্থানান্তর (ইন)" : "তহবিল স্থানান্তর (আউট)";
  }
  if (entry.entryType === "COLLECTION") return "কাস্টমার কালেকশন";
  if (entry.entryType === "CLAIM_SETTLEMENT") return "সাপ্লায়ার ক্লেম রিফান্ড";
  if (entry.entryType === "OTHER_INCOME" || entry.entryType === "BONUS_INCOME" || entry.entryType === "INCENTIVE_INCOME") {
    return "Others Income";
  }
  if (entry.entryType === "PAYMENT_OUT") {
    return entry.expenseCategory || "খরচ / পরিশোধ";
  }
  return entry.debit > 0 ? "অন্যান্য প্রাপ্তি" : "অন্যান্য প্রদান";
}

function mapLedgerCustodyStage(entry: LedgerEntry, accRole?: string): string {
  if (entry.referenceType === "settlement") return "Collector → Manager";
  if (entry.entryType === "BANK_DEPOSIT") return "Cash Box → Bank";
  if (entry.entryType === "MANAGER_HANDOVER") return "Custody Handover";
  if (entry.entryType === "TRANSFER") return "Internal Transfer";
  if (accRole === "BANK") return "Bank";
  if (accRole === "MOBILE") return "Mobile Banking";
  if (accRole === "ADMIN") return "Admin Holding";
  return "Manager Holding";
}

export function generateCashBook(params: {
  ledgerEntries: any[];
  accounts: any[];
  selectedDate: string;
  accountTypeFilter?: string;
  accountIdFilter?: string;
  categoryFilter?: string;
  safetyThreshold?: number;
  customers?: any[];
  suppliers?: any[];
  staff?: any[];
}): CashBookReport {
  const {
    ledgerEntries = [],
    accounts = [],
    selectedDate,
    accountTypeFilter = "All",
    accountIdFilter = "all",
    categoryFilter = "All",
    safetyThreshold = 10000,
    customers = [],
    suppliers = [],
    staff = [],
  } = params;

  const uniqueAccounts = deduplicateAccounts(accounts);
  const allSnapshots = computeAccountBalancesFromLedger(ledgerEntries, uniqueAccounts);

  const activeSnapshots = allSnapshots.filter((acc) => {
    if (accountTypeFilter !== "All" && acc.type !== accountTypeFilter) return false;
    if (accountIdFilter !== "all" && acc.id !== accountIdFilter) return false;
    return true;
  });
  const activeAccountIdSet = new Set(activeSnapshots.map((a) => a.id));
  const snapshotMap = new Map(allSnapshots.map((a) => [a.id, a]));

  const index = buildLedgerIndex(ledgerEntries);
  const cashEntries = (index.byCategory.get("CASH") || []).filter((e) => isPostedLedgerEntry(e));

  // If user has no accounts yet and filter is All/Cash, include unmapped "cash" bucket entries cleanly
  const allowFallbackCashBucket = uniqueAccounts.length === 0 && (accountTypeFilter === "All" || accountTypeFilter === "Cash");

  const initialOpening = activeSnapshots.reduce((sum, a) => sum + a.openingBalance, 0);

  let priorNet = 0;
  const rawInflowList: CashBookRow[] = [];
  const rawOutflowList: CashBookRow[] = [];
  const categorySet = new Set<string>([
    "ডেলিভারি কালেকশন (Settled)",
    "কাস্টমার কালেকশন",
    "তহবিল স্থানান্তর (ইন)",
    "তহবিল স্থানান্তর (আউট)",
    "Others Income",
    "সাপ্লায়ার ক্লেম রিফান্ড",
  ]);

  const resolveEntityLabel = (entry: LedgerEntry): string => {
    if (entry.supplierName) return entry.supplierName;
    if (entry.partyName && !snapshotMap.has(entry.partyId)) return entry.partyName;
    const descLower = (entry.description || "").toLowerCase();
    const cMatch = customers.find((c) => c?.name && descLower.includes(c.name.toLowerCase()));
    if (cMatch) return cMatch.name;
    const sMatch = suppliers.find((s) => s?.name && descLower.includes(s.name.toLowerCase()));
    if (sMatch) return sMatch.name;
    const stMatch = staff.find((st) => st?.name && descLower.includes(st.name.toLowerCase()));
    if (stMatch) return stMatch.name;
    return entry.referenceType === "settlement" ? "DSR রুট সেটেলমেন্ট" : "সাধারণ খাত (General)";
  };

  cashEntries.forEach((entry) => {
    const resolvedId = resolveCashAccountId(entry.accountId || entry.partyId, uniqueAccounts);
    const belongs = activeAccountIdSet.has(resolvedId) || (allowFallbackCashBucket && resolvedId === "cash");
    if (!belongs) return;

    const category = mapLedgerEntryCategory(entry);
    categorySet.add(category);

    const net = roundCurrency(entry.debit - entry.credit);
    if (entry.date < selectedDate) {
      priorNet = roundCurrency(priorNet + net);
      return;
    }
    if (entry.date !== selectedDate) return;

    const accMeta = snapshotMap.get(resolvedId);
    const rowBase: Omit<CashBookRow, "amount"> = {
      id: entry.id,
      type:
        entry.entryType === "REVERSAL"
          ? "reversal"
          : entry.referenceType === "settlement"
          ? "settlement"
          : entry.entryType === "TRANSFER" || entry.entryType === "MANAGER_HANDOVER" || entry.entryType === "BANK_DEPOSIT"
          ? "transfer"
          : entry.entryType === "CLAIM_SETTLEMENT"
          ? "claim"
          : "payment",
      entryType: entry.entryType,
      category,
      desc: entry.description || category,
      time: formatTimeFromEntry(entry),
      accId: resolvedId,
      accName: accMeta?.name || entry.paymentMethod || "ক্যাশ",
      entity: resolveEntityLabel(entry),
      custodyStage: mapLedgerCustodyStage(entry, accMeta?.role),
    };

    if (entry.debit > 0) {
      rawInflowList.push({ ...rowBase, amount: roundCurrency(entry.debit) });
    }
    if (entry.credit > 0) {
      rawOutflowList.push({ ...rowBase, amount: roundCurrency(entry.credit) });
    }
  });

  const openingBalance = roundCurrency(initialOpening + priorNet);
  const actualInflow = roundCurrency(rawInflowList.reduce((s, r) => s + r.amount, 0));
  const actualOutflow = roundCurrency(rawOutflowList.reduce((s, r) => s + r.amount, 0));
  const closingBalance = roundCurrency(openingBalance + actualInflow - actualOutflow);

  const inflowList =
    categoryFilter === "All"
      ? rawInflowList
      : rawInflowList.filter((r) => r.category === categoryFilter);
  const outflowList =
    categoryFilter === "All"
      ? rawOutflowList
      : rawOutflowList.filter((r) => r.category === categoryFilter);

  const totalInflow = roundCurrency(inflowList.reduce((s, r) => s + r.amount, 0));
  const totalOutflow = roundCurrency(outflowList.reduce((s, r) => s + r.amount, 0));

  // 7-day closing cash trend ending on selectedDate
  const sevenDaysTrend: CashBookReport["sevenDaysTrend"] = [];
  const baseDate = new Date(selectedDate);
  const monthNamesBn = ["জানু", "ফেব্রু", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টে", "অক্টো", "নভে", "ডিসে"];
  if (!isNaN(baseDate.getTime())) {
    for (let i = 6; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setDate(d.getDate() - i);
      const yr = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      const dy = String(d.getDate()).padStart(2, "0");
      const dayStr = `${yr}-${mo}-${dy}`;

      let cumNet = 0;
      cashEntries.forEach((entry) => {
        if (entry.date > dayStr) return;
        const resolvedId = resolveCashAccountId(entry.accountId || entry.partyId, uniqueAccounts);
        const belongs = activeAccountIdSet.has(resolvedId) || (allowFallbackCashBucket && resolvedId === "cash");
        if (belongs) {
          cumNet += entry.debit - entry.credit;
        }
      });

      sevenDaysTrend.push({
        dateStr: dayStr,
        label: `${d.getDate()} ${monthNamesBn[d.getMonth()]}`,
        closingBalance: roundCurrency(initialOpening + cumNet),
        threshold: safetyThreshold,
      });
    }
  }

  // Custody Pipeline Summary (Collector -> Manager -> Admin -> Bank)
  const dsrLedger = generateDsrLedger(ledgerEntries, { endDate: selectedDate });
  const collectorAccBalance = allSnapshots
    .filter((a) => a.role === "COLLECTOR")
    .reduce((s, a) => s + a.balance, 0);
  const collectorLegacyCash = dsrLedger.entries
    .filter((e) => e.entryType === "COLLECTION" || e.entryType === "MANAGER_HANDOVER")
    .reduce((s, e) => s + (e.debit - e.credit), 0);
  const collectorHolding = Math.max(0, roundCurrency(collectorAccBalance + Math.max(0, collectorLegacyCash)));

  const managerAccBalance = allSnapshots
    .filter((a) => a.role === "MANAGER")
    .reduce((s, a) => s + a.balance, 0);
  const adminHolding = allSnapshots
    .filter((a) => a.role === "ADMIN")
    .reduce((s, a) => s + a.balance, 0);
  const bankHolding = allSnapshots
    .filter((a) => a.role === "BANK")
    .reduce((s, a) => s + a.balance, 0);
  const mobileHolding = allSnapshots
    .filter((a) => a.role === "MOBILE")
    .reduce((s, a) => s + a.balance, 0);

  // Fallback to MANAGER ledger if no cash accounts configured
  const managerLedger = generateManagerLedger(ledgerEntries, { endDate: selectedDate });
  const managerHolding =
    allSnapshots.some((a) => a.role === "MANAGER")
      ? roundCurrency(managerAccBalance)
      : roundCurrency(managerLedger.netCashHolding);

  const liquidCashInHand = roundCurrency(managerHolding + adminHolding);
  const totalAllAccounts = roundCurrency(allSnapshots.reduce((s, a) => s + a.balance, 0));

  return {
    date: selectedDate,
    activeAccounts: activeSnapshots,
    openingBalance,
    totalInflow,
    totalOutflow,
    closingBalance,
    inflowList,
    outflowList,
    rawInflowList,
    rawOutflowList,
    availableCategories: Array.from(categorySet),
    sevenDaysTrend,
    custodySummary: {
      collectorHolding,
      managerHolding,
      adminHolding,
      bankHolding: roundCurrency(bankHolding),
      mobileHolding: roundCurrency(mobileHolding),
      liquidCashInHand,
      totalAllAccounts,
    },
  };
}

// ============================================================================
// 3. COLLECTION ENGINE (Customer -> Collector -> Manager -> Admin -> Bank)
// ============================================================================

export interface CollectionValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateCollectionInput(params: {
  customerId: string;
  amount: number;
  custodyStage: CollectionCustodyStage;
  collectorId?: string;
  accountId?: string;
}): CollectionValidationResult {
  const errors: string[] = [];
  if (!params.customerId) errors.push("কাস্টমার নির্বাচন করা আবশ্যক।");
  if (!Number.isFinite(params.amount) || params.amount <= 0) errors.push("কালেকশনের পরিমাণ শূন্যের চেয়ে বেশি হতে হবে।");
  if (params.custodyStage === "COLLECTOR" && !params.collectorId && !params.accountId) {
    errors.push("কালেক্টর / DSR কাস্টডি নির্বাচন করলে কালেক্টর বা কালেকশন অ্যাকাউন্ট বাছাই করা আবশ্যক।");
  }
  if (params.custodyStage !== "COLLECTOR" && !params.accountId) {
    errors.push("জমা অ্যাকাউন্ট নির্বাচন করা আবশ্যক।");
  }
  return { valid: errors.length === 0, errors };
}

export function buildCollectionLedgerEntries(params: {
  paymentId: string;
  customerId: string;
  customerName: string;
  supplierId?: string;
  amount: number;
  method: string;
  accountId?: string;
  custodyStage: CollectionCustodyStage;
  collectorId?: string;
  collectorName?: string;
  managerId?: string;
  managerName?: string;
  date: string;
  description: string;
  actor: string;
  companyId?: string;
}): NewLedgerEntryInput[] {
  const {
    paymentId,
    customerId,
    customerName,
    supplierId = "all",
    amount,
    method = "Cash",
    accountId = "cash",
    custodyStage,
    collectorId,
    collectorName,
    managerId = "manager_cash_box",
    managerName = "ম্যানেজার ক্যাশ বক্স",
    date,
    description,
    actor,
    companyId = "samira-traders",
  } = params;

  const amt = roundCurrency(amount);
  if (amt <= 0) return [];
  const ts = Date.now();
  const entries: NewLedgerEntryInput[] = [];

  // Leg 1: Always reduce Customer Receivable on Approval/Posting
  entries.push({
    id: `le_pay_${sanitizeId(paymentId)}_cust`,
    entryKey: `payment:${paymentId}:cust`,
    companyId,
    ledgerType: "CUSTOMER",
    partyId: customerId,
    partyName: customerName || "Customer",
    entryType: "COLLECTION",
    debit: 0,
    credit: amt,
    supplierId: supplierId || "all",
    accountId: accountId || undefined,
    paymentMethod: method,
    referenceType: "payment",
    referenceId: paymentId,
    approvalStatus: "Posted",
    date,
    timestamp: ts,
    description: description || `কাস্টমার বকেয়া কালেকশন (${customerName})`,
    createdBy: actor,
    approvedBy: actor,
    approvedAt: new Date().toISOString(),
  });

  // Leg 2: Custody Holding along Customer -> Collector Cash/DSR -> Manager -> Admin -> Bank
  if (custodyStage === "COLLECTOR" && (!accountId || accountId === "cash") && collectorId) {
    // Legacy DSR physical cash holding without dedicated cash account
    entries.push({
      id: `le_pay_${sanitizeId(paymentId)}_collector`,
      entryKey: `payment:${paymentId}:collector`,
      companyId,
      ledgerType: "DSR",
      partyId: collectorId,
      partyName: collectorName || "Collector",
      entryType: "COLLECTION",
      debit: amt,
      credit: 0,
      paymentMethod: method,
      referenceType: "payment",
      referenceId: paymentId,
      approvalStatus: "Posted",
      date,
      timestamp: ts + 1,
      description: `${description || "কাস্টমার কালেকশন"} (কালেক্টর: ${collectorName || collectorId})`,
      createdBy: actor,
      approvedBy: actor,
      approvedAt: new Date().toISOString(),
    });
  } else {
    // Direct to User/Collector Single Cash Account, Manager Cash Box, Admin Cash Box, or Bank/Mobile
    entries.push({
      id: `le_pay_${sanitizeId(paymentId)}_cash`,
      entryKey: `payment:${paymentId}:cash`,
      companyId,
      ledgerType: "CASH",
      partyId: accountId || "cash",
      partyName: method,
      entryType: "COLLECTION",
      debit: amt,
      credit: 0,
      accountId: accountId || "cash",
      paymentMethod: method,
      referenceType: "payment",
      referenceId: paymentId,
      approvalStatus: "Posted",
      date,
      timestamp: ts + 1,
      description: description || `কাস্টমার কালেকশন (${customerName})`,
      createdBy: actor,
      approvedBy: actor,
      approvedAt: new Date().toISOString(),
    });

    if (custodyStage === "MANAGER") {
      entries.push({
        id: `le_pay_${sanitizeId(paymentId)}_mgr`,
        entryKey: `payment:${paymentId}:mgr`,
        companyId,
        ledgerType: "MANAGER",
        partyId: managerId,
        partyName: managerName,
        entryType: "COLLECTION",
        debit: amt,
        credit: 0,
        accountId: accountId || "cash",
        paymentMethod: method,
        referenceType: "payment",
        referenceId: paymentId,
        approvalStatus: "Posted",
        date,
        timestamp: ts + 2,
        description: `${description || "কাস্টমার কালেকশন"} (${customerName})`,
        createdBy: actor,
        approvedBy: actor,
        approvedAt: new Date().toISOString(),
      });
    }
  }

  return entries;
}

export async function approvePaymentWithLedger(params: {
  payment: any;
  customers: any[];
  suppliers: any[];
  staff: any[];
  accounts: any[];
  actorEmail: string;
  updatePayment: (id: string, data: any) => Promise<void>;
  allowAlreadyApproved?: boolean;
  skipUpdatePayment?: boolean;
}): Promise<void> {
  const { payment, customers, suppliers, staff, accounts, actorEmail, updatePayment, allowAlreadyApproved = false, skipUpdatePayment = false } = params;
  if (!payment?.id || payment.status === "reversed") {
    return;
  }
  if (!allowAlreadyApproved && (payment.approved === true || payment.status === "approved")) {
    return;
  }

  const amount = roundCurrency(Number(payment.amount || 0));
  const dateStr = normalizeDate(payment.date || payment.createdAt);
  const entityId = payment.entityId || payment.customerId || "cash";
  const custObj = customers.find((c) => c.id === entityId);
  const supObj = suppliers.find((s) => s.id === entityId);
  const staffObj = staff.find((st) => st.id === entityId);
  const isIn = payment.type === "in";
  const resolvedAccId = resolveCashAccountId(payment.accountId, accounts);
  const accObj = accounts.find((a) => a.id === resolvedAccId);

  const ledgerBatch: NewLedgerEntryInput[] = [];

  if (amount > 0) {
    if (custObj) {
      if (isIn) {
        const accRole = accObj ? classifyAccountRole(accObj) : undefined;
        const custodyStage: CollectionCustodyStage =
          payment.custodyStage ||
          (accRole === "COLLECTOR" ? "COLLECTOR" : accRole === "BANK" ? "BANK" : accRole === "ADMIN" ? "ADMIN" : payment.collectorId ? "COLLECTOR" : "MANAGER");
        const collectorObj = payment.collectorId ? staff.find((st) => st.id === payment.collectorId) : null;

        ledgerBatch.push(
          ...buildCollectionLedgerEntries({
            paymentId: payment.id,
            customerId: custObj.id,
            customerName: custObj.name || "Customer",
            supplierId: payment.supplierId || "all",
            amount,
            method: payment.method || "Cash",
            accountId: resolvedAccId,
            custodyStage,
            collectorId: payment.collectorId,
            collectorName: payment.collectorName || collectorObj?.name,
            date: dateStr,
            description: payment.description || "কাস্টমার বকেয়া কালেকশন",
            actor: actorEmail,
            companyId: payment.companyId || "samira-traders",
          })
        );
      } else {
        ledgerBatch.push({
          id: `le_pay_${sanitizeId(payment.id)}_cust`,
          entryKey: `payment:${payment.id}:cust`,
          companyId: payment.companyId || "samira-traders",
          ledgerType: "CUSTOMER",
          partyId: custObj.id,
          partyName: custObj.name || "Customer",
          entryType: "PAYMENT_OUT",
          debit: amount,
          credit: 0,
          supplierId: payment.supplierId || "all",
          accountId: resolvedAccId,
          paymentMethod: payment.method || "Cash",
          referenceType: "payment",
          referenceId: payment.id,
          approvalStatus: "Posted",
          date: dateStr,
          description: payment.description || "কাস্টমার পেমেন্ট ফেরত",
          createdBy: payment.createdBy || actorEmail,
          approvedBy: actorEmail,
          approvedAt: new Date().toISOString(),
        });
      }
    } else if (supObj) {
      ledgerBatch.push({
        id: `le_pay_${sanitizeId(payment.id)}_sup`,
        entryKey: `payment:${payment.id}:sup`,
        companyId: payment.companyId || "samira-traders",
        ledgerType: "SUPPLIER",
        partyId: supObj.id,
        partyName: supObj.company || supObj.name || "Supplier",
        entryType: isIn ? "PAYMENT_IN" : "PAYMENT_OUT",
        debit: isIn ? 0 : amount,
        credit: isIn ? amount : 0,
        supplierId: supObj.id,
        accountId: resolvedAccId,
        paymentMethod: payment.method || "Cash",
        referenceType: "payment",
        referenceId: payment.id,
        approvalStatus: "Posted",
        date: dateStr,
        description: payment.description || (isIn ? "সাপ্লায়ার রিফান্ড" : "সাপ্লায়ার পেমেন্ট"),
        createdBy: payment.createdBy || actorEmail,
        approvedBy: actorEmail,
        approvedAt: new Date().toISOString(),
      });
    } else if (staffObj) {
      ledgerBatch.push({
        id: `le_pay_${sanitizeId(payment.id)}_dsr`,
        entryKey: `payment:${payment.id}:dsr`,
        companyId: payment.companyId || "samira-traders",
        ledgerType: "DSR",
        partyId: staffObj.id,
        partyName: staffObj.name || "Staff",
        entryType: isIn ? "MANAGER_HANDOVER" : "DSR_DUE",
        debit: isIn ? 0 : amount,
        credit: isIn ? amount : 0,
        accountId: resolvedAccId,
        paymentMethod: payment.method || "Cash",
        referenceType: "payment",
        referenceId: payment.id,
        approvalStatus: "Posted",
        date: dateStr,
        description: payment.description || "ডিএসআর/স্টাফ লেনদেন",
        createdBy: payment.createdBy || actorEmail,
        approvedBy: actorEmail,
        approvedAt: new Date().toISOString(),
      });
    }

    // Physical Cash/Bank impact for non-customer-in or non-collector payments
    const alreadyAddedCash = ledgerBatch.some((e) => e.ledgerType === "CASH");
    const isLegacyCollectorWithoutAccount = Boolean(custObj && isIn && payment.custodyStage === "COLLECTOR" && (!resolvedAccId || resolvedAccId === "cash") && payment.collectorId);
    if (!alreadyAddedCash && !isLegacyCollectorWithoutAccount && payment.method !== "Adjustment") {
      const isOthersIncome = payment.category === "Others Income";
      ledgerBatch.push({
        id: `le_pay_${sanitizeId(payment.id)}_cash`,
        entryKey: `payment:${payment.id}:cash`,
        companyId: payment.companyId || "samira-traders",
        ledgerType: "CASH",
        partyId: resolvedAccId,
        partyName: accObj?.name || payment.method || "Cash",
        entryType: isIn ? (isOthersIncome ? "OTHER_INCOME" : "COLLECTION") : "PAYMENT_OUT",
        debit: isIn ? amount : 0,
        credit: isIn ? 0 : amount,
        accountId: resolvedAccId,
        paymentMethod: payment.method || "Cash",
        referenceType: "payment",
        referenceId: payment.id,
        approvalStatus: "Posted",
        date: dateStr,
        description: payment.description || (isIn ? "নগদ গ্রহণ" : "নগদ পরিশোধ"),
        createdBy: payment.createdBy || actorEmail,
        approvedBy: actorEmail,
        approvedAt: new Date().toISOString(),
      });
    }
  }

  if (ledgerBatch.length > 0) {
    await postLedgerEntries(ledgerBatch);
  }

  if (!skipUpdatePayment) {
    await updatePayment(payment.id, {
      status: "approved",
      approved: true,
      approvalStatus: "Posted" as ApprovalStatus,
      approvedBy: actorEmail,
      approvedAt: new Date().toISOString(),
    });
  }
}

export async function cancelOrReversePayment(params: {
  payment: any;
  reason?: string;
  actorEmail: string;
  existingLedgerEntries: any[];
  updatePayment: (id: string, data: any) => Promise<void>;
}): Promise<"cancelled" | "reversed"> {
  const { payment, reason = "Payment Cancelled / Reversed", actorEmail, existingLedgerEntries, updatePayment } = params;
  if (!payment?.id) throw new Error("Invalid payment reference");

  const wasPosted =
    payment.approved === true ||
    payment.status === "approved" ||
    payment.approvalStatus === "Posted" ||
    payment.approvalStatus === "Approved";

  if (wasPosted) {
    await reverseLedgerEntriesByReference(payment.id, reason, actorEmail, existingLedgerEntries);
    await updatePayment(payment.id, {
      status: "reversed",
      approved: false,
      approvalStatus: "Reversed" as ApprovalStatus,
      reversedBy: actorEmail,
      reversedAt: new Date().toISOString(),
      reversalReason: reason,
    });
    return "reversed";
  }

  await updatePayment(payment.id, {
    status: "rejected",
    approved: false,
    approvalStatus: "Cancelled" as ApprovalStatus,
    reversedBy: actorEmail,
    reversedAt: new Date().toISOString(),
    reversalReason: reason,
  });
  return "cancelled";
}

// ============================================================================
// 4. CASH TRANSFER & HANDOVER ENGINE
// ============================================================================

export function inferTransferType(params: {
  fromAccount?: any;
  toAccount?: any;
  collectorId?: string;
}): CashTransferType {
  if (params.collectorId) return "COLLECTOR_TO_MANAGER";
  const fromRole = params.fromAccount ? classifyAccountRole(params.fromAccount) : "MANAGER";
  const toRole = params.toAccount ? classifyAccountRole(params.toAccount) : "ADMIN";

  if (fromRole === "COLLECTOR" && toRole === "MANAGER") return "COLLECTOR_TO_MANAGER";
  if (fromRole === "COLLECTOR" && toRole === "ADMIN") return "COLLECTOR_TO_MANAGER";
  if (fromRole === "MANAGER" && toRole === "ADMIN") return "MANAGER_TO_ADMIN";
  if (fromRole === "MANAGER" && (toRole === "BANK" || toRole === "MOBILE")) return "MANAGER_TO_BANK";
  if (fromRole === "ADMIN" && (toRole === "BANK" || toRole === "MOBILE")) return "ADMIN_TO_BANK";
  return "ACCOUNT_TRANSFER";
}

export function validateTransferRequest(params: {
  transferType: CashTransferType;
  amount: number;
  fromAccountId?: string;
  toAccountId?: string;
  collectorId?: string;
  accountSnapshots?: AccountBalanceSnapshot[];
  collectorBalance?: number;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    errors.push("ট্রান্সফার পরিমাণ অবশ্যই শূন্যের চেয়ে বেশি হতে হবে।");
  }

  if (params.transferType === "COLLECTOR_TO_MANAGER") {
    if (!params.collectorId && !params.fromAccountId) errors.push("কালেক্টর বা কালেকশন ক্যাশ অ্যাকাউন্ট নির্বাচন করা আবশ্যক।");
    if (!params.toAccountId) errors.push("গন্তব্য ম্যানেজার ক্যাশ অ্যাকাউন্ট নির্বাচন করা আবশ্যক।");
  } else {
    if (!params.fromAccountId) errors.push("উৎস অ্যাকাউন্ট নির্বাচন করা আবশ্যক।");
    if (!params.toAccountId) errors.push("গন্তব্য অ্যাকাউন্ট নির্বাচন করা আবশ্যক।");
    if (params.fromAccountId && params.toAccountId && params.fromAccountId === params.toAccountId) {
      errors.push("একই অ্যাকাউন্টের মধ্যে ফান্ড ট্রান্সফার করা যাবে না।");
    }
    if (params.fromAccountId && params.accountSnapshots) {
      const fromAcc = params.accountSnapshots.find((a) => a.id === params.fromAccountId);
      if (fromAcc && fromAcc.balance < params.amount) {
        errors.push(`${fromAcc.name}-এ পর্যাপ্ত ব্যালেন্স নেই (বর্তমান স্থিতি: ৳${fromAcc.balance.toLocaleString()})।`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function buildTransferLedgerEntries(params: {
  transferId: string;
  transferType: CashTransferType;
  amount: number;
  fromAccountId?: string;
  fromAccountName?: string;
  toAccountId?: string;
  toAccountName?: string;
  collectorId?: string;
  collectorName?: string;
  managerId?: string;
  managerName?: string;
  date: string;
  description: string;
  actor: string;
  companyId?: string;
}): NewLedgerEntryInput[] {
  const {
    transferId,
    transferType,
    amount,
    fromAccountId,
    fromAccountName,
    toAccountId,
    toAccountName,
    collectorId,
    collectorName,
    managerId = "manager_cash_box",
    managerName = "ম্যানেজার ক্যাশ বক্স",
    date,
    description,
    actor,
    companyId = "samira-traders",
  } = params;

  const amt = roundCurrency(amount);
  if (amt <= 0) return [];
  const ts = Date.now();
  const entries: NewLedgerEntryInput[] = [];
  const isBankDeposit = transferType === "MANAGER_TO_BANK" || transferType === "ADMIN_TO_BANK";

  if (transferType === "COLLECTOR_TO_MANAGER") {
    if (fromAccountId) {
      entries.push({
        id: `le_tr_${sanitizeId(transferId)}_cash_out`,
        entryKey: `transfer:${transferId}:out`,
        companyId,
        ledgerType: "CASH",
        partyId: fromAccountId,
        partyName: fromAccountName || collectorName || "Collector Cash",
        entryType: "MANAGER_HANDOVER",
        debit: 0,
        credit: amt,
        accountId: fromAccountId,
        paymentMethod: "Cash",
        referenceType: "transfer",
        referenceId: transferId,
        approvalStatus: "Posted",
        date,
        timestamp: ts,
        description: description || `কালেকশন হ্যান্ডওভার → ${toAccountName || "ম্যানেজার ক্যাশ"}`,
        createdBy: actor,
        approvedBy: actor,
        approvedAt: new Date().toISOString(),
      });
    } else if (collectorId) {
      entries.push({
        id: `le_tr_${sanitizeId(transferId)}_dsr_out`,
        entryKey: `transfer:${transferId}:dsr_out`,
        companyId,
        ledgerType: "DSR",
        partyId: collectorId,
        partyName: collectorName || "Collector",
        entryType: "MANAGER_HANDOVER",
        debit: 0,
        credit: amt,
        accountId: toAccountId,
        paymentMethod: "Cash",
        referenceType: "transfer",
        referenceId: transferId,
        approvalStatus: "Posted",
        date,
        timestamp: ts,
        description: description || `কালেক্টর হ্যান্ডওভার → ${toAccountName || "ম্যানেজার ক্যাশ"}`,
        createdBy: actor,
        approvedBy: actor,
        approvedAt: new Date().toISOString(),
      });
    }

    if (toAccountId) {
      entries.push({
        id: `le_tr_${sanitizeId(transferId)}_cash_in`,
        entryKey: `transfer:${transferId}:in`,
        companyId,
        ledgerType: "CASH",
        partyId: toAccountId,
        partyName: toAccountName || "Manager Cash",
        entryType: "MANAGER_HANDOVER",
        debit: amt,
        credit: 0,
        accountId: toAccountId,
        paymentMethod: "Cash",
        referenceType: "transfer",
        referenceId: transferId,
        approvalStatus: "Posted",
        date,
        timestamp: ts + 1,
        description: description || `কালেক্টর (${collectorName || "DSR"}) হতে গ্রহণ`,
        createdBy: actor,
        approvedBy: actor,
        approvedAt: new Date().toISOString(),
      });
    }

    entries.push({
      id: `le_tr_${sanitizeId(transferId)}_mgr_in`,
      entryKey: `transfer:${transferId}:mgr_in`,
      companyId,
      ledgerType: "MANAGER",
      partyId: managerId,
      partyName: managerName,
      entryType: "MANAGER_HANDOVER",
      debit: amt,
      credit: 0,
      accountId: toAccountId,
      paymentMethod: "Cash",
      referenceType: "transfer",
      referenceId: transferId,
      approvalStatus: "Posted",
      date,
      timestamp: ts + 2,
      description: description || `কালেক্টর (${collectorName || "DSR"}) হতে ক্যাশ গ্রহণ`,
      createdBy: actor,
      approvedBy: actor,
      approvedAt: new Date().toISOString(),
    });

    return entries;
  }

  // Account-to-Account, Manager -> Admin, Manager/Admin -> Bank
  if (fromAccountId) {
    entries.push({
      id: `le_tr_${sanitizeId(transferId)}_out`,
      entryKey: `transfer:${transferId}:out`,
      companyId,
      ledgerType: "CASH",
      partyId: fromAccountId,
      partyName: fromAccountName || "Source Account",
      entryType: isBankDeposit ? "BANK_DEPOSIT" : transferType === "MANAGER_TO_ADMIN" ? "MANAGER_HANDOVER" : "TRANSFER",
      debit: 0,
      credit: amt,
      accountId: fromAccountId,
      paymentMethod: "Transfer",
      referenceType: "transfer",
      referenceId: transferId,
      approvalStatus: "Posted",
      date,
      timestamp: ts,
      description: `${description || "ফান্ড ট্রান্সফার"} → ${toAccountName || toAccountId || "গন্তব্য"}`,
      createdBy: actor,
      approvedBy: actor,
      approvedAt: new Date().toISOString(),
    });
  }

  if (toAccountId) {
    entries.push({
      id: `le_tr_${sanitizeId(transferId)}_in`,
      entryKey: `transfer:${transferId}:in`,
      companyId,
      ledgerType: "CASH",
      partyId: toAccountId,
      partyName: toAccountName || "Destination Account",
      entryType: isBankDeposit ? "BANK_DEPOSIT" : transferType === "MANAGER_TO_ADMIN" ? "MANAGER_HANDOVER" : "TRANSFER",
      debit: amt,
      credit: 0,
      accountId: toAccountId,
      paymentMethod: "Transfer",
      referenceType: "transfer",
      referenceId: transferId,
      approvalStatus: "Posted",
      date,
      timestamp: ts + 1,
      description: `${description || "ফান্ড ট্রান্সফার"} ← ${fromAccountName || fromAccountId || "উৎস"}`,
      createdBy: actor,
      approvedBy: actor,
      approvedAt: new Date().toISOString(),
    });
  }

  if (transferType === "MANAGER_TO_ADMIN" || transferType === "MANAGER_TO_BANK") {
    entries.push({
      id: `le_tr_${sanitizeId(transferId)}_mgr_out`,
      entryKey: `transfer:${transferId}:mgr_out`,
      companyId,
      ledgerType: "MANAGER",
      partyId: managerId,
      partyName: managerName,
      entryType: transferType === "MANAGER_TO_BANK" ? "BANK_DEPOSIT" : "MANAGER_HANDOVER",
      debit: 0,
      credit: amt,
      accountId: fromAccountId,
      paymentMethod: transferType === "MANAGER_TO_BANK" ? "Bank" : "Cash",
      referenceType: "transfer",
      referenceId: transferId,
      approvalStatus: "Posted",
      date,
      timestamp: ts + 2,
      description: `${description || "ম্যানেজার হ্যান্ডওভার"} → ${toAccountName || "অ্যাডমিন / ব্যাংক"}`,
      createdBy: actor,
      approvedBy: actor,
      approvedAt: new Date().toISOString(),
    });
  }

  return entries;
}

export async function approveTransferWithLedger(params: {
  transfer: any;
  accounts: any[];
  staff: any[];
  actorEmail: string;
  updateTransfer: (id: string, data: any) => Promise<void>;
}): Promise<void> {
  const { transfer, accounts, staff, actorEmail, updateTransfer } = params;
  if (!transfer?.id || transfer.approved === true || transfer.status === "approved" || transfer.status === "reversed") {
    return;
  }

  const fromAcc = accounts.find((a) => a.id === transfer.fromAccountId);
  const toAcc = accounts.find((a) => a.id === transfer.toAccountId);
  const collectorObj = transfer.collectorId ? staff.find((st) => st.id === transfer.collectorId) : null;
  const transferType: CashTransferType =
    transfer.transferType || inferTransferType({ fromAccount: fromAcc, toAccount: toAcc, collectorId: transfer.collectorId });

  const entries = buildTransferLedgerEntries({
    transferId: transfer.id,
    transferType,
    amount: Number(transfer.amount || 0),
    fromAccountId: transfer.fromAccountId,
    fromAccountName: transfer.fromAccountName || fromAcc?.name,
    toAccountId: transfer.toAccountId,
    toAccountName: transfer.toAccountName || toAcc?.name,
    collectorId: transfer.collectorId,
    collectorName: transfer.collectorName || collectorObj?.name,
    date: normalizeDate(transfer.date || transfer.createdAt),
    description: transfer.description || "ফান্ড ট্রান্সফার",
    actor: actorEmail,
    companyId: transfer.companyId || "samira-traders",
  });

  if (entries.length > 0) {
    await postLedgerEntries(entries);
  }

  await updateTransfer(transfer.id, {
    status: "approved",
    approved: true,
    approvalStatus: "Posted" as ApprovalStatus,
    collectionEngineManaged: true,
    transferType,
    approvedBy: actorEmail,
    approvedAt: new Date().toISOString(),
  });
}

export async function cancelOrReverseTransfer(params: {
  transfer: any;
  reason?: string;
  actorEmail: string;
  existingLedgerEntries: any[];
  updateTransfer: (id: string, data: any) => Promise<void>;
}): Promise<"cancelled" | "reversed"> {
  const { transfer, reason = "Transfer Cancelled / Reversed", actorEmail, existingLedgerEntries, updateTransfer } = params;
  if (!transfer?.id) throw new Error("Invalid transfer reference");

  const wasPosted =
    transfer.approved === true ||
    transfer.status === "approved" ||
    transfer.approvalStatus === "Posted" ||
    transfer.approvalStatus === "Approved";

  if (wasPosted) {
    await reverseLedgerEntriesByReference(transfer.id, reason, actorEmail, existingLedgerEntries);
    await updateTransfer(transfer.id, {
      status: "reversed",
      approved: false,
      approvalStatus: "Reversed" as ApprovalStatus,
      reversedBy: actorEmail,
      reversedAt: new Date().toISOString(),
      reversalReason: reason,
    });
    return "reversed";
  }

  await updateTransfer(transfer.id, {
    status: "rejected",
    approved: false,
    approvalStatus: "Cancelled" as ApprovalStatus,
    reversedBy: actorEmail,
    reversedAt: new Date().toISOString(),
    reversalReason: reason,
  });
  return "cancelled";
}

// ============================================================================
// 5. CASH & CUSTODY RECONCILIATION ENGINE
// ============================================================================

export interface CashReconciliationReport {
  date: string;
  isBalanced: boolean;
  totalLedgerCashAndBank: number;
  totalStoredCashAndBank: number;
  accountBalanceDrift: number;
  accountDrifts: Array<{
    accountId: string;
    accountName: string;
    ledgerBalance: number;
    storedBalance: number;
    drift: number;
  }>;
  custodyPipeline: {
    collectorHolding: number;
    managerHolding: number;
    adminHolding: number;
    bankHolding: number;
    mobileHolding: number;
    totalCustodyChain: number;
  };
  pendingExposure: {
    pendingCollectionsCount: number;
    pendingCollectionsAmount: number;
    pendingTransfersCount: number;
    pendingTransfersAmount: number;
    pendingSettlementsCount: number;
    totalPendingAmount: number;
  };
  thresholdCheck: {
    liquidCashInHand: number;
    safetyThreshold: number;
    isBelowThreshold: boolean;
    deficit: number;
  };
}

export function reconcileCashAndCustody(params: {
  ledgerEntries: any[];
  accounts: any[];
  payments?: any[];
  transfers?: any[];
  summaries?: any[];
  selectedDate?: string;
  safetyThreshold?: number;
}): CashReconciliationReport {
  const {
    ledgerEntries = [],
    accounts = [],
    payments = [],
    transfers = [],
    summaries = [],
    selectedDate = new Date().toISOString().split("T")[0],
    safetyThreshold = 10000,
  } = params;

  const snapshots = computeAccountBalancesFromLedger(ledgerEntries, accounts, { endDate: selectedDate });
  const accountDrifts = snapshots
    .filter((a) => Math.abs(a.drift) >= 0.05)
    .map((a) => ({
      accountId: a.id,
      accountName: a.name,
      ledgerBalance: a.balance,
      storedBalance: a.storedBalance,
      drift: a.drift,
    }));

  const totalLedgerCashAndBank = roundCurrency(snapshots.reduce((s, a) => s + a.balance, 0));
  const totalStoredCashAndBank = roundCurrency(snapshots.reduce((s, a) => s + a.storedBalance, 0));
  const accountBalanceDrift = roundCurrency(totalLedgerCashAndBank - totalStoredCashAndBank);

  const dsrLedger = generateDsrLedger(ledgerEntries, { endDate: selectedDate });
  const collectorAccBalance = snapshots
    .filter((a) => a.role === "COLLECTOR")
    .reduce((s, a) => s + a.balance, 0);
  const collectorLegacyCash = dsrLedger.entries
    .filter((e) => e.entryType === "COLLECTION" || e.entryType === "MANAGER_HANDOVER")
    .reduce((s, e) => s + (e.debit - e.credit), 0);
  const collectorHolding = Math.max(0, roundCurrency(collectorAccBalance + Math.max(0, collectorLegacyCash)));
  const managerHolding = roundCurrency(
    snapshots.filter((a) => a.role === "MANAGER").reduce((s, a) => s + a.balance, 0)
  );
  const adminHolding = roundCurrency(
    snapshots.filter((a) => a.role === "ADMIN").reduce((s, a) => s + a.balance, 0)
  );
  const bankHolding = roundCurrency(
    snapshots.filter((a) => a.role === "BANK").reduce((s, a) => s + a.balance, 0)
  );
  const mobileHolding = roundCurrency(
    snapshots.filter((a) => a.role === "MOBILE").reduce((s, a) => s + a.balance, 0)
  );

  const pendingPayments = (payments || []).filter(
    (p) => p?.status === "pending_approval" || p?.approved === false
  );
  const pendingTransfers = (transfers || []).filter(
    (t) => t?.status === "pending_approval" || t?.approved === false
  );
  const pendingSettlements = (summaries || []).filter(
    (s) => s?.status === "pending_approval" || s?.approved === false
  );

  const pendingCollectionsAmount = roundCurrency(
    pendingPayments.filter((p) => p.type === "in").reduce((s, p) => s + Number(p.amount || 0), 0)
  );
  const pendingTransfersAmount = roundCurrency(
    pendingTransfers.reduce((s, t) => s + Number(t.amount || 0), 0)
  );

  const liquidCashInHand = roundCurrency(managerHolding + adminHolding);
  const isBelowThreshold = liquidCashInHand < safetyThreshold;

  return {
    date: selectedDate,
    isBalanced: accountDrifts.length === 0,
    totalLedgerCashAndBank,
    totalStoredCashAndBank,
    accountBalanceDrift,
    accountDrifts,
    custodyPipeline: {
      collectorHolding,
      managerHolding,
      adminHolding,
      bankHolding,
      mobileHolding,
      totalCustodyChain: roundCurrency(collectorHolding + managerHolding + adminHolding + bankHolding + mobileHolding),
    },
    pendingExposure: {
      pendingCollectionsCount: pendingPayments.length,
      pendingCollectionsAmount,
      pendingTransfersCount: pendingTransfers.length,
      pendingTransfersAmount,
      pendingSettlementsCount: pendingSettlements.length,
      totalPendingAmount: roundCurrency(pendingCollectionsAmount + pendingTransfersAmount),
    },
    thresholdCheck: {
      liquidCashInHand,
      safetyThreshold,
      isBelowThreshold,
      deficit: isBelowThreshold ? roundCurrency(safetyThreshold - liquidCashInHand) : 0,
    },
  };
}
