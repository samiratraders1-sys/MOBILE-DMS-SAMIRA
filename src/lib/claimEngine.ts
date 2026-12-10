import type {
  ApprovalStatus,
  ClaimSettlementEvent,
  ClaimSettlementMethod,
  ClaimSettlementStatus,
  ClaimType,
  LedgerEntry,
  SupplierClaimLineItem,
  SupplierClaimRecord,
} from "../types";
import {
  generateClaimLedger,
  isPostedLedgerEntry,
  NewLedgerEntryInput,
  normalizeLedgerEntry,
  postLedgerEntries,
  reverseLedgerEntriesByReference,
} from "./ledgerEngine";
import {
  applyInventoryMovements,
  InventoryMovementRequest,
  recordPurchaseStock,
  recordSupplierReturnStock,
} from "./inventoryEngine";

export const CANONICAL_CLAIM_TYPES: readonly ClaimType[] = [
  "Damage Claim",
  "Free Claim",
  "Discount Claim",
  "Trade Offer Claim",
  "Price Support Claim",
  "Transport Claim",
  "SubDB Claim",
] as const;

export interface ClaimTypeMeta {
  type: ClaimType;
  shortLabel: string;
  labelBn: string;
  labelEn: string;
  supportsProducts: boolean;
  badgeClass: string;
  description: string;
}

export const CLAIM_TYPE_META: Record<ClaimType, ClaimTypeMeta> = {
  "Damage Claim": {
    type: "Damage Claim",
    shortLabel: "Damage",
    labelBn: "ড্যামেজ ক্লেম",
    labelEn: "Damage Claim",
    supportsProducts: true,
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    description: "নষ্ট বা ড্যামেজ পণ্য সাপ্লায়ারের কাছে দাবি (Damage -> Claim স্টক)",
  },
  "Free Claim": {
    type: "Free Claim",
    shortLabel: "Free",
    labelBn: "ফ্রি প্রোডাক্ট ক্লেম",
    labelEn: "Free Claim",
    supportsProducts: true,
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    description: "প্রোমোশনাল ফ্রি পণ্যের বিপরীতে সাপ্লায়ার ক্লেম",
  },
  "Discount Claim": {
    type: "Discount Claim",
    shortLabel: "Discount",
    labelBn: "ডিসকাউন্ট ক্লেম",
    labelEn: "Discount Claim",
    supportsProducts: false,
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
    description: "মার্কেটে প্রদত্ত অনুমোদিত ক্যাশ/রুট ডিসকাউন্ট দাবি",
  },
  "Trade Offer Claim": {
    type: "Trade Offer Claim",
    shortLabel: "Trade",
    labelBn: "ট্রেড অফার ক্লেম",
    labelEn: "Trade Offer Claim",
    supportsProducts: true,
    badgeClass: "bg-violet-50 text-violet-700 border-violet-200",
    description: "স্ল্যাব বা কার্টুন টার্গেট ভিত্তিক ট্রেড অফার দাবি",
  },
  "Price Support Claim": {
    type: "Price Support Claim",
    shortLabel: "Price Support",
    labelBn: "প্রাইস সাপোর্ট ক্লেম",
    labelEn: "Price Support Claim",
    supportsProducts: true,
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    description: "দাম কমার কারণে স্টক বা বিক্রয়ে প্রাইস প্রোটেকশন দাবি",
  },
  "Transport Claim": {
    type: "Transport Claim",
    shortLabel: "Transport",
    labelBn: "ট্রান্সপোর্ট ক্লেম",
    labelEn: "Transport Claim",
    supportsProducts: false,
    badgeClass: "bg-cyan-50 text-cyan-800 border-cyan-200",
    description: "ট্রাক/ক্যারিয়ার ভাড়া বা ট্রানজিট চার্জ ক্লেম",
  },
  "SubDB Claim": {
    type: "SubDB Claim",
    shortLabel: "SubDB",
    labelBn: "সাব-ডিবি ক্লেম",
    labelEn: "SubDB Claim",
    supportsProducts: true,
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
    description: "সাব-ডিবি পয়েন্ট সংক্রান্ত ড্যামেজ, ফ্রি বা কমিশন ক্লেম",
  },
};

