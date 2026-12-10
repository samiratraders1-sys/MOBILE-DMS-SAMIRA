import type {
  ApprovalStatus,
  ChartOfAccount,
  JournalEntry,
  JournalLine,
  PostingEventType,
  PostingRuleDefinition,
  ProductStockPools,
  TrialBalanceLine,
  TrialBalanceReport,
} from "../types";
import { calculateAllProductPools, getProductStockPools } from "./inventoryEngine";
import {
  generateClaimLedger,
  generateCustomerLedger,
  generateDsrLedger,
  generateSupplierLedger,
  isPostedLedgerEntry,
  normalizeLedgerEntry,
} from "./ledgerEngine";
import {
  classifyAccountRole,
  computeAccountBalancesFromLedger,
  reconcileCashAndCustody,
  resolveCashAccountId,
} from "./collectionEngine";
import { calculateClaimSummary } from "./claimEngine";

function roundCurrency(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function normalizeDate(dateVal?: any): string {
  if (typeof dateVal === "string" && dateVal.trim()) {
    return dateVal.trim().split("T")[0];
  }
  return new Date().toISOString().split("T")[0];
}

// ============================================================================
// 1. CHART OF ACCOUNTS (COA) — ENTERPRISE DISTRIBUTION ERP HIERARCHY
// ============================================================================

export const CHART_OF_ACCOUNTS: readonly ChartOfAccount[] = [
  // 1000–1999: ASSETS (Normal Balance: DEBIT)
  {
    code: "1010",
    name: "Manager Cash Box",
    nameBn: "ম্যানেজার ক্যাশ বক্স",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Cash & Cash Equivalents",
    isControlAccount: true,
    linkedLedgerType: "CASH",
    description: "Liquid cash held in Manager daily operating cash box.",
  },
  {
    code: "1020",
    name: "Admin Main Cash",
    nameBn: "অ্যাডমিন মেইন ক্যাশ",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Cash & Cash Equivalents",
    isControlAccount: true,
    linkedLedgerType: "CASH",
    description: "Vault / Head Office cash held by Admin after Manager handover.",
  },
  {
    code: "1030",
    name: "Bank Accounts",
    nameBn: "ব্যাংক অ্যাকাউন্ট",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Cash & Cash Equivalents",
    isControlAccount: true,
    linkedLedgerType: "CASH",
    description: "Corporate bank accounts receiving Manager/Admin deposits and transfers.",
  },
  {
    code: "1040",
    name: "Mobile Banking Wallets",
    nameBn: "মোবাইল ব্যাংকিং (bKash/Nagad)",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Cash & Cash Equivalents",
    isControlAccount: true,
    linkedLedgerType: "CASH",
    description: "bKash, Nagad, Rocket merchant and collection wallets.",
  },
  {
    code: "1050",
    name: "Collector / DSR Cash Custody",
    nameBn: "কালেক্টর / ডিএসআর জিম্মায় নগদ",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Cash in Custody",
    isControlAccount: true,
    linkedLedgerType: "DSR",
    description: "Field collections held by DSRs/Collectors pending verified Manager handover.",
  },
  {
    code: "1110",
    name: "Fresh Inventory Stock",
    nameBn: "ফ্রেশ ইনভেন্টরি স্টক",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Inventory (5-Pool)",
    isControlAccount: true,
    description: "Salable main warehouse inventory valued at purchase cost.",
  },
  {
    code: "1120",
    name: "Reserved Route / Van Inventory",
    nameBn: "রিজার্ভড গাড়ি / লোডশিট স্টক",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Inventory (5-Pool)",
    isControlAccount: true,
    description: "Stock loaded onto delivery vans awaiting evening route settlement.",
  },
  {
    code: "1130",
    name: "Damage Inventory Pool",
    nameBn: "ড্যামেজ স্টক পুল",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Inventory (5-Pool)",
    isControlAccount: true,
    description: "Damaged / expired goods awaiting supplier claim or write-off.",
  },
  {
    code: "1140",
    name: "Claim Inventory Pool",
    nameBn: "ক্লেম স্টক পুল",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Inventory (5-Pool)",
    isControlAccount: true,
    description: "Damage goods quarantined under formal supplier return/claim submission.",
  },
  {
    code: "1150",
    name: "Sub-DB Consignment Inventory",
    nameBn: "সাব-ডিবি স্টক পুল",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Inventory (5-Pool)",
    isControlAccount: true,
    description: "Inventory transferred to Sub-DB distribution points.",
  },
  {
    code: "1210",
    name: "Customer Accounts Receivable",
    nameBn: "কাস্টমার বকেয়া পাওনা",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Receivables",
    isControlAccount: true,
    linkedLedgerType: "CUSTOMER",
    description: "Net credit dues owed by retail and wholesale customers.",
  },
  {
    code: "1220",
    name: "Sub-DB Accounts Receivable",
    nameBn: "সাব-ডিবি পাওনা",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Receivables",
    isControlAccount: true,
    description: "Receivables due from Sub-DB outlets on stock shipments.",
  },
  {
    code: "1230",
    name: "Supplier Claims Receivable",
    nameBn: "সাপ্লায়ার ক্লেম পাওনা (Asset)",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Receivables",
    isControlAccount: true,
    linkedLedgerType: "CLAIM",
    description: "Approved supplier claims across 7 claim types. Receivable asset, NEVER profit.",
  },
  {
    code: "1240",
    name: "Staff & DSR Salary Advances",
    nameBn: "স্টাফ অগ্রিম ও ঋণ পাওনা",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Receivables",
    isControlAccount: true,
    linkedLedgerType: "DSR",
    description: "Recoverable salary advances and staff loan balances.",
  },
  {
    code: "1310",
    name: "Security Deposits & Godown Advances",
    nameBn: "সিকিউরিটি ডিপোজিট ও অ্যাডভান্স",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Deposits & Prepayments",
    isControlAccount: false,
    description: "Refundable warehouse rent advances and company security deposits.",
  },
  {
    code: "1320",
    name: "Fixed Assets, Furniture & Vehicles",
    nameBn: "স্থায়ী সম্পদ, আসবাব ও যানবাহন",
    classification: "ASSET",
    normalBalance: "DEBIT",
    subGroup: "Fixed Assets",
    isControlAccount: false,
    description: "Delivery vans, racks, office furniture, and IT equipment.",
  },

  // 2000–2999: LIABILITIES (Normal Balance: CREDIT)
  {
    code: "2010",
    name: "Supplier Accounts Payable",
    nameBn: "সাপ্লায়ার দেনা (বকেয়া)",
    classification: "LIABILITY",
    normalBalance: "CREDIT",
    subGroup: "Current Liabilities",
    isControlAccount: true,
    linkedLedgerType: "SUPPLIER",
    description: "Net payable owed to manufacturer/principal suppliers.",
  },
  {
    code: "2020",
    name: "Customer Advances & Overpayments",
    nameBn: "কাস্টমার অগ্রিম জমা",
    classification: "LIABILITY",
    normalBalance: "CREDIT",
    subGroup: "Current Liabilities",
    isControlAccount: true,
    linkedLedgerType: "CUSTOMER",
    description: "Customer credit balances arising from prepayments or returns.",
  },
  {
    code: "2030",
    name: "Staff Salaries & Commissions Payable",
    nameBn: "স্টাফ বকেয়া বেতন ও কমিশন",
    classification: "LIABILITY",
    normalBalance: "CREDIT",
    subGroup: "Current Liabilities",
    isControlAccount: false,
    description: "Accrued unpaid staff salaries and DSR route commissions.",
  },
  {
    code: "2040",
    name: "Business Loans Payable",
    nameBn: "ব্যবসায়িক ঋণ ও ক্রেডিট দায়",
    classification: "LIABILITY",
    normalBalance: "CREDIT",
    subGroup: "Loans & Borrowings",
    isControlAccount: false,
    description: "External loans and short-term credit facilities payable.",
  },

  // 3000–3999: EQUITY & CAPITAL (Normal Balance: CREDIT)
  {
    code: "3010",
    name: "Opening Owner Capital",
    nameBn: "প্রারম্ভিক মূলধন (Opening Capital)",
    classification: "EQUITY",
    normalBalance: "CREDIT",
    subGroup: "Owner Equity",
    isControlAccount: false,
    description: "Initial capital contributed via opening cash, bank, inventory, and net balances.",
  },
  {
    code: "3020",
    name: "Additional Capital Injections",
    nameBn: "অতিরিক্ত মূলধন বিনিয়োগ",
    classification: "EQUITY",
    normalBalance: "CREDIT",
    subGroup: "Owner Equity",
    isControlAccount: false,
    description: "Fresh capital deposited into business accounts by owners/partners.",
  },
  {
    code: "3030",
    name: "Owner Drawings & Withdrawals",
    nameBn: "মালিকের উত্তোলন (Drawings)",
    classification: "EQUITY",
    normalBalance: "DEBIT",
    subGroup: "Owner Equity",
    isControlAccount: false,
    description: "Capital withdrawn by owners (reduces Net Equity).",
  },
  {
    code: "3040",
    name: "Retained Earnings & Current Profit",
    nameBn: "সংরক্ষিত মুনাফা (Retained Earnings)",
    classification: "EQUITY",
    normalBalance: "CREDIT",
    subGroup: "Retained Earnings",
    isControlAccount: false,
    description: "Cumulative undistributed net profit/loss carried across periods.",
  },

  // 4000–4999: REVENUE & INCOME (Normal Balance: CREDIT)
  {
    code: "4010",
    name: "Product Sales Revenue (Route & POS)",
    nameBn: "পণ্য বিক্রয় আয় (POS ও রুট)",
    classification: "REVENUE",
    normalBalance: "CREDIT",
    subGroup: "Operating Revenue",
    isControlAccount: true,
    description: "Gross invoiced sales net of promotional free-qty exclusions.",
  },
  {
    code: "4020",
    name: "Sales Returns & Allowances",
    nameBn: "বিক্রয় ফেরত সমন্বয়",
    classification: "REVENUE",
    normalBalance: "DEBIT",
    subGroup: "Contra Revenue",
    isControlAccount: false,
    description: "Contra-revenue reducing gross sales when goods are returned by customers.",
  },
  {
    code: "4030",
    name: "Non-Claimable Trade Discounts Allowed",
    nameBn: "নিজস্ব ডিসকাউন্ট ছাড়",
    classification: "REVENUE",
    normalBalance: "DEBIT",
    subGroup: "Contra Revenue",
    isControlAccount: false,
    description: "Own-margin discounts granted to customers (claimable discounts book to 1230).",
  },
  {
    code: "4110",
    name: "Sub-DB Margin & Carton Commission",
    nameBn: "সাব-ডিবি কমিশন ও ভাড়া আয়",
    classification: "REVENUE",
    normalBalance: "CREDIT",
    subGroup: "Distribution Income",
    isControlAccount: false,
    description: "Net profit margin and transport/carton commission earned on Sub-DB shipments.",
  },
  {
    code: "4120",
    name: "Bonus, Incentive & Other Operating Income",
    nameBn: "বোনাস, ইনসেনটিভ ও অন্যান্য প্রকৃত আয়",
    classification: "REVENUE",
    normalBalance: "CREDIT",
    subGroup: "Other Income",
    isControlAccount: false,
    description: "Manufacturer bonuses, incentives, scrap sales. Excludes customer/claim collections.",
  },

  // 5000–5999: COGS & OPERATING EXPENSES / LOSSES (Normal Balance: DEBIT)
  {
    code: "5010",
    name: "Cost of Goods Sold (COGS)",
    nameBn: "বিক্রিত পণ্যের ক্রয়মূল্য (COGS)",
    classification: "COGS",
    normalBalance: "DEBIT",
    subGroup: "Direct Cost",
    isControlAccount: true,
    description: "Purchase cost of net units sold through POS and settled DSR deliveries.",
  },
  {
    code: "5110",
    name: "Route & Delivery Operating Expenses",
    nameBn: "রুট ও ডেলিভারি পরিচালন ব্যয়",
    classification: "EXPENSE",
    normalBalance: "DEBIT",
    subGroup: "Operating Expenses",
    isControlAccount: true,
    linkedLedgerType: "EXPENSE",
    description: "Fuel, van helper allowance, toll, loading/unloading, and route snacks.",
  },
  {
    code: "5120",
    name: "Staff Salaries, Wages & Commissions",
    nameBn: "স্টাফ বেতন, ভাতা ও কমিশন",
    classification: "EXPENSE",
    normalBalance: "DEBIT",
    subGroup: "Payroll Expenses",
    isControlAccount: true,
    linkedLedgerType: "EXPENSE",
    description: "Monthly salaries, DSR incentives, and staff payroll expenses.",
  },
  {
    code: "5130",
    name: "Office, Warehouse Rent & Utilities",
    nameBn: "অফিস, গোডাউন ভাড়া ও ইউটিলিটি ব্যয়",
    classification: "EXPENSE",
    normalBalance: "DEBIT",
    subGroup: "Administrative Expenses",
    isControlAccount: true,
    linkedLedgerType: "EXPENSE",
    description: "Godown rent, electricity, internet, stationery, and office maintenance.",
  },
  {
    code: "5140",
    name: "Own Promotional Free Goods Expense",
    nameBn: "নিজস্ব ফ্রি প্রোডাক্ট খরচ",
    classification: "EXPENSE",
    normalBalance: "DEBIT",
    subGroup: "Marketing Expenses",
    isControlAccount: false,
    description: "Cost of promotional free units borne by distributor (when not claimed from supplier).",
  },
  {
    code: "5150",
    name: "Claim Shortage & Rejected Claim Loss",
    nameBn: "ক্লেম শর্টেজ ক্ষতি (Shortage Loss)",
    classification: "EXPENSE",
    normalBalance: "DEBIT",
    subGroup: "Non-Recoverable Losses",
    isControlAccount: true,
    linkedLedgerType: "CLAIM",
    description: "Unrecovered portion of supplier claims closed short (ONLY Claim Shortage hits P&L).",
  },
  {
    code: "5160",
    name: "Inventory Shrinkage & Write-Off Loss",
    nameBn: "স্টক ঘাটতি ও সমন্বয় ক্ষতি",
    classification: "EXPENSE",
    normalBalance: "DEBIT",
    subGroup: "Non-Recoverable Losses",
    isControlAccount: false,
    description: "Authorized negative stock audit adjustments and non-claimable damage write-offs.",
  },
] as const;

export const COA_BY_CODE: Record<string, ChartOfAccount> = CHART_OF_ACCOUNTS.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<string, ChartOfAccount>
);

