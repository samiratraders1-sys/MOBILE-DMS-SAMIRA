export interface Company {
  id: string;
  name: string;
  logo: string;
  address: string;
  phone: string;
  email: string;
  tradeLicense: string;
  bin: string;
  tin: string;
  currency: string;
  timezone: string;
  invoiceFooter: string;
  reportHeader: string;
  status: 'active' | 'suspended';
  createdAt: string;
}

export interface User {
  uid: string;
  name: string;
  email: string;
  roleId: string;
  companyId?: string;
}

export interface Role {
  id: string;
  name: string;
  permissions: string[];
  companyId?: string;
}

export interface Permission {
  id: string;
  description: string;
}

export interface Customer {
  id: string;
  name: string;
  companyId?: string;
  phone?: string;
  email?: string;
  address?: string;
  contactDetails?: {
    phone: string;
    email?: string;
    address?: string;
  };
  orderHistory: string[];
  deliveryPreferences?: {
    preferredTime?: string;
    deliveryInstructions?: string;
  };
}

export interface Supplier {
  id: string;
  name: string;
  company?: string;
  mobile?: string;
  phone?: string;
  email?: string;
  address?: string;
  paymentTerms?: string;
  claimPolicy?: string;
  companyId?: string;
  contactDetails?: {
    phone: string;
    email?: string;
    address?: string;
  };
  productCatalog?: {
    productId: string;
    productName: string;
    currentPrice: number;
  }[];
  notes?: string[];
}

export type ApprovalStatus =
  | "Draft"
  | "Submitted"
  | "Verified"
  | "Approved"
  | "Posted"
  | "Cancelled"
  | "Reversed";

export type UniversalLedgerCategory =
  | "CUSTOMER"
  | "SUPPLIER"
  | "DSR"
  | "MANAGER"
  | "CASH"
  | "CLAIM"
  | "EXPENSE";

export type LedgerEntryType =
  | "SALE"
  | "COLLECTION"
  | "PURCHASE"
  | "PURCHASE_RETURN"
  | "SALES_RETURN"
  | "PAYMENT_IN"
  | "PAYMENT_OUT"
  | "DSR_DUE"
  | "DSR_SETTLEMENT"
  | "MANAGER_HANDOVER"
  | "BANK_DEPOSIT"
  | "TRANSFER"
  | "CLAIM_ACCRUAL"
  | "CLAIM_SETTLEMENT"
  | "CLAIM_SHORTAGE"
  | "EXPENSE"
  | "BONUS_INCOME"
  | "INCENTIVE_INCOME"
  | "OTHER_INCOME"
  | "BAD_DEBT"
  | "OPENING"
  | "ADJUSTMENT"
  | "CAPITAL_INJECTION"
  | "OWNER_DRAWING"
  | "LOAN_IN"
  | "LOAN_REPAYMENT"
  | "ASSET_PURCHASE"
  | "REVERSAL";

export type CollectionCustodyStage =
  | "CUSTOMER"
  | "COLLECTOR"
  | "MANAGER"
  | "ADMIN"
  | "BANK";

export type CashTransferType =
  | "COLLECTOR_TO_MANAGER"
  | "MANAGER_TO_ADMIN"
  | "MANAGER_TO_BANK"
  | "ADMIN_TO_BANK"
  | "ACCOUNT_TRANSFER";

export interface CashTransferRecord {
  id: string;
  companyId?: string;
  transferKey?: string;
  date: string;
  amount: number;
  transferType: CashTransferType;
  fromAccountId?: string;
  toAccountId?: string;
  collectorId?: string;
  collectorName?: string;
  managerId?: string;
  managerName?: string;
  description?: string;
  status: "pending_approval" | "approved" | "rejected" | "reversed";
  approvalStatus?: ApprovalStatus;
  approved?: boolean;
  collectionEngineManaged?: boolean;
  createdBy?: string;
  createdAt?: any;
  verifiedBy?: string;
  verifiedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  reversedBy?: string;
  reversedAt?: string;
  reversalReason?: string;
}

export interface LedgerEntry {
  id: string;
  companyId: string;
  entryKey?: string;
  ledgerType: UniversalLedgerCategory;
  partyId: string;
  partyName?: string;
  entryType: LedgerEntryType;
  debit: number;
  credit: number;
  netEffect?: number;
  runningBalance?: number;
  supplierId?: string;
  supplierName?: string;
  accountId?: string;
  paymentMethod?: string;
  claimType?: string;
  claimId?: string;
  expenseCategory?: string;
  expenseSource?: string;
  referenceType: string;
  referenceId: string;
  reversalOfEntryId?: string;
  isReversed?: boolean;
  approvalStatus: ApprovalStatus;
  date: string;
  timestamp: number;
  description: string;
  createdBy: string;
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
}

export type ClaimType =
  | "Damage Claim"
  | "Free Claim"
  | "Discount Claim"
  | "Trade Offer Claim"
  | "Price Support Claim"
  | "Transport Claim"
  | "SubDB Claim";

export type ClaimSettlementMethod =
  | "SUPPLIER_CREDIT"
  | "CASH_REFUND"
  | "REPLACEMENT_STOCK"
  | "SHORTAGE_ONLY";

export type ClaimSettlementStatus =
  | "unsettled"
  | "partial"
  | "settled"
  | "short_closed";

