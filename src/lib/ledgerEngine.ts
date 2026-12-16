/**
 * Samira Traders DMS — Unified Ledger Engine (Canonical Universal Ledger + Legacy Adapter)
 * ──────────────────────────────────────────────────────────────────────────────────────
 * Preserves legacy `LedgerTransaction` helpers alongside the canonical Universal Ledger
 * (`ledger_entries` collection / `demo_coll_ledger_entries` in demo mode).
 */

import { doc, writeBatch } from "firebase/firestore";
import { db } from "./firebase";
import type {
  ApprovalStatus,
  LedgerEntry,
  LedgerEntryType,
  UniversalLedgerCategory,
} from "../types";

export type LedgerType =
  | "SALES"
  | "COLLECTION"
  | "EXPENSE"
  | "DISCOUNT"
  | "RETURN"
  | "DAMAGE"
  | "SALARY"
  | "DUE"
  | "PAYMENT"
  | "PURCHASE"
  | "TRANSFER"
  | "DEBIT"
  | "CREDIT"
  | "SHORT"
  | "FREE_CLAIM"
  | "PROMO_CLAIM"
  | "DAMAGE_CLAIM"
  | "PRICE_SUPPORT"
  | "CLAIM_RECEIVED"
  | "ADVANCE"
  | "ADVANCE_USED";

export type PartyType = "CUSTOMER" | "SUPPLIER" | "STAFF" | "CASH_ACCOUNT" | "SUB_DB";

export interface LedgerTransaction {
  id: string;
  partyId: string;
  partyType: PartyType;
  type: LedgerType;
  amount: number;
  description: string;
  ref: string;
  date: string;
  timestamp: number;
  supplierId?: string;
  supplierName?: string;
  createdBy?: string;
  createdByName?: string;
  approved?: boolean;
  approvedBy?: string;
  approvalDate?: string;
  companyId?: string;
  runningBalance?: number;
}

export type NewLedgerEntryInput = Omit<
  LedgerEntry,
  "id" | "timestamp" | "createdAt" | "companyId"
> & {
  id?: string;
  companyId?: string;
  timestamp?: number;
  createdAt?: string;
};

const EFFECTS: Record<PartyType, { pos: LedgerType[]; neg: LedgerType[] }> = {
  CUSTOMER: {
    pos: ["SALES", "DUE", "DEBIT", "SHORT"],
    neg: ["COLLECTION", "RETURN", "DISCOUNT", "CREDIT", "PAYMENT"],
  },
  SUB_DB: {
    pos: ["SALES", "DUE", "DEBIT", "SHORT"],
    neg: ["COLLECTION", "RETURN", "DISCOUNT", "CREDIT", "PAYMENT"],
  },
  SUPPLIER: {
    pos: ["PURCHASE", "CREDIT", "CLAIM_RECEIVED"],
    neg: [
      "PAYMENT",
      "RETURN",
      "DISCOUNT",
      "DEBIT",
      "FREE_CLAIM",
      "PROMO_CLAIM",
      "DAMAGE_CLAIM",
      "PRICE_SUPPORT",
    ],
  },
  STAFF: {
    pos: ["SHORT", "DUE", "DEBIT", "ADVANCE_USED"],
    neg: ["COLLECTION", "SALARY", "TRANSFER", "CREDIT", "PAYMENT", "ADVANCE"],
  },
  CASH_ACCOUNT: {
    pos: ["COLLECTION", "CLAIM_RECEIVED", "CREDIT"],
    neg: ["PAYMENT", "TRANSFER", "EXPENSE", "DEBIT"],
  },
};

const TYPE_ALIASES: Record<string, LedgerType> = {
  SALE: "SALES",
  PAYMENT_IN: "COLLECTION",
  PAYMENT_OUT: "PAYMENT",
  SHORTAGE: "SHORT",
  FREE: "FREE_CLAIM",
  PROMO: "PROMO_CLAIM",
  DAMAGE: "DAMAGE_CLAIM",
};

const roundCurrency = (val: number): number =>
  Math.round((Number(val) || 0) * 100) / 100;

const sanitizeId = (raw: string): string =>
  String(raw || "id").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);

const isDemoModeActive = (): boolean =>
  typeof window !== "undefined" && localStorage.getItem("demo_user_session") !== null;

const getDefaultCompanyId = (): string => {
  if (typeof window !== "undefined") {
    const stored = localStorage.getItem("companyId");
    if (stored && stored.trim()) return stored.trim();
  }
  return "samira-traders";
};

function normalizeDateStr(val: any): string {
  if (!val) return new Date().toISOString().split("T")[0];
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return new Date().toISOString().split("T")[0];
    return trimmed.split("T")[0];
  }
  if (typeof val?.toDate === "function") {
    try {
      return val.toDate().toISOString().split("T")[0];
    } catch {
      return new Date().toISOString().split("T")[0];
    }
  }
  if (typeof val?.seconds === "number") {
    return new Date(val.seconds * 1000).toISOString().split("T")[0];
  }
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().split("T")[0];
  }
  return new Date().toISOString().split("T")[0];
}