export function getChartOfAccount(code: string): ChartOfAccount {
  return (
    COA_BY_CODE[code] || {
      code,
      name: `Account ${code}`,
      nameBn: `একাউন্ট ${code}`,
      classification: "EXPENSE",
      normalBalance: "DEBIT",
      subGroup: "Unmapped",
      isControlAccount: false,
      description: "Fallback COA mapping",
    }
  );
}

export function resolveCashCoaCode(
  accountId: string | undefined,
  accounts: any[] = [],
  custodyStage?: string
): string {
  if (custodyStage === "COLLECTOR") return "1050";
  const resolvedId = resolveCashAccountId(accountId, accounts);
  const accObj = (accounts || []).find((a) => a.id === resolvedId);
  if (accObj) {
    const role = classifyAccountRole(accObj);
    if (role === "BANK") return "1030";
    if (role === "MOBILE") return "1040";
    if (role === "ADMIN") return "1020";
    return "1010";
  }
  const lower = String(accountId || "").toLowerCase();
  if (lower.includes("bank")) return "1030";
  if (lower.includes("bkash") || lower.includes("nagad") || lower.includes("mobile")) return "1040";
  if (lower.includes("admin")) return "1020";
  return "1010";
}

// ============================================================================
// 2. POSTING RULES MATRIX (APPROVAL-GATED DOUBLE-ENTRY RULES)
// ============================================================================

