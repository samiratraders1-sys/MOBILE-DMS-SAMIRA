import React, { useState, useMemo } from "react";
import {
  ClipboardList,
  Plus,
  CheckCircle,
  XCircle,
  Clock,
  Search,
  DollarSign,
  Gift,
  Percent,
  AlertCircle,
  Calendar,
  Check,
  X,
  RotateCcw,
  ShieldCheck,
  Layers,
  Truck,
  Tag,
  TrendingDown,
  Building2,
  ArrowRightLeft,
} from "lucide-react";
import { formatCurrency } from "../lib/utils";
import {
  approveClaim,
  calculateClaimSummary,
  cancelOrReverseClaim,
  CANONICAL_CLAIM_TYPES,
  CLAIM_TYPE_META,
  getClaimFinancialState,
  normalizeClaimType,
  settleClaim,
  submitClaim,
  verifyClaim,
} from "../lib/claimEngine";
import type {
  ClaimSettlementMethod,
  ClaimType,
  SupplierClaimLineItem,
  SupplierClaimRecord,
} from "../types";
import toast from "react-hot-toast";

export type SupplierClaimType =
  | ClaimType
  | "Free Products"
  | "Discounts";

interface SupplierClaimsViewProps {
  claims: Array<SupplierClaimRecord | any>;
  addClaim: (claim: any) => Promise<any>;
  updateClaim: (id: string, data: any) => Promise<void>;
  removeClaim?: (id: string) => Promise<void>;
  suppliers: any[];
  products: any[];
  addTransaction?: (tx: any) => Promise<void>;
  ledgerEntries?: any[];
  accounts?: any[];
  subDbs?: any[];
  addPayment?: (pay: any) => Promise<any>;
  role?: string;
  userEmail?: string;
}

const CLAIM_TYPE_ICONS: Record<ClaimType, React.ReactNode> = {
  "Damage Claim": <AlertCircle className="w-3.5 h-3.5" />,
  "Free Claim": <Gift className="w-3.5 h-3.5" />,
  "Discount Claim": <Percent className="w-3.5 h-3.5" />,
  "Trade Offer Claim": <Layers className="w-3.5 h-3.5" />,
  "Price Support Claim": <Tag className="w-3.5 h-3.5" />,
  "Transport Claim": <Truck className="w-3.5 h-3.5" />,
  "SubDB Claim": <Building2 className="w-3.5 h-3.5" />,
};