function normalizeTimestampNum(raw: any, fallbackDate: string): number {
  if (typeof raw?.timestamp === "number" && Number.isFinite(raw.timestamp)) {
    return raw.timestamp;
  }
  if (typeof raw?.createdAt === "string") {
    const parsed = Date.parse(raw.createdAt);
    if (!isNaN(parsed)) return parsed;
  }
  if (typeof raw?.createdAt?.toDate === "function") {
    try {
      return raw.createdAt.toDate().getTime();
    } catch {
      // ignore
    }
  }
  if (typeof raw?.createdAt?.seconds === "number") {
    return raw.createdAt.seconds * 1000;
  }
  const dateParsed = Date.parse(fallbackDate);
  return !isNaN(dateParsed) ? dateParsed : Date.now();
}

export const normalizeLedgerType = (raw: any): LedgerType => {
  const up = String(raw || "").toUpperCase();
  return TYPE_ALIASES[up] || (up as LedgerType);
};

export const getLedgerEffect = (
  t: Pick<LedgerTransaction, "type" | "amount" | "approved">,
  partyType: PartyType
): number => {
  if (t.approved === false) return 0;
  const rule = EFFECTS[partyType];
  if (!rule) return 0;
  const type = normalizeLedgerType(t.type);
  if (rule.pos.includes(type)) return t.amount;
  if (rule.neg.includes(type)) return -t.amount;
  return 0;
};

export const calculateRunningBalance = (
  transactions: LedgerTransaction[],
  partyType: PartyType,
  partyId?: string,
  supplierIdFilter?: string
) => {
  let filtered = partyId ? transactions.filter((t) => t.partyId === partyId) : [...transactions];
  if (supplierIdFilter) {
    filtered = filtered.filter((t) => t.supplierId === supplierIdFilter);
  }

  const chronological = [...filtered].sort((a, b) => a.timestamp - b.timestamp);

  let balance = 0;
  return chronological.map((t) => {
    const effect = getLedgerEffect(t, partyType);
    balance += effect;
    return { ...t, type: normalizeLedgerType(t.type), runningBalance: balance };
  });
};

export const getCustomerSupplierDueBreakdown = (
  transactions: LedgerTransaction[],
  customerId: string,
  suppliers: { id: string; name: string }[]
) => {
  const customerTxs = transactions.filter((t) => t.partyId === customerId);
  const supplierMap: {
    [supplierId: string]: { supplierId: string; supplierName: string; amount: number };
  } = {};

  suppliers.forEach((s) => {
    supplierMap[s.id] = { supplierId: s.id, supplierName: s.name, amount: 0 };
  });
  supplierMap["general"] = {
    supplierId: "general",
    supplierName: "সাধারণ / সাপ্লায়ার-নির্দিষ্ট নয়",
    amount: 0,
  };

  customerTxs.forEach((t) => {
    const supKey = t.supplierId && supplierMap[t.supplierId] ? t.supplierId : "general";
    supplierMap[supKey].amount += getLedgerEffect(t, "CUSTOMER");
  });

  const breakdown = Object.values(supplierMap).filter((item) => item.amount !== 0);
  const totalDue = Object.values(supplierMap).reduce((sum, item) => sum + item.amount, 0);

  return { breakdown, totalDue };
};

export const getUserCashAccountBalance = (
  transactions: LedgerTransaction[],
  userId: string
) => {
  return transactions
    .filter((t) => t.partyId === userId && t.partyType === "CASH_ACCOUNT")
    .reduce((balance, t) => balance + getLedgerEffect(t, "CASH_ACCOUNT"), 0);
};

export const getPartyLedgerBalance = (
  transactions: LedgerTransaction[],
  partyId: string,
  partyType: PartyType
) => {
  return transactions
    .filter((t) => t.partyId === partyId)
    .reduce((balance, t) => balance + getLedgerEffect(t, partyType), 0);
};

export const getSupplierClaimReceivable = (
  transactions: LedgerTransaction[],
  supplierId?: string
) => {
  const claimTypes: LedgerType[] = [
    "FREE_CLAIM",
    "PROMO_CLAIM",
    "DAMAGE_CLAIM",
    "PRICE_SUPPORT",
  ];
  return (
    transactions
      .filter(
        (t) =>
          t.partyType === "SUPPLIER" &&
          claimTypes.includes(normalizeLedgerType(t.type)) &&
          (!supplierId || t.partyId === supplierId)
      )
      .reduce((sum, t) => sum + t.amount, 0) -
    transactions
      .filter(
        (t) =>
          t.partyType === "SUPPLIER" &&
          normalizeLedgerType(t.type) === "CLAIM_RECEIVED" &&
          (!supplierId || t.partyId === supplierId)
      )
      .reduce((sum, t) => sum + t.amount, 0)
  );
};

// ============================================================================
// UNIVERSAL LEDGER ENGINE (`ledger_entries` + Legacy `transactions` Support)
// ============================================================================

const UNIVERSAL_CATEGORIES = new Set<UniversalLedgerCategory>([
  "CUSTOMER",
  "SUPPLIER",
  "DSR",
  "MANAGER",
  "CASH",
  "CLAIM",
  "EXPENSE",
]);

export function isPostedLedgerEntry(entry: any): boolean {
  if (!entry || typeof entry !== "object") return false;
  if (entry.approved === false) return false;

  const rawStatus = String(entry.status || "").toLowerCase();
  if (rawStatus === "pending_approval" || rawStatus === "rejected" || rawStatus === "cancelled" || rawStatus === "draft") {
    return false;
  }

  const approval = entry.approvalStatus as ApprovalStatus | string | undefined;
  if (approval) {
    return approval === "Posted" || approval === "Approved";
  }

  return true;
}