export const POSTING_RULES_MATRIX: readonly PostingRuleDefinition[] = [
  {
    eventType: "PURCHASE",
    label: "Stock Purchase Invoice",
    labelBn: "পণ্য ক্রয় (Purchase)",
    debitAccountCodes: ["1110"],
    creditAccountCodes: ["2010"],
    approvalRequired: true,
    inventoryImpact: "+Fresh Stock",
    ledgerImpact: "SUPPLIER Credit (+Payable)",
    description: "Dr 1110 Fresh Inventory / Cr 2010 Supplier Payable at purchase cost.",
  },
  {
    eventType: "PURCHASE_RETURN",
    label: "Purchase Return to Supplier",
    labelBn: "ক্রয় ফেরত (Purchase Return)",
    debitAccountCodes: ["2010"],
    creditAccountCodes: ["1110"],
    approvalRequired: true,
    inventoryImpact: "-Fresh Stock",
    ledgerImpact: "SUPPLIER Debit (-Payable)",
    description: "Dr 2010 Supplier Payable / Cr 1110 Fresh Inventory.",
  },
  {
    eventType: "SALE_POS",
    label: "Direct / POS Sale",
    labelBn: "ডাইরেক্ট ক্যাশ / বাকি বিক্রয় (POS)",
    debitAccountCodes: ["1210", "5010"],
    creditAccountCodes: ["4010", "1110"],
    approvalRequired: true,
    inventoryImpact: "-Fresh Stock",
    ledgerImpact: "CUSTOMER Debit (+Due); immediate cash handled via Collection entry",
    description: "Dr 1210 Customer AR / Cr 4010 Sales Revenue; Dr 5010 COGS / Cr 1110 Fresh Inventory.",
  },
  {
    eventType: "SALE_SETTLEMENT",
    label: "Settled DSR Route Delivery",
    labelBn: "ডেলিভারি সেটেলমেন্ট (DSR Settlement)",
    debitAccountCodes: ["1050", "1210", "5110", "1230", "1130", "5010"],
    creditAccountCodes: ["4010", "1120"],
    approvalRequired: true,
    inventoryImpact: "Reserved -> Fresh Return + Damage + Sold(Consumed)",
    ledgerImpact: "CUSTOMER Due, DSR Custody/Due, CLAIM Receivable, EXPENSE Route",
    description: "Reconciles Assigned = Sales + Fresh Return + Damage Return; posts revenue, COGS, custody cash, credits, and claimable assets.",
  },
  {
    eventType: "SALES_RETURN",
    label: "Customer Sales Return",
    labelBn: "কাস্টমার পণ্য ফেরত",
    debitAccountCodes: ["4020", "1110"],
    creditAccountCodes: ["1210", "5010"],
    approvalRequired: true,
    inventoryImpact: "+Fresh Stock (or +Damage Stock)",
    ledgerImpact: "CUSTOMER Credit (-Due)",
    description: "Dr 4020 Sales Returns / Cr 1210 Customer AR; restores stock and reverses COGS.",
  },
  {
    eventType: "CUSTOMER_COLLECTION_COLLECTOR",
    label: "Customer Collection (Held by Collector/DSR)",
    labelBn: "কাস্টমার কালেকশন (কালেক্টর জিম্মায়)",
    debitAccountCodes: ["1050"],
    creditAccountCodes: ["1210"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "CUSTOMER Credit (-Due), DSR Debit (+Cash Custody)",
    description: "Clears Customer AR into Collector Custody (1050); NEVER hits Manager Cash or Profit.",
  },
  {
    eventType: "CUSTOMER_COLLECTION_CASH_BANK",
    label: "Customer Collection (Manager / Admin / Bank)",
    labelBn: "কাস্টমার কালেকশন (ম্যানেজার/ব্যাংক)",
    debitAccountCodes: ["1010", "1020", "1030", "1040"],
    creditAccountCodes: ["1210"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "CUSTOMER Credit (-Due), CASH Debit (+Balance)",
    description: "Asset swap: Customer AR liquidated into Cash/Bank. Strictly excluded from P&L Revenue.",
  },
  {
    eventType: "CUSTODY_HANDOVER",
    label: "Cash Custody Handover / Transfer",
    labelBn: "ক্যাশ হ্যান্ডওভার / ব্যাংক জমা",
    debitAccountCodes: ["1010", "1020", "1030", "1040"],
    creditAccountCodes: ["1050", "1010", "1020", "1030", "1040"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "DSR Credit (-Custody) / CASH Debit & Credit",
    description: "Custody chain Collector(1050) -> Manager(1010) -> Admin(1020) -> Bank(1030). Zero P&L effect.",
  },
  {
    eventType: "SUPPLIER_PAYMENT",
    label: "Supplier Bill Settlement",
    labelBn: "সাপ্লায়ার বিল পরিশোধ",
    debitAccountCodes: ["2010"],
    creditAccountCodes: ["1010", "1020", "1030", "1040"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "SUPPLIER Debit (-Payable), CASH Credit (-Balance)",
    description: "Dr 2010 Supplier Payable / Cr Cash or Bank. Does not double-count as Expense.",
  },
  {
    eventType: "OPERATING_EXPENSE",
    label: "Operating / Route / Office Expense",
    labelBn: "পরিচালন ও রুট খরচ",
    debitAccountCodes: ["5110", "5130"],
    creditAccountCodes: ["1010", "1020", "1030"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "EXPENSE Debit, CASH Credit",
    description: "Dr 5110/5130 Operating Expense / Cr Cash/Bank.",
  },
  {
    eventType: "PAYROLL_SALARY",
    label: "Staff Salary & Commission Expense",
    labelBn: "স্টাফ বেতন ও কমিশন পরিশোধ",
    debitAccountCodes: ["5120"],
    creditAccountCodes: ["1010", "1020", "1030"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "EXPENSE Payroll Debit, CASH Credit",
    description: "Dr 5120 Staff Salaries Expense / Cr Cash/Bank (advances post to 1240 until settled).",
  },
  {
    eventType: "CLAIM_ACCRUAL",
    label: "Supplier Claim Approval (Receivable Asset)",
    labelBn: "সাপ্লায়ার ক্লেম অনুমোদন (Receivable)",
    debitAccountCodes: ["1230"],
    creditAccountCodes: ["1140", "4030", "5140"],
    approvalRequired: true,
    inventoryImpact: "Damage -> Claim Pool (for Damage Claims)",
    ledgerImpact: "CLAIM Debit (+Claims Receivable)",
    description: "Recognizes approved Claim as Asset (1230). NEVER books Profit/Income.",
  },
  {
    eventType: "CLAIM_RECOVERY_CASH",
    label: "Claim Recovery via Cash / Bank Refund",
    labelBn: "ক্লেম রিফান্ড ক্যাশ প্রাপ্তি",
    debitAccountCodes: ["1010", "1030"],
    creditAccountCodes: ["1230"],
    approvalRequired: true,
    inventoryImpact: "-Claim Stock (if applicable)",
    ledgerImpact: "CASH Debit (+Cash), CLAIM Credit (-Receivable)",
    description: "Asset swap: Claims Receivable (1230) converted into Cash/Bank. Not Profit.",
  },
  {
    eventType: "CLAIM_RECOVERY_SUPPLIER_CREDIT",
    label: "Claim Recovery via Supplier Credit Note",
    labelBn: "সাপ্লায়ার দেনার সাথে ক্লেম সমন্বয়",
    debitAccountCodes: ["2010"],
    creditAccountCodes: ["1230"],
    approvalRequired: true,
    inventoryImpact: "-Claim Stock (if applicable)",
    ledgerImpact: "SUPPLIER Debit (-Payable), CLAIM Credit (-Receivable)",
    description: "Dr 2010 Supplier Payable / Cr 1230 Claims Receivable.",
  },
  {
    eventType: "CLAIM_RECOVERY_STOCK",
    label: "Claim Recovery via Replacement Stock",
    labelBn: "রিপ্লেসমেন্ট পণ্যের মাধ্যমে ক্লেম সমন্বয়",
    debitAccountCodes: ["1110"],
    creditAccountCodes: ["1230"],
    approvalRequired: true,
    inventoryImpact: "+Fresh Stock, -Claim Stock",
    ledgerImpact: "CLAIM Credit (-Receivable)",
    description: "Dr 1110 Fresh Inventory / Cr 1230 Claims Receivable.",
  },
  {
    eventType: "CLAIM_SHORTAGE_LOSS",
    label: "Claim Shortage / Rejection Write-Off",
    labelBn: "ক্লেম শর্টেজ ক্ষতি (Loss)",
    debitAccountCodes: ["5150"],
    creditAccountCodes: ["1230"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "CLAIM Credit (-Receivable), EXPENSE Loss",
    description: "Dr 5150 Claim Shortage Loss / Cr 1230 Claims Receivable. ONLY Claim Shortage hits P&L.",
  },
  {
    eventType: "SUBDB_SHIPMENT",
    label: "Sub-DB Consignment Shipment & Margin",
    labelBn: "সাব-ডিবি শিপমেন্ট ও কমিশন আয়",
    debitAccountCodes: ["1220"],
    creditAccountCodes: ["1150", "4110"],
    approvalRequired: true,
    inventoryImpact: "Fresh -> SubDB Pool",
    ledgerImpact: "Sub-DB Receivable + Commission Revenue",
    description: "Books Sub-DB Receivable and recognizes carton/transport commission margin (4110).",
  },
  {
    eventType: "OTHER_INCOME",
    label: "Bonus, Incentive & Genuine Other Income",
    labelBn: "বোনাস ও প্রকৃত অন্যান্য আয়",
    debitAccountCodes: ["1010", "1020", "1030"],
    creditAccountCodes: ["4120"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "CASH Debit, Revenue 4120 Credit",
    description: "Strictly genuine non-sales revenue (Bonus, Incentive, Others Income). Excludes collections.",
  },
  {
    eventType: "CAPITAL_INJECTION",
    label: "Owner Capital Injection",
    labelBn: "মালিকের নতুন মূলধন জমা",
    debitAccountCodes: ["1010", "1020", "1030"],
    creditAccountCodes: ["3020"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "CASH Debit, Equity 3020 Credit",
    description: "Increases Liquid Cash Asset & Owner Equity. Strictly excluded from P&L Profit.",
  },
  {
    eventType: "OWNER_DRAWING",
    label: "Owner Cash Withdrawal (Drawings)",
    labelBn: "মালিকের মূলধন উত্তোলন",
    debitAccountCodes: ["3030"],
    creditAccountCodes: ["1010", "1020", "1030"],
    approvalRequired: true,
    inventoryImpact: "None",
    ledgerImpact: "Equity 3030 Debit, CASH Credit",
    description: "Reduces Liquid Cash & Net Owner Equity. Strictly excluded from P&L Expenses.",
  },
  {
    eventType: "REVERSAL",
    label: "Immutable Contra Reversal Entry",
    labelBn: "রিভার্সাল জার্নাল (Delete Forbidden)",
    debitAccountCodes: ["*"],
    creditAccountCodes: ["*"],
    approvalRequired: true,
    inventoryImpact: "Opposite adjustment if applicable",
    ledgerImpact: "Contra-reversal entry in ledger_entries",
    description: "Swaps original Debits & Credits equally to preserve immutable audit trail.",
  },
] as const;

export function getPostingRule(eventType: PostingEventType): PostingRuleDefinition | undefined {
  return POSTING_RULES_MATRIX.find((r) => r.eventType === eventType);
}

// ============================================================================
// 3. JOURNAL RULES (DOUBLE-ENTRY VALIDATION, BUILDERS, TRIAL BALANCE & BS)
// ============================================================================

export interface JournalValidationResult {
  valid: boolean;
  totalDebit: number;
  totalCredit: number;
  imbalance: number;
  errors: string[];
}

export function validateJournalLines(lines: JournalLine[]): JournalValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(lines) || lines.length < 2) {
    errors.push("Double-entry journal requires at least 2 lines (Debit & Credit).");
  }

  let totalDebit = 0;
  let totalCredit = 0;

  (lines || []).forEach((line, idx) => {
    const d = roundCurrency(line?.debit || 0);
    const c = roundCurrency(line?.credit || 0);
    if (!line?.accountCode || !COA_BY_CODE[line.accountCode]) {
      errors.push(`Line ${idx + 1}: Unknown Chart of Accounts code '${line?.accountCode || ""}'.`);
    }
    if (d < 0 || c < 0) {
      errors.push(`Line ${idx + 1}: Negative debit/credit amounts are forbidden.`);
    }
    if (d > 0 && c > 0) {
      errors.push(`Line ${idx + 1}: A single line cannot contain both Debit and Credit.`);
    }
    if (d === 0 && c === 0) {
      errors.push(`Line ${idx + 1}: Zero-amount journal line is not allowed.`);
    }
    totalDebit = roundCurrency(totalDebit + d);
    totalCredit = roundCurrency(totalCredit + c);
  });

  const imbalance = roundCurrency(Math.abs(totalDebit - totalCredit));
  if (imbalance > 0.01) {
    errors.push(`Journal is unbalanced: Debit (${totalDebit}) !== Credit (${totalCredit}), diff=${imbalance}.`);
  }

  return {
    valid: errors.length === 0,
    totalDebit,
    totalCredit,
    imbalance,
    errors,
  };
}

export function makeJournalLine(
  accountCode: string,
  side: "DEBIT" | "CREDIT",
  amount: number,
  meta: { partyId?: string; partyType?: string; narration?: string } = {}
): JournalLine {
  const coa = getChartOfAccount(accountCode);
  const amt = roundCurrency(Math.abs(amount));
  return {
    accountCode: coa.code,
    accountName: coa.name,
    accountNameBn: coa.nameBn,
    classification: coa.classification,
    debit: side === "DEBIT" ? amt : 0,
    credit: side === "CREDIT" ? amt : 0,
    partyId: meta.partyId,
    partyType: meta.partyType,
    narration: meta.narration,
  };
}

export function createJournalEntry(params: {
  id: string;
  journalKey: string;
  eventType: PostingEventType;
  date: string;
  timestamp?: number;
  referenceType: string;
  referenceId: string;
  approvalStatus?: ApprovalStatus;
  description: string;
  lines: JournalLine[];
  createdBy?: string;
  reversalOfJournalId?: string;
}): JournalEntry {
  const cleanLines = params.lines.filter((l) => l.debit > 0 || l.credit > 0);
  const validation = validateJournalLines(cleanLines);

  return {
    id: params.id,
    journalKey: params.journalKey,
    eventType: params.eventType,
    date: normalizeDate(params.date),
    timestamp: params.timestamp || new Date(normalizeDate(params.date)).getTime() || Date.now(),
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    approvalStatus: params.approvalStatus || "Posted",
    description: params.description,
    lines: cleanLines,
    totalDebit: validation.totalDebit,
    totalCredit: validation.totalCredit,
    isBalanced: validation.imbalance <= 0.01 && cleanLines.length >= 2,
    reversalOfJournalId: params.reversalOfJournalId,
    createdBy: params.createdBy || "system",
  };
}

export function reverseJournalEntry(
  original: JournalEntry,
  reason: string,
  actor: string,
  date?: string
): JournalEntry {
  const reversedLines: JournalLine[] = original.lines.map((l) => ({
    ...l,
    debit: l.credit,
    credit: l.debit,
    narration: `Reversal: ${reason}`,
  }));

  return createJournalEntry({
    id: `rev_${original.id}`,
    journalKey: `rev:${original.journalKey}`,
    eventType: "REVERSAL",
    date: normalizeDate(date || new Date().toISOString()),
    timestamp: Date.now(),
    referenceType: original.referenceType,
    referenceId: original.referenceId,
    approvalStatus: "Posted",
    description: `Reversal of ${original.description} (${reason})`,
    lines: reversedLines,
    createdBy: actor || "system",
    reversalOfJournalId: original.id,
  });
}

// ============================================================================
// 4. PAYMENT / INCOME / EXPENSE SEMANTIC CLASSIFIERS (KILLS COLLECTION-AS-PROFIT BUG)
// ============================================================================

const GENUINE_INCOME_CATEGORY_KEYWORDS = [
  "others income",
  "other income",
  "bonus",
  "incentive",
  "commission",
  "rebate",
  "scrap",
  "interest",
  "অন্যান্য আয়",
  "অন্যান্য সাধারণ আয়",
  "বোনাস",
  "ইনসেনটিভ",
  "কমিশন",
];

const NON_PROFIT_INFLOW_CATEGORIES = [
  "customer due collection",
  "customer collection",
  "due collection",
  "dsr collection",
  "dsr handover",
  "sub-db collection",
  "subdb collection",
  "claim cash refund",
  "claim settlement",
  "fund transfer",
  "cash transfer",
  "capital injection",
  "opening capital",
  "opening balance",
  "loan received",
  "advance return",
  "কাস্টমার",
  "বকেয়া আদায়",
  "কালেকশন",
  "সাপ্লায়ার রিফান্ড",
];

const CAPITAL_INJECTION_CATEGORIES = [
  "capital injection",
  "owner capital",
  "capital deposit",
  "equity injection",
  "মূলধন",
];

const OWNER_DRAWING_CATEGORIES = [
  "owner drawing",
  "owner withdrawal",
  "drawings",
  "মালিকের উত্তোলন",
];

const NON_EXPENSE_OUTFLOW_CATEGORIES = [
  "supplier payment",
  "সাপ্লায়ার পেমেন্ট",
  "owner drawing",
  "owner withdrawal",
  "drawings",
  "মালিকের উত্তোলন",
  "loan repayment",
  "fixed asset",
  "fund transfer",
  "security deposit",
  "advance / loan",
];

export function isCapitalInjectionPayment(payment: any): boolean {
  if (!payment || payment.type !== "in") return false;
  const cat = String(payment.category || "").toLowerCase();
  const desc = String(payment.description || "").toLowerCase();
  return CAPITAL_INJECTION_CATEGORIES.some((k) => cat.includes(k) || desc.includes(k));
}

export function isOwnerDrawingPayment(payment: any): boolean {
  if (!payment || payment.type !== "out") return false;
  const cat = String(payment.category || "").toLowerCase();
  const desc = String(payment.description || "").toLowerCase();
  return OWNER_DRAWING_CATEGORIES.some((k) => cat.includes(k) || desc.includes(k));
}

export function isGenuineIncomePayment(
  payment: any,
  incomeCategories: any[] = [],
  knownNonIncomePartyIds?: Set<string>
): boolean {
  if (!payment || payment.type !== "in") return false;
  if (payment.status === "rejected" || payment.status === "reversed" || payment.approved === false) return false;
  if (payment.approvalStatus === "Cancelled" || payment.approvalStatus === "Reversed") return false;
  if (payment.claimManaged || payment.settlementManaged) return false;
  if (isCapitalInjectionPayment(payment)) return false;

  const catLower = String(payment.category || "").trim().toLowerCase();
  if (NON_PROFIT_INFLOW_CATEGORIES.some((k) => catLower.includes(k))) return false;

  // Check explicit genuine income categories
  if (GENUINE_INCOME_CATEGORY_KEYWORDS.some((k) => catLower.includes(k))) {
    return true;
  }

  // Check user-configured incomeCategories collection
  if (
    Array.isArray(incomeCategories) &&
    incomeCategories.some((ic: any) => String(ic?.name || "").trim().toLowerCase() === catLower && catLower.length > 0)
  ) {
    return true;
  }

  // If payment has an entityId linked to Customer / Supplier / Staff / SubDB, it's a party settlement, NOT profit
  if (payment.entityId && knownNonIncomePartyIds?.has(String(payment.entityId))) {
    return false;
  }
  if (payment.customerId || payment.supplierId) {
    return false;
  }

  // Fallback only if category explicitly mentions income/আয় and not party settlement
  return catLower.includes("income") || catLower.includes("আয়");
}

export function isOperatingExpensePayment(payment: any): boolean {
  if (!payment || payment.type !== "out") return false;
  if (payment.status === "rejected" || payment.status === "reversed" || payment.approved === false) return false;
  if (payment.approvalStatus === "Cancelled" || payment.approvalStatus === "Reversed") return false;
  const catLower = String(payment.category || "").trim().toLowerCase();
  if (NON_EXPENSE_OUTFLOW_CATEGORIES.some((k) => catLower.includes(k))) return false;
  return true;
}

export function isSalaryCategoryOrText(category: string = "", description: string = ""): boolean {
  const cat = category.toLowerCase();
  const desc = description.toLowerCase();
  return (
    cat.includes("salary") ||
    cat.includes("payroll") ||
    cat.includes("বেতন") ||
    cat.includes("পারিশ্রমিক") ||
    desc.includes("salary") ||
    desc.includes("বেতন")
  );
}

// ============================================================================
// 5. DOUBLE-ENTRY JOURNAL BUILDER (FROM LIVE SYSTEM RECORDS & LEDGER)
// ============================================================================

export interface AccountingSystemInput {
  sales?: any[];
  purchases?: any[];
  payments?: any[];
  transfers?: any[];
  summaries?: any[];
  returns?: any[];
  products?: any[];
  expenses?: any[];
  subDbShipments?: any[];
  subDbs?: any[];
  supplierClaims?: any[];
  claims?: any[];
  customers?: any[];
  suppliers?: any[];
  staff?: any[];
  accounts?: any[];
  ledgerEntries?: any[];
  stockMovements?: any[];
  stockAdjustments?: any[];
  fixedAssets?: any[];
  loans?: any[];
  incomeCategories?: any[];
  startDate?: string;
  endDate?: string;
}

function resolveProductCost(productId: string | undefined, products: any[], fallbackCost?: any): number {
  const prod = products.find((p: any) => p.id === productId);
  return Number(prod?.cost ?? prod?.costPrice ?? prod?.purchasePrice ?? fallbackCost ?? 0) || 0;
}

export function buildJournalEntriesFromSystem(input: AccountingSystemInput): JournalEntry[] {
  const {
    sales = [],
    purchases = [],
    payments = [],
    transfers = [],
    summaries = [],
    returns = [],
    products = [],
    expenses = [],
    subDbShipments = [],
    claims: claimsAlias = [],
    supplierClaims = claimsAlias,
    accounts = [],
    customers = [],
    suppliers = [],
    staff = [],
    incomeCategories = [],
    startDate,
    endDate,
  } = input;

  const journals: JournalEntry[] = [];
  const nonIncomeParties = new Set<string>([
    ...customers.map((c: any) => String(c.id)),
    ...suppliers.map((s: any) => String(s.id)),
    ...staff.map((st: any) => String(st.id)),
  ]);

  const inRange = (d: string) => {
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  };

  // 1. PURCHASES (Approved)
  purchases.forEach((pur: any) => {
    if (!pur || pur.status === "rejected" || pur.status === "reversed" || pur.approved === false) return;
    if (pur.approvalStatus === "Cancelled" || pur.approvalStatus === "Reversed") return;
    const d = normalizeDate(pur.date);
    if (!inRange(d)) return;
    const amt = roundCurrency(Number(pur.totalAmount || pur.grandTotal || pur.total || 0));
    if (amt <= 0) return;
    journals.push(
      createJournalEntry({
        id: `jrn_pur_${pur.id}`,
        journalKey: `pur:${pur.id}`,
        eventType: "PURCHASE",
        date: d,
        referenceType: "purchase",
        referenceId: pur.id,
        description: `Purchase #${String(pur.invoiceNo || pur.id).slice(-6)}`,
        lines: [
          makeJournalLine("1110", "DEBIT", amt, { partyId: pur.supplierId, partyType: "SUPPLIER" }),
          makeJournalLine("2010", "CREDIT", amt, { partyId: pur.supplierId, partyType: "SUPPLIER" }),
        ],
      })
    );
  });

  // 2. POS SALES (Approved, non-settlement)
  sales.forEach((sale: any) => {
    if (!sale || sale.settlementManaged) return;
    if (sale.status === "rejected" || sale.status === "pending_approval" || sale.status === "reversed" || sale.approved === false) return;
    if (sale.approvalStatus === "Cancelled" || sale.approvalStatus === "Reversed") return;
    const d = normalizeDate(sale.date);
    if (!inRange(d)) return;

    let rev = 0;
    let cogs = 0;
    (sale.items || []).forEach((item: any) => {
      const qty = Number(item.qty || item.quantity || 0);
      const price = Number(item.price || 0);
      const cost = resolveProductCost(item.productId || item.id, products, item.cost);
      rev += qty * price;
      cogs += qty * cost;
    });
    if (rev === 0) rev = Number(sale.total || sale.totalAmount || sale.grandTotal || 0);
    rev = roundCurrency(rev);
    cogs = roundCurrency(cogs);
    if (rev <= 0 && cogs <= 0) return;

    const lines: JournalLine[] = [];
    if (rev > 0) {
      lines.push(makeJournalLine("1210", "DEBIT", rev, { partyId: sale.customerId, partyType: "CUSTOMER" }));
      lines.push(makeJournalLine("4010", "CREDIT", rev, { partyId: sale.customerId, partyType: "CUSTOMER" }));
    }
    if (cogs > 0) {
      lines.push(makeJournalLine("5010", "DEBIT", cogs));
      lines.push(makeJournalLine("1110", "CREDIT", cogs));
    }
    if (lines.length >= 2) {
      journals.push(
        createJournalEntry({
          id: `jrn_sale_${sale.id}`,
          journalKey: `sale:${sale.id}`,
          eventType: "SALE_POS",
          date: d,
          referenceType: "sale",
          referenceId: sale.id,
          description: `POS Sale #${String(sale.id).slice(-6)}`,
          lines,
        })
      );
    }
  });

  // 3. SETTLED ROUTE SUMMARIES
  summaries.forEach((s: any) => {
    if (!s || s.status !== "settled" || s.approved === false) return;
    const d = normalizeDate(s.settlementDate || s.date);
    if (!inRange(d)) return;

    const freeQtyMap: Record<string, number> = {};
    (s.freeItems || []).forEach((f: any) => {
      freeQtyMap[f.productId] = (freeQtyMap[f.productId] || 0) + Number(f.quantity || f.qty || 0);
    });
    const dmgQtyMap: Record<string, number> = {};
    (s.damageItems || []).forEach((dm: any) => {
      dmgQtyMap[dm.productId] = (dmgQtyMap[dm.productId] || 0) + Number(dm.quantity || 0);
    });

    let netRevenue = 0;
    let cogs = 0;
    (s.items || []).forEach((item: any) => {
      const assignedQty = Number(item.totalPieces ?? item.qty ?? 0);
      const freshRet = Number(item.returns || 0);
      const hasExplicitReconciled = item.soldQty !== undefined && item.damage !== undefined;
      const vanDmg =
        item.damage !== undefined
          ? Number(item.damage || 0)
          : Math.min(dmgQtyMap[item.productId] || 0, Math.max(0, assignedQty - freshRet));
      const totalSold = hasExplicitReconciled
        ? Math.max(0, Number(item.soldQty || 0))
        : Math.max(0, assignedQty - freshRet - vanDmg);
      const freeQty = freeQtyMap[item.productId] || 0;
      const netSold = Math.max(0, totalSold - freeQty);

      const sellPrice = Number(item.price || 0);
      const cost = resolveProductCost(item.productId, products, item.cost);
      netRevenue += netSold * sellPrice;
      cogs += netSold * cost;
    });

    netRevenue = roundCurrency(netRevenue);
    cogs = roundCurrency(cogs);
    if (netRevenue <= 0 && cogs <= 0) return;

    const lines: JournalLine[] = [];
    if (netRevenue > 0) {
      lines.push(makeJournalLine("1050", "DEBIT", netRevenue, { partyId: s.dsrId, partyType: "DSR", narration: "DSR Route Settlement Due" }));
      lines.push(makeJournalLine("4010", "CREDIT", netRevenue, { partyId: s.dsrId, partyType: "DSR" }));
    }
    if (cogs > 0) {
      lines.push(makeJournalLine("5010", "DEBIT", cogs));
      lines.push(makeJournalLine("1120", "CREDIT", cogs));
    }
    journals.push(
      createJournalEntry({
        id: `jrn_settle_${s.id}`,
        journalKey: `settlement:${s.id}`,
        eventType: "SALE_SETTLEMENT",
        date: d,
        referenceType: "settlement",
        referenceId: s.id,
        description: `Route Settlement #${String(s.id).slice(-6)}`,
        lines,
      })
    );

    // Route expenses embedded in settled summary
    const routeExp = roundCurrency((s.expenses || []).reduce((sum: number, e: any) => sum + Number(e.amount || 0), 0));
    if (routeExp > 0) {
      journals.push(
        createJournalEntry({
          id: `jrn_settle_exp_${s.id}`,
          journalKey: `settlement_exp:${s.id}`,
          eventType: "OPERATING_EXPENSE",
          date: d,
          referenceType: "settlement",
          referenceId: s.id,
          description: `DSR Route Expenses #${String(s.id).slice(-6)}`,
          lines: [
            makeJournalLine("5110", "DEBIT", routeExp),
            makeJournalLine("1050", "CREDIT", routeExp, { partyId: s.dsrId, partyType: "DSR" }),
          ],
        })
      );
    }
  });

  // 4. SALES RETURNS
  returns.forEach((ret: any) => {
    if (!ret || ret.status === "rejected" || ret.status === "reversed" || ret.approved === false) return;
    const d = normalizeDate(ret.date);
    if (!inRange(d)) return;
    const amt = roundCurrency(Number(ret.amount || 0));
    if (amt <= 0) return;
    journals.push(
      createJournalEntry({
        id: `jrn_ret_${ret.id}`,
        journalKey: `return:${ret.id}`,
        eventType: "SALES_RETURN",
        date: d,
        referenceType: "return",
        referenceId: ret.id,
        description: `Sales Return #${String(ret.id).slice(-6)}`,
        lines: [
          makeJournalLine("4020", "DEBIT", amt, { partyId: ret.customerId, partyType: "CUSTOMER" }),
          makeJournalLine("1210", "CREDIT", amt, { partyId: ret.customerId, partyType: "CUSTOMER" }),
        ],
      })
    );
  });

  // 5. APPROVED PAYMENTS (Customer Collections, Supplier Payments, Expenses, Other Income, Capital, Drawings)
  payments.forEach((p: any) => {
    if (!p || p.status === "pending_approval" || p.status === "rejected" || p.status === "reversed" || p.approved === false) return;
    if (p.approvalStatus === "Cancelled" || p.approvalStatus === "Reversed") return;
    const d = normalizeDate(p.date);
    if (!inRange(d)) return;
    const amt = roundCurrency(Number(p.amount || 0));
    if (amt <= 0) return;

    const cashCoa = resolveCashCoaCode(p.accountId, accounts, p.custodyStage);

    if (p.type === "in") {
      if (isCapitalInjectionPayment(p)) {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "CAPITAL_INJECTION",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || "Capital Injection",
            lines: [
              makeJournalLine(cashCoa, "DEBIT", amt),
              makeJournalLine("3020", "CREDIT", amt),
            ],
          })
        );
      } else if (isGenuineIncomePayment(p, incomeCategories, nonIncomeParties)) {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "OTHER_INCOME",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || p.category || "Others Income",
            lines: [
              makeJournalLine(cashCoa, "DEBIT", amt),
              makeJournalLine("4120", "CREDIT", amt),
            ],
          })
        );
      } else if (p.claimManaged || p.category === "Claim Cash Refund") {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "CLAIM_RECOVERY_CASH",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || "Claim Cash Refund",
            lines: [
              makeJournalLine(cashCoa, "DEBIT", amt),
              makeJournalLine("1230", "CREDIT", amt, { partyId: p.claimId || p.entityId, partyType: "CLAIM" }),
            ],
          })
        );
      } else if (p.category === "Sub-DB Collection") {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "CUSTOMER_COLLECTION_CASH_BANK",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || "Sub-DB Collection",
            lines: [
              makeJournalLine(cashCoa, "DEBIT", amt),
              makeJournalLine("1220", "CREDIT", amt, { partyId: p.entityId, partyType: "SUB_DB" }),
            ],
          })
        );
      } else if (p.custodyStage === "COLLECTOR") {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "CUSTOMER_COLLECTION_COLLECTOR",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || "Collector Receipt",
            lines: [
              makeJournalLine("1050", "DEBIT", amt, { partyId: p.collectorId, partyType: "DSR" }),
              makeJournalLine("1210", "CREDIT", amt, { partyId: p.entityId, partyType: "CUSTOMER" }),
            ],
          })
        );
      } else {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "CUSTOMER_COLLECTION_CASH_BANK",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || "Customer Due Collection",
            lines: [
              makeJournalLine(cashCoa, "DEBIT", amt),
              makeJournalLine("1210", "CREDIT", amt, { partyId: p.entityId, partyType: "CUSTOMER" }),
            ],
          })
        );
      }
    } else if (p.type === "out") {
      if (p.category === "Supplier Payment" || p.category === "সাপ্লায়ার পেমেন্ট") {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "SUPPLIER_PAYMENT",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || "Supplier Payment",
            lines: [
              makeJournalLine("2010", "DEBIT", amt, { partyId: p.entityId, partyType: "SUPPLIER" }),
              makeJournalLine(cashCoa, "CREDIT", amt),
            ],
          })
        );
      } else if (isOwnerDrawingPayment(p)) {
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: "OWNER_DRAWING",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || "Owner Drawing",
            lines: [
              makeJournalLine("3030", "DEBIT", amt),
              makeJournalLine(cashCoa, "CREDIT", amt),
            ],
          })
        );
      } else if (isOperatingExpensePayment(p)) {
        const expCoa = isSalaryCategoryOrText(p.category, p.description) ? "5120" : "5130";
        journals.push(
          createJournalEntry({
            id: `jrn_pay_${p.id}`,
            journalKey: `pay:${p.id}`,
            eventType: expCoa === "5120" ? "PAYROLL_SALARY" : "OPERATING_EXPENSE",
            date: d,
            referenceType: "payment",
            referenceId: p.id,
            description: p.description || p.category || "Expense",
            lines: [
              makeJournalLine(expCoa, "DEBIT", amt),
              makeJournalLine(cashCoa, "CREDIT", amt),
            ],
          })
        );
      }
    }
  });

  // 6. SHARED EXPENSES COLLECTION (Deduplicated)
  const settledSummaryIds = new Set(summaries.filter((s: any) => s.status === "settled").map((s: any) => s.id));
  const NON_EXPENSE_DSR_CATEGORIES = new Set([
    "নষ্ট ও ড্যামেজ পণ্য ফেরত",
    "ফ্রি ও উপহার সামগ্রী বিতরণ",
    "স্পেশাল ক্যাশ ডিসকাউন্ট",
  ]);
  expenses.forEach((e: any) => {
    if (!e || e.status === "rejected" || e.status === "reversed") return;
    if (e.refId && settledSummaryIds.has(e.refId)) return;
    if (e.settlementManaged && e.source === "DSR") return;
    if (e.source === "DSR" && NON_EXPENSE_DSR_CATEGORIES.has(e.category)) return;
    const isDup = payments.some((p: any) => p.id === e.id || (p.createdAt && e.createdAt && p.createdAt === e.createdAt));
    if (isDup) return;
    const d = normalizeDate(e.date);
    if (!inRange(d)) return;
    const amt = roundCurrency(Number(e.amount || 0));
    if (amt <= 0) return;

    const expCoa = isSalaryCategoryOrText(e.category, e.description)
      ? "5120"
      : e.source === "DSR"
      ? "5110"
      : "5130";
    const cashCoa = resolveCashCoaCode(e.accountId, accounts);
    journals.push(
      createJournalEntry({
        id: `jrn_exp_${e.id}`,
        journalKey: `exp:${e.id}`,
        eventType: expCoa === "5120" ? "PAYROLL_SALARY" : "OPERATING_EXPENSE",
        date: d,
        referenceType: "expense",
        referenceId: e.id,
        description: e.description || e.category || "Operating Expense",
        lines: [
          makeJournalLine(expCoa, "DEBIT", amt),
          makeJournalLine(cashCoa, "CREDIT", amt),
        ],
      })
    );
  });

  // 7. CUSTODY TRANSFERS (Approved)
  transfers.forEach((tr: any) => {
    if (!tr || tr.status === "pending_approval" || tr.status === "rejected" || tr.status === "reversed" || tr.approved === false) return;
    if (tr.approvalStatus === "Cancelled" || tr.approvalStatus === "Reversed") return;
    const d = normalizeDate(tr.date);
    if (!inRange(d)) return;
    const amt = roundCurrency(Number(tr.amount || 0));
    if (amt <= 0) return;
    const toCoa = resolveCashCoaCode(tr.toAccountId, accounts);
    const fromCoa =
      tr.transferType === "COLLECTOR_TO_MANAGER"
        ? "1050"
        : resolveCashCoaCode(tr.fromAccountId, accounts);
    if (toCoa === fromCoa) {
      // Intragroup transfer between same COA type still records balanced contra for audit clarity
      journals.push(
        createJournalEntry({
          id: `jrn_tr_${tr.id}`,
          journalKey: `transfer:${tr.id}`,
          eventType: "CUSTODY_HANDOVER",
          date: d,
          referenceType: "transfer",
          referenceId: tr.id,
          description: tr.description || `Transfer ${tr.fromAccountName || fromCoa} -> ${tr.toAccountName || toCoa}`,
          lines: [
            makeJournalLine(toCoa, "DEBIT", amt, { narration: tr.toAccountName || "Destination" }),
            makeJournalLine(fromCoa, "CREDIT", amt, { narration: tr.fromAccountName || "Source" }),
          ],
        })
      );
    } else {
      journals.push(
        createJournalEntry({
          id: `jrn_tr_${tr.id}`,
          journalKey: `transfer:${tr.id}`,
          eventType: "CUSTODY_HANDOVER",
          date: d,
          referenceType: "transfer",
          referenceId: tr.id,
          description: tr.description || "Cash Custody Handover",
          lines: [
            makeJournalLine(toCoa, "DEBIT", amt),
            makeJournalLine(fromCoa, "CREDIT", amt, { partyId: tr.collectorId, partyType: tr.collectorId ? "DSR" : undefined }),
          ],
        })
      );
    }
  });

  // 8. SUB-DB MARGIN & COMMISSION
  subDbShipments.forEach((ship: any) => {
    if (!ship) return;
    const d = normalizeDate(ship.date);
    if (!inRange(d)) return;
    const profit = roundCurrency(Number(ship.totalSubDbProfit || 0));
    if (profit <= 0) return;
    journals.push(
      createJournalEntry({
        id: `jrn_subdb_${ship.id}`,
        journalKey: `subdb:${ship.id}`,
        eventType: "SUBDB_SHIPMENT",
        date: d,
        referenceType: "subdb_shipment",
        referenceId: ship.id,
        description: `Sub-DB Commission (${ship.subDbName || ship.subDbId || "SubDB"})`,
        lines: [
          makeJournalLine("1220", "DEBIT", profit, { partyId: ship.subDbId, partyType: "SUB_DB" }),
          makeJournalLine("4110", "CREDIT", profit, { partyId: ship.subDbId, partyType: "SUB_DB" }),
        ],
      })
    );
  });

  // 9. SUPPLIER CLAIMS ACCRUAL & SHORTAGE LOSS
  supplierClaims.forEach((cl: any) => {
    if (!cl || cl.status === "rejected" || cl.status === "reversed" || cl.approvalStatus === "Cancelled" || cl.approvalStatus === "Reversed") return;
    const isApprovedClaim =
      cl.status === "approved" ||
      cl.status === "settled" ||
      cl.approvalStatus === "Approved" ||
      cl.approvalStatus === "Posted" ||
      cl.ledgerAccrualPosted;
    if (!isApprovedClaim) return;

    const d = normalizeDate(cl.date);
    const accrualAmt = roundCurrency(Number(cl.approvedAmount ?? cl.amount ?? cl.totalAmount ?? 0));
    if (accrualAmt > 0 && inRange(d)) {
      const creditCoa = cl.type === "Damage Claim" ? "1140" : "5140";
      journals.push(
        createJournalEntry({
          id: `jrn_cl_acc_${cl.id}`,
          journalKey: `claim_acc:${cl.id}`,
          eventType: "CLAIM_ACCRUAL",
          date: d,
          referenceType: "claim",
          referenceId: cl.id,
          description: `Claim Accrual (${cl.type}) - ${cl.supplierName || ""}`,
          lines: [
            makeJournalLine("1230", "DEBIT", accrualAmt, { partyId: cl.supplierId, partyType: "SUPPLIER" }),
            makeJournalLine(creditCoa, "CREDIT", accrualAmt, { partyId: cl.supplierId, partyType: "SUPPLIER" }),
          ],
        })
      );
    }

    const hist = Array.isArray(cl.settlementHistory) ? cl.settlementHistory : [];
    if (hist.length > 0) {
      hist.forEach((ev: any, idx: number) => {
        const evDate = normalizeDate(ev.date || cl.date);
        if (!inRange(evDate)) return;
        const shrt = roundCurrency(Number(ev.shortageAmount || 0));
        if (shrt > 0) {
          journals.push(
            createJournalEntry({
              id: `jrn_cl_shrt_${cl.id}_${idx}`,
              journalKey: `claim_short:${cl.id}:${idx}`,
              eventType: "CLAIM_SHORTAGE_LOSS",
              date: evDate,
              referenceType: "claim",
              referenceId: cl.id,
              description: `Claim Shortage Loss (${cl.type})`,
              lines: [
                makeJournalLine("5150", "DEBIT", shrt, { partyId: cl.supplierId, partyType: "SUPPLIER" }),
                makeJournalLine("1230", "CREDIT", shrt, { partyId: cl.supplierId, partyType: "SUPPLIER" }),
              ],
            })
          );
        }
        const rec = roundCurrency(Number(ev.recoveredAmount || 0));
        if (rec > 0 && ev.method === "SUPPLIER_CREDIT") {
          journals.push(
            createJournalEntry({
              id: `jrn_cl_sup_${cl.id}_${idx}`,
              journalKey: `claim_sup:${cl.id}:${idx}`,
              eventType: "CLAIM_RECOVERY_SUPPLIER_CREDIT",
              date: evDate,
              referenceType: "claim",
              referenceId: cl.id,
              description: `Claim Settled via Supplier Credit (${cl.type})`,
              lines: [
                makeJournalLine("2010", "DEBIT", rec, { partyId: cl.supplierId, partyType: "SUPPLIER" }),
                makeJournalLine("1230", "CREDIT", rec, { partyId: cl.supplierId, partyType: "SUPPLIER" }),
              ],
            })
          );
        } else if (rec > 0 && ev.method === "REPLACEMENT_STOCK") {
          journals.push(
            createJournalEntry({
              id: `jrn_cl_stk_${cl.id}_${idx}`,
              journalKey: `claim_stk:${cl.id}:${idx}`,
              eventType: "CLAIM_RECOVERY_STOCK",
              date: evDate,
              referenceType: "claim",
              referenceId: cl.id,
              description: `Claim Settled via Replacement Stock (${cl.type})`,
              lines: [
                makeJournalLine("1110", "DEBIT", rec),
                makeJournalLine("1230", "CREDIT", rec, { partyId: cl.supplierId, partyType: "SUPPLIER" }),
              ],
            })
          );
        }
      });
    } else if (Number(cl.shortageAmount || 0) > 0) {
      const sDate = normalizeDate(cl.lastSettledAt || cl.date);
      if (inRange(sDate)) {
        const shrt = roundCurrency(Number(cl.shortageAmount || 0));
        journals.push(
          createJournalEntry({
            id: `jrn_cl_shrt_${cl.id}`,
            journalKey: `claim_short:${cl.id}`,
            eventType: "CLAIM_SHORTAGE_LOSS",
            date: sDate,
            referenceType: "claim",
            referenceId: cl.id,
            description: `Claim Shortage Loss (${cl.type})`,
            lines: [
              makeJournalLine("5150", "DEBIT", shrt),
              makeJournalLine("1230", "CREDIT", shrt),
            ],
          })
        );
      }
    }
  });

  return journals.sort((a, b) => a.timestamp - b.timestamp);
}

