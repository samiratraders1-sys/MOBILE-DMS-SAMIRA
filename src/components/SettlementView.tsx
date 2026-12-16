import React from "react";
import AfternoonSettlementPage from "../pages/AfternoonSettlement";

interface SettlementProps {
  summaries?: any[];
  products?: any[];
  staff?: any[];
  routes?: any[];
  customers?: any[];
  suppliers?: any[];
  accounts?: any[];
  user?: any;
  updateSummary?: (id: string, item: any) => Promise<void>;
  updateCustomer?: (id: string, item: any) => Promise<void>;
  updateProduct?: (id: string, item: any) => Promise<void>;
  addDamage?: (item: any) => Promise<void>;
  addExpense?: (item: any) => Promise<void>;
  role?: string;
  onApproveSettlement?: (id: string, forceSync?: boolean, overrideData?: any) => Promise<void>;
}

export default function SettlementView({
  summaries = [],
  products = [],
  staff = [],
  routes = [],
  customers = [],
  suppliers = [],
  accounts = [],
  user,
  updateSummary,
  updateCustomer,
  updateProduct,
  addDamage,
  addExpense,
  role,
  onApproveSettlement
}: SettlementProps) {
  return (
    <AfternoonSettlementPage
      summaries={summaries}
      products={products}
      staff={staff}
      routes={routes}
      customers={customers}
      suppliers={suppliers}
      accounts={accounts}
      user={user}
      updateSummary={updateSummary}
      updateCustomer={updateCustomer}
      updateProduct={updateProduct}
      addDamage={addDamage}
      addExpense={addExpense}
      role={role}
      onApproveSettlement={onApproveSettlement}
    />
  );
}