function mapLegacyPartyTypeToCategory(rawPartyType: any): UniversalLedgerCategory {
  const up = String(rawPartyType || "").toUpperCase();
  if (up === "SUPPLIER") return "SUPPLIER";
  if (up === "STAFF" || up === "DSR") return "DSR";
  if (up === "CASH_ACCOUNT" || up === "CASH") return "CASH";
  if (up === "MANAGER") return "MANAGER";
  if (up === "CLAIM") return "CLAIM";
  if (up === "EXPENSE") return "EXPENSE";
  return "CUSTOMER";
}

function mapLegacyEntryType(rawType: any, category: UniversalLedgerCategory): LedgerEntryType {
  const up = String(rawType || "").toUpperCase();
  if (up === "REVERSAL") return "REVERSAL";
  if (up === "SALE" || up === "SALES") return "SALE";
  if (up === "COLLECTION" || up === "PAYMENT_IN") return "COLLECTION";
  if (up === "PAYMENT" || up === "PAYMENT_OUT") return "PAYMENT_OUT";
  if (up === "PURCHASE") return "PURCHASE";
  if (up === "PURCHASE_RETURN") return "PURCHASE_RETURN";
  if (up === "SALES_RETURN" || up === "RETURN") {
    return category === "SUPPLIER" ? "PURCHASE_RETURN" : "SALES_RETURN";
  }
  if (up === "SHORT" || up === "SHORTAGE" || up === "DSR_DUE") return "DSR_DUE";
  if (up === "DSR_SETTLEMENT") return "DSR_SETTLEMENT";
  if (up === "MANAGER_HANDOVER") return "MANAGER_HANDOVER";
  if (up === "BANK_DEPOSIT") return "BANK_DEPOSIT";
  if (up === "TRANSFER") return "TRANSFER";
  if (up === "CLAIM_ACCRUAL" || up === "FREE_CLAIM" || up === "PROMO_CLAIM" || up === "DAMAGE_CLAIM" || up === "PRICE_SUPPORT") {
    return "CLAIM_ACCRUAL";
  }
  if (up === "CLAIM_SETTLEMENT" || up === "CLAIM_RECEIVED") return "CLAIM_SETTLEMENT";
  if (up === "CLAIM_SHORTAGE") return "CLAIM_SHORTAGE";
  if (up === "BONUS_INCOME") return "BONUS_INCOME";
  if (up === "INCENTIVE_INCOME") return "INCENTIVE_INCOME";
  if (up === "OTHER_INCOME") return "OTHER_INCOME";
  if (up === "EXPENSE") return "EXPENSE";
  if (up === "OPENING") return "OPENING";
  return "ADJUSTMENT";
}