// ============================================================================
// 6. TRIAL BALANCE GENERATOR
// ============================================================================

export function generateTrialBalance(
  journals: JournalEntry[],
  asOfDate: string = new Date().toISOString().split("T")[0]
): TrialBalanceReport {
  const debitMap = new Map<string, number>();
  const creditMap = new Map<string, number>();
  let unbalancedJournalCount = 0;

  const posted = (journals || []).filter(
    (j) =>
      j &&
      j.approvalStatus !== "Draft" &&
      j.approvalStatus !== "Submitted" &&
      j.approvalStatus !== "Cancelled"
  );

  posted.forEach((j) => {
    if (!j.isBalanced) unbalancedJournalCount += 1;
    (j.lines || []).forEach((line) => {
      debitMap.set(line.accountCode, roundCurrency((debitMap.get(line.accountCode) || 0) + line.debit));
      creditMap.set(line.accountCode, roundCurrency((creditMap.get(line.accountCode) || 0) + line.credit));
    });
  });

  const lines: TrialBalanceLine[] = CHART_OF_ACCOUNTS.map((coa) => {
    const totalDebit = debitMap.get(coa.code) || 0;
    const totalCredit = creditMap.get(coa.code) || 0;
    const netBalance =
      coa.normalBalance === "DEBIT"
        ? roundCurrency(totalDebit - totalCredit)
        : roundCurrency(totalCredit - totalDebit);
    return {
      accountCode: coa.code,
      accountName: coa.name,
      accountNameBn: coa.nameBn,
      classification: coa.classification,
      normalBalance: coa.normalBalance,
      totalDebit,
      totalCredit,
      netBalance,
    };
  }).filter((l) => l.totalDebit > 0 || l.totalCredit > 0);

  const totalDebit = roundCurrency(lines.reduce((s, l) => s + l.totalDebit, 0));
  const totalCredit = roundCurrency(lines.reduce((s, l) => s + l.totalCredit, 0));
  const imbalance = roundCurrency(Math.abs(totalDebit - totalCredit));

  return {
    asOfDate,
    lines,
    totalDebit,
    totalCredit,
    imbalance,
    isBalanced: imbalance <= 0.01 && unbalancedJournalCount === 0,
    journalCount: posted.length,
    unbalancedJournalCount,
  };
}