export interface SupplierClaimLineItem {
  productId: string;
  productName: string;
  quantity: number;
  price: number;
}

export interface ClaimSettlementEvent {
  seq: number;
  date: string;
  method: ClaimSettlementMethod;
  recoveredAmount: number;
  shortageAmount: number;
  accountId?: string;
  paymentMethod?: string;
  note?: string;
  settledBy: string;
  settledAt: string;
  replacementItems?: SupplierClaimLineItem[];
}

export interface SupplierClaimRecord {
  id: string;
  claimKey?: string;
  companyId?: string;
  date: string;
  supplierId: string;
  supplierName: string;
  subDbId?: string;
  subDbName?: string;
  type: ClaimType | "Free Products" | "Discounts";
  amount: number;
  approvedAmount?: number;
  recoveredAmount?: number;
  shortageAmount?: number;
  description: string;
  productsList?: SupplierClaimLineItem[];
  moveFromDamagePool?: boolean;
  stockMovedToClaim?: boolean;
  status: "pending" | "approved" | "settled" | "rejected" | "reversed";
  approvalStatus?: ApprovalStatus;
  settlementStatus?: ClaimSettlementStatus;
  settlementHistory?: ClaimSettlementEvent[];
  settlementManaged?: boolean;
  claimEngineManaged?: boolean;
  ledgerAccrualPosted?: boolean;
  source?: string;
  refId?: string;
  verifiedBy?: string;
  verifiedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  reversedBy?: string;
  reversedAt?: string;
  reversalReason?: string;
  createdBy?: string;
  createdAt: any;
}

export type StockPool =
  | "Fresh"
  | "Reserved"
  | "Damage"
  | "Claim"
  | "SubDB";

export type InventoryMovementType =
  | "Purchase"
  | "Purchase Return"
  | "Assignment"
  | "Fresh Return"
  | "Damage Return"
  | "SubDB Transfer"
  | "SubDB Return"
  | "Supplier Return"
  | "Adjustment";

export interface ProductStockPools {
  Fresh: number;
  Reserved: number;
  Damage: number;
  Claim: number;
  SubDB: number;
}

// ============================================================================
// ACCOUNTING ENGINE TYPES (COA, Posting Rules, Journals, P&L, Investment)
// ============================================================================

export type AccountClassification =
  | "ASSET"
  | "LIABILITY"
  | "EQUITY"
  | "REVENUE"
  | "COGS"
  | "EXPENSE";

export type NormalBalance = "DEBIT" | "CREDIT";

export interface ChartOfAccount {
  code: string;
  name: string;
  nameBn: string;
  classification: AccountClassification;
  normalBalance: NormalBalance;
  subGroup: string;
  isControlAccount: boolean;
  linkedLedgerType?: UniversalLedgerCategory;
  description: string;
}

export type PostingEventType =
  | "PURCHASE"
  | "PURCHASE_RETURN"
  | "SALE_POS"
  | "SALE_SETTLEMENT"
  | "SALES_RETURN"
  | "CUSTOMER_COLLECTION_COLLECTOR"
  | "CUSTOMER_COLLECTION_CASH_BANK"
  | "CUSTODY_HANDOVER"
  | "SUPPLIER_PAYMENT"
  | "OPERATING_EXPENSE"
  | "PAYROLL_SALARY"
  | "FREE_MARKETING_EXPENSE"
  | "DISCOUNT_ALLOWED"
  | "CLAIM_ACCRUAL"
  | "CLAIM_RECOVERY_CASH"
  | "CLAIM_RECOVERY_SUPPLIER_CREDIT"
  | "CLAIM_RECOVERY_STOCK"
  | "CLAIM_SHORTAGE_LOSS"
  | "SUBDB_SHIPMENT"
  | "OTHER_INCOME"
  | "CAPITAL_INJECTION"
  | "OWNER_DRAWING"
  | "LOAN_RECEIVED"
  | "LOAN_REPAYMENT"
  | "FIXED_ASSET_PURCHASE"
  | "INVENTORY_ADJUSTMENT"
  | "REVERSAL";

export interface PostingRuleDefinition {
  eventType: PostingEventType;
  label: string;
  labelBn: string;
  debitAccountCodes: string[];
  creditAccountCodes: string[];
  approvalRequired: boolean;
  inventoryImpact: string;
  ledgerImpact: string;
  description: string;
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  accountNameBn: string;
  classification: AccountClassification;
  debit: number;
  credit: number;
  partyId?: string;
  partyType?: string;
  narration?: string;
}

export interface JournalEntry {
  id: string;
  journalKey: string;
  eventType: PostingEventType;
  date: string;
  timestamp: number;
  referenceType: string;
  referenceId: string;
  approvalStatus: ApprovalStatus;
  description: string;
  lines: JournalLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
  reversalOfJournalId?: string;
  isReversed?: boolean;
  createdBy: string;
}

export interface TrialBalanceLine {
  accountCode: string;
  accountName: string;
  accountNameBn: string;
  classification: AccountClassification;
  normalBalance: NormalBalance;
  totalDebit: number;
  totalCredit: number;
  netBalance: number;
}

export interface TrialBalanceReport {
  asOfDate: string;
  lines: TrialBalanceLine[];
  totalDebit: number;
  totalCredit: number;
  imbalance: number;
  isBalanced: boolean;
  journalCount: number;
  unbalancedJournalCount: number;
}