export function normalizeLedgerEntry(raw: any): LedgerEntry | null {
  if (!raw || typeof raw !== "object") return null;

  const date = normalizeDateStr(raw.date || raw.createdAt);
  const timestamp = normalizeTimestampNum(raw, date);
  const createdAt =
    typeof raw.createdAt === "string"
      ? raw.createdAt
      : new Date(timestamp).toISOString();

  // Case 1: Canonical `ledger_entries` document
  if (
    raw.ledgerType &&
    UNIVERSAL_CATEGORIES.has(String(raw.ledgerType).toUpperCase() as UniversalLedgerCategory)
  ) {
    const ledgerType = String(raw.ledgerType).toUpperCase() as UniversalLedgerCategory;
    const debit = roundCurrency(Number(raw.debit || 0));
    const credit = roundCurrency(Number(raw.credit || 0));
    const entryType = (raw.entryType || mapLegacyEntryType(raw.type, ledgerType)) as LedgerEntryType;
    const approvalStatus: ApprovalStatus =
      raw.approvalStatus ||
      (raw.approved === false || raw.status === "pending_approval"
        ? "Submitted"
        : raw.status === "rejected"
        ? "Cancelled"
        : "Posted");

    return {
      id: String(raw.id || raw.entryKey || `le_${timestamp}`),
      companyId: String(raw.companyId || getDefaultCompanyId()),
      entryKey: raw.entryKey,
      ledgerType,
      partyId: String(raw.partyId || raw.entityId || raw.accountId || "general"),
      partyName: raw.partyName || raw.entityName || undefined,
      entryType,
      debit,
      credit,
      netEffect:
        typeof raw.netEffect === "number"
          ? roundCurrency(raw.netEffect)
          : roundCurrency(debit - credit),
      runningBalance: raw.runningBalance,
      supplierId: raw.supplierId,
      supplierName: raw.supplierName,
      accountId: raw.accountId,
      paymentMethod: raw.paymentMethod || raw.method,
      claimType: raw.claimType,
      claimId: raw.claimId,
      expenseCategory: raw.expenseCategory || raw.category,
      expenseSource: raw.expenseSource,
      referenceType: String(raw.referenceType || "legacy"),
      referenceId: String(raw.referenceId || raw.refId || raw.ref || raw.id || ""),
      reversalOfEntryId: raw.reversalOfEntryId,
      isReversed: Boolean(raw.isReversed),
      approvalStatus,
      date,
      timestamp,
      description: String(raw.description || ""),
      createdBy: String(raw.createdBy || "system"),
      createdAt,
      approvedBy: raw.approvedBy,
      approvedAt: raw.approvedAt,
    };
  }

  // Case 2: Legacy `transactions` collection document
  const legacyPartyType = (String(raw.partyType || "CUSTOMER").toUpperCase() as PartyType);
  const ledgerType = mapLegacyPartyTypeToCategory(legacyPartyType);
  const amount = Math.abs(roundCurrency(Number(raw.amount ?? raw.debit ?? raw.credit ?? 0)));
  const legacyType = normalizeLedgerType(raw.type || raw.entryType);

  let debit = roundCurrency(Number(raw.debit || 0));
  let credit = roundCurrency(Number(raw.credit || 0));

  if (debit === 0 && credit === 0 && amount > 0) {
    const effectPartyType: PartyType =
      legacyPartyType === "SUB_DB" ||
      legacyPartyType === "SUPPLIER" ||
      legacyPartyType === "STAFF" ||
      legacyPartyType === "CASH_ACCOUNT"
        ? legacyPartyType
        : "CUSTOMER";
    const rule = EFFECTS[effectPartyType];

    if (effectPartyType === "SUPPLIER") {
      // SUPPLIER payable: positive credit (PURCHASE/CREDIT/CLAIM_RECEIVED), negative debit (PAYMENT/RETURN/CLAIMS)
      if (rule.pos.includes(legacyType)) {
        credit = amount;
      } else if (rule.neg.includes(legacyType)) {
        debit = amount;
      }
    } else if (effectPartyType === "CASH_ACCOUNT") {
      // CASH_ACCOUNT: cash inflow is Debit, cash outflow is Credit
      if (rule.pos.includes(legacyType)) {
        debit = amount;
      } else if (rule.neg.includes(legacyType)) {
        credit = amount;
      }
    } else {
      // CUSTOMER / SUB_DB / STAFF: receivables/shortages are Debit, collections/returns are Credit
      if (rule.pos.includes(legacyType)) {
        debit = amount;
      } else if (rule.neg.includes(legacyType)) {
        credit = amount;
      }
    }
  }

  const approvalStatus: ApprovalStatus =
    raw.approvalStatus ||
    (raw.approved === false || raw.status === "pending_approval"
      ? "Submitted"
      : raw.status === "rejected"
      ? "Cancelled"
      : "Posted");

  return {
    id: String(raw.id || `legacy_${timestamp}`),
    companyId: String(raw.companyId || getDefaultCompanyId()),
    entryKey: raw.entryKey,
    ledgerType,
    partyId: String(raw.partyId || raw.entityId || raw.accountId || "general"),
    partyName: raw.partyName || raw.entityName || undefined,
    entryType: mapLegacyEntryType(raw.entryType || raw.type, ledgerType),
    debit,
    credit,
    netEffect: roundCurrency(debit - credit),
    supplierId: raw.supplierId,
    supplierName: raw.supplierName,
    accountId: raw.accountId,
    paymentMethod: raw.paymentMethod || raw.method,
    claimType: raw.claimType,
    claimId: raw.claimId,
    expenseCategory: raw.expenseCategory || raw.category,
    expenseSource: raw.expenseSource,
    referenceType: String(raw.referenceType || "legacy"),
    referenceId: String(raw.referenceId || raw.refId || raw.ref || raw.id || ""),
    reversalOfEntryId: raw.reversalOfEntryId,
    isReversed: Boolean(raw.isReversed),
    approvalStatus,
    date,
    timestamp,
    description: String(raw.description || ""),
    createdBy: String(raw.createdBy || "system"),
    createdAt,
    approvedBy: raw.approvedBy,
    approvedAt: raw.approvedAt || raw.approvalDate,
  };
}

export interface LedgerIndex {
  all: LedgerEntry[];
  byCategory: Map<UniversalLedgerCategory, LedgerEntry[]>;
  byParty: Map<string, LedgerEntry[]>;
  byReference: Map<string, LedgerEntry[]>;
}

export function buildLedgerIndex(rawEntries: any[] = []): LedgerIndex {
  const byCategory = new Map<UniversalLedgerCategory, LedgerEntry[]>();
  const byParty = new Map<string, LedgerEntry[]>();
  const byReference = new Map<string, LedgerEntry[]>();
  const all: LedgerEntry[] = [];

  (rawEntries || []).forEach((raw) => {
    const entry = normalizeLedgerEntry(raw);
    if (!entry) return;
    all.push(entry);

    const catList = byCategory.get(entry.ledgerType) || [];
    catList.push(entry);
    byCategory.set(entry.ledgerType, catList);

    const partyList = byParty.get(entry.partyId) || [];
    partyList.push(entry);
    byParty.set(entry.partyId, partyList);

    if (entry.referenceId) {
      const refList = byReference.get(entry.referenceId) || [];
      refList.push(entry);
      byReference.set(entry.referenceId, refList);
    }
  });

  return { all, byCategory, byParty, byReference };
}