// ============================================================================
// 7. PROFIT & LOSS ENGINE (SINGLE SOURCE OF TRUTH)
// ============================================================================

export interface AccountingProfitLossReport {
  startDate: string;
  endDate: string;
  // Revenue & Margin
  grossPosSales: number;
  grossRouteSales: number;
  salesReturnsAmount: number;
  salesRevenue: number;
  cogs: number;
  salesGrossProfit: number;
  grossMarginPct: number;
  // Supplementary Income (Strictly genuine income, NEVER customer/claim/capital collections)
  subDepotCommission: number;
  otherIncome: number;
  totalOthersIncome: number;
  incomeByCategory: Record<string, number>;
  // Operating Expenses & Losses
  routeExpenses: number;
  salaryExpenses: number;
  operatingExpenses: number;
  totalExpenses: number;
  claimShortageLoss: number;
  expensesByCategory: Record<string, number>;
  // Promotional Memo Items (Exempted from Net Revenue)
  freeQty: number;
  freeVal: number;
  discountGranted: number;
  // Final Profit
  netProfit: number;
  netMarginPct: number;
}

export function calculateAccountingProfitLoss(input: AccountingSystemInput): AccountingProfitLossReport {
  const {
    sales = [],
    payments = [],
    summaries = [],
    returns = [],
    products = [],
    subDbShipments = [],
    expenses = [],
    ledgerEntries = [],
    supplierClaims = input.claims || [],
    customers = [],
    suppliers = [],
    staff = [],
    incomeCategories = [],
    startDate,
    endDate,
  } = input;

  const nonIncomeParties = new Set<string>([
    ...customers.map((c: any) => String(c.id)),
    ...suppliers.map((s: any) => String(s.id)),
    ...staff.map((st: any) => String(st.id)),
  ]);

  const inRange = (rawDate: any) => {
    const d = normalizeDate(rawDate);
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  };

  // 1. Approved POS Sales (non-settlement-managed to prevent double counting)
  const filteredSales = sales.filter((s: any) => {
    if (!s || s.settlementManaged) return false;
    if (s.status === "rejected" || s.status === "pending_approval" || s.status === "reversed" || s.approved === false) return false;
    if (s.approvalStatus === "Cancelled" || s.approvalStatus === "Reversed") return false;
    return inRange(s.date);
  });

  // 2. Settled DSR Summaries
  const filteredSummaries = summaries.filter((s: any) => {
    if (!s || s.status !== "settled" || s.approved === false) return false;
    const sDate = s.settlementDate || s.date;
    return inRange(sDate);
  });

  // 3. Approved Payments
  const filteredPayments = payments.filter((p: any) => {
    if (!p || p.status === "rejected" || p.status === "pending_approval" || p.status === "reversed" || p.approved === false) return false;
    if (p.approvalStatus === "Cancelled" || p.approvalStatus === "Reversed") return false;
    return inRange(p.date);
  });

  // 4. Shared Expenses
  const filteredExpenses = expenses.filter((e: any) => {
    if (!e || e.status === "rejected" || e.status === "reversed") return false;
    return inRange(e.date);
  });

  // 5. Sub-DB Shipments
  const filteredSubDbShipments = subDbShipments.filter((s: any) => s && inRange(s.date));

  let grossPosSales = 0;
  let grossRouteSales = 0;
  let totalCOGS = 0;
  let freeQtyTotal = 0;
  let freeValTotal = 0;
  let discountGranted = 0;

  // A) POS Sales Revenue & COGS
  filteredSales.forEach((sale: any) => {
    const items = sale.items || [];
    if (items.length > 0) {
      items.forEach((item: any) => {
        const qty = Number(item.qty || item.quantity || 0);
        const sellPrice = Number(item.price || 0);
        const buyCost = resolveProductCost(item.id || item.productId, products, item.cost);
        const freeQ = Number(item.freeQty || 0);
        const disc = Number(item.discount || 0);

        grossPosSales += qty * sellPrice;
        totalCOGS += qty * buyCost;
        freeQtyTotal += freeQ;
        freeValTotal += freeQ * sellPrice;
        discountGranted += disc;
      });
    } else {
      grossPosSales += Number(sale.total || sale.totalAmount || sale.grandTotal || 0);
    }
  });

  // B) Settled DSR Summaries (Assigned = Sales + Fresh Return + Damage Return; Net Sold = Total Sold - Free Qty)
  filteredSummaries.forEach((s: any) => {
    const freeQtyMap: Record<string, number> = {};
    (s.freeItems || []).forEach((f: any) => {
      const qty = Number(f.quantity || f.qty || 0);
      freeQtyMap[f.productId] = (freeQtyMap[f.productId] || 0) + qty;
      freeQtyTotal += qty;
      const prod = products.find((p: any) => p.id === f.productId);
      freeValTotal += qty * Number(prod?.price || f.price || 0);
    });

    (s.discountItems || []).forEach((d: any) => {
      discountGranted += Number(d.discount || d.amount || 0);
    });
    if (!Array.isArray(s.discountItems) && Number(s.totalDiscountValue || 0) > 0) {
      discountGranted += Number(s.totalDiscountValue || 0);
    }

    const dmgQtyMap: Record<string, number> = {};
    (s.damageItems || []).forEach((d: any) => {
      dmgQtyMap[d.productId] = (dmgQtyMap[d.productId] || 0) + Number(d.quantity || 0);
    });

    (s.items || []).forEach((item: any) => {
      const assignedQty = Number(item.totalPieces ?? item.qty ?? 0);
      const freshRet = Number(item.returns || 0);
      const hasExplicitReconciled = item.soldQty !== undefined && item.damage !== undefined;
      const vanDmg =
        item.damage !== undefined
          ? Number(item.damage || 0)
          : Math.min(dmgQtyMap[item.productId] || 0, Math.max(0, assignedQty - freshRet));
      const totalSold = hasExplicitReconciled
        ? Math.max(0, Number(item.soldQty || 0))
        : Math.max(0, assignedQty - freshRet - vanDmg);
      const freeQty = freeQtyMap[item.productId] || 0;
      const netSold = Math.max(0, totalSold - freeQty);

      const sellPrice = Number(item.price || 0);
      const buyCost = resolveProductCost(item.productId, products, item.cost);

      grossRouteSales += netSold * sellPrice;
      totalCOGS += netSold * buyCost;
    });
  });

  // C) Sales Returns (direct return records)
  let salesReturnsAmount = 0;
  let returnedCogs = 0;
  returns.forEach((r: any) => {
    if (!r || r.status === "rejected" || r.status === "reversed" || r.approved === false) return;
    if (!inRange(r.date)) return;
    salesReturnsAmount += Number(r.amount || 0);
    const qty = Number(r.quantity || r.qty || 0);
    if (qty > 0) {
      returnedCogs += qty * resolveProductCost(r.productId, products, r.cost);
    }
  });

  const salesRevenue = roundCurrency(Math.max(0, grossPosSales + grossRouteSales - salesReturnsAmount));
  const cogs = roundCurrency(Math.max(0, totalCOGS - returnedCogs));
  // Preserve signed Gross Profit (never artificially clamp negative margin to 0)
  const salesGrossProfit = roundCurrency(salesRevenue - cogs);
  const grossMarginPct = salesRevenue > 0 ? roundCurrency((salesGrossProfit / salesRevenue) * 100) : 0;

  // D) Supplementary Income (SubDB Commission + Genuine Other Income ONLY)
  const incomeByCategory: Record<string, number> = {};
  const subDepotCommission = roundCurrency(
    filteredSubDbShipments.reduce((sum: number, s: any) => sum + Number(s.totalSubDbProfit || 0), 0)
  );
  if (subDepotCommission > 0) {
    incomeByCategory["সাব-ডিবি ইনকাম (কার্টুন কমিশন ও গাড়ি ভাড়া)"] = subDepotCommission;
  }

  let otherIncome = 0;
  const countedPaymentIds = new Set<string>();
  filteredPayments.forEach((p: any) => {
    if (isGenuineIncomePayment(p, incomeCategories, nonIncomeParties)) {
      const amt = Number(p.amount || 0);
      if (amt > 0) {
        otherIncome += amt;
        countedPaymentIds.add(p.id);
        const cat = p.category || "Others Income";
        incomeByCategory[cat] = roundCurrency((incomeByCategory[cat] || 0) + amt);
      }
    }
  });

  // Check Universal Ledger for posted BONUS_INCOME / INCENTIVE_INCOME / OTHER_INCOME not tied to already counted payment
  (ledgerEntries || [])
    .map(normalizeLedgerEntry)
    .filter((e): e is NonNullable<typeof e> => Boolean(e))
    .filter(
      (e) =>
        isPostedLedgerEntry(e) &&
        (e.entryType === "BONUS_INCOME" || e.entryType === "INCENTIVE_INCOME" || e.entryType === "OTHER_INCOME") &&
        (!startDate || e.date >= startDate) &&
        (!endDate || e.date <= endDate)
    )
    .forEach((e) => {
      if (e.referenceType === "payment" && countedPaymentIds.has(e.referenceId)) return;
      if (e.ledgerType === "CASH" && e.debit > 0) {
        const amt = Number(e.debit || 0);
        otherIncome += amt;
        const cat = e.expenseCategory || (e.entryType === "BONUS_INCOME" ? "Bonus Income" : "Others Income");
        incomeByCategory[cat] = roundCurrency((incomeByCategory[cat] || 0) + amt);
      }
    });

  otherIncome = roundCurrency(otherIncome);
  const totalOthersIncome = roundCurrency(subDepotCommission + otherIncome);

  // E) Operating Expenses (Route Expenses + Approved Out-Payments + Shared Expenses)
  const expensesByCategory: Record<string, number> = {};
  let routeExpenses = 0;
  let salaryExpenses = 0;
  let operatingExpenses = 0;

  filteredSummaries.forEach((s: any) => {
    (s.expenses || []).forEach((ex: any) => {
      const amt = Number(ex.amount || 0);
      if (amt <= 0) return;
      routeExpenses += amt;
      const cat = ex.category || ex.title || "রুট পরিচালন খরচ";
      expensesByCategory[cat] = roundCurrency((expensesByCategory[cat] || 0) + amt);
    });
  });

  filteredPayments.forEach((p: any) => {
    if (!isOperatingExpensePayment(p)) return;
    const amt = Number(p.amount || 0);
    if (amt <= 0) return;
    const cat = p.category || "অন্যান্য পরিচালন খরচ";
    expensesByCategory[cat] = roundCurrency((expensesByCategory[cat] || 0) + amt);
    if (isSalaryCategoryOrText(p.category, p.description)) {
      salaryExpenses += amt;
    } else {
      operatingExpenses += amt;
    }
  });

  const settledSummaryIds = new Set(filteredSummaries.map((s: any) => s.id));
  const NON_EXPENSE_DSR_CATEGORIES = new Set([
    "নষ্ট ও ড্যামেজ পণ্য ফেরত",
    "ফ্রি ও উপহার সামগ্রী বিতরণ",
    "স্পেশাল ক্যাশ ডিসকাউন্ট",
  ]);
  filteredExpenses.forEach((e: any) => {
    if (e.refId && settledSummaryIds.has(e.refId)) return;
    if (e.settlementManaged && e.source === "DSR") return;
    if (e.source === "DSR" && NON_EXPENSE_DSR_CATEGORIES.has(e.category)) return;
    const isAlreadyCounted = filteredPayments.some(
      (p: any) => p.id === e.id || (p.createdAt && e.createdAt && p.createdAt === e.createdAt)
    );
    if (isAlreadyCounted) return;

    const amt = Number(e.amount || 0);
    if (amt <= 0) return;
    const cat = e.category || "অন্যান্য খরচ";
    expensesByCategory[cat] = roundCurrency((expensesByCategory[cat] || 0) + amt);
    if (isSalaryCategoryOrText(e.category, e.description)) {
      salaryExpenses += amt;
    } else if (e.source === "DSR") {
      routeExpenses += amt;
    } else {
      operatingExpenses += amt;
    }
  });

  routeExpenses = roundCurrency(routeExpenses);
  salaryExpenses = roundCurrency(salaryExpenses);
  operatingExpenses = roundCurrency(operatingExpenses);
  const totalExpenses = roundCurrency(routeExpenses + salaryExpenses + operatingExpenses);

  // F) Claim Shortage Loss (Blueprint: ONLY Claim Shortage is Loss; Claims Receivable is Asset)
  let claimShortageLoss = 0;
  const hasClaimLedger = Array.isArray(ledgerEntries) && ledgerEntries.some((e: any) => e?.ledgerType === "CLAIM");
  if (hasClaimLedger) {
    claimShortageLoss = generateClaimLedger(ledgerEntries, { startDate, endDate }).totalShortageLoss;
  } else if (Array.isArray(supplierClaims) && supplierClaims.length > 0) {
    supplierClaims.forEach((cl: any) => {
      if (cl.status === "rejected" || cl.status === "reversed" || cl.approvalStatus === "Cancelled" || cl.approvalStatus === "Reversed") return;
      const hist = Array.isArray(cl.settlementHistory) ? cl.settlementHistory : [];
      if (hist.length > 0) {
        hist.forEach((ev: any) => {
          const evDate = normalizeDate(ev.date || cl.date);
          if (startDate && evDate < startDate) return;
          if (endDate && evDate > endDate) return;
          claimShortageLoss += Number(ev.shortageAmount || 0);
        });
      } else if (Number(cl.shortageAmount || 0) > 0) {
        const sDate = normalizeDate(cl.lastSettledAt || cl.date);
        if (startDate && sDate < startDate) return;
        if (endDate && sDate > endDate) return;
        claimShortageLoss += Number(cl.shortageAmount || 0);
      }
    });
  }
  claimShortageLoss = roundCurrency(claimShortageLoss);
  if (claimShortageLoss > 0) {
    expensesByCategory["ক্লেম শর্টেজ ক্ষতি (Claim Shortage Loss)"] = claimShortageLoss;
  }

  // G) Final Net Profit
  const netProfit = roundCurrency(salesGrossProfit + totalOthersIncome - totalExpenses - claimShortageLoss);
  const netMarginPct = salesRevenue > 0 ? roundCurrency((netProfit / salesRevenue) * 100) : 0;

  return {
    startDate: startDate || "ALL",
    endDate: endDate || new Date().toISOString().split("T")[0],
    grossPosSales: roundCurrency(grossPosSales),
    grossRouteSales: roundCurrency(grossRouteSales),
    salesReturnsAmount: roundCurrency(salesReturnsAmount),
    salesRevenue,
    cogs,
    salesGrossProfit,
    grossMarginPct,
    subDepotCommission,
    otherIncome,
    totalOthersIncome,
    incomeByCategory,
    routeExpenses,
    salaryExpenses,
    operatingExpenses,
    totalExpenses,
    claimShortageLoss,
    expensesByCategory,
    freeQty: freeQtyTotal,
    freeVal: roundCurrency(freeValTotal),
    discountGranted: roundCurrency(discountGranted),
    netProfit,
    netMarginPct,
  };
}

