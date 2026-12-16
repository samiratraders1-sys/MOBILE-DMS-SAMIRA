import React from "react";
import ReportsPage from "../pages/Reports";
import PaymentHistoryView from "./PaymentHistoryView";
import ProfitLossView from "./ProfitLossView";
import DailyCashBookView from "./DailyCashBookView";
import { mergeCanonicalAndLegacyLedger } from "../lib/ledgerEngine";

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
  purchases = [],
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
  transfers = [],
  subDbShipments = [],
  addPayment,
  removePayment,
  role = "staff",
  user,
  initialTab = "sales",
}: ReportsViewProps) {
  const canonicalLedger = React.useMemo(
    () => mergeCanonicalAndLegacyLedger(ledgerEntries, transactions),
    [ledgerEntries, transactions]
  );

  if (initialTab === "pnl") {
    return (
      <ProfitLossView
        sales={sales}
        purchases={purchases}
        payments={payments}
        summaries={summaries}
        products={products}
        subDbShipments={subDbShipments}
        expenses={expenses}
      />
    );
  }

  if (initialTab === "daily-cash-book") {
    return (
      <DailyCashBookView
        accounts={accounts}
        payments={payments}
        transfers={transfers}
        summaries={summaries}
        customers={customers}
        suppliers={suppliers}
        staff={staff}
        ledgerEntries={canonicalLedger}
        role={role}
        user={user}
      />
    );
  }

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