export async function postLedgerEntries(
  entries: NewLedgerEntryInput[],
  options: { companyId?: string; isDemoMode?: boolean } = {}
): Promise<LedgerEntry[]> {
  if (!Array.isArray(entries) || entries.length === 0) return [];

  const companyId = options.companyId || getDefaultCompanyId();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const normalized: LedgerEntry[] = entries.map((e, idx) => {
    const date = normalizeDateStr(e.date);
    const ts = typeof e.timestamp === "number" ? e.timestamp : now + idx;
    const debit = roundCurrency(Number(e.debit || 0));
    const credit = roundCurrency(Number(e.credit || 0));
    const id = sanitizeId(
      e.id ||
        (e.entryKey ? `le_${e.entryKey}` : `le_${ts}_${idx}_${Math.random().toString(36).slice(2, 7)}`)
    );

    const record: LedgerEntry = {
      ...e,
      id,
      companyId: e.companyId || companyId,
      debit,
      credit,
      netEffect:
        typeof e.netEffect === "number"
          ? roundCurrency(e.netEffect)
          : roundCurrency(debit - credit),
      date,
      timestamp: ts,
      createdAt: e.createdAt || nowIso,
      approvalStatus: e.approvalStatus || "Posted",
    };
    return record;
  });

  const useDemo = options.isDemoMode ?? isDemoModeActive();
  if (useDemo) {
    try {
      const key = "demo_coll_ledger_entries";
      const existingRaw = typeof window !== "undefined" ? localStorage.getItem(key) : null;
      const existing: any[] = existingRaw ? JSON.parse(existingRaw) : [];
      const map = new Map<string, any>();
      existing.forEach((item) => {
        if (item?.id) map.set(item.id, item);
      });
      normalized.forEach((item) => {
        map.set(item.id, item);
      });
      if (typeof window !== "undefined") {
        localStorage.setItem(key, JSON.stringify(Array.from(map.values())));
        window.dispatchEvent(
          new CustomEvent("local-db-change", { detail: { collectionName: "ledger_entries" } })
        );
      }
      return normalized;
    } catch (err) {
      console.error("Demo ledger posting error:", err);
      throw err;
    }
  }

  if (!db) {
    throw new Error("Firestore is not initialized");
  }

  const chunkSize = 400;
  for (let i = 0; i < normalized.length; i += chunkSize) {
    const chunk = normalized.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((entry) => {
      const cleanObj: Record<string, any> = {};
      Object.entries(entry).forEach(([k, v]) => {
        if (v !== undefined) cleanObj[k] = v;
      });
      batch.set(doc(db, "ledger_entries", entry.id), cleanObj, { merge: true });
    });
    await batch.commit();
  }

  return normalized;
}

export async function reverseLedgerEntriesByReference(
  referenceId: string,
  reason: string,
  actorEmail: string,
  existingEntries: any[] = [],
  options: { companyId?: string; isDemoMode?: boolean } = {}
): Promise<LedgerEntry[]> {
  if (!referenceId) return [];

  const normalizedExisting = (existingEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e));

  const alreadyReversedIds = new Set<string>();
  normalizedExisting.forEach((e) => {
    if (e.entryType === "REVERSAL" && e.reversalOfEntryId && isPostedLedgerEntry(e)) {
      alreadyReversedIds.add(e.reversalOfEntryId);
    }
  });

  const targets = normalizedExisting.filter(
    (e) =>
      e.referenceId === referenceId &&
      isPostedLedgerEntry(e) &&
      e.entryType !== "REVERSAL" &&
      !e.isReversed &&
      !alreadyReversedIds.has(e.id)
  );

  if (targets.length === 0) return [];

  const today = new Date().toISOString().split("T")[0];
  const baseTs = Date.now();
  const companyId = options.companyId || targets[0]?.companyId || getDefaultCompanyId();

  const contraEntries: NewLedgerEntryInput[] = targets.map((orig, idx) => ({
    id: `rev_${sanitizeId(orig.id)}`,
    entryKey: `rev:${orig.id}`,
    companyId: orig.companyId || companyId,
    ledgerType: orig.ledgerType,
    partyId: orig.partyId,
    partyName: orig.partyName,
    entryType: "REVERSAL",
    debit: orig.credit,
    credit: orig.debit,
    supplierId: orig.supplierId,
    supplierName: orig.supplierName,
    accountId: orig.accountId,
    paymentMethod: orig.paymentMethod,
    claimType: orig.claimType,
    claimId: orig.claimId,
    expenseCategory: orig.expenseCategory,
    expenseSource: orig.expenseSource,
    referenceType: "reversal",
    referenceId,
    reversalOfEntryId: orig.id,
    approvalStatus: "Posted",
    date: today,
    timestamp: baseTs + idx,
    description: `রিভার্সাল (${reason || "Reversal"}): ${orig.description || orig.referenceId}`,
    createdBy: actorEmail || "Admin",
    approvedBy: actorEmail || "Admin",
    approvedAt: new Date(baseTs).toISOString(),
  }));

  return postLedgerEntries(contraEntries, {
    companyId,
    isDemoMode: options.isDemoMode,
  });
}