// ============================================================================
// 8. INVESTMENT & BALANCE SHEET ENGINE (NET CAPITAL = ASSETS - LIABILITIES)
// ============================================================================

export interface AccountingInvestmentReport {
  asOfDate: string;
  // 5-Pool Inventory Valuation at Cost
  inventoryByPool: ProductStockPools & { totalInventoryValuation: number };
  // Cash & Custody Chain
  cashAndCustody: {
    collectorCustody: number;
    managerCash: number;
    adminCash: number;
    bankBalances: number;
    mobileBalances: number;
    liquidCashInHand: number;
    totalCashAndBank: number;
    totalWithCollector: number;
  };
  // Receivables (Assets)
  receivables: {
    customerReceivables: number;
    subDbReceivables: number;
    claimsReceivable: number;
    pendingApprovalClaims: number;
    staffAdvances: number;
    totalReceivables: number;
  };
  // Fixed Assets & Deposits
  fixedAndDeposits: {
    fixedAssetsValue: number;
    securityDeposits: number;
    officeGodownAdvance: number;
    totalFixedAndDeposits: number;
  };
  totalGrossAssets: number;
  // Liabilities
  liabilities: {
    supplierPayables: number;
    customerAdvances: number;
    staffPayables: number;
    loansPayable: number;
    totalLiabilities: number;
  };
  // Net Business Investment (Total Owner Equity)
  netInvestment: number;
  // Equity Attribution
  equityAttribution: {
    openingCapital: number;
    additionalCapitalInjections: number;
    ownerDrawings: number;
    retainedNetProfit: number;
    impliedReconciliationReserve: number;
    totalEquity: number;
  };
  isAccountingEquationBalanced: boolean;
}

