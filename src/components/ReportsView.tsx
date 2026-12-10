import React from "react";
import ReportsPage from "../pages/Reports";
import PaymentHistoryView from "./PaymentHistoryView";

interface ReportsViewProps {
  summaries?: any[];
  products?: any[];
  suppliers?: any[];
  addPayment?: (payment: any) => any;
  staff?: any[];
  sales?: any[];
  purchases?: any[];
  payments?: any[];
  customers?: any[];
  customerGroups?: any[];
  accounts?: any[];
  transfers?: any[];
  subDbShipments?: any[];
  removePayment?: (id: string) => Promise<void>;
  role?: string;
  user?: any;
  initialTab?: string;
  routes?: any[];
  expenses?: any[];
  damageInventory?: any[];
  transactions?: any[];
  ledgerEntries?: any[];
  stockMovements?: any[];
  supplierClaims?: any[];
}

export default function ReportsView({
  summaries = [],
  sales = [],
  customers = [],
  transactions = [],
  ledgerEntries = [],
  damageInventory = [],
  stockMovements = [],
  supplierClaims = [],
  expenses = [],
  payments = [],
  products = [],
  suppliers = [],
  staff = [],
  routes = [],
  accounts = [],
  addPayment,
  removePayment,
  role = "staff",
  user,
  initialTab = "sales",
}: ReportsViewProps) {
  if (initialTab === "payment-history") {
    return (
      <PaymentHistoryView
        payments={payments}
        customers={customers}
        suppliers={suppliers}
        staff={staff}
        accounts={accounts}
        removePayment={removePayment}
        addPayment={addPayment}
        role={role}
        user={user}
      />
    );
  }

  let mappedTab: "sales" | "customer" | "damage" | "expense" = "sales";
  if (initialTab === "customer" || initialTab === "customer-ledger") mappedTab = "customer";
  else if (initialTab === "damage") mappedTab = "damage";
  else if (initialTab === "expense") mappedTab = "expense";

  const canonicalLedger = ledgerEntries.length > 0 ? ledgerEntries : transactions;

  return (
    <ReportsPage
      sales={sales}
      summaries={summaries}
      customers={customers}
      transactions={transactions}
      ledgerEntries={canonicalLedger}
      damageInventory={damageInventory}
      stockMovements={stockMovements}
      supplierClaims={supplierClaims}
      expenses={expenses}
      payments={payments}
      products={products}
      suppliers={suppliers}
      staff={staff}
      routes={routes}
      initialTab={mappedTab}
    />
  );
}