export function mergeCanonicalAndLegacyLedger(
  ledgerEntries: any[] = [],
  legacyTransactions: any[] = []
): LedgerEntry[] {
  const canonical: LedgerEntry[] = [];
  const coveredKeys = new Set<string>();
  const coveredSettlementRefs = new Set<string>();

  (ledgerEntries || []).forEach((raw) => {
    const entry = normalizeLedgerEntry(raw);
    if (!entry) return;
    canonical.push(entry);
    if (entry.referenceId) {
      coveredKeys.add(`${entry.referenceId}::${entry.ledgerType}::${entry.partyId}`);
      if (entry.referenceType === "settlement") {
        coveredSettlementRefs.add(`${entry.referenceId}::${entry.ledgerType}`);
      }
    }
  });

  (legacyTransactions || []).forEach((raw) => {
    const entry = normalizeLedgerEntry(raw);
    if (!entry) return;
    const refId = entry.referenceId;
    if (refId) {
      if (coveredKeys.has(`${refId}::${entry.ledgerType}::${entry.partyId}`)) return;
      if (coveredSettlementRefs.has(`${refId}::${entry.ledgerType}`)) return;
    }
    canonical.push(entry);
  });

  return canonical;
}

// ============================================================================
// READ-ONLY UNIVERSAL LEDGER GENERATORS
// ============================================================================

export interface PartyLedgerSummary {
  partyId: string;
  partyName: string;
  debit: number;
  credit: number;
  balance: number;
  entries: LedgerEntry[];
}

export interface CustomerSupplierBreakdownItem {
  supplierId: string;
  supplierName: string;
  debit: number;
  credit: number;
  due: number;
  balance: number;
}

export interface CustomerLedgerRecord extends PartyLedgerSummary {
  supplierBreakdown: CustomerSupplierBreakdownItem[];
}

export interface CustomerLedgerResult {
  byCustomer: Record<string, CustomerLedgerRecord>;
  totalDue: number;
  totalSales: number;
  totalCollections: number;
  supplierBreakdown: CustomerSupplierBreakdownItem[];
  entries: LedgerEntry[];
}

function buildEmptySupplierBreakdown(
  suppliers: any[] = []
): Record<string, CustomerSupplierBreakdownItem> {
  const map: Record<string, CustomerSupplierBreakdownItem> = {};
  (suppliers || []).forEach((s: any) => {
    if (!s?.id) return;
    map[s.id] = {
      supplierId: s.id,
      supplierName: s.company || s.name || s.id,
      debit: 0,
      credit: 0,
      due: 0,
      balance: 0,
    };
  });
  map["all"] = {
    supplierId: "all",
    supplierName: "সাধারণ / কোম্পানি বকেয়া",
    debit: 0,
    credit: 0,
    due: 0,
    balance: 0,
  };
  return map;
}

