import React from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { formatCurrency } from "../lib/utils";
import { getCustomerGroupReportData } from "../lib/reportEngine";

interface CustomerGroupReportsViewProps {
  customers: any[];
  customerGroups: any[];
  sales: any[];
  ledgerEntries?: any[];
  startDate?: string;
  endDate?: string;
}

export default function CustomerGroupReportsView({
  customers,
  customerGroups,
  sales,
  ledgerEntries = [],
  startDate,
  endDate,
}: CustomerGroupReportsViewProps) {
  const data = React.useMemo(() => {
    return getCustomerGroupReportData({
      customers,
      customerGroups,
      sales,
      ledgerEntries,
      startDate,
      endDate,
    });
  }, [customers, customerGroups, sales, ledgerEntries, startDate, endDate]);

  return (
    <div className="bg-white p-6 rounded-2xl border shadow-sm">
      <h3 className="text-lg font-bold mb-6">কাস্টমার গ্রুপ ভিত্তিক বিক্রয় ও অনাদায়ী ব্যালেন্স (Sales & Balance by Group)</h3>
      <div className="h-96 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="name" />
            <YAxis />
            <Tooltip formatter={(value: number) => formatCurrency(value)} />
            <Legend />
            <Bar dataKey="totalSales" name="মোট বিক্রয়" fill="#4F46E5" />
            <Bar dataKey="balance" name="অনাদায়ী ব্যালেন্স" fill="#EF4444" />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