function roundCurrency(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function sanitizeId(raw: string): string {
  return String(raw || "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 80);
}

function isDemoModeActive(): boolean {
  return typeof window !== "undefined" && localStorage.getItem("demo_user_session") !== null;
}

export function normalizeClaimType(rawType?: string): ClaimType {
  const val = String(rawType || "").trim().toLowerCase();
  if (!val) return "Discount Claim";
  if (val.includes("damage")) return "Damage Claim";
  if (val.includes("free")) return "Free Claim";
  if (val.includes("trade")) return "Trade Offer Claim";
  if (val.includes("price")) return "Price Support Claim";
  if (val.includes("transport") || val.includes("freight")) return "Transport Claim";
  if (val.includes("subdb") || val.includes("sub-db") || val.includes("sub db")) return "SubDB Claim";
  if (val.includes("discount")) return "Discount Claim";
  return "Discount Claim";
}

export interface ClaimFinancialState {
  claimId: string;
  claimType: ClaimType;
  approvalStatus: ApprovalStatus;
  settlementStatus: ClaimSettlementStatus;
  uiStatus: "pending" | "approved" | "settled" | "rejected" | "reversed";
  claimedAmount: number;
  approvedAmount: number;
  recoveredAmount: number;
  shortageAmount: number;
  remainingReceivable: number;
  hasPostedAccrual: boolean;
}

/**
 * Resolves authoritative lifecycle & receivable state for any Claim record
 * from Universal `ledger_entries` (Single Source of Truth) with clean fallback
 * for unposted drafts or legacy pre-refactor claim records.
 */
export function getClaimFinancialState(
  claim: Partial<SupplierClaimRecord> & Record<string, any>,
  ledgerEntries: any[] = []
): ClaimFinancialState {
  const claimId = String(claim?.id || claim?.claimKey || "");
  const claimType = normalizeClaimType(claim?.type);
  const claimedAmount = roundCurrency(Number(claim?.amount || claim?.totalAmount || 0));

  const rawStatus = String(claim?.status || "pending").toLowerCase();
  const rawApproval = claim?.approvalStatus as ApprovalStatus | undefined;

  const isReversedFlag =
    rawApproval === "Reversed" || rawStatus === "reversed";
  const isCancelledFlag =
    rawApproval === "Cancelled" || rawStatus === "rejected" || rawStatus === "cancelled";

  // Find posted ledger entries linked to this claim
  const normalizedEntries = (ledgerEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter(
      (e) =>
        e.ledgerType === "CLAIM" &&
        isPostedLedgerEntry(e) &&
        (e.claimId === claimId ||
          e.referenceId === claimId ||
          e.id === `le_settle_${claimId}` ||
          e.id === `le_claim_acc_${claimId}` ||
          e.id === `le_claim_settle_${claimId}` ||
          e.id === `le_claim_${claimId}`)
    );

  let ledgerAccrual = 0;
  let ledgerRecovered = 0;
  let ledgerShortage = 0;

  if (normalizedEntries.length > 0) {
    const byId = new Map(normalizedEntries.map((e) => [e.id, e]));
    normalizedEntries.forEach((e) => {
      if (e.entryType === "CLAIM_ACCRUAL") {
        ledgerAccrual = roundCurrency(ledgerAccrual + e.debit);
      } else if (e.entryType === "CLAIM_SETTLEMENT") {
        ledgerRecovered = roundCurrency(ledgerRecovered + e.credit);
      } else if (e.entryType === "CLAIM_SHORTAGE") {
        ledgerShortage = roundCurrency(ledgerShortage + e.credit);
      } else if (e.entryType === "REVERSAL") {
        const orig = e.reversalOfEntryId ? byId.get(e.reversalOfEntryId) : undefined;
        if (orig?.entryType === "CLAIM_ACCRUAL") {
          ledgerAccrual = roundCurrency(Math.max(0, ledgerAccrual - e.credit));
        } else if (orig?.entryType === "CLAIM_SETTLEMENT") {
          ledgerRecovered = roundCurrency(Math.max(0, ledgerRecovered - e.debit));
        } else if (orig?.entryType === "CLAIM_SHORTAGE") {
          ledgerShortage = roundCurrency(Math.max(0, ledgerShortage - e.debit));
        }
      }
    });
  }

  const hasPostedAccrual =
    ledgerAccrual > 0 || Boolean(claim?.ledgerAccrualPosted) || Boolean(claim?.settlementManaged);

  if (isReversedFlag) {
    return {
      claimId,
      claimType,
      approvalStatus: "Reversed",
      settlementStatus: "unsettled",
      uiStatus: "reversed",
      claimedAmount,
      approvedAmount: 0,
      recoveredAmount: 0,
      shortageAmount: 0,
      remainingReceivable: 0,
      hasPostedAccrual: false,
    };
  }

  if (isCancelledFlag) {
    return {
      claimId,
      claimType,
      approvalStatus: "Cancelled",
      settlementStatus: "unsettled",
      uiStatus: "rejected",
      claimedAmount,
      approvedAmount: 0,
      recoveredAmount: 0,
      shortageAmount: 0,
      remainingReceivable: 0,
      hasPostedAccrual: false,
    };
  }

  const isLegacyUnsettledPending =
    rawStatus === "pending" && !claim?.settlementManaged && !hasPostedAccrual;

  if (
    rawApproval === "Draft" ||
    rawApproval === "Submitted" ||
    rawApproval === "Verified" ||
    isLegacyUnsettledPending
  ) {
    return {
      claimId,
      claimType,
      approvalStatus: rawApproval || "Submitted",
      settlementStatus: "unsettled",
      uiStatus: "pending",
      claimedAmount,
      approvedAmount: 0,
      recoveredAmount: 0,
      shortageAmount: 0,
      remainingReceivable: 0,
      hasPostedAccrual: false,
    };
  }

  // Approved / Posted / Settled Claim Receivable
  const approvedAmount = roundCurrency(
    ledgerAccrual > 0 ? ledgerAccrual : Number(claim?.approvedAmount ?? claimedAmount)
  );

  let recoveredAmount = roundCurrency(
    normalizedEntries.length > 0
      ? ledgerRecovered
      : Number(claim?.recoveredAmount ?? 0)
  );
  const shortageAmount = roundCurrency(
    normalizedEntries.length > 0
      ? ledgerShortage
      : Number(claim?.shortageAmount ?? 0)
  );

  // Legacy pre-refactor manual claims that were marked `approved` without `claimEngineManaged`
  // or `settlementManaged` were 100% auto-settled against supplier payable on click.
  if (
    normalizedEntries.length === 0 &&
    !claim?.claimEngineManaged &&
    !claim?.settlementManaged &&
    rawStatus === "approved" &&
    claim?.recoveredAmount === undefined &&
    claim?.shortageAmount === undefined
  ) {
    recoveredAmount = approvedAmount;
  }

  const remainingReceivable = roundCurrency(
    Math.max(0, approvedAmount - recoveredAmount - shortageAmount)
  );

  let settlementStatus: ClaimSettlementStatus = "unsettled";
  if (remainingReceivable <= 0.01 && approvedAmount > 0) {
    settlementStatus = shortageAmount > 0 && recoveredAmount === 0 ? "short_closed" : "settled";
  } else if (recoveredAmount > 0 || shortageAmount > 0) {
    settlementStatus = "partial";
  }

  const uiStatus: ClaimFinancialState["uiStatus"] =
    settlementStatus === "settled" || settlementStatus === "short_closed" ? "settled" : "approved";

  return {
    claimId,
    claimType,
    approvalStatus: rawApproval === "Approved" ? "Approved" : "Posted",
    settlementStatus,
    uiStatus,
    claimedAmount,
    approvedAmount,
    recoveredAmount,
    shortageAmount,
    remainingReceivable,
    hasPostedAccrual,
  };
}

export interface ClaimValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateClaimInput(input: {
  supplierId?: string;
  type?: string;
  date?: string;
  amount?: number;
  productsList?: Array<{ productId: string; quantity: number; price: number }>;
}): ClaimValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input.supplierId || !String(input.supplierId).trim()) {
    errors.push("সাপ্লায়ার নির্বাচন করা আবশ্যক।");
  }
  if (!input.date || !String(input.date).trim()) {
    errors.push("ক্লেমের তারিখ প্রদান করা আবশ্যক।");
  }
  const amt = Number(input.amount || 0);
  if (!Number.isFinite(amt) || amt <= 0) {
    errors.push("ক্লেমের আর্থিক মূল্য ০ এর বেশি হতে হবে।");
  }
  if (Array.isArray(input.productsList)) {
    input.productsList.forEach((p, idx) => {
      if (!p.productId) errors.push(`পণ্য তালিকা #${idx + 1}: পণ্যের আইডি অনুপস্থিত।`);
      if (Number(p.quantity) <= 0) errors.push(`পণ্য তালিকা #${idx + 1}: পরিমাণ ০ এর বেশি হতে হবে।`);
      if (Number(p.price) < 0) errors.push(`পণ্য তালিকা #${idx + 1}: মূল্য নেগেটিভ হতে পারবে না।`);
    });
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function validateClaimSettlementInput(params: {
  state: ClaimFinancialState;
  method: ClaimSettlementMethod;
  recoveredAmount: number;
  shortageAmount: number;
  replacementItems?: SupplierClaimLineItem[];
}): ClaimValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { state, method, recoveredAmount, shortageAmount, replacementItems = [] } = params;

  if (state.uiStatus === "pending") {
    errors.push("অনুমোদনের আগে (Approval Gate) ক্লেম নিষ্পত্তি করা যাবে না। প্রথমে ক্লেম অনুমোদন করুন।");
  }
  if (state.uiStatus === "rejected" || state.uiStatus === "reversed") {
    errors.push("বাতিল বা রিভার্সকৃত ক্লেম নিষ্পত্তি করা যাবে না।");
  }
  if (state.remainingReceivable <= 0.01) {
    errors.push("এই ক্লেমের বিপরীতে আর কোনো প্রাপ্য (Receivable) অবশিষ্ট নেই।");
  }

  const rec = roundCurrency(Number(recoveredAmount || 0));
  const shrt = roundCurrency(Number(shortageAmount || 0));

  if (!Number.isFinite(rec) || rec < 0) {
    errors.push("রিকভারি/আদায়ের পরিমাণ নেগেটিভ হতে পারবে না।");
  }
  if (!Number.isFinite(shrt) || shrt < 0) {
    errors.push("ক্লেম শর্টেজ (Loss) পরিমাণ নেগেটিভ হতে পারবে না।");
  }
  if (rec + shrt <= 0) {
    errors.push("রিকভারি অথবা ক্লেম শর্টেজের পরিমাণ ০ এর বেশি হতে হবে।");
  }
  if (rec + shrt > state.remainingReceivable + 0.01) {
    errors.push(
      `মোট নিষ্পত্তি (${rec + shrt} ৳) অবশিষ্ট প্রাপ্যের (${state.remainingReceivable} ৳) চেয়ে বেশি হতে পারবে না!`
    );
  }
  if (method === "SHORTAGE_ONLY" && rec > 0) {
    errors.push("শর্টেজ রাইট-অফ মোডে রিকভারি পরিমাণ ০ হতে হবে।");
  }
  if (method === "REPLACEMENT_STOCK" && rec > 0 && replacementItems.length === 0) {
    warnings.push("রিপ্লেসমেন্ট পণ্যের তালিকা উল্লেখ না থাকায় সরাসরি স্টক অ্যাড করা হবে না।");
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * STAGE 1: Submit Claim (Draft / Submitted)
 * Blueprint Rule: No ledger or inventory posting before Approval.
 */
export async function submitClaim(params: {
  date: string;
  supplierId: string;
  supplierName: string;
  subDbId?: string;
  subDbName?: string;
  type: ClaimType | string;
  amount: number;
  description: string;
  productsList?: SupplierClaimLineItem[];
  moveFromDamagePool?: boolean;
  asDraft?: boolean;
  createdBy: string;
  addClaim: (claim: any) => Promise<any>;
}): Promise<string> {
  const canonicalType = normalizeClaimType(params.type);
  const validation = validateClaimInput({
    supplierId: params.supplierId,
    type: canonicalType,
    date: params.date,
    amount: params.amount,
    productsList: params.productsList,
  });
  if (!validation.valid) {
    throw new Error(validation.errors[0]);
  }

  const companyId =
    (typeof window !== "undefined" && localStorage.getItem("companyId")) || "samira-traders";
  const nowIso = new Date().toISOString();
  const amt = roundCurrency(params.amount);

  const payload: Omit<SupplierClaimRecord, "id"> = {
    companyId,
    date: params.date,
    supplierId: params.supplierId,
    supplierName: params.supplierName,
    ...(params.subDbId ? { subDbId: params.subDbId, subDbName: params.subDbName } : {}),
    type: canonicalType,
    amount: amt,
    approvedAmount: 0,
    recoveredAmount: 0,
    shortageAmount: 0,
    description: params.description.trim() || `${canonicalType}`,
    productsList: params.productsList || [],
    moveFromDamagePool: Boolean(params.moveFromDamagePool),
    stockMovedToClaim: false,
    status: "pending",
    approvalStatus: params.asDraft ? "Draft" : "Submitted",
    settlementStatus: "unsettled",
    settlementHistory: [],
    claimEngineManaged: true,
    ledgerAccrualPosted: false,
    source: "manual",
    createdBy: params.createdBy || "Staff",
    createdAt: nowIso,
  };

  const createdId = await params.addClaim(payload);
  return String(createdId || "");
}

/**
 * STAGE 2: Verify Claim (Submitted -> Verified)
 * Blueprint Rule: Still NO ledger or inventory posting before Admin Approval.
 */
export async function verifyClaim(params: {
  claim: SupplierClaimRecord | any;
  actorEmail: string;
  updateClaim: (id: string, data: any) => Promise<void>;
}): Promise<void> {
  if (!params.claim?.id) throw new Error("Invalid claim record.");
  const curApproval = params.claim.approvalStatus || "Submitted";
  if (curApproval === "Approved" || curApproval === "Posted" || curApproval === "Cancelled" || curApproval === "Reversed") {
    throw new Error("এই ক্লেমটি যাচাইযোগ্য অবস্থায় নেই।");
  }

  await params.updateClaim(params.claim.id, {
    approvalStatus: "Verified" as ApprovalStatus,
    status: "pending",
    verifiedBy: params.actorEmail || "Manager",
    verifiedAt: new Date().toISOString(),
  });
}

/**
 * STAGE 3: Approve Claim Receivable (Verified/Submitted -> Approved -> Posted)
 * - Enforces Approval Gate: Claims are Receivable Assets (Debit CLAIM ledger).
 * - NEVER posts to Profit/Income and NEVER immediately marks Supplier Settled.
 * - For Damage Claim with `moveFromDamagePool`, moves physical stock Damage -> Claim.
 */
export async function approveClaim(params: {
  claim: SupplierClaimRecord | any;
  actorEmail: string;
  updateClaim: (id: string, data: any) => Promise<void>;
  existingLedgerEntries?: any[];
}): Promise<ClaimFinancialState> {
  const { claim, actorEmail, updateClaim, existingLedgerEntries = [] } = params;
  if (!claim?.id) throw new Error("Invalid claim record.");

  const state = getClaimFinancialState(claim, existingLedgerEntries);
  if (state.uiStatus === "rejected" || state.uiStatus === "reversed") {
    throw new Error("বাতিল বা রিভার্সকৃত ক্লেম অনুমোদন করা যাবে না।");
  }

  const nowIso = new Date().toISOString();
  const companyId =
    claim.companyId ||
    (typeof window !== "undefined" && localStorage.getItem("companyId")) ||
    "samira-traders";
  const canonicalType = normalizeClaimType(claim.type);
  const approvedAmt = roundCurrency(Number(claim.amount || 0));
  if (approvedAmt <= 0) {
    throw new Error("ক্লেমের পরিমাণ ০ এর বেশি হতে হবে।");
  }

  // 1. Optional physical stock pool transition: Damage -> Claim
  let stockMovedToClaim = Boolean(claim.stockMovedToClaim);
  if (
    canonicalType === "Damage Claim" &&
    claim.moveFromDamagePool &&
    !stockMovedToClaim &&
    Array.isArray(claim.productsList) &&
    claim.productsList.length > 0
  ) {
    await recordSupplierReturnStock(
      claim.productsList.map((p: any) => ({
        productId: p.productId,
        quantity: Number(p.quantity || 0),
        unitCost: Number(p.price || 0),
      })),
      claim.id,
      {
        stockType: "Claim",
        transitionMode: "TO_CLAIM",
        date: claim.date,
        reason: `Damage Claim Approved (Damage -> Claim): ${claim.description || claim.id}`,
        createdBy: actorEmail || "Admin",
        allowLegacyPoolFallback: true,
      }
    );
    stockMovedToClaim = true;
  }

  // 2. Post CLAIM_ACCRUAL to Universal Ledger ONLY if not already posted (e.g., via Settlement Engine)
  if (!state.hasPostedAccrual && !claim.settlementManaged) {
    const accrualEntry: NewLedgerEntryInput = {
      id: `le_claim_acc_${sanitizeId(claim.id)}`,
      entryKey: `claim:${claim.id}:accrual`,
      companyId,
      ledgerType: "CLAIM",
      partyId: claim.supplierId || claim.id,
      partyName: claim.supplierName || "Supplier",
      entryType: "CLAIM_ACCRUAL",
      debit: approvedAmt,
      credit: 0,
      supplierId: claim.supplierId,
      supplierName: claim.supplierName,
      claimType: canonicalType,
      claimId: claim.id,
      referenceType: "claim",
      referenceId: claim.id,
      approvalStatus: "Posted",
      date: claim.date || nowIso.split("T")[0],
      description: `অনুমোদিত ক্লেম প্রাপ্য (Claims Receivable): ${CLAIM_TYPE_META[canonicalType].labelBn} — ${claim.description || ""}`,
      createdBy: actorEmail || "Admin",
      approvedBy: actorEmail || "Admin",
      approvedAt: nowIso,
    };
    await postLedgerEntries([accrualEntry], {
      companyId,
      isDemoMode: isDemoModeActive(),
    });
  }

  // 3. Promote claim document to Approved/Posted (Receivable Open)
  await updateClaim(claim.id, {
    type: canonicalType,
    status: "approved",
    approvalStatus: "Posted" as ApprovalStatus,
    settlementStatus: state.settlementStatus || "unsettled",
    approvedAmount: approvedAmt,
    recoveredAmount: state.recoveredAmount,
    shortageAmount: state.shortageAmount,
    ledgerAccrualPosted: true,
    claimEngineManaged: true,
    stockMovedToClaim,
    approvedBy: claim.approvedBy || actorEmail || "Admin",
    approvedAt: claim.approvedAt || nowIso,
  });

  return getClaimFinancialState(
    {
      ...claim,
      type: canonicalType,
      status: "approved",
      approvalStatus: "Posted",
      approvedAmount: approvedAmt,
      ledgerAccrualPosted: true,
      claimEngineManaged: true,
    },
    existingLedgerEntries
  );
}

/**
 * STAGE 4: Settle Approved Claim Receivable (Full, Partial, or With Shortage)
 * Settlement Modes:
 * - SUPPLIER_CREDIT: Reduces Supplier Payable (Debit SUPPLIER / Credit CLAIM)
 * - CASH_REFUND: Increases Cash/Bank (Debit CASH / Credit CLAIM) — NOT Profit!
 * - REPLACEMENT_STOCK: Adds Purchase into Fresh Stock (+ clears Claim pool if applicable) & credits CLAIM
 * - SHORTAGE_ONLY: Recognizes Claim Shortage Loss (Credit CLAIM_SHORTAGE) — reduces Net Profit!
 */
export async function settleClaim(params: {
  claim: SupplierClaimRecord | any;
  method: ClaimSettlementMethod;
  recoveredAmount: number;
  shortageAmount: number;
  settlementDate: string;
  accountId?: string;
  paymentMethod?: string;
  note?: string;
  replacementItems?: SupplierClaimLineItem[];
  actorEmail: string;
  existingLedgerEntries?: any[];
  updateClaim: (id: string, data: any) => Promise<void>;
  addPayment?: (pay: any) => Promise<any>;
}): Promise<{
  nextState: ClaimFinancialState;
  postedLedgerCount: number;
}> {
  const {
    claim,
    method,
    recoveredAmount,
    shortageAmount,
    settlementDate,
    accountId = "cash",
    paymentMethod = "Cash",
    note = "",
    replacementItems = [],
    actorEmail,
    existingLedgerEntries = [],
    updateClaim,
    addPayment,
  } = params;

  if (!claim?.id) throw new Error("Invalid claim record.");

  const currentState = getClaimFinancialState(claim, existingLedgerEntries);
  const validation = validateClaimSettlementInput({
    state: currentState,
    method,
    recoveredAmount,
    shortageAmount,
    replacementItems,
  });
  if (!validation.valid) {
    throw new Error(validation.errors[0]);
  }

  const nowIso = new Date().toISOString();
  const baseTs = Date.now();
  const companyId =
    claim.companyId ||
    (typeof window !== "undefined" && localStorage.getItem("companyId")) ||
    "samira-traders";
  const canonicalType = normalizeClaimType(claim.type);
  const typeLabel = CLAIM_TYPE_META[canonicalType].labelBn;
  const rec = roundCurrency(recoveredAmount);
  const shrt = roundCurrency(shortageAmount);
  const seq = (Array.isArray(claim.settlementHistory) ? claim.settlementHistory.length : 0) + 1;
  const dateStr = settlementDate || nowIso.split("T")[0];

  const ledgerBatch: NewLedgerEntryInput[] = [];

  // A) Recovered Asset Settlement (CREDIT CLAIM Ledger + Counter-Asset/Liability)
  if (rec > 0) {
    ledgerBatch.push({
      id: `le_claim_settle_${sanitizeId(claim.id)}_${seq}`,
      entryKey: `claim:${claim.id}:settle:${seq}`,
      companyId,
      ledgerType: "CLAIM",
      partyId: claim.supplierId || claim.id,
      partyName: claim.supplierName || "Supplier",
      entryType: "CLAIM_SETTLEMENT",
      debit: 0,
      credit: rec,
      supplierId: claim.supplierId,
      supplierName: claim.supplierName,
      claimType: canonicalType,
      claimId: claim.id,
      referenceType: "claim_settlement",
      referenceId: claim.id,
      approvalStatus: "Posted",
      date: dateStr,
      timestamp: baseTs,
      description: `ক্লেম নিষ্পত্তি (${method}): ${typeLabel}${note ? ` — ${note}` : ""}`,
      createdBy: actorEmail || "Admin",
      approvedBy: actorEmail || "Admin",
      approvedAt: nowIso,
    });

    if (method === "SUPPLIER_CREDIT") {
      // Reduces Supplier Payable liability cleanly in Universal Ledger (`SUPPLIER` Debit)
      ledgerBatch.push({
        id: `le_claim_supadj_${sanitizeId(claim.id)}_${seq}`,
        entryKey: `claim:${claim.id}:sup_adj:${seq}`,
        companyId,
        ledgerType: "SUPPLIER",
        partyId: claim.supplierId,
        partyName: claim.supplierName || "Supplier",
        entryType: "CLAIM_SETTLEMENT",
        debit: rec,
        credit: 0,
        supplierId: claim.supplierId,
        supplierName: claim.supplierName,
        claimType: canonicalType,
        claimId: claim.id,
        referenceType: "claim_settlement",
        referenceId: claim.id,
        approvalStatus: "Posted",
        date: dateStr,
        timestamp: baseTs + 1,
        description: `সাপ্লায়ার বকেয়া সমন্বয় (${typeLabel})${note ? `: ${note}` : ""}`,
        createdBy: actorEmail || "Admin",
        approvedBy: actorEmail || "Admin",
        approvedAt: nowIso,
      });
    } else if (method === "CASH_REFUND") {
      // Cash/Bank recovery of a Receivable Asset (NOT Income / NOT Profit)
      ledgerBatch.push({
        id: `le_claim_cash_${sanitizeId(claim.id)}_${seq}`,
        entryKey: `claim:${claim.id}:cash:${seq}`,
        companyId,
        ledgerType: "CASH",
        partyId: accountId || "cash",
        partyName: paymentMethod || "Cash",
        entryType: "COLLECTION",
        debit: rec,
        credit: 0,
        accountId: accountId || "cash",
        paymentMethod: paymentMethod || "Cash",
        supplierId: claim.supplierId,
        supplierName: claim.supplierName,
        claimType: canonicalType,
        claimId: claim.id,
        referenceType: "claim_cash_refund",
        referenceId: claim.id,
        approvalStatus: "Posted",
        date: dateStr,
        timestamp: baseTs + 1,
        description: `ক্লেম রিফান্ড ক্যাশ গ্রহণ (${claim.supplierName} | ${typeLabel})`,
        createdBy: actorEmail || "Admin",
        approvedBy: actorEmail || "Admin",
        approvedAt: nowIso,
      });

      if (addPayment) {
        await addPayment({
          date: dateStr,
          type: "in",
          amount: rec,
          category: "Claim Cash Refund",
          description: `সাপ্লায়ার ক্লেম রিফান্ড: ${claim.supplierName} (${typeLabel})${note ? ` — ${note}` : ""}`,
          entityId: claim.supplierId,
          supplierId: claim.supplierId,
          method: paymentMethod || "Cash",
          accountId: accountId || "cash",
          status: "approved",
          approved: true,
          claimManaged: true,
          refId: claim.id,
          createdBy: actorEmail || "Admin",
          createdAt: nowIso,
        });
      }
    } else if (method === "REPLACEMENT_STOCK") {
      // Replacement products enter Fresh inventory via `Purchase`; Claim pool (if any) clears via `Supplier Return`
      const itemsForFresh =
        replacementItems.length > 0
          ? replacementItems
          : Array.isArray(claim.productsList)
          ? claim.productsList
          : [];
      const validFreshItems = itemsForFresh.filter(
        (it: any) => it.productId && Number(it.quantity || 0) > 0
      );

      if (validFreshItems.length > 0) {
        await recordPurchaseStock(
          validFreshItems.map((it: any) => ({
            productId: it.productId,
            quantity: Number(it.quantity || 0),
            unitCost: Number(it.price || 0),
          })),
          claim.id,
          {
            date: dateStr,
            createdBy: actorEmail || "Admin",
            entryKeyPrefix: `claim_repl:${claim.id}:${seq}`,
          }
        );

        if (claim.stockMovedToClaim && Array.isArray(claim.productsList) && claim.productsList.length > 0) {
          await recordSupplierReturnStock(
            claim.productsList
              .filter((p: any) => p.productId && Number(p.quantity || 0) > 0)
              .map((p: any) => ({
                productId: p.productId,
                quantity: Number(p.quantity || 0),
                unitCost: Number(p.price || 0),
              })),
            claim.id,
            {
              stockType: "Claim",
              transitionMode: "FROM_CLAIM",
              date: dateStr,
              reason: `Claim Replacement Received (${claim.id})`,
              createdBy: actorEmail || "Admin",
              allowLegacyPoolFallback: true,
            }
          );
        }
      }
    }
  }

  // B) Claim Shortage Loss (CREDIT CLAIM_SHORTAGE -> Loss in Profit Formula!)
  if (shrt > 0) {
    ledgerBatch.push({
      id: `le_claim_short_${sanitizeId(claim.id)}_${seq}`,
      entryKey: `claim:${claim.id}:shortage:${seq}`,
      companyId,
      ledgerType: "CLAIM",
      partyId: claim.supplierId || claim.id,
      partyName: claim.supplierName || "Supplier",
      entryType: "CLAIM_SHORTAGE",
      debit: 0,
      credit: shrt,
      supplierId: claim.supplierId,
      supplierName: claim.supplierName,
      claimType: canonicalType,
      claimId: claim.id,
      referenceType: "claim_shortage",
      referenceId: claim.id,
      approvalStatus: "Posted",
      date: dateStr,
      timestamp: baseTs + 2,
      description: `ক্লেম শর্টেজ ক্ষতি (Claim Shortage Loss): ${typeLabel}${note ? ` — ${note}` : ""}`,
      createdBy: actorEmail || "Admin",
      approvedBy: actorEmail || "Admin",
      approvedAt: nowIso,
    });
  }

  if (ledgerBatch.length > 0) {
    await postLedgerEntries(ledgerBatch, {
      companyId,
      isDemoMode: isDemoModeActive(),
    });
  }

  // C) Update Claim document progress
  const totalRecovered = roundCurrency(currentState.recoveredAmount + rec);
  const totalShortage = roundCurrency(currentState.shortageAmount + shrt);
  const remaining = roundCurrency(
    Math.max(0, currentState.approvedAmount - totalRecovered - totalShortage)
  );

  let nextSettlementStatus: ClaimSettlementStatus = "unsettled";
  if (remaining <= 0.01) {
    nextSettlementStatus = totalShortage > 0 && totalRecovered === 0 ? "short_closed" : "settled";
  } else if (totalRecovered > 0 || totalShortage > 0) {
    nextSettlementStatus = "partial";
  }

  const nextUiStatus =
    nextSettlementStatus === "settled" || nextSettlementStatus === "short_closed"
      ? "settled"
      : "approved";

  const event: ClaimSettlementEvent = {
    seq,
    date: dateStr,
    method,
    recoveredAmount: rec,
    shortageAmount: shrt,
    ...(accountId ? { accountId } : {}),
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(note ? { note } : {}),
    settledBy: actorEmail || "Admin",
    settledAt: nowIso,
    ...(replacementItems.length > 0 ? { replacementItems } : {}),
  };

  const nextHistory = [
    ...(Array.isArray(claim.settlementHistory) ? claim.settlementHistory : []),
    event,
  ];

  await updateClaim(claim.id, {
    type: canonicalType,
    status: nextUiStatus,
    approvalStatus: "Posted" as ApprovalStatus,
    settlementStatus: nextSettlementStatus,
    approvedAmount: currentState.approvedAmount,
    recoveredAmount: totalRecovered,
    shortageAmount: totalShortage,
    settlementHistory: nextHistory,
    claimEngineManaged: true,
    ledgerAccrualPosted: true,
    lastSettledAt: nowIso,
    lastSettledBy: actorEmail || "Admin",
  });

  return {
    nextState: {
      claimId: claim.id,
      claimType: canonicalType,
      approvalStatus: "Posted",
      settlementStatus: nextSettlementStatus,
      uiStatus: nextUiStatus,
      claimedAmount: currentState.claimedAmount,
      approvedAmount: currentState.approvedAmount,
      recoveredAmount: totalRecovered,
      shortageAmount: totalShortage,
      remainingReceivable: remaining,
      hasPostedAccrual: true,
    },
    postedLedgerCount: ledgerBatch.length,
  };
}

/**
 * STAGE 5: Cancel or Reverse Claim (Delete Forbidden Policy)
 * - Unposted (Draft / Submitted / Verified): marks `Cancelled` (`status: "rejected"`), ZERO ledger reversal needed.
 * - Posted (Approved / Partially Settled / Settled): writes contra `REVERSAL` entries to `ledger_entries`,
 *   restores any `Claim` / replacement stock movements via audited `Adjustment`, and marks `Reversed`.
 */
export async function cancelOrReverseClaim(params: {
  claim: SupplierClaimRecord | any;
  reason: string;
  actorEmail: string;
  existingLedgerEntries: any[];
  updateClaim: (id: string, data: any) => Promise<void>;
}): Promise<{ mode: "cancelled" | "reversed"; reversedLedgerCount: number }> {
  const { claim, reason, actorEmail, existingLedgerEntries, updateClaim } = params;
  if (!claim?.id) throw new Error("Invalid claim record.");

  const nowIso = new Date().toISOString();
  const dateStr = nowIso.split("T")[0];
  const state = getClaimFinancialState(claim, existingLedgerEntries);

  // Unposted draft/submitted/verified -> Cancel cleanly without deleting document
  if (state.uiStatus === "pending") {
    await updateClaim(claim.id, {
      status: "rejected",
      approvalStatus: "Cancelled" as ApprovalStatus,
      reversalReason: reason || "Cancelled before approval",
      reversedBy: actorEmail || "Admin",
      reversedAt: nowIso,
    });
    return { mode: "cancelled", reversedLedgerCount: 0 };
  }

  // Already cancelled or reversed
  if (state.uiStatus === "rejected" || state.uiStatus === "reversed") {
    return { mode: "cancelled", reversedLedgerCount: 0 };
  }

  // Posted claim -> Reverse all matching Universal Ledger entries (`referenceId === claim.id` OR settlement-linked `claimId === claim.id`)
  const reversedMain = await reverseLedgerEntriesByReference(
    claim.id,
    reason || "Claim Reversal",
    actorEmail || "Admin",
    existingLedgerEntries,
    { isDemoMode: isDemoModeActive() }
  );

  let extraReversedCount = 0;
  // Also reverse settlement-generated accrual entry if `referenceId` was summaryId and `id` matched `le_settle_${claim.id}`
  const linkedSettlementAccruals = (existingLedgerEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is LedgerEntry => Boolean(e))
    .filter(
      (e) =>
        isPostedLedgerEntry(e) &&
        !e.isReversed &&
        e.entryType !== "REVERSAL" &&
        e.referenceId !== claim.id &&
        (e.claimId === claim.id || e.id === `le_settle_${claim.id}`)
    );

  if (linkedSettlementAccruals.length > 0) {
    const companyId =
      claim.companyId ||
      (typeof window !== "undefined" && localStorage.getItem("companyId")) ||
      "samira-traders";
    const contra: NewLedgerEntryInput[] = linkedSettlementAccruals.map((orig) => ({
      id: `rev_${orig.id}`,
      entryKey: `rev:${orig.id}`,
      companyId,
      ledgerType: orig.ledgerType,
      partyId: orig.partyId,
      partyName: orig.partyName,
      entryType: "REVERSAL",
      debit: orig.credit,
      credit: orig.debit,
      supplierId: orig.supplierId,
      supplierName: orig.supplierName,
      claimType: orig.claimType,
      claimId: claim.id,
      referenceType: "reversal",
      referenceId: claim.id,
      reversalOfEntryId: orig.id,
      approvalStatus: "Posted",
      date: dateStr,
      description: `ক্লেম রিভার্সাল (${reason || "Claim Reversal"}): ${orig.description}`,
      createdBy: actorEmail || "Admin",
    }));
    await postLedgerEntries(contra, { companyId, isDemoMode: isDemoModeActive() });
    extraReversedCount = contra.length;
  }

  // Restore `Claim` pool -> `Damage` pool if `approveClaim` moved physical stock `Damage -> Claim`
  if (claim.stockMovedToClaim && Array.isArray(claim.productsList) && claim.productsList.length > 0) {
    const adjustments: InventoryMovementRequest[] = [];
    claim.productsList.forEach((p: any) => {
      const qty = Number(p.quantity || 0);
      if (!p.productId || qty <= 0) return;
      adjustments.push(
        {
          productId: p.productId,
          movementType: "Adjustment",
          stockType: "Claim",
          quantity: -qty,
          referenceType: "claim_reversal",
          referenceId: claim.id,
          entryKey: `revclaim:${claim.id}:claim:${p.productId}`,
          reason: `Claim Reversal (Claim -> Damage): ${reason || claim.id}`,
          date: dateStr,
          createdBy: actorEmail || "Admin",
          approvedBy: actorEmail || "Admin",
          allowLegacyPoolFallback: true,
        },
        {
          productId: p.productId,
          movementType: "Adjustment",
          stockType: "Damage",
          quantity: qty,
          referenceType: "claim_reversal",
          referenceId: claim.id,
          entryKey: `revclaim:${claim.id}:dmg:${p.productId}`,
          reason: `Claim Reversal (Restore Damage Pool): ${reason || claim.id}`,
          date: dateStr,
          createdBy: actorEmail || "Admin",
          approvedBy: actorEmail || "Admin",
        }
      );
    });
    if (adjustments.length > 0) {
      await applyInventoryMovements(adjustments);
    }
  }

  await updateClaim(claim.id, {
    status: "reversed",
    approvalStatus: "Reversed" as ApprovalStatus,
    reversalReason: reason || "Reversed by Admin",
    reversedBy: actorEmail || "Admin",
    reversedAt: nowIso,
  });

  return {
    mode: "reversed",
    reversedLedgerCount: reversedMain.length + extraReversedCount,
  };
}

export interface ClaimAnalyticsSummary {
  totalCount: number;
  pendingApprovalCount: number;
  pendingApprovalValue: number;
  activeReceivableCount: number;
  settledCount: number;
  cancelledOrReversedCount: number;
  totalClaimed: number;
  totalRecovered: number;
  totalShortageLoss: number;
  totalClaimsReceivable: number;
  byClaimType: Record<
    ClaimType,
    {
      claimType: ClaimType;
      count: number;
      claimed: number;
      recovered: number;
      shortage: number;
      receivable: number;
    }
  >;
  bySupplier: Record<
    string,
    {
      supplierId: string;
      supplierName: string;
      claimed: number;
      recovered: number;
      shortage: number;
      receivable: number;
    }
  >;
}

/**
 * Single Source of Truth Claim Engine Summary:
 * Combines `generateClaimLedger(ledgerEntries)` for financial asset/recovery/shortage totals
 * with `claims` lifecycle counts (falling back cleanly when legacy data has unmigrated records).
 */
export function calculateClaimSummary(
  claims: any[] = [],
  ledgerEntries: any[] = []
): ClaimAnalyticsSummary {
  const byClaimType = {} as ClaimAnalyticsSummary["byClaimType"];
  CANONICAL_CLAIM_TYPES.forEach((t) => {
    byClaimType[t] = {
      claimType: t,
      count: 0,
      claimed: 0,
      recovered: 0,
      shortage: 0,
      receivable: 0,
    };
  });

  const bySupplier: ClaimAnalyticsSummary["bySupplier"] = {};
  let pendingApprovalCount = 0;
  let pendingApprovalValue = 0;
  let activeReceivableCount = 0;
  let settledCount = 0;
  let cancelledOrReversedCount = 0;

  let docClaimed = 0;
  let docRecovered = 0;
  let docShortage = 0;
  let docReceivable = 0;

  claims.forEach((cl) => {
    const st = getClaimFinancialState(cl, ledgerEntries);
    byClaimType[st.claimType].count += 1;

    if (st.uiStatus === "pending") {
      pendingApprovalCount += 1;
      pendingApprovalValue = roundCurrency(pendingApprovalValue + st.claimedAmount);
      return;
    }
    if (st.uiStatus === "rejected" || st.uiStatus === "reversed") {
      cancelledOrReversedCount += 1;
      return;
    }

    if (st.remainingReceivable > 0.01) activeReceivableCount += 1;
    else settledCount += 1;

    docClaimed = roundCurrency(docClaimed + st.approvedAmount);
    docRecovered = roundCurrency(docRecovered + st.recoveredAmount);
    docShortage = roundCurrency(docShortage + st.shortageAmount);
    docReceivable = roundCurrency(docReceivable + st.remainingReceivable);

    const ctAgg = byClaimType[st.claimType];
    ctAgg.claimed = roundCurrency(ctAgg.claimed + st.approvedAmount);
    ctAgg.recovered = roundCurrency(ctAgg.recovered + st.recoveredAmount);
    ctAgg.shortage = roundCurrency(ctAgg.shortage + st.shortageAmount);
    ctAgg.receivable = roundCurrency(ctAgg.receivable + st.remainingReceivable);

    const sId = cl.supplierId || "unknown";
    const sName = cl.supplierName || "Unknown Supplier";
    if (!bySupplier[sId]) {
      bySupplier[sId] = {
        supplierId: sId,
        supplierName: sName,
        claimed: 0,
        recovered: 0,
        shortage: 0,
        receivable: 0,
      };
    }
    bySupplier[sId].claimed = roundCurrency(bySupplier[sId].claimed + st.approvedAmount);
    bySupplier[sId].recovered = roundCurrency(bySupplier[sId].recovered + st.recoveredAmount);
    bySupplier[sId].shortage = roundCurrency(bySupplier[sId].shortage + st.shortageAmount);
    bySupplier[sId].receivable = roundCurrency(bySupplier[sId].receivable + st.remainingReceivable);
  });

  // Authoritative Universal Ledger Claim Report
  const ledgerSummary = generateClaimLedger(ledgerEntries);
  const useLedgerAuthoritative = ledgerSummary.entries.length > 0 && claims.length === 0;

  return {
    totalCount: claims.length,
    pendingApprovalCount,
    pendingApprovalValue,
    activeReceivableCount,
    settledCount,
    cancelledOrReversedCount,
    totalClaimed: useLedgerAuthoritative
      ? ledgerSummary.totalClaimed
      : roundCurrency(Math.max(docClaimed, ledgerSummary.totalClaimed)),
    totalRecovered: useLedgerAuthoritative
      ? ledgerSummary.totalRecovered
      : docRecovered,
    totalShortageLoss:
      ledgerSummary.totalShortageLoss > 0 ? ledgerSummary.totalShortageLoss : docShortage,
    totalClaimsReceivable: useLedgerAuthoritative
      ? ledgerSummary.totalClaimsReceivable
      : docReceivable,
    byClaimType,
    bySupplier,
  };
}