export function calculateBusinessInvestment(
  input: AccountingSystemInput & {
    manualAssets?: {
      depositMoney?: number;
      furnitureTransport?: number;
      officeGodownAdvance?: number;
    };
  }
): AccountingInvestmentReport {
  const {
    products = [],
    stockMovements = [],
    ledgerEntries = [],
    accounts = [],
    payments = [],
    transfers = [],
    summaries = [],
    customers = [],
    suppliers = [],
    staff = [],
    subDbs = [],
    supplierClaims = input.claims || [],
    fixedAssets = [],
    loans = [],
    manualAssets = {},
    endDate = new Date().toISOString().split("T")[0],
  } = input;

  // 1. 5-Pool Inventory Valuation at Purchase Cost
  let Fresh = 0;
  let Reserved = 0;
  let Damage = 0;
  let Claim = 0;
  let SubDB = 0;

  products.forEach((p: any) => {
    const hasMovs = stockMovements.some((m: any) => m.productId === p.id);
    const pools = hasMovs ? calculateAllProductPools(stockMovements, p.id) : getProductStockPools(p);
    const cost = Number(p.cost ?? p.costPrice ?? p.purchasePrice ?? p.price ?? 0) || 0;
    if (pools.Fresh > 0) Fresh += pools.Fresh * cost;
    if (pools.Reserved > 0) Reserved += pools.Reserved * cost;
    if (pools.Damage > 0) Damage += pools.Damage * cost;
    if (pools.Claim > 0) Claim += pools.Claim * cost;
    if (pools.SubDB > 0) SubDB += pools.SubDB * cost;
  });

  Fresh = roundCurrency(Fresh);
  Reserved = roundCurrency(Reserved);
  Damage = roundCurrency(Damage);
  Claim = roundCurrency(Claim);
  SubDB = roundCurrency(SubDB);
  const totalInventoryValuation = roundCurrency(Fresh + Reserved + Damage + Claim + SubDB);

  // 2. Cash & Custody Chain from collectionEngine + ledger_entries
  const hasCashLedger = ledgerEntries.some((e: any) => e?.ledgerType === "CASH" || e?.ledgerType === "DSR");
  const custodyRecon = reconcileCashAndCustody({
    ledgerEntries,
    accounts,
    payments,
    transfers,
    summaries,
    selectedDate: endDate,
  });

  let collectorCustody = custodyRecon.custodyPipeline.collectorHolding;
  let managerCash = custodyRecon.custodyPipeline.managerHolding;
  let adminCash = custodyRecon.custodyPipeline.adminHolding;
  let bankBalances = custodyRecon.custodyPipeline.bankHolding;
  let mobileBalances = custodyRecon.custodyPipeline.mobileHolding;

  if (!hasCashLedger && accounts.length > 0) {
    // Fallback to account stored balances only if ledger has zero cash/DSR entries yet
    managerCash = 0;
    adminCash = 0;
    bankBalances = 0;
    mobileBalances = 0;
    const snapshots = computeAccountBalancesFromLedger([], accounts);
    snapshots.forEach((acc) => {
      const bal = acc.storedBalance;
      if (acc.role === "BANK") bankBalances += bal;
      else if (acc.role === "MOBILE") mobileBalances += bal;
      else if (acc.role === "ADMIN") adminCash += bal;
      else managerCash += bal;
    });
  }

  collectorCustody = roundCurrency(Math.max(0, collectorCustody));
  managerCash = roundCurrency(managerCash);
  adminCash = roundCurrency(adminCash);
  bankBalances = roundCurrency(bankBalances);
  mobileBalances = roundCurrency(mobileBalances);
  const liquidCashInHand = roundCurrency(managerCash + adminCash);
  const totalCashAndBank = roundCurrency(managerCash + adminCash + bankBalances + mobileBalances);
  const totalWithCollector = roundCurrency(totalCashAndBank + collectorCustody);

  // 3. Receivables & Payables from Universal Ledger (Read-Only + Opening Balance)
  let customerReceivables = 0;
  let customerAdvances = 0;
  const custLedger = generateCustomerLedger(ledgerEntries, { suppliers, endDate });
  const seenCustIds = new Set<string>();
  customers.forEach((c: any) => {
    seenCustIds.add(c.id);
    const ledgerBal = custLedger.byCustomer[c.id]?.balance || 0;
    const b = roundCurrency(Number(c.openingBalance || 0) + ledgerBal);
    if (b > 0) customerReceivables += b;
    else if (b < 0) customerAdvances += Math.abs(b);
  });
  Object.values(custLedger.byCustomer).forEach((rec) => {
    if (!seenCustIds.has(rec.partyId)) {
      if (rec.balance > 0) customerReceivables += rec.balance;
      else if (rec.balance < 0) customerAdvances += Math.abs(rec.balance);
    }
  });

  let supplierPayables = 0;
  const supLedger = generateSupplierLedger(ledgerEntries, { endDate });
  const seenSupIds = new Set<string>();
  suppliers.forEach((s: any) => {
    seenSupIds.add(s.id);
    const ledgerBal = supLedger.bySupplier[s.id]?.balance || 0;
    const b = roundCurrency(Number(s.openingBalance || 0) + ledgerBal);
    if (b > 0) supplierPayables += b;
  });
  Object.values(supLedger.bySupplier).forEach((rec) => {
    if (!seenSupIds.has(rec.partyId) && rec.balance > 0) {
      supplierPayables += rec.balance;
    }
  });

  // Staff advances vs staff payables (Read-Only from DSR Universal Ledger + Opening Balance)
  let staffAdvances = 0;
  let staffPayables = 0;
  const dsrLedger = generateDsrLedger(ledgerEntries, { endDate });
  const seenStaffIds = new Set<string>();
  staff.forEach((st: any) => {
    seenStaffIds.add(st.id);
    const ledgerBal = dsrLedger.byDsr[st.id]?.balance || 0;
    const bal = roundCurrency(Number(st.openingBalance || 0) + ledgerBal);
    if (bal < 0) staffAdvances += Math.abs(bal);
    else if (bal > 0) staffPayables += bal;
  });
  Object.values(dsrLedger.byDsr).forEach((rec) => {
    if (!seenStaffIds.has(rec.partyId)) {
      if (rec.balance < 0) staffAdvances += Math.abs(rec.balance);
      else if (rec.balance > 0) staffPayables += rec.balance;
    }
  });

  // Sub-DB receivables
  const subDbReceivables = roundCurrency(
    subDbs.reduce((sum: number, s: any) => sum + Math.max(0, Number(s.balance ?? s.due ?? 0)), 0)
  );

  // Claims Receivable Asset (from claimEngine)
  const claimSummary = calculateClaimSummary(supplierClaims, ledgerEntries);
  const claimsReceivable = roundCurrency(Math.max(0, claimSummary.totalClaimsReceivable));
  const pendingApprovalClaims = roundCurrency(Math.max(0, claimSummary.pendingApprovalValue));

  const totalReceivables = roundCurrency(
    customerReceivables + subDbReceivables + claimsReceivable + staffAdvances
  );

  // 4. Fixed Assets, Deposits & Loans
  const fixedAssetsFromDocs = fixedAssets.reduce(
    (sum: number, a: any) => sum + Math.max(0, Number(a.currentValue ?? a.value ?? a.amount ?? 0)),
    0
  );
  const fixedAssetsValue = roundCurrency(fixedAssetsFromDocs + Number(manualAssets.furnitureTransport || 0));
  const securityDeposits = roundCurrency(Number(manualAssets.depositMoney || 0));
  const officeGodownAdvance = roundCurrency(Number(manualAssets.officeGodownAdvance || 0));
  const totalFixedAndDeposits = roundCurrency(fixedAssetsValue + securityDeposits + officeGodownAdvance);

  const loansPayable = roundCurrency(
    loans
      .filter((l: any) => l.status !== "paid" && l.status !== "closed")
      .reduce((sum: number, l: any) => sum + Math.max(0, Number(l.remainingBalance ?? l.amount ?? 0)), 0)
  );

  const totalGrossAssets = roundCurrency(
    totalInventoryValuation + totalWithCollector + totalReceivables + totalFixedAndDeposits
  );
  const totalLiabilities = roundCurrency(
    supplierPayables + customerAdvances + staffPayables + loansPayable
  );
  const netInvestment = roundCurrency(totalGrossAssets - totalLiabilities);

  // 5. Equity Attribution (Opening Capital + Injections - Drawings + Retained Net Profit + Implied Reserve)
  const openingCapital = roundCurrency(
    accounts.reduce((sum: number, a: any) => sum + Number(a.openingBalance || 0), 0)
  );
  const additionalCapitalInjections = roundCurrency(
    payments
      .filter((p: any) => p.approved !== false && p.status !== "rejected" && isCapitalInjectionPayment(p))
      .reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0)
  );
  const ownerDrawings = roundCurrency(
    payments
      .filter((p: any) => p.approved !== false && p.status !== "rejected" && isOwnerDrawingPayment(p))
      .reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0)
  );

  const allTimePnL = calculateAccountingProfitLoss({
    ...input,
    startDate: undefined,
    endDate,
  });
  const retainedNetProfit = allTimePnL.netProfit;
  const attributedSubtotal = roundCurrency(
    openingCapital + additionalCapitalInjections - ownerDrawings + retainedNetProfit
  );
  const impliedReconciliationReserve = roundCurrency(netInvestment - attributedSubtotal);

  return {
    asOfDate: endDate,
    inventoryByPool: {
      Fresh,
      Reserved,
      Damage,
      Claim,
      SubDB,
      totalInventoryValuation,
    },
    cashAndCustody: {
      collectorCustody,
      managerCash,
      adminCash,
      bankBalances,
      mobileBalances,
      liquidCashInHand,
      totalCashAndBank,
      totalWithCollector,
    },
    receivables: {
      customerReceivables: roundCurrency(customerReceivables),
      subDbReceivables,
      claimsReceivable,
      pendingApprovalClaims,
      staffAdvances: roundCurrency(staffAdvances),
      totalReceivables,
    },
    fixedAndDeposits: {
      fixedAssetsValue,
      securityDeposits,
      officeGodownAdvance,
      totalFixedAndDeposits,
    },
    totalGrossAssets,
    liabilities: {
      supplierPayables: roundCurrency(supplierPayables),
      customerAdvances: roundCurrency(customerAdvances),
      staffPayables: roundCurrency(staffPayables),
      loansPayable,
      totalLiabilities,
    },
    netInvestment,
    equityAttribution: {
      openingCapital,
      additionalCapitalInjections,
      ownerDrawings,
      retainedNetProfit,
      impliedReconciliationReserve,
      totalEquity: netInvestment,
    },
    isAccountingEquationBalanced: Math.abs(totalGrossAssets - (totalLiabilities + netInvestment)) <= 0.01,
  };
}

