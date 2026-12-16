import {
  calculateAllProductPools,
  calculateStock,
  getProductStockPools,
} from "./inventoryEngine";
import {
  calculateRunningBalance,
  generateClaimLedger,
  generateCustomerLedger,
} from "./ledgerEngine";

const roundCurrency = (val: number): number =>
  Math.round((Number(val) || 0) * 100) / 100;

function normalizeDate(val: any): string {
  if (!val) return new Date().toISOString().split("T")[0];
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed ? trimmed.split("T")[0] : new Date().toISOString().split("T")[0];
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

function inDateRange(dateStr: string, startDate?: string, endDate?: string): boolean {
  if (startDate && dateStr < startDate) return false;
  if (endDate && dateStr > endDate) return false;
  return true;
}

function isApprovedRecord(rec: any): boolean {
  if (!rec || typeof rec !== "object") return false;
  if (rec.approved === false) return false;
  const st = String(rec.status || "").toLowerCase();
  if (st === "pending_approval" || st === "rejected" || st === "cancelled" || st === "reversed") {
    return false;
  }
  const ap = String(rec.approvalStatus || "");
  if (ap === "Cancelled" || ap === "Reversed" || ap === "Draft" || ap === "Submitted") {
    return false;
  }
  return true;
}

// ============================================================================
// CORE LEGACY REPORT HELPERS (Preserved)
// ============================================================================

export const getInventoryReport = (productId: string, movements: any[]) => {
  return calculateStock(movements, productId);
};

export const getLedgerReport = (
  partyId: string,
  transactions: any[],
  partyType: "CUSTOMER" | "SUPPLIER" | "STAFF" = "CUSTOMER"
) => {
  const running = calculateRunningBalance(transactions, partyType, partyId);
  return running.length > 0 ? running[running.length - 1].runningBalance : 0;
};

// ── Sub-DB বিল ইঞ্জিন ──
export interface SubDbBillResult {
  subDbId: string;
  name: string;
  cartons: number;
  marginPerCarton: number;
  cartonMarginTotal: number;
  invoices: number;
  carryingBill: number;
  carryingTotal: number;
  totalBill: number;
}

export const calculateSubDbBill = (
  subDb: {
    id: string;
    name?: string;
    company?: string;
    marginPerCarton?: number;
    carryingBill?: number;
  },
  sales: any[]
): SubDbBillResult => {
  const marginPerCarton = Number(subDb.marginPerCarton) || 0;
  const carryingBill = Number(subDb.carryingBill) || 0;
  let cartons = 0;
  let invoices = 0;

  (sales || []).forEach((s) => {
    if (!s) return;
    const owner = s.subDbId || s.subDbPointId || s.partyId;
    if (owner !== subDb.id) return;
    invoices += 1;
    const items = Array.isArray(s.items) ? s.items : [];
    if (items.length > 0) {
      items.forEach((it: any) => {
        cartons += Number(it.qtyCartons || it.cartons || 0) || 0;
      });
    } else {
      cartons += Number(s.cartons || s.qtyCartons || 0) || 0;
    }
  });

  const cartonMarginTotal = Math.round(cartons * marginPerCarton * 100) / 100;
  const carryingTotal = Math.round(invoices * carryingBill * 100) / 100;
  return {
    subDbId: subDb.id,
    name: subDb.name || subDb.company || subDb.id,
    cartons,
    marginPerCarton,
    cartonMarginTotal,
    invoices,
    carryingBill,
    carryingTotal,
    totalBill: Math.round((cartonMarginTotal + carryingTotal) * 100) / 100,
  };
};

export const calculateAllSubDbBills = (
  subDbs: any[],
  sales: any[]
): SubDbBillResult[] => {
  return (subDbs || []).map((sd) => calculateSubDbBill(sd, sales));
};

// ============================================================================
// 1. SALES REPORT PROJECTION (`Reports.tsx`)
// ============================================================================

export interface SalesReportRow {
  id: string;
  date: string;
  invoiceCode: string;
  source: string;
  customerName: string;
  total: number;
  paidAmount: number;
  dueAmount: number;
  statusLabel: string;
  isPaid: boolean;
}

export function getSalesReportData(params: {
  sales?: any[];
  summaries?: any[];
  customers?: any[];
  staff?: any[];
  routes?: any[];
  startDate?: string;
  endDate?: string;
  searchTerm?: string;
}): {
  rows: SalesReportRow[];
  summary: { totalRevenue: number; totalPaid: number; totalDue: number; count: number };
} {
  const {
    sales = [],
    summaries = [],
    customers = [],
    staff = [],
    routes = [],
    startDate,
    endDate,
    searchTerm = "",
  } = params;

  const q = searchTerm.trim().toLowerCase();
  const rows: SalesReportRow[] = [];

  // 1) Direct POS Sales (excluding settlement-managed duplicates)
  (sales || []).forEach((s: any) => {
    if (!s || s.settlementManaged || !isApprovedRecord(s)) return;
    const date = normalizeDate(s.date || s.createdAt);
    if (!inDateRange(date, startDate, endDate)) return;

    const custObj = customers.find((c: any) => c.id === s.customerId);
    const customerName = custObj?.name || s.customerName || "খুচরা কাস্টমার";
    const items = Array.isArray(s.items) ? s.items : [];
    const total =
      items.length > 0 && s.total === undefined && s.totalAmount === undefined
        ? roundCurrency(
            items.reduce(
              (sum: number, it: any) =>
                sum +
                Number(it.qty || it.quantity || 0) * Number(it.price || it.rate || 0) -
                Number(it.discount || 0),
              0
            )
          )
        : roundCurrency(Number(s.total ?? s.totalAmount ?? s.grandTotal ?? 0));

    const paidAmount = roundCurrency(
      Number(s.paidAmount ?? s.paid ?? (s.status === "paid" ? total : 0))
    );
    const dueAmount = roundCurrency(Math.max(0, total - paidAmount));
    const isPaid = dueAmount <= 0.01;
    const invoiceCode = s.invoiceNo || `POS-${String(s.id || "").slice(-5).toUpperCase()}`;

    rows.push({
      id: String(s.id || invoiceCode),
      date,
      invoiceCode,
      source: "POS",
      customerName,
      total,
      paidAmount,
      dueAmount,
      statusLabel: isPaid ? "পরিশোধিত" : "বকেয়া",
      isPaid,
    });
  });

  // 2) Settled DSR Summaries
  (summaries || []).forEach((s: any) => {
    if (!s || s.status !== "settled" || s.approved === false) return;
    const date = normalizeDate(s.settlementDate || s.date || s.createdAt);
    if (!inDateRange(date, startDate, endDate)) return;

    const routeObj = routes.find((r: any) => r.id === s.routeId);
    const dsrObj = staff.find((st: any) => st.id === (s.dsrId || s.srId));
    const routeName = routeObj?.name || s.routeName || "রুট সেলস";
    const dsrName = dsrObj?.name || s.dsrName || "DSR";

    let total = Number(s.totalSalesValue ?? s.netSales ?? 0);
    if (!total && Array.isArray(s.items)) {
      const freeQtyMap: Record<string, number> = {};
      (s.freeItems || []).forEach((f: any) => {
        freeQtyMap[f.productId] = (freeQtyMap[f.productId] || 0) + Number(f.quantity || 0);
      });
      const dmgQtyMap: Record<string, number> = {};
      (s.damageItems || []).forEach((d: any) => {
        dmgQtyMap[d.productId] = (dmgQtyMap[d.productId] || 0) + Number(d.quantity || 0);
      });
      total = s.items.reduce((sum: number, item: any) => {
        const assignedQty = Number(item.totalPieces ?? item.qty ?? 0);
        const freshRet = Number(item.returns || 0);
        const dmgQty =
          item.damage !== undefined
            ? Number(item.damage || 0)
            : Math.min(dmgQtyMap[item.productId] || 0, Math.max(0, assignedQty - freshRet));
        const totalSold =
          item.soldQty !== undefined
            ? Math.max(0, Number(item.soldQty || 0))
            : Math.max(0, assignedQty - freshRet - dmgQty);
        const netSold = Math.max(0, totalSold - (freeQtyMap[item.productId] || 0));
        return sum + netSold * Number(item.price || 0);
      }, 0);
    }
    total = roundCurrency(total);

    const totalCredits = roundCurrency(
      s.totalCredits !== undefined
        ? Number(s.totalCredits || 0)
        : (s.credits || []).reduce((sum: number, c: any) => sum + Number(c.amount || 0), 0)
    );
    const dueAmount = roundCurrency(Math.max(0, totalCredits));
    const paidAmount = roundCurrency(Math.max(0, total - dueAmount));
    const isPaid = dueAmount <= 0.01;
    const invoiceCode = `DSR-${String(s.id || "").slice(-5).toUpperCase()}`;

    rows.push({
      id: String(s.id || invoiceCode),
      date,
      invoiceCode,
      source: "DSR Route",
      customerName: `${routeName} (${dsrName})`,
      total,
      paidAmount,
      dueAmount,
      statusLabel: isPaid ? "পরিশোধিত" : "বকেয়া সহ",
      isPaid,
    });
  });

  const filtered = rows
    .filter((r) => {
      if (!q) return true;
      return (
        r.customerName.toLowerCase().includes(q) ||
        r.invoiceCode.toLowerCase().includes(q) ||
        r.source.toLowerCase().includes(q) ||
        r.date.includes(q)
      );
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalRevenue = roundCurrency(filtered.reduce((sum, r) => sum + r.total, 0));
  const totalPaid = roundCurrency(filtered.reduce((sum, r) => sum + r.paidAmount, 0));
  const totalDue = roundCurrency(filtered.reduce((sum, r) => sum + r.dueAmount, 0));

  return {
    rows: filtered,
    summary: {
      totalRevenue,
      totalPaid,
      totalDue,
      count: filtered.length,
    },
  };
}

// ============================================================================
// 2. CUSTOMER LEDGER REPORT PROJECTION (`Reports.tsx`)
// ============================================================================

export interface CustomerLedgerReportRow {
  id: string;
  name: string;
  phone: string;
  address: string;
  totalSales: number;
  totalCollections: number;
  balance: number;
}

export function getCustomerLedgerReportData(params: {
  customers?: any[];
  ledgerEntries?: any[];
  suppliers?: any[];
  searchTerm?: string;
}): {
  rows: CustomerLedgerReportRow[];
  summary: { totalCustomerDue: number; count: number };
} {
  const { customers = [], ledgerEntries = [], suppliers = [], searchTerm = "" } = params;
  const q = searchTerm.trim().toLowerCase();

  const { byCustomer } = generateCustomerLedger(ledgerEntries, { suppliers });

  const rows: CustomerLedgerReportRow[] = (customers || [])
    .map((c: any) => {
      const rec = byCustomer[c.id];
      const opening = Number(c.openingBalance || 0);
      const balance = roundCurrency(opening + (rec ? rec.balance : 0));
      return {
        id: String(c.id),
        name: String(c.name || "Customer"),
        phone: String(c.phone || c.contactDetails?.phone || "—"),
        address: String(c.address || c.contactDetails?.address || "—"),
        totalSales: roundCurrency(rec ? rec.debit : 0),
        totalCollections: roundCurrency(rec ? rec.credit : 0),
        balance,
      };
    })
    .filter((r) => {
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q) ||
        r.address.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => b.balance - a.balance);

  const totalCustomerDue = roundCurrency(
    rows.reduce((sum, r) => sum + (r.balance > 0 ? r.balance : 0), 0)
  );

  return {
    rows,
    summary: {
      totalCustomerDue,
      count: rows.length,
    },
  };
}

// ============================================================================
// 3. DAMAGE & INVENTORY MOVEMENT REPORT PROJECTION (`Reports.tsx`)
// ============================================================================

export interface DamageMovementReportRow {
  id: string;
  date: string;
  productName: string;
  movementType: string;
  pool: string;
  quantity: number;
  rate: number;
  totalLoss: number;
  reason: string;
}

export function getDamageAndMovementReportData(params: {
  stockMovements?: any[];
  damageInventory?: any[];
  products?: any[];
  supplierClaims?: any[];
  ledgerEntries?: any[];
  startDate?: string;
  endDate?: string;
  searchTerm?: string;
}): {
  rows: DamageMovementReportRow[];
  summary: { totalDamageLoss: number; claimsReceivable: number; count: number };
} {
  const {
    stockMovements = [],
    damageInventory = [],
    products = [],
    supplierClaims = [],
    ledgerEntries = [],
    startDate,
    endDate,
    searchTerm = "",
  } = params;

  const q = searchTerm.trim().toLowerCase();
  const rows: DamageMovementReportRow[] = [];
  const seenKeys = new Set<string>();

  (stockMovements || []).forEach((m: any, idx: number) => {
    if (!m) return;
    const isDamageMov =
      m.isDamage === true ||
      m.stockType === "Damage" ||
      m.type === "Damage Return" ||
      Number(m.poolDeltas?.Damage || 0) !== 0;
    if (!isDamageMov) return;

    const date = normalizeDate(m.date || m.createdAt);
    if (!inDateRange(date, startDate, endDate)) return;

    const prod = products.find((p: any) => p.id === m.productId);
    const productName = prod?.name || m.productName || m.productId || "Unknown Product";
    const qty = Math.abs(
      Number(
        m.poolDeltas?.Damage !== undefined
          ? m.poolDeltas.Damage
          : m.quantity || 0
      )
    );
    if (qty <= 0) return;

    const rate = Number(m.unitCost ?? m.cost ?? m.unitPrice ?? prod?.cost ?? prod?.price ?? 0);
    const totalLoss = roundCurrency(qty * rate);
    const id = String(m.id || `dmg_mov_${idx}`);
    seenKeys.add(`${m.productId}_${date}_${qty}`);

    rows.push({
      id,
      date,
      productName,
      movementType: String(m.type || "Damage Return"),
      pool: String(m.stockType || "Damage"),
      quantity: qty,
      rate,
      totalLoss,
      reason: String(m.reason || m.note || "ড্যামেজ রেকর্ড"),
    });
  });

  (damageInventory || []).forEach((d: any, idx: number) => {
    if (!d) return;
    const date = normalizeDate(d.date || d.createdAt);
    if (!inDateRange(date, startDate, endDate)) return;

    const qty = Math.abs(Number(d.quantity || d.qty || 0));
    if (qty <= 0) return;
    if (seenKeys.has(`${d.productId}_${date}_${qty}`)) return;

    const prod = products.find((p: any) => p.id === d.productId);
    const productName = prod?.name || d.productName || "Unknown Product";
    const rate = Number(d.cost ?? d.price ?? prod?.cost ?? prod?.price ?? 0);

    rows.push({
      id: String(d.id || `dmg_${idx}`),
      date,
      productName,
      movementType: "Damage Entry",
      pool: "Damage",
      quantity: qty,
      rate,
      totalLoss: roundCurrency(qty * rate),
      reason: String(d.reason || d.description || "ড্যামেজ ইনভেন্টরি"),
    });
  });

  const filtered = rows
    .filter((r) => {
      if (!q) return true;
      return (
        r.productName.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.movementType.toLowerCase().includes(q) ||
        r.pool.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalDamageLoss = roundCurrency(
    filtered.reduce((sum, r) => sum + r.totalLoss, 0)
  );

  // Claims Receivable from Universal Ledger (or fallback to active approved claims)
  const hasClaimLedger = (ledgerEntries || []).some((e: any) => e?.ledgerType === "CLAIM");
  let claimsReceivable = 0;
  if (hasClaimLedger) {
    claimsReceivable = generateClaimLedger(ledgerEntries).totalClaimsReceivable;
  } else {
    claimsReceivable = roundCurrency(
      (supplierClaims || [])
        .filter(
          (cl: any) =>
            cl &&
            cl.status !== "pending" &&
            cl.status !== "rejected" &&
            cl.status !== "reversed" &&
            cl.approvalStatus !== "Cancelled" &&
            cl.approvalStatus !== "Reversed"
        )
        .reduce((sum: number, cl: any) => {
          const base = Number(cl.approvedAmount ?? cl.amount ?? 0);
          const rec = Number(cl.recoveredAmount || 0);
          const sht = Number(cl.shortageAmount || 0);
          return sum + Math.max(0, base - rec - sht);
        }, 0)
    );
  }

  return {
    rows: filtered,
    summary: {
      totalDamageLoss,
      claimsReceivable,
      count: filtered.length,
    },
  };
}

// ============================================================================
// 4. EXPENSE REPORT PROJECTION (`Reports.tsx` & `ExpenseLedgerView.tsx`)
// ============================================================================

export type ExpenseSourceType = "DSR" | "Manager" | "Office" | "Salary";

export interface ExpenseReportRow {
  id: string;
  date: string;
  source: ExpenseSourceType;
  category: string;
  description: string;
  amount: number;
  createdBy: string;
  approved: boolean;
}

const NON_EXPENSE_DSR_CATEGORIES = new Set([
  "নষ্ট ও ড্যামেজ পণ্য ফেরত",
  "ফ্রি ও উপহার সামগ্রী বিতরণ",
  "স্পেশাল ক্যাশ ডিসকাউন্ট",
]);

function isSalaryText(category: string = "", description: string = ""): boolean {
  const combined = `${category} ${description}`.toLowerCase();
  return (
    combined.includes("salary") ||
    combined.includes("বেতন") ||
    combined.includes("পারিশ্রমিক") ||
    combined.includes("payroll")
  );
}

function classifyPaymentExpenseSource(p: any): ExpenseSourceType {
  if (isSalaryText(p.category, p.description)) return "Salary";
  const cat = String(p.category || "").toLowerCase();
  if (cat.includes("dsr") || cat.includes("রুট")) return "DSR";
  if (cat.includes("manager") || cat.includes("ম্যানেজার")) return "Manager";
  return "Office";
}

function isOperatingExpenseOutPayment(p: any): boolean {
  if (!p || p.type !== "out") return false;
  const cat = String(p.category || "").toLowerCase();
  const desc = String(p.description || "").toLowerCase();
  // Exclude supplier payments, transfers, asset purchases, loan repayments, owner drawings
  if (
    cat.includes("supplier") ||
    cat.includes("সাপ্লায়ার") ||
    cat.includes("transfer") ||
    cat.includes("স্থানান্তর") ||
    cat.includes("deposit") ||
    cat.includes("handover") ||
    cat.includes("loan") ||
    cat.includes("drawing") ||
    cat.includes("asset") ||
    desc.includes("সাপ্লায়ার পেমেন্ট")
  ) {
    return false;
  }
  return true;
}

export function getExpenseReportData(params: {
  expenses?: any[];
  payments?: any[];
  summaries?: any[];
  ledgerEntries?: any[];
  sourceFilter?: string;
  startDate?: string;
  endDate?: string;
  searchTerm?: string;
  includePendingInList?: boolean;
}): {
  rows: ExpenseReportRow[];
  summary: {
    totalExpense: number;
    dsr: number;
    manager: number;
    office: number;
    salary: number;
    count: number;
  };
} {
  const {
    expenses = [],
    payments = [],
    summaries = [],
    sourceFilter = "ALL",
    startDate,
    endDate,
    searchTerm = "",
    includePendingInList = false,
  } = params;

  const q = searchTerm.trim().toLowerCase();
  const combined: ExpenseReportRow[] = [];
  const settledSummaryIds = new Set<string>();
  const paymentFingerprints = new Set<string>();

  // 1) Settled DSR Summaries route expenses
  (summaries || []).forEach((s: any) => {
    if (!s || s.status !== "settled" || s.approved === false) return;
    settledSummaryIds.add(s.id);
    const date = normalizeDate(s.settlementDate || s.date || s.createdAt);
    (s.expenses || []).forEach((ex: any, idx: number) => {
      const amount = roundCurrency(Number(ex.amount || 0));
      if (amount <= 0) return;
      combined.push({
        id: String(ex.id || `sum_exp_${s.id}_${idx}`),
        date,
        source: "DSR",
        category: String(ex.category || ex.title || ex.type || "DSR রুট খরচ"),
        description: String(ex.description || ex.notes || "রুট সেটেলমেন্ট খরচ"),
        amount,
        createdBy: String(s.dsrName || s.createdBy || "DSR"),
        approved: true,
      });
    });
  });

  // 2) Approved Expense Payments (Outflow)
  (payments || []).forEach((p: any) => {
    if (!p || !isOperatingExpenseOutPayment(p)) return;
    const approved = isApprovedRecord(p);
    if (!approved && !includePendingInList) return;
    const amount = roundCurrency(Number(p.amount || 0));
    if (amount <= 0) return;

    if (p.id) paymentFingerprints.add(String(p.id));
    if (p.createdAt) paymentFingerprints.add(String(p.createdAt));

    combined.push({
      id: String(p.id || `pay_exp_${Math.random().toString(36).slice(2, 7)}`),
      date: normalizeDate(p.date || p.createdAt),
      source: classifyPaymentExpenseSource(p),
      category: String(p.category || "পরিচালন খরচ"),
      description: String(p.description || "পেমেন্ট থেকে খরচ"),
      amount,
      createdBy: String(p.createdBy || "Admin"),
      approved,
    });
  });

  // 3) Dedicated Expenses collection (deduplicated against settled summaries & payments)
  (expenses || []).forEach((e: any) => {
    if (!e) return;
    if (e.status === "rejected" || e.status === "reversed") return;
    if (e.refId && settledSummaryIds.has(e.refId) && !e.isGeneralDiscount) return;
    if (e.settlementManaged && e.source === "DSR" && !e.isGeneralDiscount) return;
    if (e.source === "DSR" && NON_EXPENSE_DSR_CATEGORIES.has(e.category)) return;
    if (paymentFingerprints.has(String(e.id)) || (e.createdAt && paymentFingerprints.has(String(e.createdAt)))) {
      return;
    }

    const approved = e.approved !== false && e.status !== "pending_approval";
    if (!approved && !includePendingInList) return;

    const amount = roundCurrency(Number(e.amount || 0));
    if (amount <= 0) return;

    let source: ExpenseSourceType = "Office";
    if (e.source === "DSR" || e.source === "Manager" || e.source === "Office" || e.source === "Salary") {
      source = e.source;
    } else if (isSalaryText(e.category, e.description)) {
      source = "Salary";
    }

    combined.push({
      id: String(e.id),
      date: normalizeDate(e.date || e.createdAt),
      source,
      category: String(e.category || "অন্যান্য খরচ"),
      description: String(e.description || "—"),
      amount,
      createdBy: String(e.createdBy || "Admin"),
      approved,
    });
  });

  const rows = combined
    .filter((r) => {
      if (sourceFilter && sourceFilter !== "ALL" && r.source !== sourceFilter) return false;
      if (!inDateRange(r.date, startDate, endDate)) return false;
      if (q) {
        return (
          r.category.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          r.source.toLowerCase().includes(q) ||
          r.createdBy.toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  let dsr = 0;
  let manager = 0;
  let office = 0;
  let salary = 0;

  rows.forEach((r) => {
    if (!r.approved) return;
    if (r.source === "DSR") dsr = roundCurrency(dsr + r.amount);
    else if (r.source === "Manager") manager = roundCurrency(manager + r.amount);
    else if (r.source === "Salary") salary = roundCurrency(salary + r.amount);
    else office = roundCurrency(office + r.amount);
  });

  const totalExpense = roundCurrency(dsr + manager + office + salary);

  return {
    rows,
    summary: {
      totalExpense,
      dsr,
      manager,
      office,
      salary,
      count: rows.length,
    },
  };
}

// ============================================================================
// 5. CUSTOMER GROUP REPORT PROJECTION (`CustomerGroupReportsView.tsx`)
// ============================================================================

export function getCustomerGroupReportData(params: {
  customers?: any[];
  customerGroups?: any[];
  sales?: any[];
  ledgerEntries?: any[];
  startDate?: string;
  endDate?: string;
}): Array<{ id: string; name: string; totalSales: number; balance: number }> {
  const {
    customers = [],
    customerGroups = [],
    sales = [],
    ledgerEntries = [],
    startDate,
    endDate,
  } = params;

  const { byCustomer } = generateCustomerLedger(ledgerEntries, { startDate, endDate });
  const salesByCustomer = new Map<string, number>();

  (sales || []).forEach((s: any) => {
    if (!s || !isApprovedRecord(s) || !s.customerId) return;
    const d = normalizeDate(s.date || s.createdAt);
    if (!inDateRange(d, startDate, endDate)) return;
    const amt = Number(s.total ?? s.totalAmount ?? s.grandTotal ?? 0);
    salesByCustomer.set(
      s.customerId,
      roundCurrency((salesByCustomer.get(s.customerId) || 0) + amt)
    );
  });

  const groupMap = new Map<
    string,
    { id: string; name: string; totalSales: number; balance: number }
  >();

  (customerGroups || []).forEach((g: any) => {
    if (!g?.id) return;
    groupMap.set(g.id, {
      id: String(g.id),
      name: String(g.name || g.id),
      totalSales: 0,
      balance: 0,
    });
  });

  (customers || []).forEach((c: any) => {
    const gId = c.groupId && groupMap.has(c.groupId) ? String(c.groupId) : "__ungrouped__";
    if (!groupMap.has(gId)) {
      groupMap.set(gId, {
        id: gId,
        name: c.groupName || "সাধারণ গ্রুপ",
        totalSales: 0,
        balance: 0,
      });
    }
    const grp = groupMap.get(gId)!;
    const ledgerRec = byCustomer[c.id];
    const custSales =
      salesByCustomer.get(c.id) !== undefined
        ? salesByCustomer.get(c.id)!
        : ledgerRec?.debit || 0;
    const custBalance = roundCurrency(
      Number(c.openingBalance || 0) + (ledgerRec ? ledgerRec.balance : 0)
    );

    grp.totalSales = roundCurrency(grp.totalSales + custSales);
    grp.balance = roundCurrency(grp.balance + custBalance);
  });

  return Array.from(groupMap.values());
}

// ============================================================================
// 6. DAILY CLOSING REPORT PROJECTION (`DailyClosingReportModal.tsx`)
// ============================================================================

export function getDailyClosingReportData(params: {
  summary: any;
  products?: any[];
  staff?: any[];
  routes?: any[];
  customers?: any[];
  suppliers?: any[];
  ledgerEntries?: any[];
  stockMovements?: any[];
  accounts?: any[];
  payments?: any[];
  transfers?: any[];
  summaries?: any[];
}) {
  const {
    summary,
    products = [],
    staff = [],
    routes = [],
    customers = [],
    suppliers = [],
    ledgerEntries = [],
    stockMovements = [],
  } = params;

  const emptyResult = {
    routeName: "N/A",
    dsrName: "N/A",
    date: new Date().toISOString().split("T")[0],
    totalSalesValue: 0,
    totalFreeValue: 0,
    totalDiscountValue: 0,
    totalDamageValue: 0,
    totalExpenses: 0,
    totalCredits: 0,
    totalPayments: 0,
    dsrPayable: 0,
    dsrBalance: 0,
    supplierBreakdown: [] as Array<{
      supplierId: string;
      supplierName: string;
      assigned: number;
      returned: number;
      netSales: number;
      returnRate: number;
    }>,
    totalAssigned: 0,
    totalReturned: 0,
    totalReturnRate: 0,
    derivedYesterdayInventoryValue: 0,
    closingInventoryValue: 0,
    yesterdayTotalDue: 0,
    closingCustomerDue: 0,
    overallLiability: 0,
  };

  if (!summary) return emptyResult;

  const routeObj = routes.find((r: any) => r.id === summary.routeId);
  const dsrObj = staff.find((st: any) => st.id === (summary.dsrId || summary.srId));
  const routeName = routeObj?.name || summary.routeName || "সাধারণ রুট";
  const dsrName = dsrObj?.name || summary.dsrName || "অজ্ঞাত DSR";
  const date = normalizeDate(summary.settlementDate || summary.date || summary.createdAt);

  // Supplier breakdown
  const supMap: Record<
    string,
    {
      supplierId: string;
      supplierName: string;
      assigned: number;
      returned: number;
      netSales: number;
      returnRate: number;
    }
  > = {};

  (suppliers || []).forEach((s: any) => {
    if (!s?.id) return;
    supMap[s.id] = {
      supplierId: s.id,
      supplierName: s.company || s.name || s.id,
      assigned: 0,
      returned: 0,
      netSales: 0,
      returnRate: 0,
    };
  });

  let totalAssigned = 0;
  let totalReturned = 0;

  (summary.items || []).forEach((item: any) => {
    const prod = products.find((p: any) => p.id === item.productId);
    const supId = String(item.supplierId || prod?.supplierId || "general");
    if (!supMap[supId]) {
      const supObj = suppliers.find((s: any) => s.id === supId);
      supMap[supId] = {
        supplierId: supId,
        supplierName: supObj?.company || supObj?.name || item.supplierName || "সাধারণ / অন্যান্য",
        assigned: 0,
        returned: 0,
        netSales: 0,
        returnRate: 0,
      };
    }

    const qty = Number(item.totalPieces ?? item.qty ?? 0);
    const retQty = Number(item.returns ?? 0);
    const price = Number(item.price ?? prod?.price ?? 0);

    const assignedVal = roundCurrency(qty * price);
    const returnedVal = roundCurrency(retQty * price);
    const netVal = roundCurrency(assignedVal - returnedVal);

    supMap[supId].assigned = roundCurrency(supMap[supId].assigned + assignedVal);
    supMap[supId].returned = roundCurrency(supMap[supId].returned + returnedVal);
    supMap[supId].netSales = roundCurrency(supMap[supId].netSales + netVal);

    totalAssigned = roundCurrency(totalAssigned + assignedVal);
    totalReturned = roundCurrency(totalReturned + returnedVal);
  });

  const supplierBreakdown = Object.values(supMap)
    .filter((row) => row.assigned > 0 || row.returned > 0)
    .map((row) => ({
      ...row,
      returnRate: row.assigned > 0 ? roundCurrency((row.returned / row.assigned) * 100) : 0,
    }));

  const totalReturnRate =
    totalAssigned > 0 ? roundCurrency((totalReturned / totalAssigned) * 100) : 0;

  const totalFreeValue = roundCurrency(
    summary.totalFreeValue !== undefined
      ? Number(summary.totalFreeValue || 0)
      : (summary.freeItems || []).reduce((sum: number, f: any) => {
          const prod = products.find((p: any) => p.id === f.productId);
          return sum + Number(f.quantity || 0) * Number(f.price ?? prod?.price ?? 0);
        }, 0)
  );

  const totalDiscountValue = roundCurrency(
    summary.totalDiscountValue !== undefined
      ? Number(summary.totalDiscountValue || 0)
      : (summary.discountItems || []).reduce(
          (sum: number, d: any) => sum + Number(d.amount ?? d.discount ?? 0),
          0
        )
  );

  const totalDamageValue = roundCurrency(
    summary.totalDamageValue !== undefined
      ? Number(summary.totalDamageValue || 0)
      : (summary.damageItems || []).reduce((sum: number, d: any) => {
          const prod = products.find((p: any) => p.id === d.productId);
          return sum + Number(d.quantity || 0) * Number(d.price ?? prod?.price ?? 0);
        }, 0)
  );

  const totalExpenses = roundCurrency(
    summary.totalExpenses !== undefined
      ? Number(summary.totalExpenses || 0)
      : (summary.expenses || []).reduce(
          (sum: number, e: any) => sum + Number(e.amount || 0),
          0
        )
  );

  const totalCredits = roundCurrency(
    summary.totalCredits !== undefined
      ? Number(summary.totalCredits || 0)
      : (summary.credits || []).reduce(
          (sum: number, c: any) => sum + Number(c.amount || 0),
          0
        )
  );

  const totalPayments = roundCurrency(
    summary.totalPayments !== undefined
      ? Number(summary.totalPayments || 0)
      : Array.isArray(summary.payments) && summary.payments.length > 0
      ? summary.payments.reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0)
      : Number(summary.paidAmount ?? summary.cashCollection ?? 0)
  );

  const totalSalesValue = roundCurrency(
    summary.totalSalesValue !== undefined
      ? Number(summary.totalSalesValue || 0)
      : Math.max(0, totalAssigned - totalReturned)
  );

  const dsrPayable = roundCurrency(
    summary.dsrPayable !== undefined
      ? Number(summary.dsrPayable || 0)
      : totalSalesValue -
          totalDamageValue -
          totalFreeValue -
          totalDiscountValue -
          totalExpenses -
          totalCredits
  );

  const dsrBalance = roundCurrency(
    summary.dsrBalance !== undefined
      ? Number(summary.dsrBalance || 0)
      : totalPayments - dsrPayable
  );

  // Closing Inventory Valuation at cost
  let closingInventoryValue = 0;
  (products || []).forEach((p: any) => {
    const hasMovs = stockMovements.some((m: any) => m.productId === p.id);
    const pools = hasMovs
      ? calculateAllProductPools(stockMovements, p.id)
      : getProductStockPools(p);
    const cost = Number(p.cost ?? p.costPrice ?? p.purchasePrice ?? p.price ?? 0) || 0;
    const totalQty =
      Math.max(0, pools.Fresh) +
      Math.max(0, pools.Reserved) +
      Math.max(0, pools.Damage) +
      Math.max(0, pools.Claim) +
      Math.max(0, pools.SubDB);
    closingInventoryValue += totalQty * cost;
  });
  closingInventoryValue = roundCurrency(closingInventoryValue);

  const derivedYesterdayInventoryValue = roundCurrency(
    closingInventoryValue + (totalSalesValue - totalReturned) - totalDamageValue
  );

  const { byCustomer } = generateCustomerLedger(ledgerEntries, { suppliers });
  const closingCustomerDue = roundCurrency(
    (customers || []).reduce(
      (sum: number, c: any) =>
        sum + Number(c.openingBalance || 0) + (byCustomer[c.id]?.balance || 0),
      0
    )
  );

  const yesterdayTotalDue = roundCurrency(
    closingCustomerDue + totalPayments - totalCredits
  );

  const overallLiability = roundCurrency(closingInventoryValue + closingCustomerDue);

  return {
    routeName,
    dsrName,
    date,
    totalSalesValue,
    totalFreeValue,
    totalDiscountValue,
    totalDamageValue,
    totalExpenses,
    totalCredits,
    totalPayments,
    dsrPayable,
    dsrBalance,
    supplierBreakdown,
    totalAssigned,
    totalReturned,
    totalReturnRate,
    derivedYesterdayInventoryValue,
    closingInventoryValue,
    yesterdayTotalDue,
    closingCustomerDue,
    overallLiability,
  };
}

// ============================================================================
// 7. PAYMENT HISTORY REPORT PROJECTION (`PaymentHistoryView.tsx`)
// ============================================================================

export function getPaymentHistoryReportData(params: {
  payments?: any[];
  customers?: any[];
  suppliers?: any[];
  staff?: any[];
  searchTerm?: string;
  selectedType?: string;
  selectedCategory?: string;
  selectedAccountId?: string;
  selectedEntityType?: string;
  selectedEntityId?: string;
  startDate?: string;
  endDate?: string;
  sortOrder?: string;
}): {
  uniqueCategories: string[];
  rows: any[];
  stats: { inflow: number; outflow: number; balance: number };
} {
  const {
    payments = [],
    customers = [],
    suppliers = [],
    staff = [],
    searchTerm = "",
    selectedType = "all",
    selectedCategory = "all",
    selectedAccountId = "all",
    selectedEntityType = "all",
    selectedEntityId = "all",
    startDate = "",
    endDate = "",
    sortOrder = "desc",
  } = params;

  const customerMap = new Map((customers || []).map((c: any) => [String(c.id), c]));
  const supplierMap = new Map((suppliers || []).map((s: any) => [String(s.id), s]));
  const staffMap = new Map((staff || []).map((st: any) => [String(st.id), st]));

  const categorySet = new Set<string>();
  (payments || []).forEach((p: any) => {
    if (p?.category) categorySet.add(String(p.category));
  });
  const uniqueCategories = Array.from(categorySet).sort();

  const q = searchTerm.trim().toLowerCase();

  const resolveEntityInfo = (p: any): { type: "customer" | "supplier" | "staff" | "other"; name: string } => {
    const eid = String(p?.entityId || "").trim();
    if (eid) {
      if (customerMap.has(eid)) return { type: "customer", name: customerMap.get(eid)?.name || "" };
      if (supplierMap.has(eid)) return { type: "supplier", name: supplierMap.get(eid)?.name || "" };
      if (staffMap.has(eid)) return { type: "staff", name: staffMap.get(eid)?.name || "" };
    }
    const desc = String(p?.description || "").toLowerCase();
    const cust = customers.find((c: any) => c?.name && desc.includes(c.name.toLowerCase()));
    if (cust) return { type: "customer", name: cust.name };
    const sup = suppliers.find((s: any) => s?.name && desc.includes(s.name.toLowerCase()));
    if (sup) return { type: "supplier", name: sup.name };
    const st = staff.find((s: any) => s?.name && desc.includes(s.name.toLowerCase()));
    if (st) return { type: "staff", name: st.name };
    return { type: "other", name: eid };
  };

  const rows = (payments || [])
    .filter((p: any) => {
      if (!p) return false;
      if (selectedType !== "all" && p.type !== selectedType) return false;
      if (selectedCategory !== "all" && p.category !== selectedCategory) return false;
      if (selectedAccountId !== "all" && p.accountId !== selectedAccountId) return false;

      const ent = resolveEntityInfo(p);
      if (selectedEntityType !== "all" && ent.type !== selectedEntityType) return false;
      if (selectedEntityId !== "all" && String(p.entityId || "") !== selectedEntityId) return false;

      const d = normalizeDate(p.date || p.createdAt);
      if (!inDateRange(d, startDate || undefined, endDate || undefined)) return false;

      if (q) {
        const hay = `${p.description || ""} ${p.category || ""} ${p.method || ""} ${ent.name} ${p.createdBy || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    })
    .sort((a: any, b: any) => {
      const da = normalizeDate(a.date || a.createdAt);
      const dbStr = normalizeDate(b.date || b.createdAt);
      if (da !== dbStr) {
        return sortOrder === "asc" ? da.localeCompare(dbStr) : dbStr.localeCompare(da);
      }
      const ta = Number(a.timestamp || Date.parse(a.createdAt || "") || 0);
      const tb = Number(b.timestamp || Date.parse(b.createdAt || "") || 0);
      return sortOrder === "asc" ? ta - tb : tb - ta;
    });

  let inflow = 0;
  let outflow = 0;

  rows.forEach((p: any) => {
    if (!isApprovedRecord(p)) return;
    const amt = Number(p.amount || 0);
    if (p.type === "in") inflow = roundCurrency(inflow + amt);
    else if (p.type === "out") outflow = roundCurrency(outflow + amt);
  });

  return {
    uniqueCategories,
    rows,
    stats: {
      inflow,
      outflow,
      balance: roundCurrency(inflow - outflow),
    },
  };
}