export default function SupplierClaimsView({
  claims = [],
  addClaim,
  updateClaim,
  suppliers = [],
  products = [],
  ledgerEntries = [],
  accounts = [],
  subDbs = [],
  addPayment,
  role = "admin",
  userEmail = "",
}: SupplierClaimsViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<
    "ALL" | "pending" | "approved" | "settled" | "rejected"
  >("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [showAddModal, setShowAddModal] = useState(false);
  const [viewMode, setViewMode] = useState<"LIST" | "REPORT">("LIST");
  const [reportSupplierId, setReportSupplierId] = useState("");
  const [reportStartDate, setReportStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split("T")[0];
  });
  const [reportEndDate, setReportEndDate] = useState(() => {
    return new Date().toISOString().split("T")[0];
  });

  // Create Claim Form states
  const [claimDate, setClaimDate] = useState(new Date().toISOString().split("T")[0]);
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [selectedSubDbId, setSelectedSubDbId] = useState("");
  const [claimType, setClaimType] = useState<ClaimType>("Discount Claim");
  const [claimAmount, setClaimAmount] = useState("");
  const [claimDescription, setClaimDescription] = useState("");
  const [moveFromDamagePool, setMoveFromDamagePool] = useState(false);
  const [isSavingClaim, setIsSavingClaim] = useState(false);

  // Product line items helper
  const [claimProducts, setClaimProducts] = useState<SupplierClaimLineItem[]>([]);
  const [selectedProdId, setSelectedProdId] = useState("");
  const [prodQty, setProdQty] = useState("");

  // Settlement Modal states
  const [settleTarget, setSettleTarget] = useState<any | null>(null);
  const [settleMethod, setSettleMethod] = useState<ClaimSettlementMethod>("SUPPLIER_CREDIT");
  const [settleRecovered, setSettleRecovered] = useState("");
  const [settleShortage, setSettleShortage] = useState("0");
  const [settleDate, setSettleDate] = useState(new Date().toISOString().split("T")[0]);
  const [settleAccountId, setSettleAccountId] = useState("cash");
  const [settleNote, setSettleNote] = useState("");
  const [isSettling, setIsSettling] = useState(false);

  // Cancel / Reversal Modal states (Delete Forbidden Policy)
  const [reverseTarget, setReverseTarget] = useState<any | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [isReversing, setIsReversing] = useState(false);

  const canVerifyOrSubmit = role === "admin" || role === "manager";
  const isAdmin = role === "admin";

  // Authoritative Claim Summary via Universal Ledger + Claim Engine
  const claimSummary = useMemo(() => {
    return calculateClaimSummary(claims, ledgerEntries);
  }, [claims, ledgerEntries]);

  // Precompute financial state for each claim row
  const enrichedClaims = useMemo(() => {
    return (claims || [])
      .map((c) => {
        const state = getClaimFinancialState(c, ledgerEntries);
        return { raw: c, state };
      })
      .sort((a, b) => String(b.raw.date || "").localeCompare(String(a.raw.date || "")));
  }, [claims, ledgerEntries]);

  // Add product to temporary claim list
  const handleAddProductToClaim = () => {
    if (!selectedProdId || !prodQty || Number(prodQty) <= 0) {
      toast.error("সঠিক প্রোডাক্ট এবং পরিমাণ নির্বাচন করুন!");
      return;
    }
    const prod = products.find((p) => p.id === selectedProdId);
    if (!prod) return;

    const price = Number(prod.cost || prod.price || 0);
    const quantity = Number(prodQty);

    const existingIdx = claimProducts.findIndex((cp) => cp.productId === selectedProdId);
    let nextList: SupplierClaimLineItem[];
    if (existingIdx > -1) {
      nextList = claimProducts.map((cp, idx) =>
        idx === existingIdx ? { ...cp, quantity: cp.quantity + quantity } : cp
      );
    } else {
      nextList = [
        ...claimProducts,
        {
          productId: selectedProdId,
          productName: prod.name || "Unknown Product",
          quantity,
          price,
        },
      ];
    }

    setClaimProducts(nextList);
    const newTotal = nextList.reduce((sum, item) => sum + item.quantity * item.price, 0);
    setClaimAmount(String(Math.round(newTotal * 100) / 100));
    setSelectedProdId("");
    setProdQty("");
  };

  const handleRemoveProductFromClaim = (idx: number) => {
    const updated = claimProducts.filter((_, i) => i !== idx);
    setClaimProducts(updated);
    if (updated.length > 0) {
      const newTotal = updated.reduce((sum, item) => sum + item.quantity * item.price, 0);
      setClaimAmount(String(Math.round(newTotal * 100) / 100));
    }
  };

  // Submit Claim (Stage 1: Draft/Submitted — No Ledger/Stock posting before approval)
  const handleSaveClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplierId) {
      toast.error("সাপ্লায়ার নির্বাচন করা আবশ্যক!");
      return;
    }
    if (!claimAmount || Number(claimAmount) <= 0) {
      toast.error("সঠিক ক্লেম ভ্যালু প্রদান করুন!");
      return;
    }

    setIsSavingClaim(true);
    try {
      const supplier = suppliers.find((s) => s.id === selectedSupplierId);
      const supplierName = supplier ? supplier.company || supplier.name : "Unknown Supplier";
      const subDb = selectedSubDbId
        ? subDbs.find((sd) => sd.id === selectedSubDbId)
        : undefined;

      await submitClaim({
        date: claimDate,
        supplierId: selectedSupplierId,
        supplierName,
        ...(subDb
          ? { subDbId: subDb.id, subDbName: subDb.name || subDb.shopName }
          : {}),
        type: claimType,
        amount: Number(claimAmount),
        description: claimDescription,
        productsList: claimProducts,
        moveFromDamagePool: claimType === "Damage Claim" ? moveFromDamagePool : false,
        createdBy: userEmail || role || "Staff",
        addClaim,
      });

      toast.success("ক্লেম আবেদন সাবমিট হয়েছে! অ্যাডমিন অনুমোদনের পর এটি লেজারে যুক্ত হবে।");
      setShowAddModal(false);
      setSelectedSupplierId("");
      setSelectedSubDbId("");
      setClaimAmount("");
      setClaimDescription("");
      setClaimProducts([]);
      setMoveFromDamagePool(false);
    } catch (err: any) {
      toast.error("ভুল হয়েছে: " + err.message);
    } finally {
      setIsSavingClaim(false);
    }
  };

  // Stage 2: Verify Claim (No posting yet)
  const handleVerifyClaim = async (claim: any) => {
    if (!canVerifyOrSubmit) {
      toast.error("ক্লেম যাচাই করার অনুমতি নেই!");
      return;
    }
    try {
      await verifyClaim({
        claim,
        actorEmail: userEmail || "Manager",
        updateClaim,
      });
      toast.success("ক্লেম যাচাই (Verified) সম্পন্ন হয়েছে! এখন অ্যাডমিন অনুমোদনের জন্য প্রস্তুত।");
    } catch (err: any) {
      toast.error("যাচাই করতে সমস্যা: " + err.message);
    }
  };

  // Stage 3: Approve Claim Receivable (Posts CLAIM_ACCRUAL Asset Debit + optional Damage -> Claim)
  const handleApproveClaim = async (claim: any) => {
    if (!isAdmin) {
      toast.error("শুধুমাত্র অ্যাডমিন ক্লেম অনুমোদন করতে পারবেন!");
      return;
    }
    try {
      await approveClaim({
        claim,
        actorEmail: userEmail || "Admin",
        updateClaim,
        existingLedgerEntries: ledgerEntries,
      });
      toast.success(
        "ক্লেম অনুমোদিত হয়েছে এবং ইউনিভার্সাল ক্লেম লেজারে প্রাপ্য সম্পদ (Claims Receivable Asset) হিসেবে যুক্ত হয়েছে!"
      );
    } catch (err: any) {
      toast.error("অনুমোদনে সমস্যা: " + err.message);
    }
  };

  // Open Settlement Modal
  const openSettleModal = (rawClaim: any, remainingReceivable: number) => {
    setSettleTarget(rawClaim);
    setSettleMethod("SUPPLIER_CREDIT");
    setSettleRecovered(String(remainingReceivable));
    setSettleShortage("0");
    setSettleDate(new Date().toISOString().split("T")[0]);
    setSettleAccountId(accounts[0]?.id || "cash");
    setSettleNote("");
  };

  // Stage 4: Settle Approved Claim (Supplier Credit / Cash Refund / Replacement Stock / Shortage Loss)
  const handleExecuteSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !settleTarget) return;

    const rec = settleMethod === "SHORTAGE_ONLY" ? 0 : Number(settleRecovered || 0);
    const shrt = Number(settleShortage || 0);
    const accObj = accounts.find((a) => a.id === settleAccountId);

    setIsSettling(true);
    try {
      await settleClaim({
        claim: settleTarget,
        method: settleMethod,
        recoveredAmount: rec,
        shortageAmount: shrt,
        settlementDate: settleDate,
        accountId: settleAccountId || "cash",
        paymentMethod: accObj?.name || accObj?.type || "Cash",
        note: settleNote,
        replacementItems:
          settleMethod === "REPLACEMENT_STOCK" ? settleTarget.productsList || [] : [],
        actorEmail: userEmail || "Admin",
        existingLedgerEntries: ledgerEntries,
        updateClaim,
        addPayment,
      });
      toast.success(
        shrt > 0
          ? "ক্লেম নিষ্পত্তি ও শর্টেজ ক্ষতি (Loss) ইউনিভার্সাল লেজারে পোস্ট হয়েছে!"
          : "ক্লেম রিকভারি সফলভাবে নিষ্পত্তি হয়েছে!"
      );
      setSettleTarget(null);
    } catch (err: any) {
      toast.error("নিষ্পত্তিতে সমস্যা: " + err.message);
    } finally {
      setIsSettling(false);
    }
  };

  // Stage 5: Cancel / Reverse Claim (Delete Forbidden Policy)
  const handleConfirmReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !reverseTarget) return;
    if (!reverseReason.trim()) {
      toast.error("বাতিল বা রিভার্স করার কারণ উল্লেখ করুন!");
      return;
    }

    setIsReversing(true);
    try {
      const res = await cancelOrReverseClaim({
        claim: reverseTarget,
        reason: reverseReason.trim(),
        actorEmail: userEmail || "Admin",
        existingLedgerEntries: ledgerEntries,
        updateClaim,
      });
      toast.success(
        res.mode === "reversed"
          ? `ক্লেম রিভার্স করা হয়েছে (${res.reversedLedgerCount} টি লেজার এন্ট্রি রিভার্সড)।`
          : "অপেক্ষমান ক্লেমটি বাতিল (Cancelled) করা হয়েছে।"
      );
      setReverseTarget(null);
      setReverseReason("");
    } catch (err: any) {
      toast.error("রিভার্স করতে সমস্যা: " + err.message);
    } finally {
      setIsReversing(false);
    }
  };

  // Filtered claims list
  const filteredClaims = useMemo(() => {
    return enrichedClaims.filter(({ raw, state }) => {
      if (activeTab === "pending" && state.uiStatus !== "pending") return false;
      if (activeTab === "approved" && state.uiStatus !== "approved") return false;
      if (activeTab === "settled" && state.uiStatus !== "settled") return false;
      if (
        activeTab === "rejected" &&
        state.uiStatus !== "rejected" &&
        state.uiStatus !== "reversed"
      )
        return false;

      if (typeFilter !== "ALL" && state.claimType !== typeFilter) return false;

      const suppName = (raw.supplierName || "").toLowerCase();
      const desc = (raw.description || "").toLowerCase();
      const typeLabel = state.claimType.toLowerCase();
      const query = searchQuery.toLowerCase();
      return (
        suppName.includes(query) ||
        desc.includes(query) ||
        typeLabel.includes(query)
      );
    });
  }, [enrichedClaims, activeTab, typeFilter, searchQuery]);

  // Statement Report Data (preserving existing Printable Reports + 7 Claim Type Breakdown)
  const reportData = useMemo(() => {
    const filtered = enrichedClaims.filter(({ raw, state }) => {
      if (state.uiStatus === "rejected" || state.uiStatus === "reversed") return false;
      const matchSupplier = !reportSupplierId || raw.supplierId === reportSupplierId;
      const matchStart = !reportStartDate || raw.date >= reportStartDate;
      const matchEnd = !reportEndDate || raw.date <= reportEndDate;
      return matchSupplier && matchStart && matchEnd;
    });

    let totalDiscounts = 0;
    let totalFreeValue = 0;
    let totalFreeQuantity = 0;
    let totalAllClaimed = 0;
    let totalAllRecovered = 0;
    let totalAllShortage = 0;
    let totalAllReceivable = 0;

    const byTypeReport: Record<
      ClaimType,
      { claimType: ClaimType; count: number; claimed: number; recovered: number; shortage: number; receivable: number }
    > = {} as any;
    CANONICAL_CLAIM_TYPES.forEach((t) => {
      byTypeReport[t] = {
        claimType: t,
        count: 0,
        claimed: 0,
        recovered: 0,
        shortage: 0,
        receivable: 0,
      };
    });

    const productAgg: Record<
      string,
      {
        productName: string;
        quantity: number;
        price: number;
        totalValue: number;
        supplierName: string;
        dates: string[];
      }
    > = {};

    filtered.forEach(({ raw, state }) => {
      const effectiveVal = state.approvedAmount > 0 ? state.approvedAmount : state.claimedAmount;
      totalAllClaimed += effectiveVal;
      totalAllRecovered += state.recoveredAmount;
      totalAllShortage += state.shortageAmount;
      totalAllReceivable += state.remainingReceivable;

      const tAgg = byTypeReport[state.claimType];
      tAgg.count += 1;
      tAgg.claimed += effectiveVal;
      tAgg.recovered += state.recoveredAmount;
      tAgg.shortage += state.shortageAmount;
      tAgg.receivable += state.remainingReceivable;

      if (state.claimType === "Discount Claim") {
        totalDiscounts += effectiveVal;
      } else {
        if (state.claimType === "Free Claim") {
          totalFreeValue += effectiveVal;
        }
        if (raw.productsList) {
          raw.productsList.forEach((p: any) => {
            if (state.claimType === "Free Claim") {
              totalFreeQuantity += Number(p.quantity || 0);
            }
            const key = `${raw.supplierId}-${p.productName}`;
            if (!productAgg[key]) {
              productAgg[key] = {
                productName: p.productName,
                quantity: 0,
                price: p.price,
                totalValue: 0,
                supplierName: raw.supplierName,
                dates: [],
              };
            }
            productAgg[key].quantity += Number(p.quantity || 0);
            productAgg[key].totalValue += Number(p.quantity || 0) * Number(p.price || 0);
            if (!productAgg[key].dates.includes(raw.date)) {
              productAgg[key].dates.push(raw.date);
            }
          });
        }
      }
    });

    return {
      filteredClaimsList: filtered,
      byTypeReport: Object.values(byTypeReport).filter((r) => r.count > 0),
      totalDiscounts,
      totalFreeValue,
      totalFreeQuantity,
      totalAllClaimed,
      totalAllRecovered,
      totalAllShortage,
      totalAllReceivable,
      grandTotal: totalAllClaimed,
      productSummary: Object.values(productAgg),
    };
  }, [enrichedClaims, reportSupplierId, reportStartDate, reportEndDate]);

  return (
    <div id="supplier_claims_container" className="space-y-6">
      {/* Header Widget */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-3xl border border-gray-100 shadow-sm">
        <div>
          <h1 className="text-2xl font-black text-gray-900 flex items-center gap-2">
            <ClipboardList className="w-6 h-6 text-indigo-600" />
            সাপ্লায়ার ক্লেম ইঞ্জিন (Claim Lifecycle & Receivable)
          </h1>
          <p className="text-xs text-gray-500 mt-1 font-medium">
            ৭ ধরনের সাপ্লায়ার ক্লেম (প্রাপ্য সম্পদ / Receivable Asset) • অনুমোদনের আগে লেজার পোস্টিং নিষিদ্ধ • শুধুমাত্র শর্টেজ ক্ষতি (Loss)
          </p>
        </div>
        <button
          onClick={() => setShowAddModal(true)}
          className="bg-indigo-600 text-white font-bold text-sm px-5 py-3 rounded-2xl shadow-sm hover:bg-indigo-700 transition-colors flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          নতুন ক্লেম আবেদন করুন
        </button>
      </div>

      {/* Tab Navigation */}
      <div className="flex border-b border-gray-150 bg-white p-1 rounded-2xl shadow-xs gap-1">
        <button
          onClick={() => setViewMode("LIST")}
          className={`flex-1 py-3.5 font-black text-sm rounded-xl transition-all cursor-pointer ${
            viewMode === "LIST"
              ? "bg-indigo-600 text-white shadow-sm"
              : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
          }`}
        >
          📋 ক্লেম তালিকা ও লাইফসাইকেল
        </button>
        <button
          onClick={() => setViewMode("REPORT")}
          className={`flex-1 py-3.5 font-black text-sm rounded-xl transition-all cursor-pointer ${
            viewMode === "REPORT"
              ? "bg-indigo-600 text-white shadow-sm"
              : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
          }`}
        >
          📊 ক্লেমস স্টেটমেন্ট ও শর্টেজ রিপোর্ট
        </button>
      </div>

      {viewMode === "LIST" && (
        <>
          {/* KPI Stats Widget (4 Cards enforcing Claims = Receivable Asset, Shortage = Loss) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-indigo-50/50 p-5 rounded-3xl border border-indigo-100 shadow-sm flex items-center gap-4">
              <div className="p-3 bg-indigo-600 text-white rounded-2xl shadow-sm">
                <DollarSign className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] text-indigo-600 font-extrabold uppercase tracking-widest block">
                  ক্লেম রিসিভেবল (Asset)
                </span>
                <span className="text-2xl font-black text-indigo-950 font-mono mt-0.5 block">
                  {formatCurrency(claimSummary.totalClaimsReceivable)}
                </span>
                <span className="text-[10px] text-indigo-500 font-bold">
                  বাকি প্রাপ্য ({claimSummary.activeReceivableCount} টি)
                </span>
              </div>
            </div>

            <div className="bg-yellow-50/50 p-5 rounded-3xl border border-yellow-100 shadow-sm flex items-center gap-4">
              <div className="p-3 bg-yellow-500 text-white rounded-2xl shadow-sm">
                <Clock className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] text-yellow-700 font-extrabold uppercase tracking-widest block">
                  অনুমোদন পেন্ডিং
                </span>
                <span className="text-2xl font-black text-yellow-950 font-mono mt-0.5 block">
                  {formatCurrency(claimSummary.pendingApprovalValue)}
                </span>
                <span className="text-[10px] text-yellow-600 font-bold">
                  {claimSummary.pendingApprovalCount} টি আবেদন (Unposted)
                </span>
              </div>
            </div>

            <div className="bg-emerald-50/50 p-5 rounded-3xl border border-emerald-100 shadow-sm flex items-center gap-4">
              <div className="p-3 bg-emerald-600 text-white rounded-2xl shadow-sm">
                <CheckCircle className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] text-emerald-700 font-extrabold uppercase tracking-widest block">
                  মোট রিকভারি (Recovered)
                </span>
                <span className="text-2xl font-black text-emerald-950 font-mono mt-0.5 block">
                  {formatCurrency(claimSummary.totalRecovered)}
                </span>
                <span className="text-[10px] text-emerald-600 font-bold">
                  নিষ্পত্তিকৃত ({claimSummary.settledCount} টি)
                </span>
              </div>
            </div>

            <div className="bg-rose-50/50 p-5 rounded-3xl border border-rose-100 shadow-sm flex items-center gap-4">
              <div className="p-3 bg-rose-600 text-white rounded-2xl shadow-sm">
                <TrendingDown className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] text-rose-700 font-extrabold uppercase tracking-widest block">
                  ক্লেম শর্টেজ (Loss)
                </span>
                <span className="text-2xl font-black text-rose-950 font-mono mt-0.5 block">
                  {formatCurrency(claimSummary.totalShortageLoss)}
                </span>
                <span className="text-[10px] text-rose-500 font-bold">
                  নিট প্রফিট থেকে বিয়োগযোগ্য ক্ষতি
                </span>
              </div>
            </div>
          </div>

          {/* Search, Type Filter and Tabs Layout */}
          <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm space-y-4">
            <div className="flex flex-col xl:flex-row justify-between items-stretch xl:items-center gap-4">
              {/* Tabs */}
              <div className="flex flex-wrap items-center gap-1 bg-gray-100/70 p-1.5 rounded-2xl">
                {(
                  [
                    { id: "ALL", label: "সব ক্লেম" },
                    { id: "pending", label: "পেন্ডিং/যাচাই" },
                    { id: "approved", label: "প্রাপ্য (Receivable)" },
                    { id: "settled", label: "নিষ্পত্তিকৃত" },
                    { id: "rejected", label: "বাতিল/রিভার্সড" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      activeTab === tab.id
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                {/* 7-Type Filter */}
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="px-3.5 py-2 bg-gray-50/50 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 focus:outline-none focus:border-indigo-500"
                >
                  <option value="ALL">সকল ৭ ধরনের ক্লেম (All Types)</option>
                  {CANONICAL_CLAIM_TYPES.map((ct) => (
                    <option key={ct} value={ct}>
                      {CLAIM_TYPE_META[ct].labelBn} ({ct})
                    </option>
                  ))}
                </select>

                {/* Search box */}
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                  <input
                    type="text"
                    placeholder="সাপ্লায়ার বা বিবরণ দিয়ে খুঁজুন..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10 pr-4 py-2 bg-gray-50/50 rounded-xl border border-gray-200 text-xs font-semibold focus:outline-none focus:border-indigo-500 w-full sm:w-64"
                  />
                </div>
              </div>
            </div>

            {/* Claims Table */}
            <div className="overflow-x-auto border-t border-gray-100 pt-4">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100 text-[10.5px] font-black uppercase text-gray-400 tracking-wider">
                    <th className="px-5 py-4">তারিখ</th>
                    <th className="px-5 py-4">সাপ্লায়ার</th>
                    <th className="px-5 py-4">ধরন (7 Types)</th>
                    <th className="px-5 py-4">আর্থিক অবস্থা (Asset / Recovery)</th>
                    <th className="px-5 py-4">বিবরণ</th>
                    <th className="px-5 py-4 text-center">লাইফসাইকেল স্থিতি</th>
                    <th className="px-5 py-4 text-center">অ্যাকশন</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-sm">
                  {filteredClaims.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-12 text-center text-gray-400 font-bold">
                        <AlertCircle className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                        কোনো ক্লেম রেকর্ড খুঁজে পাওয়া যায়নি!
                      </td>
                    </tr>
                  ) : (
                    filteredClaims.map(({ raw: claim, state }) => {
                      const meta = CLAIM_TYPE_META[state.claimType];
                      return (
                        <tr key={claim.id} className="hover:bg-gray-50/40 transition-colors">
                          <td className="px-5 py-4 font-bold font-mono text-gray-700 whitespace-nowrap text-xs">
                            {claim.date}
                          </td>
                          <td className="px-5 py-4 font-black text-gray-800 text-xs">
                            <div>{claim.supplierName}</div>
                            {claim.subDbName && (
                              <span className="inline-block mt-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                                SubDB: {claim.subDbName}
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-black border ${meta.badgeClass}`}
                            >
                              {CLAIM_TYPE_ICONS[state.claimType]}
                              {meta.labelBn}
                            </span>
                          </td>
                          <td className="px-5 py-4 text-left whitespace-nowrap">
                            <div className="font-black font-mono text-indigo-700 text-sm">
                              {formatCurrency(
                                state.approvedAmount > 0 ? state.approvedAmount : state.claimedAmount
                              )}
                            </div>
                            {state.uiStatus === "approved" || state.uiStatus === "settled" ? (
                              <div className="text-[10px] font-bold space-y-0.5 mt-1">
                                {state.recoveredAmount > 0 && (
                                  <div className="text-emerald-600">
                                    আদায়: {formatCurrency(state.recoveredAmount)}
                                  </div>
                                )}
                                {state.shortageAmount > 0 && (
                                  <div className="text-rose-600">
                                    শর্টেজ ক্ষতি: {formatCurrency(state.shortageAmount)}
                                  </div>
                                )}
                                {state.remainingReceivable > 0.01 && (
                                  <div className="text-indigo-600">
                                    বাকি প্রাপ্য: {formatCurrency(state.remainingReceivable)}
                                  </div>
                                )}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-5 py-4 text-xs text-gray-500 font-semibold max-w-xs">
                            <div className="truncate">{claim.description}</div>
                            {claim.productsList && claim.productsList.length > 0 && (
                              <div className="mt-1 text-[10px] text-emerald-700 block bg-emerald-50/50 p-1.5 rounded-lg border border-dashed">
                                {claim.productsList.map((p: any, idx: number) => (
                                  <span key={idx} className="block">
                                    {p.productName} ({p.quantity} pcs)
                                  </span>
                                ))}
                              </div>
                            )}
                            {claim.reversalReason && (
                              <div className="mt-1 text-[10px] text-rose-600 font-bold">
                                কারণ: {claim.reversalReason}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-4 text-center whitespace-nowrap">
                            {state.uiStatus === "settled" ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-black bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
                                <CheckCircle className="w-3.5 h-3.5" />
                                {state.settlementStatus === "short_closed"
                                  ? "শর্টেজ ক্লোজড"
                                  : "নিষ্পত্তিকৃত"}
                              </span>
                            ) : state.uiStatus === "approved" ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-indigo-700 font-black bg-indigo-50 px-2.5 py-1 rounded-full border border-indigo-200">
                                <DollarSign className="w-3.5 h-3.5" />
                                {state.settlementStatus === "partial"
                                  ? "আংশিক আদায়"
                                  : "অনুমোদিত (প্রাপ্য)"}
                              </span>
                            ) : state.uiStatus === "reversed" ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-gray-700 font-black bg-gray-100 px-2.5 py-1 rounded-full border border-gray-300">
                                <RotateCcw className="w-3.5 h-3.5" />
                                রিভার্সড
                              </span>
                            ) : state.uiStatus === "rejected" ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-red-700 font-black bg-red-50 px-2.5 py-1 rounded-full border border-red-200">
                                <XCircle className="w-3.5 h-3.5" />
                                বাতিল (Cancelled)
                              </span>
                            ) : state.approvalStatus === "Verified" ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-cyan-700 font-black bg-cyan-50 px-2.5 py-1 rounded-full border border-cyan-200">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                যাচাইকৃত (Verified)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-yellow-700 font-black bg-yellow-50 px-2.5 py-1 rounded-full border border-yellow-200">
                                <Clock className="w-3.5 h-3.5" />
                                {state.approvalStatus === "Draft" ? "খসড়া (Draft)" : "সাবমিটেড"}
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-4 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5">
                              {/* Stage 2: Verify */}
                              {canVerifyOrSubmit &&
                                state.uiStatus === "pending" &&
                                state.approvalStatus !== "Verified" && (
                                  <button
                                    onClick={() => handleVerifyClaim(claim)}
                                    className="bg-cyan-600 hover:bg-cyan-700 text-white px-2.5 py-1.5 rounded-xl text-[10px] font-black shadow-xs transition-colors cursor-pointer flex items-center gap-1"
                                    title="ক্লেম যাচাই করুন (Verify)"
                                  >
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    Verify
                                  </button>
                                )}

                              {/* Stage 3: Approve Receivable */}
                              {isAdmin && state.uiStatus === "pending" && (
                                <button
                                  onClick={() => handleApproveClaim(claim)}
                                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-xl text-[10px] font-black shadow-xs transition-colors cursor-pointer flex items-center gap-1"
                                  title="অনুমোদন ও প্রাপ্য হিসেবে লেজার পোস্ট করুন"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Approve
                                </button>
                              )}

                              {/* Stage 4: Settle Receivable */}
                              {isAdmin &&
                                state.uiStatus === "approved" &&
                                state.remainingReceivable > 0.01 && (
                                  <button
                                    onClick={() =>
                                      openSettleModal(claim, state.remainingReceivable)
                                    }
                                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1.5 rounded-xl text-[10px] font-black shadow-xs transition-colors cursor-pointer flex items-center gap-1"
                                    title="ক্লেম আদায় বা শর্টেজ নিষ্পত্তি করুন"
                                  >
                                    <ArrowRightLeft className="w-3.5 h-3.5" />
                                    Settle
                                  </button>
                                )}

                              {/* Stage 5: Cancel / Reverse (Delete Forbidden) */}
                              {isAdmin &&
                                (state.uiStatus === "pending" ||
                                  state.uiStatus === "approved" ||
                                  state.uiStatus === "settled") && (
                                  <button
                                    onClick={() => {
                                      setReverseTarget(claim);
                                      setReverseReason("");
                                    }}
                                    className={`px-2 py-1.5 rounded-xl text-[10px] font-black transition-colors cursor-pointer flex items-center gap-1 ${
                                      state.uiStatus === "pending"
                                        ? "bg-red-50 text-red-600 hover:bg-red-100 border border-red-200"
                                        : "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200"
                                    }`}
                                    title={
                                      state.uiStatus === "pending"
                                        ? "আবেদন বাতিল করুন (Cancel)"
                                        : "লেজার ও স্টক রিভার্স করুন (Reverse)"
                                    }
                                  >
                                    {state.uiStatus === "pending" ? (
                                      <X className="w-3.5 h-3.5" />
                                    ) : (
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {viewMode === "REPORT" && (
        <div className="space-y-6 animate-fade-in">
          {/* Print Style Injected */}
          <style
            dangerouslySetInnerHTML={{
              __html: `
            @media print {
              body {
                background: white !important;
                color: black !important;
              }
              #supplier_claims_container > *:not(#print_statement_area) {
                display: none !important;
              }
              #print_statement_area {
                display: block !important;
                position: absolute;
                left: 0;
                top: 0;
                width: 100%;
                background: white;
                padding: 20px;
              }
              .no-print {
                display: none !important;
              }
            }
          `,
            }}
          />

          {/* Filter Bar */}
          <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm no-print">
            <h3 className="text-sm font-black text-gray-900 mb-4 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-indigo-600" />
              রিপোর্ট জেনারেটর ফিল্টার (Report Parameters)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1.5">
                  সাপ্লায়ার নির্বাচন
                </label>
                <select
                  value={reportSupplierId}
                  onChange={(e) => setReportSupplierId(e.target.value)}
                  className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-bold text-gray-800 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">সকল সাপ্লায়ার (All Suppliers)</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.company || s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1.5">শুরুর তারিখ</label>
                <input
                  type="date"
                  value={reportStartDate}
                  onChange={(e) => setReportStartDate(e.target.value)}
                  className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-bold text-gray-800 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1.5">শেষের তারিখ</label>
                <input
                  type="date"
                  value={reportEndDate}
                  onChange={(e) => setReportEndDate(e.target.value)}
                  className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-bold text-gray-800 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <button
                  onClick={() => window.print()}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-3 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  🖨️ প্রিন্ট স্টেটমেন্ট (Print)
                </button>
              </div>
            </div>
          </div>

          {/* Printable Report Layout */}
          <div
            id="print_statement_area"
            className="bg-white p-8 rounded-3xl border border-gray-100 shadow-sm space-y-8"
          >
            {/* Report Letterhead Header */}
            <div className="flex justify-between items-start border-b border-gray-200 pb-6">
              <div>
                <h2 className="text-xl font-black text-gray-900">SAMIRA DMS PRO</h2>
                <p className="text-xs text-gray-500 font-semibold mt-1">
                  ৭-ধরনের সাপ্লায়ার ক্লেম রিসিভেবল, রিকভারি ও শর্টেজ স্টেটমেন্ট
                </p>
                {reportSupplierId ? (
                  <span className="inline-block mt-2 px-3 py-1 bg-indigo-50 text-indigo-700 font-extrabold text-xs rounded-full border border-indigo-100">
                    সাপ্লায়ার:{" "}
                    {suppliers.find((s) => s.id === reportSupplierId)?.company ||
                      suppliers.find((s) => s.id === reportSupplierId)?.name}
                  </span>
                ) : (
                  <span className="inline-block mt-2 px-3 py-1 bg-gray-50 text-gray-600 font-extrabold text-xs rounded-full border border-gray-200">
                    সাপ্লায়ার: সকল সরবরাহকারী (All)
                  </span>
                )}
              </div>
              <div className="text-right font-sans">
                <span className="text-[10px] text-gray-400 font-extrabold uppercase tracking-wider block font-sans">
                  রিপোর্ট তৈরির তারিখ
                </span>
                <span className="text-sm font-bold text-gray-700 font-mono mt-0.5 block">
                  {new Date().toLocaleDateString("bn-BD")}
                </span>
                <span className="text-xs text-gray-500 font-bold block mt-1">
                  পরিসীমা: {reportStartDate} হতে {reportEndDate}
                </span>
              </div>
            </div>

            {/* Aggregated Report KPI Summary Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="bg-indigo-50/40 p-4 rounded-2xl border border-indigo-100">
                <span className="text-[9.5px] text-indigo-500 font-extrabold uppercase tracking-widest block">
                  মোট অনুমোদিত ক্লেম
                </span>
                <span className="text-lg font-black text-indigo-950 font-mono mt-1 block">
                  {formatCurrency(reportData.totalAllClaimed)}
                </span>
              </div>
              <div className="bg-emerald-50/40 p-4 rounded-2xl border border-emerald-100">
                <span className="text-[9.5px] text-emerald-500 font-extrabold uppercase tracking-widest block">
                  মোট রিকভারি (Recovered)
                </span>
                <span className="text-lg font-black text-emerald-950 font-mono mt-1 block">
                  {formatCurrency(reportData.totalAllRecovered)}
                </span>
              </div>
              <div className="bg-rose-50/40 p-4 rounded-2xl border border-rose-100">
                <span className="text-[9.5px] text-rose-600 font-extrabold uppercase tracking-widest block">
                  ক্লেম শর্টেজ ক্ষতি (Loss)
                </span>
                <span className="text-lg font-black text-rose-950 font-mono mt-1 block">
                  {formatCurrency(reportData.totalAllShortage)}
                </span>
              </div>
              <div className="bg-indigo-600 p-4 rounded-2xl shadow-xs text-white">
                <span className="text-[9.5px] text-indigo-200 font-extrabold uppercase tracking-widest block">
                  অবশিষ্ট প্রাপ্য সম্পদ (Receivable)
                </span>
                <span className="text-xl font-black font-mono mt-1 block">
                  {formatCurrency(reportData.totalAllReceivable)}
                </span>
              </div>
            </div>

            {/* Section 0: 7 Claim Types Financial Matrix */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-gray-900 border-l-4 border-indigo-600 pl-2.5 uppercase tracking-wider">
                ০. ক্লেম ক্যাটাগরি ভিত্তিক রিসিভেবল ও শর্টেজ সামারি (7 Claim Types Summary)
              </h3>
              <div className="overflow-x-auto border rounded-2xl border-gray-150">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-150 text-[10px] font-black uppercase text-gray-500">
                      <th className="px-5 py-3">ক্লেমের ধরন</th>
                      <th className="px-5 py-3 text-center">সংখ্যা</th>
                      <th className="px-5 py-3 text-right">মোট ক্লেমড</th>
                      <th className="px-5 py-3 text-right">রিকভারি</th>
                      <th className="px-5 py-3 text-right">শর্টেজ ক্ষতি (Loss)</th>
                      <th className="px-5 py-3 text-right">বাকি প্রাপ্য (Asset)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-150 text-xs text-gray-700">
                    {reportData.byTypeReport.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-8 text-center text-gray-400 font-bold">
                          এই পরিসীমায় কোনো ক্লেম এন্ট্রি পাওয়া যায়নি।
                        </td>
                      </tr>
                    ) : (
                      reportData.byTypeReport.map((row) => (
                        <tr key={row.claimType} className="hover:bg-gray-50/50">
                          <td className="px-5 py-3 font-black text-gray-900">
                            {CLAIM_TYPE_META[row.claimType].labelBn}{" "}
                            <span className="text-[10px] text-gray-400 font-semibold">
                              ({row.claimType})
                            </span>
                          </td>
                          <td className="px-5 py-3 text-center font-mono font-bold">
                            {row.count}
                          </td>
                          <td className="px-5 py-3 text-right font-mono font-bold">
                            {formatCurrency(row.claimed)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono font-bold text-emerald-700">
                            {formatCurrency(row.recovered)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono font-bold text-rose-600">
                            {formatCurrency(row.shortage)}
                          </td>
                          <td className="px-5 py-3 text-right font-mono font-black text-indigo-700">
                            {formatCurrency(row.receivable)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Part 1: Product-wise Claims Aggregation */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-gray-900 border-l-4 border-emerald-500 pl-2.5 uppercase tracking-wider">
                ১. পণ্য-ভিত্তিক ক্লেম বিবরণী (Product-wise Claims Statement)
              </h3>
              <div className="overflow-x-auto border rounded-2xl border-gray-150">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-150 text-[10px] font-black uppercase text-gray-500">
                      <th className="px-5 py-3">পণ্যের নাম</th>
                      <th className="px-5 py-3">সরবরাহকারী (Supplier)</th>
                      <th className="px-5 py-3 text-center">মোট পরিমাণ</th>
                      <th className="px-5 py-3 text-right">ইউনিট রেট (Cost)</th>
                      <th className="px-5 py-3 text-right">মোট ক্লেইম ভ্যালু</th>
                      <th className="px-5 py-3">ক্লেইমের তারিখসমূহ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-150 text-xs text-gray-700">
                    {reportData.productSummary.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-8 text-center text-gray-400 font-bold">
                          এই পরিসীমায় কোনো পণ্য-ভিত্তিক ক্লেইম নেই।
                        </td>
                      </tr>
                    ) : (
                      reportData.productSummary.map((item, idx) => (
                        <tr key={idx} className="hover:bg-gray-50/50">
                          <td className="px-5 py-3 font-bold text-gray-900">{item.productName}</td>
                          <td className="px-5 py-3 font-semibold text-gray-600">
                            {item.supplierName}
                          </td>
                          <td className="px-5 py-3 text-center font-black font-mono text-emerald-700">
                            {item.quantity} pcs
                          </td>
                          <td className="px-5 py-3 text-right font-mono font-medium">
                            {formatCurrency(item.price)}
                          </td>
                          <td className="px-5 py-3 text-right font-black font-mono text-gray-900">
                            {formatCurrency(item.totalValue)}
                          </td>
                          <td className="px-5 py-3 font-medium text-gray-500 text-[11px] font-mono">
                            {item.dates.join(", ")}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Part 2: Non-product / Discount / Trade / Price / Transport / SubDB Claims */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-gray-900 border-l-4 border-indigo-500 pl-2.5 uppercase tracking-wider">
                ২. ডিসকাউন্ট ও আর্থিক ক্লেম বিবরণী (Discounts & Financial Claims Statement)
              </h3>
              <div className="overflow-x-auto border rounded-2xl border-gray-150">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-150 text-[10px] font-black uppercase text-gray-500">
                      <th className="px-5 py-3">তারিখ</th>
                      <th className="px-5 py-3">সরবরাহকারী (Supplier)</th>
                      <th className="px-5 py-3">ধরন</th>
                      <th className="px-5 py-3">মন্তব্য / বিবরণ</th>
                      <th className="px-5 py-3 text-right">ক্লেম পরিমাণ</th>
                      <th className="px-5 py-3 text-center">স্থিতি</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-150 text-xs text-gray-700">
                    {reportData.filteredClaimsList.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-5 py-8 text-center text-gray-400 font-bold">
                          এই পরিসীমায় কোনো ক্লেইম রেকর্ড নেই।
                        </td>
                      </tr>
                    ) : (
                      reportData.filteredClaimsList.map(({ raw: claim, state }, idx) => (
                        <tr key={claim.id || idx} className="hover:bg-gray-50/50">
                          <td className="px-5 py-3 font-bold font-mono text-gray-600">
                            {claim.date}
                          </td>
                          <td className="px-5 py-3 font-bold text-gray-800">
                            {claim.supplierName}
                          </td>
                          <td className="px-5 py-3 font-bold text-gray-600">
                            {CLAIM_TYPE_META[state.claimType].labelBn}
                          </td>
                          <td className="px-5 py-3 text-gray-500 font-medium">
                            {claim.description}
                          </td>
                          <td className="px-5 py-3 text-right font-black font-mono text-indigo-700">
                            {formatCurrency(claim.amount)}
                          </td>
                          <td className="px-5 py-3 text-center font-bold">
                            {state.uiStatus === "settled" ? (
                              <span className="text-emerald-700">Settled</span>
                            ) : state.uiStatus === "approved" ? (
                              <span className="text-indigo-700">Approved Receivable</span>
                            ) : (
                              <span className="text-yellow-700">Pending</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Signature Area */}
            <div className="pt-12 flex justify-between text-xs font-bold text-gray-500">
              <div className="text-center w-40">
                <div className="border-t border-gray-300 pt-2">অ্যাকাউন্ট্যান্ট স্বাক্ষর</div>
              </div>
              <div className="text-center w-40">
                <div className="border-t border-gray-300 pt-2">ম্যানেজার অনুমোদন</div>
              </div>
              <div className="text-center w-40">
                <div className="border-t border-gray-300 pt-2">সাপ্লায়ার প্রতিনিধি</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manual Add Overlay Modal (Supports all 7 Claim Types) */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full overflow-hidden shadow-2xl border border-gray-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-indigo-900 text-white p-5 flex justify-between items-center">
              <h3 className="font-black text-sm">নতুন ক্লেম আবেদন (Create Supplier Claim)</h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-white/80 hover:text-white font-black text-xs cursor-pointer"
              >
                বন্ধ করুন ✕
              </button>
            </div>

            <form onSubmit={handleSaveClaim} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">ক্লেমের তারিখ</label>
                  <input
                    type="date"
                    required
                    value={claimDate}
                    onChange={(e) => setClaimDate(e.target.value)}
                    className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-indigo-500 font-bold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">
                    সাপ্লায়ার (Supplier)
                  </label>
                  <select
                    required
                    value={selectedSupplierId}
                    onChange={(e) => setSelectedSupplierId(e.target.value)}
                    className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-indigo-500 font-bold"
                  >
                    <option value="">নির্বাচন করুন...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.company || s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 7 Canonical Claim Types Selector */}
              <div>
                <label className="block text-xs font-bold text-gray-500 mb-2">
                  ক্লেমের ধরন নির্বাচন করুন (৭টি প্রকার)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {CANONICAL_CLAIM_TYPES.map((ct) => {
                    const meta = CLAIM_TYPE_META[ct];
                    const selected = claimType === ct;
                    return (
                      <button
                        key={ct}
                        type="button"
                        onClick={() => {
                          setClaimType(ct);
                          if (!meta.supportsProducts) {
                            setClaimProducts([]);
                          }
                        }}
                        className={`p-2.5 rounded-xl border text-[11px] font-black flex items-center gap-1.5 transition-all cursor-pointer text-left ${
                          selected
                            ? "border-indigo-600 bg-indigo-50 text-indigo-800 shadow-xs"
                            : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                        }`}
                      >
                        {CLAIM_TYPE_ICONS[ct]}
                        <span className="truncate">{meta.labelBn}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-gray-400 font-semibold mt-1.5">
                  {CLAIM_TYPE_META[claimType].description}
                </p>
              </div>

              {/* Optional SubDB Selector for SubDB Claim */}
              {claimType === "SubDB Claim" && subDbs.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">
                    সাব-ডিবি পয়েন্ট (SubDB Point)
                  </label>
                  <select
                    value={selectedSubDbId}
                    onChange={(e) => setSelectedSubDbId(e.target.value)}
                    className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-indigo-500 font-bold"
                  >
                    <option value="">ঐচ্ছিক — সাব-ডিবি নির্বাচন করুন...</option>
                    {subDbs.map((sd) => (
                      <option key={sd.id} value={sd.id}>
                        {sd.name || sd.shopName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Product Lines Helper for product-supporting claim types */}
              {CLAIM_TYPE_META[claimType].supportsProducts && (
                <div className="bg-gray-50 p-4 rounded-2xl border border-gray-200 space-y-3">
                  <span className="text-[10px] text-gray-500 font-black uppercase tracking-wider block">
                    পণ্য তালিকা যুক্ত করুন (ঐচ্ছিক)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={selectedProdId}
                      onChange={(e) => setSelectedProdId(e.target.value)}
                      className="px-3 py-2 bg-white rounded-xl border border-gray-200 text-xs font-semibold focus:outline-none col-span-1 sm:col-span-2"
                    >
                      <option value="">পণ্য নির্বাচন করুন...</option>
                      {products
                        .filter(
                          (p) => !selectedSupplierId || p.supplierId === selectedSupplierId
                        )
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                    <input
                      type="number"
                      placeholder="পরিমাণ (pcs)"
                      value={prodQty}
                      onChange={(e) => setProdQty(e.target.value)}
                      className="px-3 py-2 bg-white rounded-xl border border-gray-200 text-xs font-bold font-mono focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddProductToClaim}
                    className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl transition-all cursor-pointer"
                  >
                    তালিকায় যুক্ত করুন
                  </button>

                  {claimProducts.length > 0 && (
                    <div className="space-y-1 bg-white p-3 rounded-xl border max-h-32 overflow-y-auto">
                      {claimProducts.map((cp, idx) => (
                        <div
                          key={idx}
                          className="flex justify-between items-center text-xs p-1.5 hover:bg-gray-50 rounded-lg"
                        >
                          <span className="font-bold text-gray-700">{cp.productName}</span>
                          <div className="flex items-center gap-3 font-black">
                            <span className="text-gray-900 font-mono">{cp.quantity} pcs</span>
                            <span className="text-gray-400">@ {formatCurrency(cp.price)}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveProductFromClaim(idx)}
                              className="text-red-500 hover:text-red-700 font-bold cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {claimType === "Damage Claim" && (
                    <label className="flex items-center gap-2 text-xs font-bold text-rose-700 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={moveFromDamagePool}
                        onChange={(e) => setMoveFromDamagePool(e.target.checked)}
                        className="rounded border-rose-300 text-rose-600"
                      />
                      অনুমোদনের সময় ড্যামেজ স্টক থেকে ক্লেম পুলে স্থানান্তর করুন (Damage → Claim)
                    </label>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1">
                  ক্লেম ভ্যালু / প্রাপ্য মূল্য (Taka)
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={claimAmount}
                  onChange={(e) => setClaimAmount(e.target.value)}
                  placeholder="যেমন: 5000"
                  className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-indigo-500 font-black font-mono text-indigo-700"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1">
                  মন্তব্য / বিবরণ
                </label>
                <textarea
                  required
                  value={claimDescription}
                  onChange={(e) => setClaimDescription(e.target.value)}
                  rows={2}
                  placeholder="ক্লেম করার কারণ বা রেফারেন্স প্রদান করুন..."
                  className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-indigo-500 font-semibold"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-bold text-gray-700 transition-colors cursor-pointer"
                >
                  বাতিল করুন
                </button>
                <button
                  type="submit"
                  disabled={isSavingClaim}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-black transition-colors cursor-pointer"
                >
                  {isSavingClaim ? "সংরক্ষণ হচ্ছে..." : "ক্লেম সাবমিট করুন"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Settlement Modal (Stage 4: Recover Asset / Shortage Loss) */}
      {settleTarget && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-gray-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-slate-900 text-white p-5 flex justify-between items-center">
              <div>
                <h3 className="font-black text-sm">ক্লেম নিষ্পত্তি (Settle Claim Receivable)</h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {settleTarget.supplierName} •{" "}
                  {CLAIM_TYPE_META[normalizeClaimType(settleTarget.type)].labelBn}
                </p>
              </div>
              <button
                onClick={() => setSettleTarget(null)}
                className="text-white/80 hover:text-white font-black text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleExecuteSettlement} className="p-6 space-y-4">
              {(() => {
                const st = getClaimFinancialState(settleTarget, ledgerEntries);
                return (
                  <div className="bg-indigo-50/60 border border-indigo-100 rounded-2xl p-3.5 flex justify-between items-center text-xs">
                    <span className="font-bold text-indigo-900">অবশিষ্ট প্রাপ্য (Receivable):</span>
                    <span className="text-lg font-black font-mono text-indigo-700">
                      {formatCurrency(st.remainingReceivable)}
                    </span>
                  </div>
                );
              })()}

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1.5">নিষ্পত্তি তারিখ</label>
                <input
                  type="date"
                  required
                  value={settleDate}
                  onChange={(e) => setSettleDate(e.target.value)}
                  className="w-full px-4 py-2 bg-gray-50 rounded-xl border border-gray-200 text-xs font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1.5">নিষ্পত্তির ধরন</label>
                <select
                  value={settleMethod}
                  onChange={(e) => {
                    const next = e.target.value as ClaimSettlementMethod;
                    setSettleMethod(next);
                    if (next === "SHORTAGE_ONLY") {
                      const rem = getClaimFinancialState(
                        settleTarget,
                        ledgerEntries
                      ).remainingReceivable;
                      setSettleRecovered("0");
                      setSettleShortage(String(rem));
                    }
                  }}
                  className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-bold text-gray-800"
                >
                  <option value="SUPPLIER_CREDIT">সাপ্লায়ার বকেয়া সমন্বয় (Supplier Payable Credit)</option>
                  <option value="CASH_REFUND">নগদ/ব্যাংক রিফান্ড (Cash/Bank Refund — Asset)</option>
                  <option value="REPLACEMENT_STOCK">রিপ্লেসমেন্ট পণ্য গ্রহণ (Replacement Stock → Fresh)</option>
                  <option value="SHORTAGE_ONLY">কেবল শর্টেজ রাইট-অফ (Claim Shortage Loss)</option>
                </select>
              </div>

              {settleMethod === "CASH_REFUND" && (
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1.5">
                    ক্যাশ / ব্যাংক অ্যাকাউন্ট
                  </label>
                  <select
                    value={settleAccountId}
                    onChange={(e) => setSettleAccountId(e.target.value)}
                    className="w-full px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-bold text-gray-800"
                  >
                    {accounts.length === 0 ? (
                      <option value="cash">Cash in Hand</option>
                    ) : (
                      accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.type})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">
                    রিকভারি পরিমাণ (Recovered)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={settleMethod === "SHORTAGE_ONLY"}
                    value={settleRecovered}
                    onChange={(e) => setSettleRecovered(e.target.value)}
                    className="w-full px-3.5 py-2 bg-gray-50 rounded-xl border border-gray-200 text-sm font-black font-mono text-emerald-700 disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">
                    ক্লেম শর্টেজ ক্ষতি (Shortage Loss)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={settleShortage}
                    onChange={(e) => setSettleShortage(e.target.value)}
                    className="w-full px-3.5 py-2 bg-rose-50/40 rounded-xl border border-rose-200 text-sm font-black font-mono text-rose-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 mb-1">মন্তব্য (ঐচ্ছিক)</label>
                <input
                  type="text"
                  value={settleNote}
                  onChange={(e) => setSettleNote(e.target.value)}
                  placeholder="ক্রেডিট নোট বা শর্টেজের কারণ লিখুন..."
                  className="w-full px-4 py-2 bg-gray-50 rounded-xl border border-gray-200 text-xs font-semibold"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setSettleTarget(null)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-bold text-gray-700 cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={isSettling}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-black cursor-pointer"
                >
                  {isSettling ? "নিষ্পত্তি হচ্ছে..." : "নিষ্পত্তি নিশ্চিত করুন"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel / Reverse Modal (Stage 5: Delete Forbidden Policy) */}
      {reverseTarget && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-gray-100">
            <div className="bg-rose-700 text-white p-5 flex justify-between items-center">
              <h3 className="font-black text-sm">
                ক্লেম বাতিল / রিভার্স (Delete Forbidden Policy)
              </h3>
              <button
                onClick={() => setReverseTarget(null)}
                className="text-white/80 hover:text-white font-black text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleConfirmReverse} className="p-6 space-y-4">
              <p className="text-xs font-semibold text-gray-600 leading-relaxed">
                সিস্টেম থেকে কোনো ক্লেম স্থায়ীভাবে ডিলিট করা অনুমোদিত নয়। অনুমোদিত বা নিষ্পত্তিকৃত ক্লেম হলে স্বয়ংক্রিয়ভাবে কন্ট্রা লেজার এন্ট্রি (REVERSAL) ও স্টক অ্যাডজাস্টমেন্ট পোস্ট হবে।
              </p>
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1.5">
                  বাতিল বা রিভার্সের কারণ (আবশ্যক)
                </label>
                <textarea
                  required
                  rows={2}
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="যেমন: ভুল সাপ্লায়ার নির্বাচন / ডুপ্লিকেট আবেদন..."
                  className="w-full px-3.5 py-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-semibold"
                />
              </div>
              <div className="flex justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setReverseTarget(null)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-bold text-gray-700 cursor-pointer"
                >
                  ফিরে যান
                </button>
                <button
                  type="submit"
                  disabled={isReversing}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-black cursor-pointer"
                >
                  {isReversing ? "প্রক্রিয়া চলছে..." : "নিশ্চিত করুন"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