export function generateCustomerLedger(
  rawEntries: any[] = [],
  options: {
    partyId?: string;
    suppliers?: any[];
    startDate?: string;
    endDate?: string;
  } = {}
): CustomerLedgerResult {
  const { partyId, suppliers = [], startDate, endDate } = options;
  const knownSupplierIds = new Set((suppliers || []).map((s: any) => s?.id).filter(Boolean));

  const filtered = (rawEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter((e) => {
      if (e.ledgerType !== "CUSTOMER") return false;
      if (!isPostedLedgerEntry(e)) return false;
      if (partyId && e.partyId !== partyId) return false;
      if (startDate && e.date < startDate) return false;
      if (endDate && e.date > endDate) return false;
      return true;
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  const byCustomer: Record<string, CustomerLedgerRecord> = {};
  const supAccByCustomer: Record<string, Record<string, CustomerSupplierBreakdownItem>> = {};
  const overallSupAcc = buildEmptySupplierBreakdown(suppliers);

  let totalSales = 0;
  let totalCollections = 0;

  filtered.forEach((e) => {
    if (!byCustomer[e.partyId]) {
      byCustomer[e.partyId] = {
        partyId: e.partyId,
        partyName: e.partyName || "Customer",
        debit: 0,
        credit: 0,
        balance: 0,
        entries: [],
        supplierBreakdown: [],
      };
      supAccByCustomer[e.partyId] = buildEmptySupplierBreakdown(suppliers);
    }

    const rec = byCustomer[e.partyId];
    if ((!rec.partyName || rec.partyName === "Customer") && e.partyName) {
      rec.partyName = e.partyName;
    }

    rec.debit = roundCurrency(rec.debit + e.debit);
    rec.credit = roundCurrency(rec.credit + e.credit);
    rec.balance = roundCurrency(rec.debit - rec.credit);
    rec.entries.push({ ...e, runningBalance: rec.balance });

    totalSales = roundCurrency(totalSales + e.debit);
    totalCollections = roundCurrency(totalCollections + e.credit);

    const supKey =
      e.supplierId &&
      e.supplierId !== "general" &&
      e.supplierId !== "all" &&
      (knownSupplierIds.size === 0 || knownSupplierIds.has(e.supplierId))
        ? e.supplierId
        : "all";

    const custSupMap = supAccByCustomer[e.partyId];
    if (!custSupMap[supKey]) {
      custSupMap[supKey] = {
        supplierId: supKey,
        supplierName: e.supplierName || supKey,
        debit: 0,
        credit: 0,
        due: 0,
        balance: 0,
      };
    }
    custSupMap[supKey].debit = roundCurrency(custSupMap[supKey].debit + e.debit);
    custSupMap[supKey].credit = roundCurrency(custSupMap[supKey].credit + e.credit);
    custSupMap[supKey].balance = roundCurrency(
      custSupMap[supKey].debit - custSupMap[supKey].credit
    );
    custSupMap[supKey].due = custSupMap[supKey].balance;

    if (!overallSupAcc[supKey]) {
      overallSupAcc[supKey] = {
        supplierId: supKey,
        supplierName: e.supplierName || supKey,
        debit: 0,
        credit: 0,
        due: 0,
        balance: 0,
      };
    }
    overallSupAcc[supKey].debit = roundCurrency(overallSupAcc[supKey].debit + e.debit);
    overallSupAcc[supKey].credit = roundCurrency(overallSupAcc[supKey].credit + e.credit);
    overallSupAcc[supKey].balance = roundCurrency(
      overallSupAcc[supKey].debit - overallSupAcc[supKey].credit
    );
    overallSupAcc[supKey].due = overallSupAcc[supKey].balance;
  });

  Object.keys(byCustomer).forEach((id) => {
    byCustomer[id].supplierBreakdown = Object.values(supAccByCustomer[id]);
  });

  const totalDue = roundCurrency(
    Object.values(byCustomer).reduce((sum, rec) => sum + rec.balance, 0)
  );

  const supplierBreakdown =
    partyId && byCustomer[partyId]
      ? byCustomer[partyId].supplierBreakdown
      : Object.values(overallSupAcc);

  return {
    byCustomer,
    totalDue,
    totalSales,
    totalCollections,
    supplierBreakdown,
    entries: filtered,
  };
}

export interface SupplierLedgerResult {
  bySupplier: Record<string, PartyLedgerSummary>;
  totalPayable: number;
  totalPurchases: number;
  totalPayments: number;
  entries: LedgerEntry[];
}

export function generateSupplierLedger(
  rawEntries: any[] = [],
  options: { partyId?: string; startDate?: string; endDate?: string } = {}
): SupplierLedgerResult {
  const { partyId, startDate, endDate } = options;

  const filtered = (rawEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter((e) => {
      if (e.ledgerType !== "SUPPLIER") return false;
      if (!isPostedLedgerEntry(e)) return false;
      if (partyId && e.partyId !== partyId) return false;
      if (startDate && e.date < startDate) return false;
      if (endDate && e.date > endDate) return false;
      return true;
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  const bySupplier: Record<string, PartyLedgerSummary> = {};
  let totalPurchases = 0;
  let totalPayments = 0;

  filtered.forEach((e) => {
    if (!bySupplier[e.partyId]) {
      bySupplier[e.partyId] = {
        partyId: e.partyId,
        partyName: e.partyName || "Supplier",
        debit: 0,
        credit: 0,
        balance: 0,
        entries: [],
      };
    }

    const rec = bySupplier[e.partyId];
    if ((!rec.partyName || rec.partyName === "Supplier") && e.partyName) {
      rec.partyName = e.partyName;
    }

    // Supplier payable balance = credit (purchases/accruals) - debit (payments/returns/credits)
    rec.debit = roundCurrency(rec.debit + e.debit);
    rec.credit = roundCurrency(rec.credit + e.credit);
    rec.balance = roundCurrency(rec.credit - rec.debit);
    rec.entries.push({ ...e, runningBalance: rec.balance });

    totalPurchases = roundCurrency(totalPurchases + e.credit);
    totalPayments = roundCurrency(totalPayments + e.debit);
  });

  const totalPayable = roundCurrency(
    Object.values(bySupplier).reduce((sum, rec) => sum + rec.balance, 0)
  );

  return {
    bySupplier,
    totalPayable,
    totalPurchases,
    totalPayments,
    entries: filtered,
  };
}

export interface DsrLedgerResult {
  byDsr: Record<string, PartyLedgerSummary>;
  netBalance: number;
  totalDue: number;
  totalAdvance: number;
  entries: LedgerEntry[];
}

export function generateDsrLedger(
  rawEntries: any[] = [],
  options: { partyId?: string; startDate?: string; endDate?: string } = {}
): DsrLedgerResult {
  const { partyId, startDate, endDate } = options;

  const filtered = (rawEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter((e) => {
      if (e.ledgerType !== "DSR") return false;
      if (!isPostedLedgerEntry(e)) return false;
      if (partyId && e.partyId !== partyId) return false;
      if (startDate && e.date < startDate) return false;
      if (endDate && e.date > endDate) return false;
      return true;
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  const byDsr: Record<string, PartyLedgerSummary> = {};

  filtered.forEach((e) => {
    if (!byDsr[e.partyId]) {
      byDsr[e.partyId] = {
        partyId: e.partyId,
        partyName: e.partyName || "DSR / Staff",
        debit: 0,
        credit: 0,
        balance: 0,
        entries: [],
      };
    }

    const rec = byDsr[e.partyId];
    if ((!rec.partyName || rec.partyName === "DSR / Staff") && e.partyName) {
      rec.partyName = e.partyName;
    }

    // DSR balance > 0 = collector holds cash / owes short; < 0 = company owes DSR advance
    rec.debit = roundCurrency(rec.debit + e.debit);
    rec.credit = roundCurrency(rec.credit + e.credit);
    rec.balance = roundCurrency(rec.debit - rec.credit);
    rec.entries.push({ ...e, runningBalance: rec.balance });
  });

  let netBalance = 0;
  let totalDue = 0;
  let totalAdvance = 0;

  Object.values(byDsr).forEach((rec) => {
    netBalance = roundCurrency(netBalance + rec.balance);
    if (rec.balance > 0) totalDue = roundCurrency(totalDue + rec.balance);
    else if (rec.balance < 0) totalAdvance = roundCurrency(totalAdvance + Math.abs(rec.balance));
  });

  return {
    byDsr,
    netBalance,
    totalDue,
    totalAdvance,
    entries: filtered,
  };
}

export interface CashLedgerResult {
  entries: LedgerEntry[];
  totalInflow: number;
  totalOutflow: number;
  netBalance: number;
}

export function generateCashLedger(
  rawEntries: any[] = [],
  options: { accountId?: string; startDate?: string; endDate?: string } = {}
): CashLedgerResult {
  const { accountId, startDate, endDate } = options;

  const entries = (rawEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter((e) => {
      if (e.ledgerType !== "CASH") return false;
      if (!isPostedLedgerEntry(e)) return false;
      if (accountId && (e.accountId || e.partyId) !== accountId) return false;
      if (startDate && e.date < startDate) return false;
      if (endDate && e.date > endDate) return false;
      return true;
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  let totalInflow = 0;
  let totalOutflow = 0;

  entries.forEach((e) => {
    totalInflow = roundCurrency(totalInflow + e.debit);
    totalOutflow = roundCurrency(totalOutflow + e.credit);
  });

  return {
    entries,
    totalInflow,
    totalOutflow,
    netBalance: roundCurrency(totalInflow - totalOutflow),
  };
}

export interface ManagerLedgerResult {
  entries: LedgerEntry[];
  totalIn: number;
  totalOut: number;
  netCashHolding: number;
}

export function generateManagerLedger(
  rawEntries: any[] = [],
  options: { partyId?: string; startDate?: string; endDate?: string } = {}
): ManagerLedgerResult {
  const { partyId, startDate, endDate } = options;

  const entries = (rawEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter((e) => {
      if (e.ledgerType !== "MANAGER") return false;
      if (!isPostedLedgerEntry(e)) return false;
      if (partyId && e.partyId !== partyId) return false;
      if (startDate && e.date < startDate) return false;
      if (endDate && e.date > endDate) return false;
      return true;
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  let totalIn = 0;
  let totalOut = 0;

  entries.forEach((e) => {
    totalIn = roundCurrency(totalIn + e.debit);
    totalOut = roundCurrency(totalOut + e.credit);
  });

  return {
    entries,
    totalIn,
    totalOut,
    netCashHolding: roundCurrency(totalIn - totalOut),
  };
}

export interface ClaimLedgerResult {
  entries: LedgerEntry[];
  totalClaimed: number;
  totalRecovered: number;
  totalShortageLoss: number;
  totalClaimsReceivable: number;
}

export function generateClaimLedger(
  rawEntries: any[] = [],
  options: { supplierId?: string; startDate?: string; endDate?: string } = {}
): ClaimLedgerResult {
  const { supplierId, startDate, endDate } = options;

  const allClaimEntries = (rawEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter((e) => e.ledgerType === "CLAIM" && isPostedLedgerEntry(e))
    .sort((a, b) => a.timestamp - b.timestamp);

  const allById = new Map(allClaimEntries.map((e) => [e.id, e]));

  const entries = allClaimEntries.filter((e) => {
    if (supplierId && (e.supplierId || e.partyId) !== supplierId) return false;
    if (startDate && e.date < startDate) return false;
    if (endDate && e.date > endDate) return false;
    return true;
  });

  let totalClaimed = 0;
  let totalRecovered = 0;
  let totalShortageLoss = 0;

  entries.forEach((e) => {
    if (e.entryType === "CLAIM_ACCRUAL") {
      totalClaimed = roundCurrency(totalClaimed + e.debit);
    } else if (e.entryType === "CLAIM_SETTLEMENT") {
      totalRecovered = roundCurrency(totalRecovered + e.credit);
    } else if (e.entryType === "CLAIM_SHORTAGE") {
      totalShortageLoss = roundCurrency(totalShortageLoss + e.credit);
    } else if (e.entryType === "REVERSAL") {
      const orig = e.reversalOfEntryId ? allById.get(e.reversalOfEntryId) : undefined;
      if (orig?.entryType === "CLAIM_ACCRUAL") {
        totalClaimed = roundCurrency(totalClaimed - e.credit);
      } else if (orig?.entryType === "CLAIM_SETTLEMENT") {
        totalRecovered = roundCurrency(totalRecovered - e.debit);
      } else if (orig?.entryType === "CLAIM_SHORTAGE") {
        totalShortageLoss = roundCurrency(totalShortageLoss - e.debit);
      } else {
        totalClaimed = roundCurrency(totalClaimed - e.credit);
        totalRecovered = roundCurrency(totalRecovered - e.debit);
      }
    } else {
      totalClaimed = roundCurrency(totalClaimed + e.debit);
      totalRecovered = roundCurrency(totalRecovered + e.credit);
    }
  });

  totalClaimed = roundCurrency(Math.max(0, totalClaimed));
  totalRecovered = roundCurrency(Math.max(0, totalRecovered));
  totalShortageLoss = roundCurrency(Math.max(0, totalShortageLoss));

  const totalClaimsReceivable = roundCurrency(
    Math.max(0, totalClaimed - totalRecovered - totalShortageLoss)
  );

  return {
    entries,
    totalClaimed,
    totalRecovered,
    totalShortageLoss,
    totalClaimsReceivable,
  };
}