// ============================================================================
// 9. BALANCE SHEET REPORT
// ============================================================================

export interface BalanceSheetReport {
  asOfDate: string;
  assets: {
    cashAndBank: number;
    collectorCustody: number;
    inventory5Pool: number;
    customerReceivables: number;
    subDbReceivables: number;
    claimsReceivable: number;
    staffAdvances: number;
    fixedAndDeposits: number;
    totalAssets: number;
  };
  liabilities: {
    supplierPayables: number;
    customerAdvances: number;
    staffPayables: number;
    loansPayable: number;
    totalLiabilities: number;
  };
  equity: {
    openingCapital: number;
    additionalCapitalInjections: number;
    ownerDrawings: number;
    retainedNetProfit: number;
    openingStockAndBalanceReserve: number;
    totalEquity: number;
  };
  isBalanced: boolean;
  equationDiff: number;
}

export function generateBalanceSheet(input: AccountingSystemInput): BalanceSheetReport {
  const inv = calculateBusinessInvestment(input);
  const totalAssets = inv.totalGrossAssets;
  const totalLiabilities = inv.liabilities.totalLiabilities;
  const totalEquity = inv.equityAttribution.totalEquity;
  const equationDiff = roundCurrency(Math.abs(totalAssets - (totalLiabilities + totalEquity)));

  return {
    asOfDate: inv.asOfDate,
    assets: {
      cashAndBank: inv.cashAndCustody.totalCashAndBank,
      collectorCustody: inv.cashAndCustody.collectorCustody,
      inventory5Pool: inv.inventoryByPool.totalInventoryValuation,
      customerReceivables: inv.receivables.customerReceivables,
      subDbReceivables: inv.receivables.subDbReceivables,
      claimsReceivable: inv.receivables.claimsReceivable,
      staffAdvances: inv.receivables.staffAdvances,
      fixedAndDeposits: inv.fixedAndDeposits.totalFixedAndDeposits,
      totalAssets,
    },
    liabilities: {
      ...inv.liabilities,
    },
    equity: {
      openingCapital: inv.equityAttribution.openingCapital,
      additionalCapitalInjections: inv.equityAttribution.additionalCapitalInjections,
      ownerDrawings: inv.equityAttribution.ownerDrawings,
      retainedNetProfit: inv.equityAttribution.retainedNetProfit,
      openingStockAndBalanceReserve: inv.equityAttribution.impliedReconciliationReserve,
      totalEquity,
    },
    isBalanced: equationDiff <= 0.01,
    equationDiff,
  };
}
