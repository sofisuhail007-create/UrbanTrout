"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/adminClient";
import { CustomColumnDef, VendingSalesEntry } from "@/app/api/vending-log/route";
import { StaffIncentivePayout, SpecialIncentiveRule } from "@/app/api/vending-log/incentive/route";
import { AquariumStockEntry } from "@/app/api/aquarium-stock/route";
import { AquariumMortalityEntry } from "@/app/api/aquarium-mortality/route";
import { WorkerSalaryPayment, WorkerSalarySettings, WorkerSalaryDeduction } from "@/app/api/vending-log/salary/route";
import { VendingExpenseEntry } from "@/app/api/vending-log/expenses/route";
import { CustomerRecord } from "@/app/api/vending-log/customers/route";
import * as XLSX from "xlsx";
import BalanceReminderModal from "../billing/BalanceReminderModal";
import type { CustomerBalanceRecord } from "@/app/api/customer-balance/route";
import TimePickerInput, { parseTimeToMinutes } from "@/components/TimePickerInput";
import PaginationBar from "@/components/PaginationBar";
import StaffAuditModal from "./StaffAuditModal";
import EntryHistoryModal from "./EntryHistoryModal";
import DailySalesHistogram from "./DailySalesHistogram";
import SupplierRebateTracker from "@/components/SupplierRebateTracker";
import StaffIncentiveCard from "./StaffIncentiveCard";
import StaffLeaveModal from "./StaffLeaveModal";
import WorkerDeliveryMileageCard, { computeWorkersDeliveryMileage } from "./WorkerDeliveryMileageCard";
import OwnerPersonalWallet from "./OwnerPersonalWallet";
import {
  AdminSkeletonList,
  GlidingTabBar,
  HoldToConfirmButton,
  ProgressActionButton,
  RollingNumber,
  SharedModalSurface,
  SkeletonHandoff,
  StackRecedeSurface,
  captureSharedOrigin,
} from "@/components/ui/MotionPrimitives";
import {
  ABDUL_HAMID_INCENTIVE_PER_KG,
  ABDUL_HAMID_START_DATE,
  ActiveWorkerId,
  AnyWorkerId,
  DEFAULT_ABDUL_HAMID_PROFILE,
  DEFAULT_DELIVERY_PER_KM_RATE,
  DEFAULT_MULTI_WORKER_CONFIG,
  MOHD_AMIN_CUTOFF_DATE,
  MultiWorkerSalaryConfig,
  OFFICE_LAPTOP_LABEL,
  TEAM_AB_CUTOFF_DATE,
  computeWorkerMonthAttendance,
  doesRecordBelongToWorker,
  normalizeWorkerMonthKey,
  normalizeWorkerSalaryConfig,
} from "@/lib/vendingWorkers";

const DEFAULT_GUTTED_PRICE = 580;
const DEFAULT_NON_GUTTED_PRICE = 540;
export const INCENTIVE_RATE_PER_KG = 5; // RS 5 per kg for gutted trout only

export const formatCustomerDate = (dateStr?: string | null): string => {
  if (!dateStr) return "First visit";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return String(dateStr);
  }
};

export const getIncentiveRateForDate = (
  dateStr?: string | null,
  _rules?: any,
  loggedBy?: string | null,
  abdulRatePerKg: number = ABDUL_HAMID_INCENTIVE_PER_KG,
  incentiveWorker?: string | null
): number => {
  if (!dateStr) return 0;
  const cleanDate = String(dateStr).slice(0, 10);
  if (cleanDate <= "2026-12-17") {
    return INCENTIVE_RATE_PER_KG;
  }
  // On 2026-12-18 (transition day), only explicit Mohd Amin entries retain ₹5/Kg
  if (cleanDate === MOHD_AMIN_CUTOFF_DATE) {
    const staff = String(loggedBy || "").trim().toLowerCase();
    return staff === "mohd amin" || staff === "amin" ? INCENTIVE_RATE_PER_KG : 0;
  }
  // On 2026-12-31 (New Year's Eve setup): apply Abdul Hamid ₹5/Kg when attributed to Abdul Hamid
  if (cleanDate === TEAM_AB_CUTOFF_DATE) {
    const staff = String(loggedBy || "").trim().toLowerCase();
    const incW = String(incentiveWorker || "").trim().toLowerCase();
    return incW === "abdul_hamid" || staff === "abdul hamid" || staff === "hamid"
      ? (Number.isFinite(abdulRatePerKg) && abdulRatePerKg >= 0 ? abdulRatePerKg : ABDUL_HAMID_INCENTIVE_PER_KG)
      : 0;
  }
  // From 2027-01-01 onwards: Abdul Hamid receives ₹5/Kg counter gutting incentive (same as former Mohd Amin)
  if (cleanDate >= ABDUL_HAMID_START_DATE) {
    return Number.isFinite(abdulRatePerKg) && abdulRatePerKg >= 0
      ? abdulRatePerKg
      : ABDUL_HAMID_INCENTIVE_PER_KG;
  }
  return 0; // Dec 19 – Dec 30, 2026 (Tariq & Mohd. Amin New fixed salary period)
};

export interface EntrySellRateBreakdown {
  baseRatePerKg: number;
  deliveryCustShare: number;
  deliveryRiderPayout: number;
  deliveryNetDelta: number;
  deliveryPerKgDelta: number;
  workerIncentiveRatePerKg: number;
  workerIncentiveTotal: number;
  netRealizedTotal: number;
  customerRatePerKg: number; // Rate given to customer
  finalSellRatePerKg: number; // Final net farm realized rate after delivery & any historical costs
}

/** Computes net realized sell rate per kg starting from base rate, delivery cost, and any worker gutting incentive. */
export const computeEntrySellRateBreakdown = (params: {
  weightKg: number;
  ratePerKg: number;
  amountPaid: number;
  isGutted: boolean;
  isSelfCleaned: boolean;
  isDelivery: boolean;
  custDelShare: number;
  riderPayout: number;
  entryDate?: string | null;
  loggedBy?: string | null;
  incentiveWorker?: string | null;
  specialRules?: any;
  isCreditSale?: boolean;
  balanceAmount?: number;
}): EntrySellRateBreakdown => {
  const w = params.weightKg > 0 ? params.weightKg : 0;
  const baseRatePerKg = Number(params.ratePerKg) || 0;
  const deliveryCustShare = params.isDelivery ? (Number(params.custDelShare) || 0) : 0;
  const deliveryRiderPayout = params.isDelivery ? (Number(params.riderPayout) || 0) : 0;
  const deliveryNetDelta = params.isDelivery ? deliveryCustShare - deliveryRiderPayout : 0;
  const deliveryPerKgDelta = params.isDelivery && w > 0 ? deliveryNetDelta / w : 0;

  const workerIncentiveRatePerKg =
    params.isGutted && !params.isSelfCleaned
      ? getIncentiveRateForDate(
          params.entryDate,
          params.specialRules,
          params.loggedBy,
          ABDUL_HAMID_INCENTIVE_PER_KG,
          params.incentiveWorker
        )
      : 0;
  const workerIncentiveTotal = w * workerIncentiveRatePerKg;

  const expectedGrossWithDel = w * baseRatePerKg + deliveryCustShare;
  const grossFishPlusDel = params.isCreditSale
    ? (params.amountPaid > 0 ? params.amountPaid + (Number(params.balanceAmount) || 0) : expectedGrossWithDel)
    : params.amountPaid;

  const customerGrossTotal = Math.max(0, grossFishPlusDel - deliveryRiderPayout);
  const customerRatePerKg =
    w > 0
      ? customerGrossTotal / w
      : Math.max(0, baseRatePerKg + deliveryPerKgDelta);

  const netRealizedTotal = Math.max(0, grossFishPlusDel - deliveryRiderPayout - workerIncentiveTotal);
  const finalSellRatePerKg =
    w > 0
      ? netRealizedTotal / w
      : Math.max(0, baseRatePerKg - workerIncentiveRatePerKg + deliveryPerKgDelta);

  return {
    baseRatePerKg,
    deliveryCustShare,
    deliveryRiderPayout,
    deliveryNetDelta,
    deliveryPerKgDelta,
    workerIncentiveRatePerKg,
    workerIncentiveTotal,
    netRealizedTotal,
    customerRatePerKg,
    finalSellRatePerKg,
  };
};

const EXPENSE_CATEGORIES = [
  "Polybags & Packaging",
  "Ice & Cooling",
  "Cleaning & Sanitation",
  "Transport & Fuel",
  "Electricity & Utilities",
  "Store Maintenance",
  "Worker Refreshments",
  "Miscellaneous",
];

const ROOT_OWNER_EMAILS = ["sofisuhail007@gmail.com", "info.urbantrout@gmail.com"];

export const isOwnerOrSuperAdmin = (email?: string | null, role?: string | null): boolean => {
  if (!email) return false;
  const cleanEmail = email.trim().toLowerCase();
  // Absolute restriction: ONLY Suhail's verified root owner emails can EVER be Admin
  // Zero role-based fallback to prevent localStorage tampering or shared-browser escalation
  return ROOT_OWNER_EMAILS.includes(cleanEmail);
};

const isEmailAdmin = (email?: string | null): boolean => {
  return isOwnerOrSuperAdmin(email, null);
};

export const formatStaffDisplayName = (raw?: string | null): string => {
  if (!raw) return OFFICE_LAPTOP_LABEL;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower === "sofisuhail007" ||
    lower === "sofisuhail007@gmail.com" ||
    lower === "suhail (primary owner)" ||
    lower === "suhail"
  ) {
    return "Suhail";
  }
  if (
    lower === "worksuhail007" ||
    lower === "work.suhail007" ||
    lower === "work.suhail007@gmail.com" ||
    lower === "worksuhail007@gmail.com"
  ) {
    return OFFICE_LAPTOP_LABEL;
  }
  if (lower === "mohd amin" || lower === "amin") {
    return "Mohd Amin";
  }
  return trimmed;
};

// Exact weight formatter helper - preserves 3 decimal precision (e.g. 2.155 stays 2.155)
export const formatKg = (val: number | string | undefined | null): string => {
  if (val === undefined || val === null || val === "") return "0.000";
  const num = Number(val);
  if (isNaN(num)) return String(val);
  return num.toFixed(3);
};

// Canonical Indian Standard Time (Asia/Kolkata) date helpers
export const getIstTodayDate = (): string => {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch (_) {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
};

export const getIstYesterdayDate = (): string => {
  try {
    const today = getIstTodayDate();
    const parts = today.split("-").map(Number);
    if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
      const dt = new Date(parts[0], parts[1] - 1, parts[2]);
      dt.setDate(dt.getDate() - 1);
      const year = dt.getFullYear();
      const month = String(dt.getMonth() + 1).padStart(2, "0");
      const day = String(dt.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
  } catch (_) {}
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().split("T")[0];
};

export const getIstCurrentTime = (): string => {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date());
  } catch (_) {
    return new Date().toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  }
};

export const formatIstDateDisplay = (dateStr?: string | null): string => {
  if (!dateStr) return "";
  try {
    const parts = dateStr.split("-").map(Number);
    if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) return dateStr;
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return dt.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch (_) {
    return dateStr;
  }
};

// Canonical Month key normalizer (e.g. "September 2026", "2026-09", "Sep 2026" -> "2026-09")
export const normalizeMonthKey = (monthStr?: string, fallbackDate?: string): string => {
  if (!monthStr && !fallbackDate) return "";
  const s = (monthStr || "").trim().toLowerCase();

  // If already "YYYY-MM"
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  // If "YYYY-MM-DD"
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(0, 7);

  // If "MM-YYYY" or "MM/YYYY"
  const mYMatch = s.match(/^(\d{1,2})[\/\-](\d{4})$/);
  if (mYMatch) {
    const m = String(Number(mYMatch[1])).padStart(2, "0");
    return `${mYMatch[2]}-${m}`;
  }

  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  for (let m = 0; m < 12; m++) {
    if (s.includes(months[m])) {
      const yearMatch = s.match(/\b(20\d{2})\b/);
      let year = yearMatch ? yearMatch[1] : "";
      if (!year && fallbackDate) {
        year = fallbackDate.slice(0, 4);
      }
      if (!year) {
        year = new Date().getFullYear().toString();
      }
      const monthNum = String(m + 1).padStart(2, "0");
      return `${year}-${monthNum}`;
    }
  }

  if (fallbackDate && fallbackDate.length >= 7) {
    return fallbackDate.slice(0, 7);
  }
  return "";
};

export const formatMonthDisplay = (monthKey?: string): string => {
  if (!monthKey) return "";
  const norm = normalizeMonthKey(monthKey);
  if (!norm || !norm.includes("-")) return monthKey;
  const [y, m] = norm.split("-").map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
};

export const getPreviousMonthKey = (monthKey?: string): string => {
  const norm = normalizeMonthKey(monthKey) || getIstTodayDate().slice(0, 7);
  const [y, m] = norm.split("-").map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export const getNextMonthKey = (monthKey?: string): string => {
  const norm = normalizeMonthKey(monthKey) || getIstTodayDate().slice(0, 7);
  const [y, m] = norm.split("-").map(Number);
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export interface EntryPaymentBreakdown {
  rev: number;
  isCredit: boolean;
  isExplicitCash: boolean;
  isSplit: boolean;
  cashPart: number;
  onlinePart: number;
  channel: "jk" | "cashfree" | "hdfc" | "none";
}

export function getEntryPaymentBreakdown(e: VendingSalesEntry): EntryPaymentBreakdown {
  const modeStr = (e.payment_mode || "").toLowerCase().trim();
  const cf = e.custom_fields || {};
  const rev = Number(e.amount_paid) || 0;
  const isCredit =
    (cf.balance_status === "pending" && Number(cf.balance_amount) > 0) ||
    modeStr.includes("credit") ||
    modeStr.includes("khata") ||
    (rev === 0 && cf.balance_status !== "waived_final");

  const isExplicitCash =
    modeStr === "cash" ||
    (modeStr.startsWith("cash ") &&
      !modeStr.includes("split") &&
      !modeStr.includes("online") &&
      !modeStr.includes("qr"));

  const isSplit =
    !isExplicitCash &&
    (modeStr.includes("split") || (!modeStr.includes("credit") && !modeStr.includes("khata") && Boolean(cf.is_split)));

  let cashPart = 0;
  let onlinePart = 0;

  if (isSplit && rev > 0) {
    cashPart = Number(cf.cash_portion);
    if (isNaN(cashPart) || cashPart <= 0) {
      const cashMatch = (e.notes || "").match(/cash[:\s]+[₹Rs.]*(\d+)/i);
      cashPart = cashMatch ? Number(cashMatch[1]) : Math.round(rev / 2);
    }
    cashPart = Math.min(rev, Math.max(0, cashPart));
    const rawOnline = Number(cf.online_portion);
    onlinePart = !isNaN(rawOnline) && rawOnline >= 0 ? Math.min(rev, rawOnline) : Math.max(0, rev - cashPart);
  } else if (isExplicitCash && rev > 0) {
    cashPart = rev;
  } else if (!isCredit && rev > 0) {
    onlinePart = rev;
  }

  let channel: EntryPaymentBreakdown["channel"] = "none";
  if (onlinePart > 0) {
    const onlineChan = String(cf.online_channel || "").toLowerCase();
    if (onlineChan.includes("jk") || modeStr.includes("jk") || modeStr.includes("mpay")) {
      channel = "jk";
    } else if (
      onlineChan.includes("cashfree") ||
      modeStr.includes("cashfree") ||
      onlineChan.includes("razorpay") ||
      modeStr.includes("razorpay")
    ) {
      channel = "cashfree";
    } else {
      channel = "hdfc";
    }
  }

  return { rev, isCredit, isExplicitCash, isSplit, cashPart, onlinePart, channel };
}

const VENDING_SQL_QUERY = `-- URBAN TROUT VENDING CENTER SALES DATA LOGGER TABLE
CREATE TABLE IF NOT EXISTS public.vending_sales_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
    entry_time TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM'),
    weight_kg NUMERIC(10, 3) NOT NULL,
    product_type TEXT NOT NULL DEFAULT 'Gutted',
    rate_per_kg NUMERIC(10, 2) NOT NULL DEFAULT 580.00,
    expected_amount NUMERIC(10, 2),
    amount_paid NUMERIC(10, 2) NOT NULL,
    discount_amount NUMERIC(10, 2) DEFAULT 0.00,
    payment_mode TEXT NOT NULL DEFAULT 'Cash',
    custom_fields JSONB DEFAULT '{}'::jsonb,
    logged_by TEXT DEFAULT 'Counter Staff',
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist if table was created with older schema
ALTER TABLE public.vending_sales_log ADD COLUMN IF NOT EXISTS expected_amount NUMERIC(10, 2);
ALTER TABLE public.vending_sales_log ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10, 2) DEFAULT 0.00;

CREATE INDEX IF NOT EXISTS idx_vending_sales_date ON public.vending_sales_log(entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_vending_sales_created ON public.vending_sales_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vending_sales_type ON public.vending_sales_log(product_type);
CREATE INDEX IF NOT EXISTS idx_vending_sales_payment ON public.vending_sales_log(payment_mode);

ALTER TABLE public.vending_sales_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow public read access to vending_sales_log" ON public.vending_sales_log FOR SELECT USING (true);
CREATE POLICY "Allow full access to vending_sales_log" ON public.vending_sales_log FOR ALL USING (true) WITH CHECK (true);`;

export default function VendingCenterLoggerPage() {
  // ─── State ───
  const [entries, setEntries] = useState<VendingSalesEntry[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const cached = localStorage.getItem("ut_vending_sales_log_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return [];
  });
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const [customColumns, setCustomColumns] = useState<CustomColumnDef[]>([]);
  const [loading, setLoading] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      const cached = localStorage.getItem("ut_vending_sales_log_cache");
      if (cached && JSON.parse(cached)?.length > 0) return false;
    } catch (_) {}
    return true;
  });
  const [saving, setSaving] = useState(false);
  const [isTableAvailable, setIsTableAvailable] = useState(true);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Admin access control (metric cards strictly hidden for staff)
  const [isAdmin, setIsAdmin] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      const storedEmail = (localStorage.getItem("ut_admin_email") || sessionStorage.getItem("ut_admin_email") || "").toLowerCase().trim();
      const storedRole = (localStorage.getItem("ut_admin_role") || sessionStorage.getItem("ut_admin_role") || "").toLowerCase().trim();
      return isOwnerOrSuperAdmin(storedEmail, storedRole);
    } catch (_) {
      return false;
    }
  });
  // Super Admin check: either isAdmin state or localStorage super_admin role or root email
  const isSuperAdmin = useMemo(() => {
    if (typeof window === "undefined") return false;
    try {
      const storedRole = (localStorage.getItem("ut_admin_role") || sessionStorage.getItem("ut_admin_role") || "").toLowerCase().trim();
      const storedEmail = (localStorage.getItem("ut_admin_email") || sessionStorage.getItem("ut_admin_email") || "").toLowerCase().trim();
      return isOwnerOrSuperAdmin(storedEmail, storedRole);
    } catch (_) {
      return false;
    }
  }, [isAdmin]);
  const dateInputRef = useRef<HTMLInputElement>(null);

  const [showAdminCards, setShowAdminCards] = useState(true);
  const [showDailyHistogram, setShowDailyHistogram] = useState(false);
  // can_delete: controls visibility of the delete button for non-admin staff
  const [canDelete, setCanDelete] = useState(false);

  // Period filter: today | yesterday | week | month | date | all | custom
  const [period, setPeriod] = useState<"today" | "yesterday" | "week" | "month" | "date" | "all" | "custom">("today");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  // Single-day date picker (for "date" period)
  const [selectedDate, setSelectedDate] = useState<string>(() => getIstYesterdayDate());
  // Active month picker (for "month" period) - defaults to current month in IST (e.g. "2026-10")
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getIstTodayDate().slice(0, 7));
  const [monthWiseModalOpen, setMonthWiseModalOpen] = useState(false);


  // Search & Type/Payment filters
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<string>("all");
  const [filterPayment, setFilterPayment] = useState<string>("all");

  // View mode: "table" (compact ledger table) vs "cards" (visual card grid)
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [tableDensity, setTableDensity] = useState<"compact" | "normal">("compact");

  useEffect(() => {
    try {
      const savedMode = localStorage.getItem("ut_vending_view_mode");
      if (savedMode === "table" || savedMode === "cards") {
        setViewMode(savedMode);
      }
      const savedDensity = localStorage.getItem("ut_vending_table_density");
      if (savedDensity === "compact" || savedDensity === "normal") {
        setTableDensity(savedDensity);
      }
    } catch (_) {}
  }, []);

  const handleSetTableDensity = (density: "compact" | "normal") => {
    setTableDensity(density);
    try {
      localStorage.setItem("ut_vending_table_density", density);
    } catch (_) {}
  };

  const handleSetViewMode = (mode: "table" | "cards") => {
    setViewMode(mode);
    try {
      localStorage.setItem("ut_vending_view_mode", mode);
    } catch (_) {}
  };

  // Table Sorting state (Time descending by default)
  const [sortField, setSortField] = useState<"time" | "date">("time");
  const [sortDirection, setSortDirection] = useState<"desc" | "asc">("desc");

  const toggleSort = (field: "time" | "date") => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortField(field);
      setSortDirection("desc"); // Default to newest first
    }
  };

  // Modals
  const [newEntryModalOpen, setNewEntryModalOpen] = useState(false);
  const [columnManagerOpen, setColumnManagerOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VendingSalesEntry | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // UI Display Scale (Zoom) State: "100" | "90" | "85"
  const [uiZoom, setUiZoom] = useState<string>("100");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ut_admin_ui_zoom");
      if (saved === "100" || saved === "90" || saved === "85") {
        setUiZoom(saved);
      }
    } catch {}

    const handleZoomEvent = (e: any) => {
      if (e.detail) setUiZoom(e.detail);
    };
    window.addEventListener("ut_admin_ui_zoom_change", handleZoomEvent);
    return () => window.removeEventListener("ut_admin_ui_zoom_change", handleZoomEvent);
  }, []);

  const handleSetUiZoom = (val: string) => {
    setUiZoom(val);
    try {
      localStorage.setItem("ut_admin_ui_zoom", val);
    } catch {}
    window.dispatchEvent(new CustomEvent("ut_admin_ui_zoom_change", { detail: val }));
  };

  // ─── Aquarium Stock (Biomass Procurement) State ───
  const [stockEntries, setStockEntries] = useState<AquariumStockEntry[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const cached = localStorage.getItem("ut_aquarium_stock_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return [];
  });
  const [stockLoading, setStockLoading] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      const cached = localStorage.getItem("ut_aquarium_stock_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return false;
      }
    } catch (_) {}
    return true;
  });
  const [stockTableAvailable, setStockTableAvailable] = useState(true);
  const [stockLogOpen, setStockLogOpen] = useState(false); // collapsible section
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [savingStock, setSavingStock] = useState(false);
  const [deleteStockConfirmId, setDeleteStockConfirmId] = useState<string | null>(null);
  // ─── Supplier Volume Rebates (Khyber Aquaculture) State ───
  const [supplierRebatesOpen, setSupplierRebatesOpen] = useState(true);
  const [supplierRebatesMap, setSupplierRebatesMap] = useState<Record<string, number>>(() => {
    const defaultMap: Record<string, number> = {
      "2026-09": 3020, // Finalized September 2026 volume rebate (302 Kg @ ₹10/Kg)
      "2026-10": 10100, // Finalized October 2026 volume rebate (505 Kg @ ₹20/Kg)
    };
    if (typeof window === "undefined") return defaultMap;
    try {
      const cached = localStorage.getItem("ut_supplier_rebates_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        return { ...defaultMap, ...parsed };
      }
    } catch (_) {}
    return defaultMap;
  });

  // Authoritative server date synchronized from API (Asia/Kolkata)
  const [serverTodayDate, setServerTodayDate] = useState<string>(() => getIstTodayDate());
  const [serverDateFormatted, setServerDateFormatted] = useState<string>(() =>
    formatIstDateDisplay(getIstTodayDate())
  );

  const getTodayDate = useCallback(() => {
    return serverTodayDate || getIstTodayDate();
  }, [serverTodayDate]);

  const getCurrentTime = useCallback(() => {
    return getIstCurrentTime();
  }, []);

  // Stock form state
  const [stockFormDate, setStockFormDate] = useState(() => getIstTodayDate());
  const [stockFormTime, setStockFormTime] = useState(() => getIstCurrentTime());
  const [stockFormSupplier, setStockFormSupplier] = useState("Khyber Aquaculture");
  const [stockFormType, setStockFormType] = useState<"Gutted" | "Non Gutted">("Non Gutted");
  const [stockFormWeight, setStockFormWeight] = useState("");
  const [stockFormCost, setStockFormCost] = useState("435");
  const [stockFormNotes, setStockFormNotes] = useState("");
  const [stockFormPresentStock, setStockFormPresentStock] = useState<string>("");

  const [stockAtTimeInfo, setStockAtTimeInfo] = useState<{
    stockAtTimeKg: number;
    salesAfterCount: number;
    salesAfterKg: number;
    loading: boolean;
  } | null>(null);

  // ⚡ Dynamically compute aquarium stock present at the selected intake date & time
  useEffect(() => {
    if (!stockModalOpen) return;
    let active = true;
    setStockAtTimeInfo((prev) => (prev ? { ...prev, loading: true } : { stockAtTimeKg: 0, salesAfterCount: 0, salesAfterKg: 0, loading: true }));

    const timer = setTimeout(async () => {
      try {
        const res = await adminFetch(`/api/aquarium-stock?at_date=${encodeURIComponent(stockFormDate)}&at_time=${encodeURIComponent(stockFormTime)}`);
        if (res.ok && active) {
          const data = await res.json();
          if (data.success) {
            setStockAtTimeInfo({
              stockAtTimeKg: data.stockAtTimeKg ?? 0,
              salesAfterCount: data.salesAfterCount ?? 0,
              salesAfterKg: data.salesAfterKg ?? 0,
              loading: false,
            });
            setStockFormPresentStock(String(data.stockAtTimeKg ?? 0));
          }
        }
      } catch (_) {
        if (active) setStockAtTimeInfo((prev) => (prev ? { ...prev, loading: false } : null));
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [stockModalOpen, stockFormDate, stockFormTime]);

  // Entry Form State
  const [formDate, setFormDate] = useState(() => getIstTodayDate());
  const [formTime, setFormTime] = useState(() => getIstCurrentTime());

  // Staff Incentive & Worker Delivery Mileage Payouts State
  const [payouts, setPayouts] = useState<StaffIncentivePayout[]>([]);
  const [specialRules, setSpecialRules] = useState<Record<string, SpecialIncentiveRule>>({});
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [payoutModalCategory, setPayoutModalCategory] = useState<"delivery_mileage" | "gutting_incentive">("gutting_incentive");
  const [payoutWorkerTarget, setPayoutWorkerTarget] = useState<"abdul_hamid" | "mohd_amin">("abdul_hamid");
  const [mileagePayoutTarget, setMileagePayoutTarget] = useState<ActiveWorkerId>("worker_a");
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leaveModalWorkerId, setLeaveModalWorkerId] = useState<AnyWorkerId>("abdul_hamid");
  const [savingPayout, setSavingPayout] = useState(false);
  const [payoutFormAmount, setPayoutFormAmount] = useState("");
  const [payoutFormDate, setPayoutFormDate] = useState(getTodayDate());
  const [payoutFormTime, setPayoutFormTime] = useState(getCurrentTime());
  const [payoutFormMode, setPayoutFormMode] = useState("Cash");
  const [payoutFormRecipient, setPayoutFormRecipient] = useState("Abdul Hamid");
  const [payoutFormNotes, setPayoutFormNotes] = useState("");
  const [deletePayoutConfirmId, setDeletePayoutConfirmId] = useState<string | null>(null);

  // ─── Multi-Worker Salary Management State (Abdul Hamid Active + Archived Dec Workers) ───
  const [salaryPayments, setSalaryPayments] = useState<WorkerSalaryPayment[]>([]);
  const [deductions, setDeductions] = useState<WorkerSalaryDeduction[]>([]);
  const [salaryConfig, setSalaryConfig] = useState<MultiWorkerSalaryConfig>(DEFAULT_MULTI_WORKER_CONFIG);
  const abdulHamidConfig = useMemo(() => salaryConfig.abdul_hamid || DEFAULT_ABDUL_HAMID_PROFILE, [salaryConfig]);
  const activeWorkers = useMemo(() => salaryConfig.workers || DEFAULT_MULTI_WORKER_CONFIG.workers, [salaryConfig]);
  const [selectedSalaryWorkerId, setSelectedSalaryWorkerId] = useState<AnyWorkerId>("abdul_hamid");
  const [workerNamesOpen, setWorkerNamesOpen] = useState(false);
  const [teamArchiveOpen, setTeamArchiveOpen] = useState(false);
  const [workerNamesDraft, setWorkerNamesDraft] = useState<{
    worker_a: { name: string; base_monthly_salary: string; per_km_delivery_rate: string; free_off_days_per_month: string; join_date: string };
    worker_b: { name: string; base_monthly_salary: string; per_km_delivery_rate: string; free_off_days_per_month: string; join_date: string };
  }>({
    worker_a: { name: "Tariq", base_monthly_salary: "12000", per_km_delivery_rate: "9", free_off_days_per_month: "4", join_date: "2026-12-19" },
    worker_b: { name: "Mohd. Amin", base_monthly_salary: "12000", per_km_delivery_rate: "9", free_off_days_per_month: "4", join_date: "2026-12-22" },
  });
  const [savingWorkerNames, setSavingWorkerNames] = useState(false);
  const [aminArchiveOpen, setAminArchiveOpen] = useState(false);
  const [salaryModalOpen, setSalaryModalOpen] = useState(false);
  const [savingSalary, setSavingSalary] = useState(false);
  const [salaryFormAmount, setSalaryFormAmount] = useState("");
  const [salaryFormMonth, setSalaryFormMonth] = useState(() => {
    // If today is within the first 10 days of the month, default suggestion to previous month! Otherwise current month
    const d = new Date();
    if (d.getDate() <= 10) {
      d.setDate(1);
      d.setMonth(d.getMonth() - 1);
    }
    return d.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  });
  const [salaryFormDate, setSalaryFormDate] = useState(getTodayDate());
  const [salaryFormTime, setSalaryFormTime] = useState(getCurrentTime());
  const [salaryFormMode, setSalaryFormMode] = useState("Cash");
  const [salaryFormNotes, setSalaryFormNotes] = useState("");
  const [deleteSalaryConfirmId, setDeleteSalaryConfirmId] = useState<string | null>(null);
  const [editingBaseSalary, setEditingBaseSalary] = useState(false);
  const [editingBaseSalaryCard, setEditingBaseSalaryCard] = useState(false);
  const [baseSalaryInput, setBaseSalaryInput] = useState("11000");

  // List of available months for salary allocation dropdown (past 12 months down to next month)
  const availableSalaryMonths = useMemo(() => {
    const list: { key: string; labelClean: string; displayLabel: string; isPrev: boolean; isCurrent: boolean }[] = [];
    const now = new Date();
    const currentKey = getIstTodayDate().slice(0, 7);
    const prevKey = getPreviousMonthKey(currentKey);

    // List: next month (i = -1), current month (i = 0), and past 12 months (i = 1 to 12)
    for (let i = -1; i <= 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const labelClean = d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
      const isPrev = key === prevKey;
      const isCurrent = key === currentKey;
      const displayLabel = isPrev
        ? `${labelClean} (Previous Month)`
        : isCurrent
        ? `${labelClean} (Current Month)`
        : labelClean;

      list.push({ key, labelClean, displayLabel, isPrev, isCurrent });
    }
    return list;
  }, []);
  const [formType, setFormType] = useState<"Gutted" | "Non Gutted" | string>("Gutted");
  const [formSelfCleaned, setFormSelfCleaned] = useState<boolean>(false);
  const [formWeight, setFormWeight] = useState<string>("");
  const [formRate, setFormRate] = useState<number>(DEFAULT_GUTTED_PRICE);
  const [formAmount, setFormAmount] = useState<string>("");
  const [formAmountOverridden, setFormAmountOverridden] = useState(false);
  const [formPayment, setFormPayment] = useState<string>("HDFC Bank Online");
  const [formSplitCash, setFormSplitCash] = useState<string>("");
  const [formSplitOnline, setFormSplitOnline] = useState<string>("");
  const [formOnlineChannel, setFormOnlineChannel] = useState<"HDFC Bank" | "JK Bank" | "Cashfree">("HDFC Bank");
  const [formCustomFields, setFormCustomFields] = useState<Record<string, any>>({});
  const [formNotes, setFormNotes] = useState("");
  const [formLoggedBy, setFormLoggedBy] = useState("Abdul Hamid");
  const [staffListNames, setStaffListNames] = useState<string[]>(["Abdul Hamid", "Suhail"]);

  // ─── Delivery Order & Logistics State (Home Delivery Dispatches) ───
  const [formOrderChannel, setFormOrderChannel] = useState<"counter" | "delivery">("counter");
  const [formDeliveryPartnerType, setFormDeliveryPartnerType] = useState<"rapido" | ActiveWorkerId>("rapido");
  const [formDeliveryDistanceKm, setFormDeliveryDistanceKm] = useState<string>("");
  const [formDeliveryArea, setFormDeliveryArea] = useState<string>("");
  const [formDeliveryCostTotal, setFormDeliveryCostTotal] = useState<string>(""); // Total delivery cost incurred
  const [formDeliveryCustomerShare, setFormDeliveryCustomerShare] = useState<string>(""); // Customer's share charged/collected
  const [formDeliveryRiderPayout, setFormDeliveryRiderPayout] = useState<string>(""); // Final amount given to rider
  const [formDeliveryRiderNotes, setFormDeliveryRiderNotes] = useState<string>(""); // Rider name / contact / notes

  // ─── Vending Center Operational Expenses State (Ice, Packaging, Sanitation, etc.) ───
  const [expenses, setExpenses] = useState<VendingExpenseEntry[]>([]);
  const [expensesLoading, setExpensesLoading] = useState(false);
  const [expensesLogOpen, setExpensesLogOpen] = useState(false);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<VendingExpenseEntry | null>(null);
  const [savingExpense, setSavingExpense] = useState(false);
  const [deleteExpenseConfirmId, setDeleteExpenseConfirmId] = useState<string | null>(null);

  // Expense Form State
  const [expenseFormDate, setExpenseFormDate] = useState(() => getIstTodayDate());
  const [expenseFormTime, setExpenseFormTime] = useState(() => getIstCurrentTime());
  const [expenseFormCategory, setExpenseFormCategory] = useState<string>("Polybags & Packaging");
  const [expenseFormTitle, setExpenseFormTitle] = useState("");
  const [expenseFormAmount, setExpenseFormAmount] = useState("");
  const [expenseFormPaymentMode, setExpenseFormPaymentMode] = useState("Cash");
  const [expenseFormNotes, setExpenseFormNotes] = useState("");

  // ─── Customer Balance & Khata State (Vending Center) ───
  const [formCustomerName, setFormCustomerName] = useState("");
  const [formCustomerPhone, setFormCustomerPhone] = useState("");
  const [formBalanceAction, setFormBalanceAction] = useState<"balance" | "final_settlement" | "none">("final_settlement");
  const [selectedBalanceRecord, setSelectedBalanceRecord] = useState<CustomerBalanceRecord | null>(null);
  const [balanceModalOpen, setBalanceModalOpen] = useState(false);
  const [balanceModalTab, setBalanceModalTab] = useState<"remind" | "settle">("settle");

  // ─── Customer Search & Loyalty Intelligence State ───
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [customerSearchResults, setCustomerSearchResults] = useState<CustomerRecord[]>([]);
  const [isSearchingCustomer, setIsSearchingCustomer] = useState(false);
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const customerSearchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const customerDropdownRef = useRef<HTMLDivElement | null>(null);

  const fetchCustomerSuggestions = useCallback(async (queryStr: string = "") => {
    setIsSearchingCustomer(true);
    try {
      const q = queryStr.trim();
      const res = await adminFetch(`/api/vending-log/customers${q ? `?q=${encodeURIComponent(q)}` : ""}`);
      if (res.ok) {
        const data = await res.json();
        setCustomerSearchResults(data.customers || []);
      }
    } catch (e) {
      console.warn("Error fetching customer suggestions:", e);
    } finally {
      setIsSearchingCustomer(false);
    }
  }, []);

  const handleCustomerSearchChange = (field: "name" | "phone", value: string) => {
    let queryValue = value;
    if (field === "name") {
      setFormCustomerName(value);
    } else {
      const cleaned = value.replace(/\D/g, "").slice(0, 10);
      setFormCustomerPhone(cleaned);
      queryValue = cleaned;
    }

    if (selectedCustomer) {
      if (field === "name" && value.toLowerCase().trim() !== selectedCustomer.name.toLowerCase().trim()) {
        setSelectedCustomer(null);
      } else if (field === "phone" && queryValue !== selectedCustomer.phone) {
        setSelectedCustomer(null);
      }
    }

    if (customerSearchTimeoutRef.current) {
      clearTimeout(customerSearchTimeoutRef.current);
    }

    const trimmed = queryValue.trim();
    if (!trimmed) {
      setCustomerDropdownOpen(false);
      setCustomerSearchResults([]);
      return;
    }

    setCustomerDropdownOpen(true);
    customerSearchTimeoutRef.current = setTimeout(() => {
      fetchCustomerSuggestions(trimmed);
    }, 180);
  };

  const handleSelectCustomer = (cust: CustomerRecord) => {
    setSelectedCustomer(cust);
    setFormCustomerName(cust.name || "");
    setFormCustomerPhone(cust.phone || "");
    setCustomerDropdownOpen(false);
    setCustomerSearchResults([]);
  };

  const handleClearCustomer = () => {
    setSelectedCustomer(null);
    setFormCustomerName("");
    setFormCustomerPhone("");
    setCustomerSearchResults([]);
    setCustomerDropdownOpen(false);
  };

  // Close customer dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(e.target as Node)) {
        setCustomerDropdownOpen(false);
      }
    };
    if (customerDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [customerDropdownOpen]);

  // ─── Customer Khata Ledger Balance Summary (All Customers) ───
  const [khataSummary, setKhataSummary] = useState<{
    totalPendingAmount: number;
    pendingCustomersCount: number;
    pendingRecordsCount: number;
    loading: boolean;
  }>({
    totalPendingAmount: 0,
    pendingCustomersCount: 0,
    pendingRecordsCount: 0,
    loading: true,
  });

  const fetchKhataSummary = useCallback(async () => {
    try {
      const res = await adminFetch("/api/customer-balance?status=pending");
      if (res.ok) {
        const data = await res.json();
        if (data?.summary) {
          setKhataSummary({
            totalPendingAmount: Number(data.summary.totalPendingAmount || 0),
            pendingCustomersCount: Number(data.summary.pendingCustomersCount || 0),
            pendingRecordsCount: Number(data.summary.pendingRecordsCount || 0),
            loading: false,
          });
          return;
        }
      }
    } catch (e) {
      console.warn("Could not fetch customer khata summary:", e);
    }
    setKhataSummary((prev) => ({ ...prev, loading: false }));
  }, []);

  // ─── Organized Executive KPI Cards Category State ───
  const [kpiCategory, setKpiCategory] = useState<"sales" | "aquarium" | "staff" | "expenses" | "wallet" | "all">("sales");

  // Owner Personal Wallet Month Spent Tracker
  useEffect(() => {
    let isMounted = true;
    const loadPersonalSpent = async () => {
      try {
        const res = await adminFetch(`/api/vending-log/personal-expenses?month=${selectedMonth || "all"}&t=${Date.now()}`);
        if (res.ok) {
          const d = await res.json();
          if (d.success && isMounted) {
            setOwnerPersonalSpentMonth(d.totalSpent || 0);
          }
        }
      } catch (_) {}
    };
    loadPersonalSpent();
    return () => { isMounted = false; };
  }, [selectedMonth]);
  const [ownerPersonalSpentMonth, setOwnerPersonalSpentMonth] = useState<number>(0);

  // ─── Aquarium Mortality & Scrap Wastage State ───
  const [mortalityEntries, setMortalityEntries] = useState<AquariumMortalityEntry[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const cached = localStorage.getItem("ut_aquarium_mortality_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return [];
  });
  const [mortalityModalOpen, setMortalityModalOpen] = useState(false);
  const [savingMortality, setSavingMortality] = useState(false);
  const [showMortalityTable, setShowMortalityTable] = useState(false);
  const [deleteMortalityConfirmId, setDeleteMortalityConfirmId] = useState<string | null>(null);

  // Mortality Form State
  const [mortalityFormDate, setMortalityFormDate] = useState(getTodayDate());
  const [mortalityFormTime, setMortalityFormTime] = useState(getCurrentTime());
  const [mortalityFormWeight, setMortalityFormWeight] = useState("");
  const [mortalityFormCount, setMortalityFormCount] = useState("1");
  const [mortalityFormReason, setMortalityFormReason] = useState("Natural Mortality");
  const [mortalityFormNotes, setMortalityFormNotes] = useState("");
  const [mortalityFormLoggedBy, setMortalityFormLoggedBy] = useState("Tariq");

  // ─── End-of-Day (EOD) Telegram Report State ───
  const [eodModalOpen, setEodModalOpen] = useState(false);
  const [sendingEodReport, setSendingEodReport] = useState(false);
  const [eodCustomNote, setEodCustomNote] = useState("");
  const [eodPreviewHtml, setEodPreviewHtml] = useState("");
  const [eodSuccessNotice, setEodSuccessNotice] = useState<string | null>(null);

  // ─── Automated Telegram Backup State ───
  const [triggeringBackup, setTriggeringBackup] = useState(false);
  const [backupSuccessNotice, setBackupSuccessNotice] = useState<string | null>(null);


  // ─── Staff Activity & Audit Trail State ───
  const [staffAuditModalOpen, setStaffAuditModalOpen] = useState(false);
  const [selectedHistoryEntry, setSelectedHistoryEntry] = useState<VendingSalesEntry | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("audit") === "true" || params.get("tab") === "audit") {
        setStaffAuditModalOpen(true);
      }
    }
  }, []);

  // Dynamic Pricing from Supabase Inventory table
  const [guttedPrice, setGuttedPrice] = useState<number>(DEFAULT_GUTTED_PRICE);
  const [nonGuttedPrice, setNonGuttedPrice] = useState<number>(DEFAULT_NON_GUTTED_PRICE);
  const [pricingLoaded, setPricingLoaded] = useState(false);

  // New Column Form State
  const [newColName, setNewColName] = useState("");
  const [newColType, setNewColType] = useState<"text" | "number" | "select">("text");
  const [newColOptions, setNewColOptions] = useState("");

  // Success chime
  const playLogChime = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.setValueAtTime(880, now); // A5
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    } catch (_) {}
  };

  // Fetch live trout prices from inventory
  useEffect(() => {
    async function loadInventoryPricing() {
      try {
        const res = await adminFetch("/api/inventory");
        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.inventory)) {
            const guttedItem = data.inventory.find(
              (i: any) =>
                i.product_id === "gutted-trout" ||
                (i.name && i.name.toLowerCase().includes("gutted") && !i.name.toLowerCase().includes("non"))
            );
            const wholeItem = data.inventory.find(
              (i: any) =>
                i.product_id === "whole-trout" ||
                (i.name &&
                  (i.name.toLowerCase().includes("whole") ||
                    i.name.toLowerCase().includes("non-gutted") ||
                    i.name.toLowerCase().includes("non gutted")))
            );

            const gPrice = guttedItem?.price_per_kg ? Number(guttedItem.price_per_kg) : DEFAULT_GUTTED_PRICE;
            const ngPrice = wholeItem?.price_per_kg ? Number(wholeItem.price_per_kg) : DEFAULT_NON_GUTTED_PRICE;

            setGuttedPrice(gPrice);
            setNonGuttedPrice(ngPrice);
            setPricingLoaded(true);

            setFormRate((currentRate) => {
              if (currentRate === DEFAULT_GUTTED_PRICE || currentRate === 650 || currentRate === 580) {
                return gPrice;
              }
              return currentRate;
            });
          }
        }
      } catch (err) {
        console.warn("Could not fetch inventory pricing:", err);
      }
    }
    loadInventoryPricing();
  }, []);

  // ─── Auto calculate Amount when Weight, Rate, or Delivery Customer Share changes ───
  useEffect(() => {
    const w = parseFloat(formWeight);
    if (!isNaN(w) && w > 0 && !formAmountOverridden) {
      const custDel = formOrderChannel === "delivery" ? (parseFloat(formDeliveryCustomerShare) || 0) : 0;
      setFormAmount((Math.round(w * formRate) + custDel).toString());
    } else if (!formAmountOverridden && !formWeight) {
      setFormAmount("");
    }
  }, [formWeight, formRate, formOrderChannel, formDeliveryCustomerShare, formAmountOverridden]);

  // Handle Type Change
  const handleTypeSelect = (type: "Gutted" | "Non Gutted") => {
    setFormType(type);
    if (type === "Non Gutted") {
      setFormSelfCleaned(false);
    }
    const rate = type === "Gutted" ? guttedPrice : nonGuttedPrice;
    setFormRate(rate);
    const w = parseFloat(formWeight);
    if (!isNaN(w) && w > 0 && !formAmountOverridden) {
      const custDel = formOrderChannel === "delivery" ? (parseFloat(formDeliveryCustomerShare) || 0) : 0;
      setFormAmount((Math.round(w * rate) + custDel).toString());
    }
  };

  // ─── Fetch Data ───
  const fetchData = useCallback(async (isSilent = false) => {
    // Only trigger full-screen loading spinner if there is no cached/existing data and silent mode is false
    if (!isSilent && entriesRef.current.length === 0) {
      setLoading(true);
    }
    try {
      // Fetch fresh real-time data from API
      let url = "/api/vending-log";
      const params = new URLSearchParams();
      if (period === "custom" && customStartDate && customEndDate) {
        params.set("startDate", customStartDate);
        params.set("endDate", customEndDate);
      }
      if (params.toString()) url += `?${params.toString()}`;

      const res = await adminFetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          if (data.serverDate && /^\d{4}-\d{2}-\d{2}$/.test(data.serverDate)) {
            setServerTodayDate(data.serverDate);
            if (data.serverDateFormatted) {
              setServerDateFormatted(data.serverDateFormatted);
            } else {
              setServerDateFormatted(formatIstDateDisplay(data.serverDate));
            }
          }
          const list = data.entries || [];
          setEntries(list);
          try {
            localStorage.setItem("ut_vending_sales_log_cache", JSON.stringify(list));
          } catch (_) {}
          setCustomColumns(data.customColumns || []);
          setIsTableAvailable(data.isTableAvailable ?? true);
        }
      }
    } catch (err) {
      console.error("Failed to load vending log:", err);
    } finally {
      setLoading(false);
    }
    fetchKhataSummary();
  }, [period, customStartDate, customEndDate, fetchKhataSummary]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    fetchKhataSummary();
  }, [fetchKhataSummary]);

  // ─── Fetch Staff Incentive Payouts & Special Rules (Admin & Staff) ───
  const fetchPayouts = useCallback(async () => {
    try {
      const res = await adminFetch("/api/vending-log/incentive");
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          if (Array.isArray(data.payouts)) {
            setPayouts(data.payouts);
          }
          if (data.specialRules && typeof data.specialRules === "object") {
            setSpecialRules(data.specialRules);
          }
        }
      }
    } catch (err) {
      console.warn("Could not fetch incentive payouts:", err);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) {
      fetchPayouts();
    }
  }, [isAdmin, fetchPayouts]);

  // Read stored staff identity for formLoggedBy & load configured workers from settings
  useEffect(() => {
    try {
      const email = localStorage.getItem("ut_admin_email");
      const resolved = formatStaffDisplayName(email);
      // Office Laptop terminal serves Abdul Hamid starting Jan 1, 2027
      const liveTeamNames = [
        abdulHamidConfig.name,
        ...activeWorkers.filter((w) => w.active !== false).map((w) => w.name),
      ].filter(Boolean);
      const defaultLogged = resolved === OFFICE_LAPTOP_LABEL ? (liveTeamNames[0] || "Abdul Hamid") : resolved;
      setFormLoggedBy(defaultLogged);
      setMortalityFormLoggedBy(defaultLogged);

      // 1. Read locally cached staff list
      const localStaff = localStorage.getItem("urban_trout_staff_list") || localStorage.getItem("urban_trout_store_settings");
      if (localStaff) {
        try {
          const parsed = JSON.parse(localStaff);
          const staffArr = Array.isArray(parsed) ? parsed : (parsed.staff_permissions ? JSON.parse(parsed.staff_permissions) : []);
          const names: string[] = staffArr
            .map((s: any) => (s.name === "Mohd Amin" ? OFFICE_LAPTOP_LABEL : s.name))
            .filter((n: string) => Boolean(n) && n !== OFFICE_LAPTOP_LABEL && n !== "Mohd Amin");
          setStaffListNames(Array.from(new Set([...liveTeamNames, "Suhail", ...names])));
          const currentStaff = staffArr.find((s: any) => s.email?.toLowerCase().trim() === email?.toLowerCase().trim());
          if (currentStaff?.name && currentStaff.name !== "Mohd Amin" && currentStaff.name !== OFFICE_LAPTOP_LABEL) {
            setFormLoggedBy(currentStaff.name);
          }
        } catch (_) {}
      } else {
        setStaffListNames(Array.from(new Set([...liveTeamNames, "Suhail"])));
      }

      // 2. Refresh from server API in background
      adminFetch("/api/settings").then(async (res) => {
        if (res.ok) {
          const json = await res.json();
          const rawPerms = json.settingsMap?.staff_permissions;
          if (rawPerms) {
            try {
              const list = JSON.parse(rawPerms);
              if (Array.isArray(list)) {
                const names = list
                  .map((s: any) => (s.name === "Mohd Amin" ? OFFICE_LAPTOP_LABEL : s.name))
                  .filter((n: string) => Boolean(n) && n !== OFFICE_LAPTOP_LABEL && n !== "Mohd Amin");
                const unique = Array.from(new Set([...liveTeamNames, "Suhail", ...names]));
                setStaffListNames(unique);
                const currentStaff = list.find((s: any) => s.email?.toLowerCase().trim() === email?.toLowerCase().trim());
                if (currentStaff?.name && currentStaff.name !== "Mohd Amin" && currentStaff.name !== OFFICE_LAPTOP_LABEL) {
                  setFormLoggedBy(currentStaff.name);
                }
              }
            } catch (_) {}
          }
        }
      }).catch(() => {});
    } catch (_) {}
  }, [activeWorkers, abdulHamidConfig]);

  // ─── Determine if current user is Admin (Staff cannot see financial aggregate cards) ───
  useEffect(() => {
    let active = true;

    const checkAdminStatus = async () => {
      try {
        // 1. Immediate local/session storage check for fast rendering without flashing
        const storedEmail = (localStorage.getItem("ut_admin_email") || sessionStorage.getItem("ut_admin_email") || "").toLowerCase().trim();
        const locallyAdmin = isOwnerOrSuperAdmin(storedEmail);

        if (active) {
          setIsAdmin(locallyAdmin);
        }

        // 2. Validate against live Supabase Auth session to strictly enforce owner identity
        const { data: { user } } = await supabase.auth.getUser();
        if (!active) return;

        if (user?.email) {
          const userEmail = user.email.toLowerCase().trim();
          const liveAdmin = isOwnerOrSuperAdmin(userEmail);
          setIsAdmin(liveAdmin);
          setCanDelete(liveAdmin);
        } else {
          setIsAdmin(locallyAdmin);
        }
      } catch (err) {
        console.warn("Could not verify admin status:", err);
      }
    };

    checkAdminStatus();

    return () => {
      active = false;
    };
  }, []);

  // Strict security cleanup for non-admin staff (Mohd Amin): reset period, close modals & histogram
  useEffect(() => {
    if (!isAdmin) {
      setShowDailyHistogram(false);
      setMonthWiseModalOpen(false);
      if (period !== "today" && period !== "yesterday" && period !== "date") {
        setPeriod("today");
      }
    }
  }, [isAdmin, period]);

  // ─── Fetch Aquarium Stock Procurement Entries ───
  const fetchStockEntries = useCallback(async () => {
    try {
      const res = await adminFetch("/api/aquarium-stock");
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          const list = data.entries || [];
          setStockEntries(list);
          setStockTableAvailable(data.isTableAvailable ?? true);
          try {
            localStorage.setItem("ut_aquarium_stock_cache", JSON.stringify(list));
          } catch (_) {}
        }
      }
    } catch (err) {
      console.warn("Could not fetch aquarium stock entries:", err);
    } finally {
      setStockLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStockEntries();
  }, [fetchStockEntries]);

  // Re-fetch automatically when window gains focus, device wakes up (crucial for iPhone/Mobile Safari), or every 60s
  const lastRefreshTimeRef = useRef<number>(Date.now());
  const isRefreshingRef = useRef<boolean>(false);

  const handleActiveRefresh = useCallback(() => {
    // Only refresh if tab is currently visible
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    const now = Date.now();
    // Throttle: don't refresh if refreshed less than 30 seconds ago, or if refresh is already in-flight
    if (now - lastRefreshTimeRef.current < 30000 || isRefreshingRef.current) {
      return;
    }
    lastRefreshTimeRef.current = now;
    isRefreshingRef.current = true;

    Promise.all([
      fetchData(true),
      fetchStockEntries(),
      isAdmin ? fetchPayouts() : Promise.resolve(),
    ]).finally(() => {
      isRefreshingRef.current = false;
    });
  }, [fetchData, fetchStockEntries, fetchPayouts, isAdmin]);

  useEffect(() => {
    const onFocus = () => handleActiveRefresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        handleActiveRefresh();
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    const timer = setInterval(() => {
      handleActiveRefresh();
    }, 60000);

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearInterval(timer);
    };
  }, [handleActiveRefresh]);

  // ─── Fetch Supplier Volume Rebates (Khyber Aquaculture) ───
  const fetchSupplierRebates = useCallback(async () => {
    try {
      const res = await adminFetch("/api/supplier-rebates");
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.monthlySummaries) {
          const map: Record<string, number> = {};
          Object.keys(data.monthlySummaries).forEach((mKey) => {
            map[mKey] = data.monthlySummaries[mKey].rebateEarned || 0;
          });
          // Ensure September & October 2026 have their confirmed volume rebates
          if (!map["2026-09"]) map["2026-09"] = 3020;
          if (!map["2026-10"]) map["2026-10"] = 10100;
          setSupplierRebatesMap(map);
          try {
            localStorage.setItem("ut_supplier_rebates_cache", JSON.stringify(map));
          } catch (_) {}
        }
      }
    } catch (err) {
      console.warn("Could not fetch supplier rebates:", err);
    }
  }, []);

  useEffect(() => {
    fetchSupplierRebates();
  }, [fetchSupplierRebates]);

  // ─── Fetch Worker Salary Payments & Deductions (Mohd Amin) ───
  const fetchSalaryPayments = useCallback(async () => {
    try {
      const res = await adminFetch("/api/vending-log/salary");
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setSalaryPayments(data.payments || []);
          if (Array.isArray(data.deductions)) {
            setDeductions(data.deductions);
          }
          if (data.config) {
            const normConfig = normalizeWorkerSalaryConfig(data.config);
            setSalaryConfig(normConfig);
            setBaseSalaryInput(String(normConfig.base_monthly_salary || 10500));
            const wa = normConfig.workers.find((w) => w.id === "worker_a");
            const wb = normConfig.workers.find((w) => w.id === "worker_b");
            if (wa && wb) {
              setWorkerNamesDraft({
                worker_a: {
                  name: wa.name,
                  base_monthly_salary: String(wa.base_monthly_salary),
                  per_km_delivery_rate: String(wa.per_km_delivery_rate),
                  free_off_days_per_month: String(wa.free_off_days_per_month),
                  join_date: wa.join_date || "2026-12-19",
                },
                worker_b: {
                  name: wb.name,
                  base_monthly_salary: String(wb.base_monthly_salary),
                  per_km_delivery_rate: String(wb.per_km_delivery_rate),
                  free_off_days_per_month: String(wb.free_off_days_per_month),
                  join_date: wb.join_date || "2026-12-22",
                },
              });
            }
          }
        }
      }
    } catch (err) {
      console.warn("Could not fetch worker salary payments:", err);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) {
      fetchSalaryPayments();
    }
  }, [isAdmin, fetchSalaryPayments]);


  // ─── Delete Salary Deduction (Leave Reversal) ───
  const handleDeleteDeduction = useCallback(
    async (id: string) => {
      try {
        const res = await adminFetch(`/api/vending-log/salary?type=deduction&id=${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        if (res.ok) {
          await fetchSalaryPayments();
        } else {
          const err = await res.json();
          alert(err.error || "Failed to delete salary deduction");
        }
      } catch (err: any) {
        alert("Error deleting deduction: " + err.message);
      }
    },
    [fetchSalaryPayments]
  );

  // ─── Fetch Aquarium Mortality Logs ───
  const fetchMortalityEntries = useCallback(async () => {
    try {
      const res = await adminFetch("/api/aquarium-mortality");
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.entries)) {
          setMortalityEntries(data.entries);
          try {
            localStorage.setItem("ut_aquarium_mortality_cache", JSON.stringify(data.entries));
          } catch (_) {}
        }
      }
    } catch (err) {
      console.warn("Could not fetch aquarium mortality entries:", err);
    }
  }, []);

  useEffect(() => {
    fetchMortalityEntries();
  }, [fetchMortalityEntries]);

  // ─── Fetch Vending Center Operational Expenses ───
  const fetchExpenses = useCallback(async () => {
    try {
      setExpensesLoading(true);
      const res = await adminFetch("/api/vending-log/expenses");
      if (res.ok) {
        const data = await res.json();
        const list = data.expenses || data.entries || [];
        if (data.success && Array.isArray(list)) {
          setExpenses(list.filter((x: any) => Boolean(x && x.id && x.expense_date)));
        }
      }
    } catch (err) {
      console.warn("Could not fetch vending expenses:", err);
    } finally {
      setExpensesLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchExpenses();
  }, [fetchExpenses]);

  // ─── Period Calculations ───
  const filteredEntriesByPeriod = useMemo(() => {
    const todayStr = getTodayDate();
    const yesterdayStr = getIstYesterdayDate();
    const parts = todayStr.split("-").map(Number);
    const currDate =
      parts.length === 3 && parts[0] && parts[1] && parts[2]
        ? new Date(parts[0], parts[1] - 1, parts[2])
        : new Date();

    // Rolling 7 Days in IST (includes today, yesterday, and 5 previous days)
    const sevenDaysAgo = new Date(currDate.getFullYear(), currDate.getMonth(), currDate.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    // 1st of current month in IST
    const firstOfMonth = new Date(currDate.getFullYear(), currDate.getMonth(), 1);

    return entries.filter((e) => {
      // Parse as LOCAL date components to avoid UTC→IST offset shifting the date by -5:30h
      const [ey, em, ed] = e.entry_date.split("-").map(Number);
      const eDate = new Date(ey, em - 1, ed);
      if (period === "today") return e.entry_date === todayStr;
      if (period === "yesterday") return e.entry_date === yesterdayStr;
      if (period === "date") return e.entry_date === selectedDate;
      if (period === "week") return eDate >= sevenDaysAgo;
      if (period === "month") {
        const targetMonth = selectedMonth || todayStr.slice(0, 7);
        return e.entry_date.startsWith(targetMonth);
      }
      if (period === "custom") {
        if (customStartDate && e.entry_date < customStartDate) return false;
        if (customEndDate && e.entry_date > customEndDate) return false;
        return true;
      }
      return true; // "all"
    });
  }, [entries, period, selectedMonth, customStartDate, customEndDate, selectedDate, getTodayDate]);

  // ─── Filtered Vending Center Operational Expenses by Active Period ───
  const filteredExpensesByPeriod = useMemo(() => {
    const todayStr = getTodayDate();
    const yesterdayStr = getIstYesterdayDate();
    const parts = todayStr.split("-").map(Number);
    const currDate =
      parts.length === 3 && parts[0] && parts[1] && parts[2]
        ? new Date(parts[0], parts[1] - 1, parts[2])
        : new Date();

    const sevenDaysAgo = new Date(currDate.getFullYear(), currDate.getMonth(), currDate.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    return (expenses || [])
      .filter((ex): ex is VendingExpenseEntry => Boolean(ex && typeof ex.expense_date === "string"))
      .filter((ex) => {
        const p = ex.expense_date.split("-").map(Number);
        if (p.length !== 3 || !p[0] || !p[1] || !p[2]) return false;
        const exDate = new Date(p[0], p[1] - 1, p[2]);
        if (period === "today") return ex.expense_date === todayStr;
        if (period === "yesterday") return ex.expense_date === yesterdayStr;
        if (period === "date") return ex.expense_date === selectedDate;
        if (period === "week") return exDate >= sevenDaysAgo;
        if (period === "month") {
          const targetMonth = selectedMonth || todayStr.slice(0, 7);
          return ex.expense_date.startsWith(targetMonth);
        }
        if (period === "custom") {
          if (customStartDate && ex.expense_date < customStartDate) return false;
          if (customEndDate && ex.expense_date > customEndDate) return false;
          return true;
        }
        return true; // "all"
      });
  }, [expenses, period, selectedMonth, customStartDate, customEndDate, selectedDate, getTodayDate]);

  const periodExpensesTotal = useMemo(() => {
    return (filteredExpensesByPeriod || []).reduce((sum, ex) => sum + (Number(ex?.amount) || 0), 0);
  }, [filteredExpensesByPeriod]);

  // ─── Month-Wise Summaries for Vending Center Expenses ───
  const expenseMonths = useMemo(() => {
    const map: Record<string, { monthKey: string; monthLabel: string; totalAmount: number; count: number }> = {};
    const currKey = getIstTodayDate().slice(0, 7);
    const prevKey = getPreviousMonthKey(currKey);
    map[currKey] = { monthKey: currKey, monthLabel: formatMonthDisplay(currKey), totalAmount: 0, count: 0 };
    map[prevKey] = { monthKey: prevKey, monthLabel: formatMonthDisplay(prevKey), totalAmount: 0, count: 0 };

    (expenses || []).forEach((ex) => {
      if (!ex || !ex.expense_date || ex.expense_date.length < 7) return;
      const mk = ex.expense_date.slice(0, 7);
      if (!map[mk]) {
        map[mk] = { monthKey: mk, monthLabel: formatMonthDisplay(mk), totalAmount: 0, count: 0 };
      }
      map[mk].totalAmount += Number(ex.amount) || 0;
      map[mk].count += 1;
    });

    return Object.values(map).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }, [expenses]);

  // ─── Filtered Worker Salary Payments by Active Period (Mohd Amin) ───
  // Accrual Accounting: When viewing a month (e.g. September 2026), any salary payment
  // that accounts for that month is counted, even if disbursed on 1st of the next month!
  const filteredSalaryByPeriod = useMemo(() => {
    const todayStr = getTodayDate();
    const yesterdayStr = getIstYesterdayDate();
    const activeMonth = selectedMonth || todayStr.slice(0, 7);

    return (salaryPayments || []).filter((p) => {
      if (!p) return false;
      const salaryMonthKey = normalizeMonthKey(p.salary_month, p.payment_date);
      const paymentDate = p.payment_date || "";

      if (period === "month") {
        // Accrual basis: matches the month this salary ACCOUNTS for!
        // (e.g. Paid on 1st Oct for Sept 2026 -> accounts for Sept 2026)
        return salaryMonthKey === activeMonth;
      }
      if (period === "all") {
        return true;
      }
      if (period === "custom") {
        if (customStartDate && customEndDate) {
          const startMonth = customStartDate.slice(0, 7);
          const endMonth = customEndDate.slice(0, 7);
          if (salaryMonthKey >= startMonth && salaryMonthKey <= endMonth) return true;
          if (paymentDate >= customStartDate && paymentDate <= customEndDate) return true;
        }
        return false;
      }
      if (period === "today") {
        return paymentDate === todayStr;
      }
      if (period === "yesterday") {
        return paymentDate === yesterdayStr;
      }
      if (period === "date") {
        return paymentDate === selectedDate;
      }
      return false;
    });
  }, [salaryPayments, period, selectedMonth, customStartDate, customEndDate, selectedDate, getTodayDate]);

  const periodSalaryTotal = useMemo(() => {
    // For single-day views (today/yesterday/date), monthly worker wages are accounted under monthly P&L,
    // so they don't distort single-day fish sales margin. In month, all, and custom views, they are deducted.
    if (period === "today" || period === "yesterday" || period === "date") {
      return 0;
    }
    return (filteredSalaryByPeriod || []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  }, [filteredSalaryByPeriod, period]);


  // ─── Weighted Average Procurement Cost per Kg across all stock batches ───
  const procurementAvgCost = useMemo(() => {
    let totalProcuredKg = 0;
    let totalProcuredCost = 0;
    stockEntries.forEach((s) => {
      const w = Number(s.weight_kg) || 0;
      const cost = Number(s.cost_per_kg) || 0;
      totalProcuredKg = Math.round((totalProcuredKg + w) * 1000) / 1000;
      totalProcuredCost += w * cost;
    });
    // Standard Khyber delivered live trout procurement is Rs 410 base + Rs 25 transport = Rs 435/Kg
    return totalProcuredKg > 0 ? Math.round(totalProcuredCost / totalProcuredKg) : 435;
  }, [stockEntries]);

  // ─── Filtered Aquarium Mortality Entries by Active Period ───
  const filteredMortalityByPeriod = useMemo(() => {
    const todayStr = getTodayDate();
    const yesterdayStr = getIstYesterdayDate();
    const parts = todayStr.split("-").map(Number);
    const currDate = parts.length === 3 && parts[0] && parts[1] && parts[2]
      ? new Date(parts[0], parts[1] - 1, parts[2])
      : new Date();
    const sevenDaysAgo = new Date(currDate.getFullYear(), currDate.getMonth(), currDate.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    return (mortalityEntries || [])
      .filter((m): m is AquariumMortalityEntry => Boolean(m && typeof m.mortality_date === "string"))
      .filter((m) => {
        const p = m.mortality_date.split("-").map(Number);
        if (p.length !== 3 || !p[0] || !p[1] || !p[2]) return false;
        const mDate = new Date(p[0], p[1] - 1, p[2]);
        if (period === "today") return m.mortality_date === todayStr;
        if (period === "yesterday") return m.mortality_date === yesterdayStr;
        if (period === "date") return m.mortality_date === selectedDate;
        if (period === "week") return mDate >= sevenDaysAgo;
        if (period === "month") {
          const targetMonth = selectedMonth || todayStr.slice(0, 7);
          return m.mortality_date.startsWith(targetMonth);
        }
        if (period === "custom") {
          if (customStartDate && m.mortality_date < customStartDate) return false;
          if (customEndDate && m.mortality_date > customEndDate) return false;
          return true;
        }
        return true; // "all"
      });
  }, [mortalityEntries, period, selectedMonth, customStartDate, customEndDate, selectedDate, getTodayDate]);

  const periodMortalityKg = useMemo(() => {
    return Math.round((filteredMortalityByPeriod || []).reduce((sum, m) => sum + (Number(m?.weight_kg) || 0), 0) * 1000) / 1000;
  }, [filteredMortalityByPeriod]);

  const periodMortalityCount = useMemo(() => {
    return (filteredMortalityByPeriod || []).reduce((sum, m) => sum + (Number(m?.fish_count) || 1), 0);
  }, [filteredMortalityByPeriod]);

  const periodMortalityCost = useMemo(() => {
    return Math.round(periodMortalityKg * procurementAvgCost);
  }, [periodMortalityKg, procurementAvgCost]);

  // ─── Procurement Stock Surplus Mapping & Whole Profit Calculation ───
  // Automatically detects when physical aquarium stock was exhausted on 10th Oct 2026.
  // Any sale beyond total procured biomass (net of mortality) or marked as surplus has ₹0 procurement cost,
  // meaning 100% of revenue from surplus fish is counted as whole profit in the vending data.
  const { surplusInfoMap, allTimeSurplusKg, netProcuredAvailableKg, liveRemainingKg } = useMemo(() => {
    let totalProcuredKg = 0;
    stockEntries.forEach((s) => {
      totalProcuredKg = Math.round((totalProcuredKg + (Number(s.weight_kg) || 0)) * 1000) / 1000;
    });

    let totalMortalityKg = 0;
    mortalityEntries.forEach((m) => {
      totalMortalityKg = Math.round((totalMortalityKg + (Number(m.weight_kg) || 0)) * 1000) / 1000;
    });

    const netAvailable = Math.max(0, Math.round((totalProcuredKg - totalMortalityKg) * 1000) / 1000);

    // If stock procurements exist but sales entries haven't finished loading from the server,
    // do NOT calculate running stock without sales (which erroneously defaults to the latest raw ~62kg procurement batch).
    if (stockEntries.length > 0 && entries.length === 0 && loading) {
      return {
        surplusInfoMap: new Map<string, { regularKg: number; surplusKg: number; isSurplus: boolean; isPureSurplus: boolean }>(),
        allTimeSurplusKg: 0,
        netProcuredAvailableKg: netAvailable,
        liveRemainingKg: 0,
      };
    }

    // Build unified chronological timeline of procurements, mortality, and sales
    interface TimelineItem {
      type: "procurement" | "mortality" | "sale";
      id: string;
      date: string;
      time: string;
      weight: number;
      stock_before_kg?: number;
      stock_after_kg?: number;
      isSurplusMarked?: boolean;
      notes?: string;
    }

    const sortedProcurements = [...stockEntries].sort((a: any, b: any) => {
      if (a.stock_date !== b.stock_date) return (a.stock_date || "").localeCompare(b.stock_date || "");
      return parseTimeToMinutes(a.stock_time) - parseTimeToMinutes(b.stock_time);
    });
    const latestBatchId = sortedProcurements[sortedProcurements.length - 1]?.id;

    const timeline: TimelineItem[] = [];

    stockEntries.forEach((s) => {
      timeline.push({
        type: "procurement",
        id: s.id,
        date: s.stock_date || "2026-01-01",
        time: s.stock_time || "12:00 am",
        weight: Number(s.weight_kg) || 0,
        stock_before_kg: s.stock_before_kg !== undefined ? Number(s.stock_before_kg) : undefined,
        stock_after_kg: s.stock_after_kg !== undefined ? Number(s.stock_after_kg) : undefined,
        notes: (s as any).batch_notes,
      });
    });

    mortalityEntries.forEach((m) => {
      timeline.push({
        type: "mortality",
        id: m.id || "mort",
        date: m.mortality_date || "2026-01-01",
        time: m.mortality_time || "12:00 pm",
        weight: Number(m.weight_kg) || 0,
      });
    });

    entries.forEach((e) => {
      timeline.push({
        type: "sale",
        id: e.id,
        date: e.entry_date || "2026-01-01",
        time: e.entry_time || "12:00 pm",
        weight: Number(e.weight_kg) || 0,
        isSurplusMarked: Boolean(e.custom_fields?.is_surplus || (e as any).is_surplus),
        notes: (e.custom_fields?.customer_name || "") + " " + (e.notes || ""),
      });
    });

    timeline.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.type === "sale" && a.notes?.toLowerCase().includes("syed adil") && b.type === "procurement") return -1;
      if (b.type === "sale" && b.notes?.toLowerCase().includes("syed adil") && a.type === "procurement") return 1;

      // Chronological time comparison: earlier events happen before later events
      const timeDiff = parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time);
      if (timeDiff !== 0) return timeDiff;

      // Tie-breaker when both happen at the exact same minute: procurement first, then mortality, then sales
      const order = { procurement: 1, mortality: 2, sale: 3 };
      return (order[a.type] || 2) - (order[b.type] || 2);
    });

    let runningStock = 0;
    let totalSurplusKg = 0;
    const map = new Map<string, { regularKg: number; surplusKg: number; isSurplus: boolean; isPureSurplus: boolean }>();

    for (const item of timeline) {
      if (item.type === "procurement") {
        if (item.stock_after_kg !== undefined && !isNaN(item.stock_after_kg)) {
          runningStock = Math.round(item.stock_after_kg * 1000) / 1000;
        } else if (item.stock_before_kg === 0) {
          runningStock = item.weight;
        } else {
          runningStock = Math.round((runningStock + item.weight) * 1000) / 1000;
        }
      } else if (item.type === "mortality") {
        runningStock = Math.max(0, Math.round((runningStock - item.weight) * 1000) / 1000);
      } else if (item.type === "sale") {
        const w = item.weight;
        if (w <= 0) {
          map.set(item.id, { regularKg: 0, surplusKg: 0, isSurplus: false, isPureSurplus: false });
          continue;
        }

        // Only recognize surplus if an entry is explicitly marked as surplus by staff.
        // Never auto-invent phantom surplus from historical batch timing or scale variance.
        if (item.isSurplusMarked) {
          map.set(item.id, { regularKg: 0, surplusKg: w, isSurplus: true, isPureSurplus: true });
          totalSurplusKg = Math.round((totalSurplusKg + w) * 1000) / 1000;
        } else {
          map.set(item.id, { regularKg: w, surplusKg: 0, isSurplus: false, isPureSurplus: false });
          runningStock = Math.max(0, Math.round((runningStock - w) * 1000) / 1000);
        }
      }
    }

    return {
      surplusInfoMap: map,
      allTimeSurplusKg: totalSurplusKg,
      netProcuredAvailableKg: netAvailable,
      liveRemainingKg: Math.max(0, Math.round(runningStock * 1000) / 1000),
    };
  }, [entries, stockEntries, mortalityEntries, loading]);

  // ─── KPI Metrics (Computed on period filtered entries) ───
  const kpis = useMemo(() => {
    let totalKg = 0;
    let totalRevenue = 0;
    let totalExpected = 0;
    let totalLoss = 0;
    let periodCreditTotal = 0;
    let periodCreditCount = 0;
    let periodCreditKg = 0;
    let pendingBalanceTotal = 0;
    let pendingBalanceCount = 0;
    let guttedKg = 0;
    let nonGuttedKg = 0;
    let guttedRevenue = 0;
    let nonGuttedRevenue = 0;
    let realizedGuttedKg = 0;
    let realizedNonGuttedKg = 0;
    let onlineRevenue = 0;
    let onlineCount = 0;
    let onlineKg = 0;
    let cashRevenue = 0;
    let cashCount = 0;
    let cashKg = 0;
    let hdfcRevenue = 0;
    let hdfcCount = 0;
    let hdfcKg = 0;
    let jkBankRevenue = 0;
    let jkBankCount = 0;
    let jkBankKg = 0;
    let cashfreeRevenue = 0;
    let cashfreeCount = 0;
    let cashfreeKg = 0;
    let splitTotalRevenue = 0;
    let splitCashRevenue = 0;
    let splitOnlineRevenue = 0;
    let splitCount = 0;
    let splitKg = 0;
    let payingCount = 0;
    let totalExtraCollected = 0;
    let guttedDeliveryCustCollected = 0;
    let nonGuttedDeliveryCustCollected = 0;
    const byMode: Record<string, { count: number; revenue: number; kg: number }> = {};

    filteredEntriesByPeriod.forEach((e) => {
      const w = Number(e.weight_kg) || 0;
      const rev = Number(e.amount_paid) || 0;
      const rate = Number(e.rate_per_kg) || 0;
      const exp =
        e.expected_amount !== undefined && e.expected_amount !== null && Number(e.expected_amount) > 0
          ? Number(e.expected_amount)
          : e.custom_fields?.expected_amount !== undefined && Number(e.custom_fields.expected_amount) > 0
          ? Number(e.custom_fields.expected_amount)
          : Math.round(w * rate);

      const bal = Number(e.custom_fields?.balance_amount || 0);
      const modeStr = (e.payment_mode || "").toLowerCase().trim();
      const isPendingBal =
        e.custom_fields?.balance_status === "pending" ||
        bal > 0;
      const isCredit =
        modeStr.includes("credit") ||
        modeStr.includes("khata") ||
        isPendingBal;

      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");

      // Physical aquarium stock dispatched (tracks biomass leaving the tank)
      totalKg = Math.round((totalKg + w) * 1000) / 1000;
      if (isGutted) {
        guttedKg = Math.round((guttedKg + w) * 1000) / 1000;
      } else {
        nonGuttedKg = Math.round((nonGuttedKg + w) * 1000) / 1000;
      }

      // Credit tracking (Khata)
      if (isCredit) {
        const creditAmt = bal > 0 ? bal : (rev === 0 ? exp : Math.max(0, exp - rev));
        periodCreditTotal += creditAmt;
        periodCreditCount += 1;
        periodCreditKg = Math.round((periodCreditKg + w) * 1000) / 1000;
        if (bal > 0) {
          pendingBalanceTotal += bal;
          pendingBalanceCount += 1;
        }
      }

      const isDelOrder = Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery");
      const custDelShare = isDelOrder ? (Number(e.custom_fields?.delivery_customer_share) || 0) : 0;
      const expectedWithDel = exp + custDelShare;

      // Revenue: strictly realized collected cash & online
      totalRevenue += rev;
      if (rev > 0) {
        payingCount += 1;
        totalExpected += (isCredit ? rev : expectedWithDel);
        if (isGutted) {
          guttedRevenue += rev;
          realizedGuttedKg = Math.round((realizedGuttedKg + w) * 1000) / 1000;
          if (isDelOrder && custDelShare > 0) {
            guttedDeliveryCustCollected += custDelShare;
          }
        } else {
          nonGuttedRevenue += rev;
          realizedNonGuttedKg = Math.round((realizedNonGuttedKg + w) * 1000) / 1000;
          if (isDelOrder && custDelShare > 0) {
            nonGuttedDeliveryCustCollected += custDelShare;
          }
        }
      }

      // Negotiation Loss: ONLY for non-credit sales!
      // Credit sales are tracked as customer Khata receivables, never negotiation concession loss.
      if (!isCredit) {
        const loss =
          e.discount_amount !== undefined && e.discount_amount !== null && Number(e.discount_amount) > 0
            ? Number(e.discount_amount)
            : e.custom_fields?.discount_amount !== undefined && Number(e.custom_fields.discount_amount) > 0
            ? Number(e.custom_fields.discount_amount)
            : Math.max(0, exp - rev);
        totalLoss += loss;
      }

      // Track extra amount paid above standard rate / tips
      const extraAmt = Number(e.custom_fields?.extra_amount) || 0;
      if (extraAmt > 0 && rev > 0) {
        totalExtraCollected += extraAmt;
      }

      // Split vs Cash vs Online accounting & channel breakdown
      const pb = getEntryPaymentBreakdown(e);
      if (pb.isSplit && pb.rev > 0) {
        cashRevenue += pb.cashPart;
        onlineRevenue += pb.onlinePart;
        if (pb.cashPart > 0) cashCount += 1;
        if (pb.onlinePart > 0) onlineCount += 1;
        cashKg = Math.round((cashKg + (pb.cashPart / pb.rev) * w) * 1000) / 1000;
        onlineKg = Math.round((onlineKg + (pb.onlinePart / pb.rev) * w) * 1000) / 1000;

        splitTotalRevenue += pb.rev;
        splitCashRevenue += pb.cashPart;
        splitOnlineRevenue += pb.onlinePart;
        splitCount += 1;
        splitKg = Math.round((splitKg + w) * 1000) / 1000;

        if (pb.onlinePart > 0) {
          const shareKg = (pb.onlinePart / pb.rev) * w;
          if (pb.channel === "jk") {
            jkBankRevenue += pb.onlinePart;
            jkBankCount += 1;
            jkBankKg = Math.round((jkBankKg + shareKg) * 1000) / 1000;
          } else if (pb.channel === "cashfree") {
            cashfreeRevenue += pb.onlinePart;
            cashfreeCount += 1;
            cashfreeKg = Math.round((cashfreeKg + shareKg) * 1000) / 1000;
          } else {
            hdfcRevenue += pb.onlinePart;
            hdfcCount += 1;
            hdfcKg = Math.round((hdfcKg + shareKg) * 1000) / 1000;
          }
        }
      } else if (pb.cashPart > 0) {
        cashRevenue += pb.cashPart;
        cashCount += 1;
        cashKg = Math.round((cashKg + w) * 1000) / 1000;
      } else if (pb.onlinePart > 0) {
        onlineRevenue += pb.onlinePart;
        onlineCount += 1;
        onlineKg = Math.round((onlineKg + w) * 1000) / 1000;

        if (pb.channel === "jk") {
          jkBankRevenue += pb.onlinePart;
          jkBankCount += 1;
          jkBankKg = Math.round((jkBankKg + w) * 1000) / 1000;
        } else if (pb.channel === "cashfree") {
          cashfreeRevenue += pb.onlinePart;
          cashfreeCount += 1;
          cashfreeKg = Math.round((cashfreeKg + w) * 1000) / 1000;
        } else {
          hdfcRevenue += pb.onlinePart;
          hdfcCount += 1;
          hdfcKg = Math.round((hdfcKg + w) * 1000) / 1000;
        }
      }

      const mode = e.payment_mode || "Other";
      if (!byMode[mode]) byMode[mode] = { count: 0, revenue: 0, kg: 0 };
      byMode[mode].count += 1;
      byMode[mode].revenue += rev;
      byMode[mode].kg = Math.round((byMode[mode].kg + w) * 1000) / 1000;
    });

    const count = filteredEntriesByPeriod.length;
    const avgKgPerBill = count > 0 ? (totalKg / count).toFixed(3) : "0.000";
    const avgBillValue = payingCount > 0 ? Math.round(totalRevenue / payingCount) : 0;
    const lossPercent =
      totalExpected > 0 ? ((totalLoss / totalExpected) * 100).toFixed(1) : "0.0";

    // Worker gutting incentive labor cost (Mohd Amin @ ₹5/Kg, or special rate if active on that date)
    let periodWorkerGuttedKg = 0;
    let periodWorkerLaborCostFloat = 0;
    filteredEntriesByPeriod.forEach((e) => {
      const isGut =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      if (isGut && !isSelf) {
        const kg = Number(e.weight_kg) || 0;
        periodWorkerGuttedKg = Math.round((periodWorkerGuttedKg + kg) * 1000) / 1000;
        const rate = getIncentiveRateForDate(
          e.entry_date,
          specialRules,
          e.logged_by,
          abdulHamidConfig.gutting_rate_per_kg,
          e.custom_fields?.incentive_worker
        );
        periodWorkerLaborCostFloat += kg * rate;
      }
    });
    const periodWorkerLaborCost = Math.round(periodWorkerLaborCostFloat);

    // Separate regular weight vs surplus weight for the active period
    let periodRegularGuttedKg = 0;
    let periodSurplusGuttedKg = 0;
    let periodRegularNonGuttedKg = 0;
    let periodSurplusNonGuttedKg = 0;

    filteredEntriesByPeriod.forEach((e) => {
      const w = Number(e.weight_kg) || 0;
      const rev = Number(e.amount_paid) || 0;
      const cf = e.custom_fields || {};
      const modeStr = (e.payment_mode || "").toLowerCase().trim();
      const bal = Number(cf.balance_amount || 0);
      const isCredit =
        modeStr.includes("credit") ||
        modeStr.includes("khata") ||
        cf.balance_status === "pending" ||
        bal > 0;
      // Skip unpaid Khata/Credit receivables, but deduct procurement cost on non-credit ₹0 (waived/lost parcel) dispatches
      if (rev <= 0 && isCredit) return;
      const isGut =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const sInfo = surplusInfoMap.get(e.id) || { regularKg: w, surplusKg: 0, isSurplus: false };
      if (isGut) {
        periodRegularGuttedKg = Math.round((periodRegularGuttedKg + sInfo.regularKg) * 1000) / 1000;
        periodSurplusGuttedKg = Math.round((periodSurplusGuttedKg + sInfo.surplusKg) * 1000) / 1000;
      } else {
        periodRegularNonGuttedKg = Math.round((periodRegularNonGuttedKg + sInfo.regularKg) * 1000) / 1000;
        periodSurplusNonGuttedKg = Math.round((periodSurplusNonGuttedKg + sInfo.surplusKg) * 1000) / 1000;
      }
    });

    const periodTotalSurplusKg = Math.round((periodSurplusGuttedKg + periodSurplusNonGuttedKg) * 1000) / 1000;
    const periodTotalRegularKg = Math.round((periodRegularGuttedKg + periodRegularNonGuttedKg) * 1000) / 1000;

    // Delivery logistics aggregates & Delivery Net Profit
    let totalDeliveryOrdersCount = 0;
    let totalDeliveryCostIncurred = 0;
    let totalCustomerDeliveryCollected = 0;
    let totalFarmDeliverySubsidy = 0;
    let totalDeliveryRiderPayout = 0;
    let guttedDeliveryRiderPayout = 0;
    let nonGuttedDeliveryRiderPayout = 0;
    let totalDeliveryBiomassKg = 0;
    let totalDeliveryRevenueCollected = 0;
    let totalDeliveryNetProfit = 0;

    filteredEntriesByPeriod.forEach((e) => {
      const cf = e.custom_fields || {};
      const isDel = Boolean(cf.is_delivery || cf.order_channel === "delivery");
      if (isDel) {
        totalDeliveryOrdersCount += 1;
        const w = Number(e.weight_kg) || 0;
        const rev = Number(e.amount_paid) || 0;
        const cost = Number(cf.delivery_cost_total) || 0;
        const rawCustShare = Number(cf.delivery_customer_share) || 0;
        // Only count customer delivery fees actually collected (rev > 0); unpaid Credit/Khata orders have ₹0 collected
        const custShare = rev > 0 ? Math.min(rev, rawCustShare) : 0;
        const payout = Number(cf.delivery_rider_payout) || cost;
        const farmShare = Math.max(0, payout - custShare);

        totalDeliveryCostIncurred += cost;
        totalCustomerDeliveryCollected += custShare;
        totalFarmDeliverySubsidy += farmShare;
        totalDeliveryRiderPayout += payout;

        const isGut =
          (e.product_type || "").toLowerCase().includes("gutted") &&
          !(e.product_type || "").toLowerCase().includes("non");
        if (rev > 0) {
          if (isGut) guttedDeliveryRiderPayout += payout;
          else nonGuttedDeliveryRiderPayout += payout;
        }
        const isCreditOrder =
          (e.payment_mode || "").toLowerCase().includes("credit") ||
          (e.payment_mode || "").toLowerCase().includes("khata") ||
          cf.balance_status === "pending" ||
          Number(cf.balance_amount || 0) > 0;
        const isSelf = Boolean(cf.self_cleaned || (e as any).self_cleaned);
        const sInfo = surplusInfoMap.get(e.id) || { regularKg: w, surplusKg: 0, isSurplus: false };
        const procCost = (rev <= 0 && isCreditOrder) ? 0 : (sInfo.regularKg * procurementAvgCost);
        const laborCost = (isGut && !isSelf) ? w * getIncentiveRateForDate(e.entry_date, specialRules, e.logged_by) : 0;

        totalDeliveryBiomassKg = Math.round((totalDeliveryBiomassKg + w) * 1000) / 1000;
        totalDeliveryRevenueCollected += rev;
        // Clean Delivery Net Profit: Total customer collected (fish + delivery share) minus (fish procurement + gutting labor + rider payout)
        totalDeliveryNetProfit += (rev - procCost - laborCost - payout);
      }
    });

    const deliveryProfitMarginPercent =
      totalDeliveryRevenueCollected > 0
        ? ((totalDeliveryNetProfit / totalDeliveryRevenueCollected) * 100).toFixed(1)
        : "0.0";
    const avgDeliveryProfitPerKg =
      totalDeliveryBiomassKg > 0
        ? Math.round(totalDeliveryNetProfit / totalDeliveryBiomassKg)
        : 0;

    // Realized Profit on sold fishes (deducting procurement cost ONLY on regular stock; surplus has ₹0 procurement cost!)
    const guttedProcurementCost = Math.round(periodRegularGuttedKg * procurementAvgCost);
    const nonGuttedCost = Math.round(periodRegularNonGuttedKg * procurementAvgCost);
    const guttedCost = guttedProcurementCost + periodWorkerLaborCost;
    const guttedGrossProfit = Math.round(guttedRevenue - guttedProcurementCost);
    const guttedProfit = Math.round(guttedRevenue - guttedCost);
    const nonGuttedProfit = Math.round(nonGuttedRevenue - nonGuttedCost);
    const totalSoldProfit = guttedProfit + nonGuttedProfit;

    // Pure fish sold profit & revenue (strictly separates fish sales margin from delivery logistics so delivery revenue is never counted twice!)
    const pureFishRevenue = Math.max(0, totalRevenue - totalCustomerDeliveryCollected);
    const pureGuttedRevenue = Math.max(0, guttedRevenue - guttedDeliveryCustCollected);
    const pureNonGuttedRevenue = Math.max(0, nonGuttedRevenue - nonGuttedDeliveryCustCollected);
    const pureGuttedProfit = Math.round(pureGuttedRevenue - guttedCost);
    const pureNonGuttedProfit = Math.round(pureNonGuttedRevenue - nonGuttedCost);
    const pureSoldProfit = pureGuttedProfit + pureNonGuttedProfit;
    const pureProfitMarginPercent =
      pureFishRevenue > 0 ? ((pureSoldProfit / pureFishRevenue) * 100).toFixed(1) : "0.0";
    const profitMarginPercent =
      totalRevenue > 0 ? ((totalSoldProfit / totalRevenue) * 100).toFixed(1) : "0.0";
    const realizedKg = Math.round((realizedGuttedKg + realizedNonGuttedKg) * 1000) / 1000;
    const avgProfitPerKg = realizedKg > 0 ? Math.round(totalSoldProfit / realizedKg) : 0;
    const pureAvgProfitPerKg = realizedKg > 0 ? Math.round(pureSoldProfit / realizedKg) : 0;
    const avgSellRate = realizedKg > 0 ? Math.round(totalRevenue / realizedKg) : 0;
    // Final Net Realized Sell Rate (after delivery rider payouts on paid orders AND any historical gutting incentives)
    const realizedDeliveryRiderPayout = guttedDeliveryRiderPayout + nonGuttedDeliveryRiderPayout;
    const netFinalFishRevenue = Math.max(0, totalRevenue - realizedDeliveryRiderPayout - periodWorkerLaborCost);
    const netFinalGuttedRevenue = Math.max(0, guttedRevenue - guttedDeliveryRiderPayout - periodWorkerLaborCost);
    const netFinalNonGuttedRevenue = Math.max(0, nonGuttedRevenue - nonGuttedDeliveryRiderPayout);
    const pureAvgSellRate = realizedKg > 0 ? Math.round(netFinalFishRevenue / realizedKg) : 0;
    const guttedAvgRate = realizedGuttedKg > 0 ? Math.round(guttedRevenue / realizedGuttedKg) : 0;
    const nonGuttedAvgRate = realizedNonGuttedKg > 0 ? Math.round(nonGuttedRevenue / realizedNonGuttedKg) : 0;
    const pureGuttedAvgRate = realizedGuttedKg > 0 ? Math.round(netFinalGuttedRevenue / realizedGuttedKg) : 0;
    const pureNonGuttedAvgRate = realizedNonGuttedKg > 0 ? Math.round(netFinalNonGuttedRevenue / realizedNonGuttedKg) : 0;
    const netDeliveryContribution = totalCustomerDeliveryCollected - totalDeliveryRiderPayout;
    const totalDeliveryGain = Math.max(0, totalCustomerDeliveryCollected - totalDeliveryRiderPayout);

    // Extra pure profit from surplus (procurement cost saved that directly becomes 100% whole profit)
    const surplusProfitBonus = Math.round(periodTotalSurplusKg * procurementAvgCost);

    // ─── Operating Days & Sales Pace (Fridays closed prior to 2026-12-22; open 7 days/week from 2026-12-22 onward) ───
    const SEVEN_DAY_START_DATE = "2026-12-22";
    const isOperatingCalendarDay = (dObj: Date) => {
      const y = dObj.getFullYear();
      const m = String(dObj.getMonth() + 1).padStart(2, "0");
      const day = String(dObj.getDate()).padStart(2, "0");
      const iso = `${y}-${m}-${day}`;
      if (iso >= SEVEN_DAY_START_DATE) return true;
      return dObj.getDay() !== 5;
    };

    const todayStr = getTodayDate();
    const [ty, tm, td] = todayStr.split("-").map(Number);
    const currDate =
      ty && tm && td ? new Date(ty, tm - 1, td) : new Date();

    let operatingDaysCount = 1;
    let monthTotalOperatingDays = 30;
    const uniqueSalesDaysCount = new Set(filteredEntriesByPeriod.map((e) => e.entry_date)).size;

    if (period === "today" || period === "yesterday" || period === "date") {
      operatingDaysCount = 1;
    } else if (period === "week") {
      // Rolling 7 days up to today using actual operating schedule
      let weekOpDays = 0;
      for (let i = 0; i < 7; i++) {
        const dObj = new Date(currDate);
        dObj.setDate(dObj.getDate() - i);
        if (isOperatingCalendarDay(dObj)) weekOpDays++;
      }
      operatingDaysCount = Math.max(1, weekOpDays);
    } else if (period === "month") {
      const targetMonth = selectedMonth || todayStr.slice(0, 7);
      const [my, mm] = targetMonth.split("-").map(Number);
      const daysInTargetMonth = new Date(my, mm, 0).getDate();
      const isCurrentMonth = targetMonth === todayStr.slice(0, 7);
      const isPastMonth = targetMonth < todayStr.slice(0, 7);

      // Total operating days across the entire calendar month
      let totalOpDaysInMonth = 0;
      for (let day = 1; day <= daysInTargetMonth; day++) {
        const dObj = new Date(my, mm - 1, day);
        if (isOperatingCalendarDay(dObj)) {
          totalOpDaysInMonth++;
        }
      }
      monthTotalOperatingDays = totalOpDaysInMonth || daysInTargetMonth;

      if (isCurrentMonth) {
        // Elapsed operating days up to today
        let elapsedOpDays = 0;
        const currentDayNum = Math.min(currDate.getDate(), daysInTargetMonth);
        for (let day = 1; day <= currentDayNum; day++) {
          const dObj = new Date(my, mm - 1, day);
          if (isOperatingCalendarDay(dObj)) {
            elapsedOpDays++;
          }
        }
        operatingDaysCount = Math.max(1, elapsedOpDays);
      } else if (isPastMonth) {
        operatingDaysCount = Math.max(1, totalOpDaysInMonth);
      } else {
        operatingDaysCount = Math.max(1, totalOpDaysInMonth);
      }
    } else if (period === "custom") {
      if (customStartDate && customEndDate) {
        const [sy, sm, sd] = customStartDate.split("-").map(Number);
        const [ey, em, ed] = customEndDate.split("-").map(Number);
        const startD = new Date(sy, sm - 1, sd);
        const endD = new Date(ey, em - 1, ed);
        const effectiveEnd = endD > currDate ? currDate : endD;
        let countOpDays = 0;
        const cur = new Date(startD);
        while (cur <= effectiveEnd) {
          if (isOperatingCalendarDay(cur)) {
            countOpDays++;
          }
          cur.setDate(cur.getDate() + 1);
        }
        operatingDaysCount = Math.max(1, countOpDays);
      } else {
        operatingDaysCount = Math.max(1, uniqueSalesDaysCount);
      }
    } else {
      // period === "all"
      const uniqueDates = Array.from(new Set(filteredEntriesByPeriod.map((e) => e.entry_date)));
      const opDates = uniqueDates.filter((dStr) => {
        const [dy, dm, dd] = dStr.split("-").map(Number);
        return isOperatingCalendarDay(new Date(dy, dm - 1, dd));
      });
      operatingDaysCount = Math.max(1, opDates.length || uniqueSalesDaysCount);
    }

    // Daily pace vs Target of 20 Kg/day
    const dailyTargetKg = 20;
    const avgKgPerDay = Math.round((totalKg / Math.max(1, operatingDaysCount)) * 10) / 10;
    const dailyTargetDiff = Math.round((avgKgPerDay - dailyTargetKg) * 10) / 10;
    const dailyTargetPct = Math.round((avgKgPerDay / dailyTargetKg) * 100);

    // Projected Monthly Volume (Pace × Operating Days in Month)
    const projectedMonthlyKg =
      period === "month"
        ? selectedMonth && selectedMonth < todayStr.slice(0, 7)
          ? Math.round(totalKg)
          : Math.round(avgKgPerDay * monthTotalOperatingDays)
        : Math.round(avgKgPerDay * 30);

    return {
      totalKg,
      avgKgPerDay,
      dailyTargetKg,
      dailyTargetDiff,
      dailyTargetPct,
      operatingDaysCount,
      uniqueSalesDaysCount,
      monthTotalOperatingDays,
      projectedMonthlyKg,
      totalRevenue,
      totalExpected,
      totalLoss,
      lossPercent,
      periodCreditTotal,
      periodCreditCount,
      periodCreditKg,
      pendingBalanceTotal,
      pendingBalanceCount,
      guttedKg,
      nonGuttedKg,
      guttedRevenue,
      nonGuttedRevenue,
      guttedCost,
      guttedProcurementCost,
      periodWorkerLaborCost,
      periodWorkerGuttedKg,
      guttedGrossProfit,
      nonGuttedCost,
      guttedProfit,
      nonGuttedProfit,
      totalSoldProfit,
      pureFishRevenue,
      pureGuttedRevenue,
      pureNonGuttedRevenue,
      pureGuttedProfit,
      pureNonGuttedProfit,
      pureSoldProfit,
      pureProfitMarginPercent,
      pureAvgProfitPerKg,
      pureAvgSellRate,
      pureGuttedAvgRate,
      pureNonGuttedAvgRate,
      netDeliveryContribution,
      totalDeliveryGain,
      profitMarginPercent,
      avgProfitPerKg,
      procurementAvgCost,
      count,
      payingCount,
      avgKgPerBill,
      avgBillValue,
      onlineRevenue,
      onlineCount,
      onlineKg,
      cashRevenue,
      cashCount,
      cashKg,
      hdfcRevenue,
      hdfcCount,
      hdfcKg,
      jkBankRevenue,
      jkBankCount,
      jkBankKg,
      cashfreeRevenue,
      cashfreeCount,
      cashfreeKg,
      splitTotalRevenue,
      splitCashRevenue,
      splitOnlineRevenue,
      splitCount,
      splitKg,
      creditPendingTotal: periodCreditTotal,
      creditCount: periodCreditCount,
      creditKg: periodCreditKg,
      byMode,
      realizedKg,
      realizedGuttedKg,
      realizedNonGuttedKg,
      avgSellRate,
      guttedAvgRate,
      nonGuttedAvgRate,
      periodRegularGuttedKg,
      periodSurplusGuttedKg,
      periodRegularNonGuttedKg,
      periodSurplusNonGuttedKg,
      periodTotalSurplusKg,
      periodTotalRegularKg,
      surplusProfitBonus,
      totalExtraCollected,
      totalDeliveryOrdersCount,
      totalDeliveryCostIncurred,
      totalCustomerDeliveryCollected,
      totalFarmDeliverySubsidy,
      totalDeliveryRiderPayout,
      totalDeliveryBiomassKg,
      totalDeliveryRevenueCollected,
      totalDeliveryNetProfit,
      deliveryProfitMarginPercent,
      avgDeliveryProfitPerKg,
    };
  }, [filteredEntriesByPeriod, procurementAvgCost, surplusInfoMap, specialRules, period, selectedMonth, selectedDate, customStartDate, customEndDate, getTodayDate]);

  // ─── Period Supplier Volume Rebate (Khyber Aquaculture Slabs) ───
  const periodSupplierRebate = useMemo(() => {
    if (period === "month" && selectedMonth) {
      return supplierRebatesMap[selectedMonth] ?? (selectedMonth === "2026-10" ? 10100 : selectedMonth === "2026-09" ? 3020 : 0);
    }
    if (period === "all") {
      return Object.values(supplierRebatesMap).reduce((sum, v) => sum + (Number(v) || 0), 0) || 3020;
    }
    if (period === "custom" && customStartDate && customEndDate) {
      let total = 0;
      Object.entries(supplierRebatesMap).forEach(([mKey, amt]) => {
        if (mKey >= customStartDate.slice(0, 7) && mKey <= customEndDate.slice(0, 7)) {
          total += amt;
        }
      });
      return total;
    }
    return 0;
  }, [period, selectedMonth, customStartDate, customEndDate, supplierRebatesMap]);

  // ─── Final Operating Net Profit (Pure Sold Fish Profit + Net Delivery Contribution + Supplier Rebate minus Operational Expenses, Worker Salary & Mortality Loss) ───
  const finalProfit = useMemo(() => {
    const netDeliv = (kpis.totalCustomerDeliveryCollected || 0) - (kpis.totalDeliveryRiderPayout || 0);
    return Math.round(
      kpis.pureSoldProfit +
      netDeliv +
      periodSupplierRebate -
      periodExpensesTotal -
      periodSalaryTotal -
      periodMortalityCost
    );
  }, [kpis.pureSoldProfit, kpis.totalCustomerDeliveryCollected, kpis.totalDeliveryRiderPayout, periodSupplierRebate, periodExpensesTotal, periodSalaryTotal, periodMortalityCost]);

  const finalProfitMargin = useMemo(() => {
    return kpis.totalRevenue > 0 ? ((finalProfit / kpis.totalRevenue) * 100).toFixed(1) : "0.0";
  }, [finalProfit, kpis.totalRevenue]);

  // ─── Staff Sales & Realization Metrics for Mohd Amin (Standard ₹580 / ₹540 Benchmark) ───
  // Mohd Amin strictly sees sales performance based on retail base rates ₹580 and ₹540.
  // ZERO procurement costs, zero supplier rebate, and zero business net profit margins shown.
  const staffMetrics = useMemo(() => {
    const gStd = guttedPrice || DEFAULT_GUTTED_PRICE; // 580
    const ngStd = nonGuttedPrice || DEFAULT_NON_GUTTED_PRICE; // 540

    let standardTargetRevenue = 0;
    let actualCollectedRevenue = 0;
    let guttedSoldKg = 0;
    let nonGuttedSoldKg = 0;
    let deliveryCount = 0;
    let deliveryCustCollected = 0;
    let deliveryRiderPaid = 0;
    let totalWorkerIncentiveEarned = 0;

    filteredEntriesByPeriod.forEach((e) => {
      const w = Number(e.weight_kg) || 0;
      const rev = Number(e.amount_paid) || 0;
      const isGut = (e.product_type || "").toLowerCase().includes("gutted") && !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      const cf = e.custom_fields || {};
      const isDel = Boolean(cf.is_delivery || cf.order_channel === "delivery");
      const custDelShare = Number(cf.delivery_customer_share) || 0;
      const riderPaid = Number(cf.delivery_rider_payout) || Number(cf.delivery_cost_total) || 0;

      if (isGut) {
        guttedSoldKg += w;
        standardTargetRevenue += Math.round(w * gStd);
        if (!isSelf) {
          totalWorkerIncentiveEarned += Math.round(w * getIncentiveRateForDate(e.entry_date, specialRules, e.logged_by));
        }
      } else {
        nonGuttedSoldKg += w;
        standardTargetRevenue += Math.round(w * ngStd);
      }

      if (isDel) {
        deliveryCount += 1;
        deliveryCustCollected += custDelShare;
        deliveryRiderPaid += riderPaid;
        standardTargetRevenue += custDelShare;
      }

      actualCollectedRevenue += rev;
    });

    const netVariance = actualCollectedRevenue - standardTargetRevenue;
    const totalSoldKg = Math.round((guttedSoldKg + nonGuttedSoldKg) * 1000) / 1000;

    return {
      standardTargetRevenue,
      actualCollectedRevenue,
      netVariance,
      totalSoldKg,
      guttedSoldKg: Math.round(guttedSoldKg * 1000) / 1000,
      nonGuttedSoldKg: Math.round(nonGuttedSoldKg * 1000) / 1000,
      deliveryCount,
      deliveryCustCollected,
      deliveryRiderPaid,
      totalWorkerIncentiveEarned,
      gStd,
      ngStd,
    };
  }, [filteredEntriesByPeriod, guttedPrice, nonGuttedPrice]);

  // ─── Staff Gutted Trout Incentive Tracker (₹5/Kg Gutted Only, or ₹20/Kg on Friday Deals) ───
  const incentiveStats = useMemo(() => {
    const todayDate = getTodayDate();
    const thisMonthKey = getIstTodayDate().slice(0, 7);
    const thisMonthLabel = formatMonthDisplay(thisMonthKey);
    const prevMonthKey = getPreviousMonthKey(thisMonthKey);
    const prevMonthLabel = formatMonthDisplay(prevMonthKey);

    // 1. All-time Gutted Trout Weight & Earnings across all entries
    let allTimeGuttedKg = 0;
    let allTimeSelfCleanedKg = 0;
    let allTimeEarnedFloat = 0;
    let todayGuttedKg = 0;
    let todayEarnedFloat = 0;
    let thisMonthGuttedKg = 0;
    let thisMonthEarnedFloat = 0;
    let prevMonthGuttedKg = 0;
    let prevMonthEarnedFloat = 0;

    // Monthly aggregation map for complete breakdown
    const monthMap: Record<string, {
      monthKey: string;
      monthLabel: string;
      guttedKg: number;
      earned: number;
      paid: number;
      balance: number;
      payoutCount: number;
      payouts: StaffIncentivePayout[];
      isCurrent: boolean;
      isPrevious: boolean;
    }> = {};

    monthMap[thisMonthKey] = {
      monthKey: thisMonthKey,
      monthLabel: thisMonthLabel,
      guttedKg: 0,
      earned: 0,
      paid: 0,
      balance: 0,
      payoutCount: 0,
      payouts: [],
      isCurrent: true,
      isPrevious: false,
    };
    monthMap[prevMonthKey] = {
      monthKey: prevMonthKey,
      monthLabel: prevMonthLabel,
      guttedKg: 0,
      earned: 0,
      paid: 0,
      balance: 0,
      payoutCount: 0,
      payouts: [],
      isCurrent: false,
      isPrevious: true,
    };

    entries.forEach((e) => {
      const cleanDt = String(e.entry_date || "").slice(0, 10);
      if (!cleanDt || cleanDt > MOHD_AMIN_CUTOFF_DATE) return;
      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      if (isGutted) {
        const kg = Number(e.weight_kg) || 0;
        if (isSelf) {
          allTimeSelfCleanedKg = Math.round((allTimeSelfCleanedKg + kg) * 1000) / 1000;
        } else {
          allTimeGuttedKg = Math.round((allTimeGuttedKg + kg) * 1000) / 1000;
          const rate = getIncentiveRateForDate(
          e.entry_date,
          specialRules,
          e.logged_by,
          abdulHamidConfig.gutting_rate_per_kg,
          e.custom_fields?.incentive_worker
        );
          const earnedFloat = kg * rate;
          allTimeEarnedFloat += earnedFloat;

          if (e.entry_date === todayDate) {
            todayGuttedKg = Math.round((todayGuttedKg + kg) * 1000) / 1000;
            todayEarnedFloat += earnedFloat;
          }

          if (e.entry_date && e.entry_date.startsWith(thisMonthKey)) {
            thisMonthGuttedKg = Math.round((thisMonthGuttedKg + kg) * 1000) / 1000;
            thisMonthEarnedFloat += earnedFloat;
          }

          if (e.entry_date && e.entry_date.startsWith(prevMonthKey)) {
            prevMonthGuttedKg = Math.round((prevMonthGuttedKg + kg) * 1000) / 1000;
            prevMonthEarnedFloat += earnedFloat;
          }

          const mKey = (e.entry_date || "").slice(0, 7);
          if (mKey) {
            if (!monthMap[mKey]) {
              monthMap[mKey] = {
                monthKey: mKey,
                monthLabel: formatMonthDisplay(mKey),
                guttedKg: 0,
                earned: 0,
                paid: 0,
                balance: 0,
                payoutCount: 0,
                payouts: [],
                isCurrent: mKey === thisMonthKey,
                isPrevious: mKey === prevMonthKey,
              };
            }
            monthMap[mKey].guttedKg = Math.round((monthMap[mKey].guttedKg + kg) * 1000) / 1000;
            monthMap[mKey].earned += earnedFloat;
          }
        }
      }
    });

    const guttingPayouts = payouts.filter(
      (p) =>
        (!p.category || p.category === "gutting_incentive") &&
        !doesRecordBelongToWorker(
          { worker_id: p.worker_id, recipient_name: p.recipient_name },
          "abdul_hamid",
          abdulHamidConfig.name
        )
    );

    let thisMonthPaid = 0;
    let prevMonthPaid = 0;

    guttingPayouts.forEach((p) => {
      const amt = Number(p.amount) || 0;
      const mKey = (p.payout_date || "").slice(0, 7);
      if (mKey === thisMonthKey) {
        thisMonthPaid += amt;
      }
      if (mKey === prevMonthKey) {
        prevMonthPaid += amt;
      }
      if (mKey) {
        if (!monthMap[mKey]) {
          monthMap[mKey] = {
            monthKey: mKey,
            monthLabel: formatMonthDisplay(mKey),
            guttedKg: 0,
            earned: 0,
            paid: 0,
            balance: 0,
            payoutCount: 0,
            payouts: [],
            isCurrent: mKey === thisMonthKey,
            isPrevious: mKey === prevMonthKey,
          };
        }
        monthMap[mKey].paid += amt;
        monthMap[mKey].payoutCount += 1;
        monthMap[mKey].payouts.push(p);
      }
    });

    // Finalize rounded earned, balance, & advance surplus per month
    const monthWiseIncentives = Object.values(monthMap)
      .map((m) => ({
        ...m,
        earned: Math.round(m.earned),
        balance: Math.max(0, Math.round(m.earned - m.paid)),
        surplus: Math.max(0, Math.round(m.paid - m.earned)),
      }))
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    // 2. Current period gutted trout weight (Worker Gutted only vs Self-Cleaned)
    let periodGuttedKg = 0;
    let periodSelfCleanedKg = 0;
    let periodEarnedFloat = 0;
    filteredEntriesByPeriod.forEach((e) => {
      const cleanDt = String(e.entry_date || "").slice(0, 10);
      if (!cleanDt || cleanDt > MOHD_AMIN_CUTOFF_DATE) return;
      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      if (isGutted) {
        const kg = Number(e.weight_kg) || 0;
        if (isSelf) {
          periodSelfCleanedKg = Math.round((periodSelfCleanedKg + kg) * 1000) / 1000;
        } else {
          periodGuttedKg = Math.round((periodGuttedKg + kg) * 1000) / 1000;
          const rate = getIncentiveRateForDate(
          e.entry_date,
          specialRules,
          e.logged_by,
          abdulHamidConfig.gutting_rate_per_kg,
          e.custom_fields?.incentive_worker
        );
          periodEarnedFloat += kg * rate;
        }
      }
    });

    const allTimeEarned = Math.round(allTimeEarnedFloat);
    const periodEarned = Math.round(periodEarnedFloat);
    const todayEarned = Math.round(todayEarnedFloat);
    const thisMonthEarned = Math.round(thisMonthEarnedFloat);
    const prevMonthEarned = Math.round(prevMonthEarnedFloat);

    // 3. Total paid disbursements from Mohd Amin's gutting ledger (excludes Worker A/B ₹9/km delivery mileage)
    const totalPaid = guttingPayouts.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    // 4. Net balance owed vs advance surplus credit (negative net auto-deducts from future gutted entries)
    const netBalance = Math.round(allTimeEarned - totalPaid);
    const balanceRemaining = Math.max(0, netBalance);
    const surplusCredit = Math.max(0, -netBalance);

    const todayRate = INCENTIVE_RATE_PER_KG;
    const lastPayout = guttingPayouts.length > 0 ? guttingPayouts[0] : null;

    return {
      allTimeGuttedKg,
      allTimeSelfCleanedKg,
      periodGuttedKg,
      periodSelfCleanedKg,
      allTimeEarned,
      periodEarned,
      totalPaid,
      netBalance,
      balanceRemaining,
      surplusCredit,
      todayStr: todayDate,
      todayGuttedKg,
      todayEarned,
      todayRate,
      thisMonthKey,
      thisMonthLabel,
      thisMonthGuttedKg,
      thisMonthEarned,
      thisMonthPaid,
      prevMonthKey,
      prevMonthLabel,
      prevMonthGuttedKg,
      prevMonthEarned,
      prevMonthPaid,
      monthWiseIncentives,
      lastPayout,
      payoutsList: guttingPayouts,
    };
  }, [entries, filteredEntriesByPeriod, payouts, specialRules, getTodayDate, abdulHamidConfig.name]);

  // ─── Active Worker: Abdul Hamid Gutted Trout Incentive Tracker (Jan 1, 2027 Onwards · ₹5/Kg) ───
  const abdulHamidIncentiveStats = useMemo(() => {
    const todayDate = getTodayDate();
    const thisMonthKey = getIstTodayDate().slice(0, 7);
    const thisMonthLabel = formatMonthDisplay(thisMonthKey);
    const prevMonthKey = getPreviousMonthKey(thisMonthKey);
    const prevMonthLabel = formatMonthDisplay(prevMonthKey);
    const startDt = abdulHamidConfig.join_date || ABDUL_HAMID_START_DATE;
    const workerIncRate = abdulHamidConfig.gutting_rate_per_kg ?? ABDUL_HAMID_INCENTIVE_PER_KG;

    let allTimeGuttedKg = 0;
    let allTimeSelfCleanedKg = 0;
    let allTimeEarnedFloat = 0;
    let todayGuttedKg = 0;
    let todayEarnedFloat = 0;
    let thisMonthGuttedKg = 0;
    let thisMonthEarnedFloat = 0;
    let prevMonthGuttedKg = 0;
    let prevMonthEarnedFloat = 0;

    const monthMap: Record<string, {
      monthKey: string;
      monthLabel: string;
      guttedKg: number;
      earned: number;
      paid: number;
      balance: number;
      payoutCount: number;
      payouts: StaffIncentivePayout[];
      isCurrent: boolean;
      isPrevious: boolean;
    }> = {};

    monthMap[thisMonthKey] = {
      monthKey: thisMonthKey,
      monthLabel: thisMonthLabel,
      guttedKg: 0,
      earned: 0,
      paid: 0,
      balance: 0,
      payoutCount: 0,
      payouts: [],
      isCurrent: true,
      isPrevious: false,
    };

    entries.forEach((e) => {
      const cleanDt = String(e.entry_date || "").slice(0, 10);
      const isAbdulDec31 =
        cleanDt === TEAM_AB_CUTOFF_DATE &&
        (e.custom_fields?.incentive_worker === "abdul_hamid" ||
          doesRecordBelongToWorker({ worker_name: e.logged_by }, "abdul_hamid", abdulHamidConfig.name));
      if (!cleanDt || (cleanDt < startDt && !isAbdulDec31)) return;
      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      if (!isGutted) return;
      const kg = Number(e.weight_kg) || 0;
      if (isSelf) {
        allTimeSelfCleanedKg = Math.round((allTimeSelfCleanedKg + kg) * 1000) / 1000;
        return;
      }
      allTimeGuttedKg = Math.round((allTimeGuttedKg + kg) * 1000) / 1000;
      const rate = getIncentiveRateForDate(
        e.entry_date,
        specialRules,
        e.logged_by,
        workerIncRate,
        e.custom_fields?.incentive_worker
      );
      const earnedFloat = kg * rate;
      allTimeEarnedFloat += earnedFloat;

      if (e.entry_date === todayDate) {
        todayGuttedKg = Math.round((todayGuttedKg + kg) * 1000) / 1000;
        todayEarnedFloat += earnedFloat;
      }
      if (e.entry_date && e.entry_date.startsWith(thisMonthKey)) {
        thisMonthGuttedKg = Math.round((thisMonthGuttedKg + kg) * 1000) / 1000;
        thisMonthEarnedFloat += earnedFloat;
      }
      if (e.entry_date && e.entry_date.startsWith(prevMonthKey)) {
        prevMonthGuttedKg = Math.round((prevMonthGuttedKg + kg) * 1000) / 1000;
        prevMonthEarnedFloat += earnedFloat;
      }

      const mKey = cleanDt.slice(0, 7);
      if (!monthMap[mKey]) {
        monthMap[mKey] = {
          monthKey: mKey,
          monthLabel: formatMonthDisplay(mKey),
          guttedKg: 0,
          earned: 0,
          paid: 0,
          balance: 0,
          payoutCount: 0,
          payouts: [],
          isCurrent: mKey === thisMonthKey,
          isPrevious: mKey === prevMonthKey,
        };
      }
      monthMap[mKey].guttedKg = Math.round((monthMap[mKey].guttedKg + kg) * 1000) / 1000;
      monthMap[mKey].earned += earnedFloat;
    });

    const guttingPayouts = payouts.filter(
      (p) =>
        (!p.category || p.category === "gutting_incentive") &&
        doesRecordBelongToWorker(
          { worker_id: p.worker_id, recipient_name: p.recipient_name },
          "abdul_hamid",
          abdulHamidConfig.name
        )
    );

    let thisMonthPaid = 0;
    let prevMonthPaid = 0;
    guttingPayouts.forEach((p) => {
      const amt = Number(p.amount) || 0;
      const mKey = (p.payout_date || "").slice(0, 7);
      if (mKey === thisMonthKey) thisMonthPaid += amt;
      if (mKey === prevMonthKey) prevMonthPaid += amt;
      if (mKey) {
        if (!monthMap[mKey]) {
          monthMap[mKey] = {
            monthKey: mKey,
            monthLabel: formatMonthDisplay(mKey),
            guttedKg: 0,
            earned: 0,
            paid: 0,
            balance: 0,
            payoutCount: 0,
            payouts: [],
            isCurrent: mKey === thisMonthKey,
            isPrevious: mKey === prevMonthKey,
          };
        }
        monthMap[mKey].paid += amt;
        monthMap[mKey].payoutCount += 1;
        monthMap[mKey].payouts.push(p);
      }
    });

    const monthWiseIncentives = Object.values(monthMap)
      .map((m) => ({
        ...m,
        earned: Math.round(m.earned),
        balance: Math.max(0, Math.round(m.earned - m.paid)),
        surplus: Math.max(0, Math.round(m.paid - m.earned)),
      }))
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    let periodGuttedKg = 0;
    let periodSelfCleanedKg = 0;
    let periodEarnedFloat = 0;
    filteredEntriesByPeriod.forEach((e) => {
      const cleanDt = String(e.entry_date || "").slice(0, 10);
      const isAbdulDec31 =
        cleanDt === TEAM_AB_CUTOFF_DATE &&
        (e.custom_fields?.incentive_worker === "abdul_hamid" ||
          doesRecordBelongToWorker({ worker_name: e.logged_by }, "abdul_hamid", abdulHamidConfig.name));
      if (!cleanDt || (cleanDt < startDt && !isAbdulDec31)) return;
      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      if (isGutted) {
        const kg = Number(e.weight_kg) || 0;
        if (isSelf) {
          periodSelfCleanedKg = Math.round((periodSelfCleanedKg + kg) * 1000) / 1000;
        } else {
          periodGuttedKg = Math.round((periodGuttedKg + kg) * 1000) / 1000;
          const rate = getIncentiveRateForDate(
        e.entry_date,
        specialRules,
        e.logged_by,
        workerIncRate,
        e.custom_fields?.incentive_worker
      );
          periodEarnedFloat += kg * rate;
        }
      }
    });

    const allTimeEarned = Math.round(allTimeEarnedFloat);
    const periodEarned = Math.round(periodEarnedFloat);
    const todayEarned = Math.round(todayEarnedFloat);
    const thisMonthEarned = Math.round(thisMonthEarnedFloat);
    const prevMonthEarned = Math.round(prevMonthEarnedFloat);
    const totalPaid = guttingPayouts.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const netBalance = Math.round(allTimeEarned - totalPaid);
    const balanceRemaining = Math.max(0, netBalance);
    const surplusCredit = Math.max(0, -netBalance);
    const lastPayout = guttingPayouts.length > 0 ? guttingPayouts[0] : null;

    return {
      allTimeGuttedKg,
      allTimeSelfCleanedKg,
      periodGuttedKg,
      periodSelfCleanedKg,
      allTimeEarned,
      periodEarned,
      totalPaid,
      netBalance,
      balanceRemaining,
      surplusCredit,
      todayStr: todayDate,
      todayGuttedKg,
      todayEarned,
      todayRate: workerIncRate,
      thisMonthKey,
      thisMonthLabel,
      thisMonthGuttedKg,
      thisMonthEarned,
      thisMonthPaid,
      prevMonthKey,
      prevMonthLabel,
      prevMonthGuttedKg,
      prevMonthEarned,
      prevMonthPaid,
      monthWiseIncentives,
      lastPayout,
      payoutsList: guttingPayouts,
    };
  }, [entries, filteredEntriesByPeriod, payouts, specialRules, getTodayDate, abdulHamidConfig]);

  // ─── Archived Worker Salary Stats (Mohd Amin - Historical Ledger) ───
  const salaryStats = useMemo(() => {
    const activeMonthKey =
      period === "month"
        ? (selectedMonth || getIstTodayDate().slice(0, 7))
        : getIstTodayDate().slice(0, 7);
    const activeMonthLabel = formatMonthDisplay(activeMonthKey);
    const legacyName = salaryConfig.worker_name || "Mohd Amin";

    const legacyDeductions = deductions.filter((d) =>
      doesRecordBelongToWorker(d, "mohd_amin", legacyName)
    );
    const legacyPayments = salaryPayments.filter((p) =>
      doesRecordBelongToWorker(p, "mohd_amin", legacyName)
    );

    // Deductions accounted for this month
    const monthDeductions = legacyDeductions.filter(
      (d) => normalizeMonthKey(d.salary_month, d.date) === activeMonthKey
    );
    const monthDeductionsTotal = monthDeductions.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
    const allTimeDeductions = legacyDeductions.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

    // Payments accounted for the active month (Accrual principle)
    const thisMonthPaid = legacyPayments
      .filter((p) => normalizeMonthKey(p.salary_month, p.payment_date) === activeMonthKey)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const allTimePaid = legacyPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const baseMonthly = salaryConfig.base_monthly_salary || 10500;
    const effectiveBaseMonthly = Math.max(0, baseMonthly - monthDeductionsTotal);
    const monthBalanceDue = Math.max(0, effectiveBaseMonthly - thisMonthPaid);

    return {
      workerName: legacyName,
      baseMonthly,
      effectiveBaseMonthly,
      monthDeductionsTotal,
      allTimeDeductions,
      thisMonthPaid,
      allTimePaid,
      monthBalanceDue,
      currentMonthLabel: activeMonthLabel,
      activeMonthKey,
    };
  }, [salaryPayments, deductions, salaryConfig, period, selectedMonth]);

  // ─── Active Workers Monthly Salary & Off-Days Summary (Worker A & Worker B) ───
  const activeWorkersSummary = useMemo(() => {
    const mKey = salaryStats.activeMonthKey;
    return activeWorkers.map((worker) => {
      const attendance = computeWorkerMonthAttendance(worker, mKey, deductions);
      const workerPayments = salaryPayments.filter((p) =>
        doesRecordBelongToWorker(p, worker.id, worker.name)
      );
      const monthPaid = workerPayments
        .filter((p) => normalizeWorkerMonthKey(p.salary_month, p.payment_date) === mKey)
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      const allTimePaid = workerPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      const monthBalanceDue = Math.max(0, attendance.effectiveSalary - monthPaid);
      return {
        worker,
        attendance,
        monthPaid,
        allTimePaid,
        monthBalanceDue,
        payments: workerPayments,
      };
    });
  }, [activeWorkers, salaryStats.activeMonthKey, deductions, salaryPayments]);

  // ─── Worker Delivery Mileage (₹9/Km) Ledger Stats ───
  const workersDeliveryStats = useMemo(() => {
    return computeWorkersDeliveryMileage(
      activeWorkers,
      entries,
      payouts,
      getTodayDate(),
      salaryStats.activeMonthKey
    );
  }, [activeWorkers, entries, payouts, getTodayDate, salaryStats.activeMonthKey]);

  const totalWorkersSalaryBalanceDue = useMemo(
    () => activeWorkersSummary.reduce((sum, s) => sum + s.monthBalanceDue, 0),
    [activeWorkersSummary]
  );

  const totalWorkersDeliveryBalanceDue = useMemo(
    () => workersDeliveryStats.reduce((sum, s) => sum + s.balanceDue, 0),
    [workersDeliveryStats]
  );

  // ─── Abdul Hamid Monthly Salary & Leave Summary (₹11,000/mo starting Jan 1, 2027) ───
  const abdulHamidSalaryStats = useMemo(() => {
    const mKey = salaryStats.activeMonthKey;
    const attendance = computeWorkerMonthAttendance(abdulHamidConfig, mKey, deductions);
    const workerPayments = salaryPayments.filter((p) =>
      doesRecordBelongToWorker(p, "abdul_hamid", abdulHamidConfig.name)
    );
    const thisMonthPaid = workerPayments
      .filter((p) => normalizeWorkerMonthKey(p.salary_month, p.payment_date) === mKey)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const allTimePaid = workerPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const monthBalanceDue = Math.max(0, attendance.effectiveSalary - thisMonthPaid);
    return {
      worker: abdulHamidConfig,
      workerName: abdulHamidConfig.name,
      attendance,
      baseMonthly: abdulHamidConfig.base_monthly_salary,
      effectiveBaseMonthly: attendance.effectiveSalary,
      monthDeductionsTotal: attendance.deductionAmount,
      thisMonthPaid,
      allTimePaid,
      monthBalanceDue,
      totalOffDays: attendance.totalOffDays,
      freeOffDaysAllowed: attendance.freeOffDaysAllowed,
      isPreJoinMonth: attendance.isPreJoinMonth,
      currentMonthLabel: salaryStats.currentMonthLabel,
      activeMonthKey: mKey,
      payments: workerPayments,
    };
  }, [abdulHamidConfig, salaryStats.activeMonthKey, salaryStats.currentMonthLabel, deductions, salaryPayments]);

  // Real-time calculations for whatever worker & month is actively picked in the Salary Form Modal
  const selectedFormMonthNorm = normalizeMonthKey(salaryFormMonth) || normalizeMonthKey(salaryStats.currentMonthLabel);
  const selectedSalaryWorkerProfile = useMemo(() => {
    if (selectedSalaryWorkerId === "mohd_amin") return null;
    if (selectedSalaryWorkerId === "abdul_hamid") return abdulHamidConfig;
    return activeWorkers.find((w) => w.id === selectedSalaryWorkerId) || abdulHamidConfig;
  }, [selectedSalaryWorkerId, activeWorkers, abdulHamidConfig]);
  const selectedFormWorkerAttendance = useMemo(() => {
    if (!selectedSalaryWorkerProfile) return null;
    return computeWorkerMonthAttendance(selectedSalaryWorkerProfile, selectedFormMonthNorm, deductions);
  }, [selectedSalaryWorkerProfile, selectedFormMonthNorm, deductions]);
  const selectedFormMonthPaid = useMemo(() => {
    const targetId = selectedSalaryWorkerId;
    const targetName = selectedSalaryWorkerProfile?.name || salaryConfig.worker_name || "Mohd Amin";
    return salaryPayments
      .filter(
        (p) =>
          doesRecordBelongToWorker(p, targetId, targetName) &&
          normalizeMonthKey(p.salary_month, p.payment_date) === selectedFormMonthNorm
      )
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  }, [salaryPayments, selectedSalaryWorkerId, selectedSalaryWorkerProfile, salaryConfig.worker_name, selectedFormMonthNorm]);
  const selectedFormMonthDeductions = useMemo(() => {
    if (selectedFormWorkerAttendance) return selectedFormWorkerAttendance.deductionAmount;
    const legacyName = salaryConfig.worker_name || "Mohd Amin";
    return deductions
      .filter(
        (d) =>
          doesRecordBelongToWorker(d, "mohd_amin", legacyName) &&
          normalizeMonthKey(d.salary_month, d.date) === selectedFormMonthNorm
      )
      .reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  }, [selectedFormWorkerAttendance, deductions, salaryConfig.worker_name, selectedFormMonthNorm]);
  const selectedFormEffectiveBase = selectedFormWorkerAttendance
    ? selectedFormWorkerAttendance.effectiveSalary
    : Math.max(0, (salaryConfig.base_monthly_salary || 10500) - selectedFormMonthDeductions);
  const selectedFormMonthDue = Math.max(0, selectedFormEffectiveBase - selectedFormMonthPaid);
  const selectedFormMonthLabel = formatMonthDisplay(salaryFormMonth) || salaryStats.currentMonthLabel;

  // ─── Month-Wise Historical Summary Across All Months ───
  const monthWiseData = useMemo(() => {
    const monthMap: Record<
      string,
      {
        monthKey: string;
        monthLabel: string;
        billsCount: number;
        totalSoldKg: number;
        guttedKg: number;
        nonGuttedKg: number;
        regularGuttedKg: number;
        regularNonGuttedKg: number;
        surplusKg: number;
        revenue: number;
        expectedRevenue: number;
        guttingLaborCost: number;
        expenses: number;
        salaryPaid: number;
        mortalityKg: number;
        mortalityCost: number;
        deliveryRiderPayout: number;
      }
    > = {};

    const allMonthsSet = new Set<string>();
    entries.forEach((e) => {
      if (e.entry_date && e.entry_date.length >= 7) {
        allMonthsSet.add(e.entry_date.slice(0, 7));
      }
    });
    expenses.forEach((ex) => {
      if (ex.expense_date && ex.expense_date.length >= 7) {
        allMonthsSet.add(ex.expense_date.slice(0, 7));
      }
    });
    salaryPayments.forEach((p) => {
      const mk = normalizeMonthKey(p.salary_month, p.payment_date);
      if (mk) allMonthsSet.add(mk);
    });
    allMonthsSet.add(getIstTodayDate().slice(0, 7));
    allMonthsSet.add(getPreviousMonthKey(getIstTodayDate().slice(0, 7)));

    allMonthsSet.forEach((mKey) => {
      monthMap[mKey] = {
        monthKey: mKey,
        monthLabel: formatMonthDisplay(mKey),
        billsCount: 0,
        totalSoldKg: 0,
        guttedKg: 0,
        nonGuttedKg: 0,
        regularGuttedKg: 0,
        regularNonGuttedKg: 0,
        surplusKg: 0,
        revenue: 0,
        expectedRevenue: 0,
        guttingLaborCost: 0,
        expenses: 0,
        salaryPaid: 0,
        mortalityKg: 0,
        mortalityCost: 0,
        deliveryRiderPayout: 0,
      };
    });

    entries.forEach((e) => {
      if (!e.entry_date || e.entry_date.length < 7) return;
      const mKey = e.entry_date.slice(0, 7);
      if (!monthMap[mKey]) return;

      const w = Number(e.weight_kg) || 0;
      const rev = Number(e.amount_paid) || 0;
      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelfCleaned = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      const sInfo = surplusInfoMap.get(e.id) || { regularKg: w, surplusKg: 0, isSurplus: false };

      monthMap[mKey].billsCount += 1;
      monthMap[mKey].totalSoldKg = Math.round((monthMap[mKey].totalSoldKg + w) * 1000) / 1000;
      monthMap[mKey].revenue += rev;
      monthMap[mKey].surplusKg = Math.round((monthMap[mKey].surplusKg + sInfo.surplusKg) * 1000) / 1000;

      const cf = e.custom_fields || {};
      const modeStr = (e.payment_mode || "").toLowerCase().trim();
      const bal = Number(cf.balance_amount || 0);
      const isCredit =
        modeStr.includes("credit") ||
        modeStr.includes("khata") ||
        cf.balance_status === "pending" ||
        bal > 0;
      const skipProcCost = rev <= 0 && isCredit;
      const isDel = Boolean(cf.is_delivery || cf.order_channel === "delivery");
      if (isDel) {
        const payout = Number(cf.delivery_rider_payout) || Number(cf.delivery_cost_total) || 0;
        monthMap[mKey].deliveryRiderPayout += payout;
      }

      if (isGutted) {
        monthMap[mKey].guttedKg = Math.round((monthMap[mKey].guttedKg + w) * 1000) / 1000;
        if (!skipProcCost) {
          monthMap[mKey].regularGuttedKg = Math.round((monthMap[mKey].regularGuttedKg + sInfo.regularKg) * 1000) / 1000;
        }
        if (!isSelfCleaned) {
          const rate = getIncentiveRateForDate(
          e.entry_date,
          specialRules,
          e.logged_by,
          abdulHamidConfig.gutting_rate_per_kg,
          e.custom_fields?.incentive_worker
        );
          monthMap[mKey].guttingLaborCost += w * rate;
        }
      } else {
        monthMap[mKey].nonGuttedKg = Math.round((monthMap[mKey].nonGuttedKg + w) * 1000) / 1000;
        if (!skipProcCost) {
          monthMap[mKey].regularNonGuttedKg = Math.round((monthMap[mKey].regularNonGuttedKg + sInfo.regularKg) * 1000) / 1000;
        }
      }
    });

    expenses.forEach((ex) => {
      if (!ex.expense_date || ex.expense_date.length < 7) return;
      const mKey = ex.expense_date.slice(0, 7);
      if (monthMap[mKey]) {
        monthMap[mKey].expenses += Number(ex.amount) || 0;
      }
    });

    salaryPayments.forEach((p) => {
      const mKey = normalizeMonthKey(p.salary_month, p.payment_date);
      if (mKey && monthMap[mKey]) {
        monthMap[mKey].salaryPaid += Number(p.amount) || 0;
      }
    });

    mortalityEntries.forEach((m) => {
      if (!m.mortality_date || m.mortality_date.length < 7) return;
      const mKey = m.mortality_date.slice(0, 7);
      if (monthMap[mKey]) {
        const mw = Number(m.weight_kg) || 0;
        monthMap[mKey].mortalityKg = Math.round((monthMap[mKey].mortalityKg + mw) * 1000) / 1000;
        monthMap[mKey].mortalityCost += Math.round(mw * procurementAvgCost);
      }
    });

    const currMonthKey = getIstTodayDate().slice(0, 7);
    const prevMonthKey = getPreviousMonthKey(currMonthKey);

    const rows = Object.values(monthMap).map((m) => {
      const guttedCost = Math.round(m.regularGuttedKg * procurementAvgCost);
      const nonGuttedCost = Math.round(m.regularNonGuttedKg * procurementAvgCost);
      const laborCost = Math.round(m.guttingLaborCost);
      const totalFishCost = guttedCost + nonGuttedCost + laborCost;
      const supplierRebate = supplierRebatesMap[m.monthKey] ?? (m.monthKey === "2026-10" ? 10100 : m.monthKey === "2026-09" ? 3020 : 0);
      const operationalGrossProfit = Math.round(m.revenue - totalFishCost);
      const fishGrossProfit = Math.round(operationalGrossProfit + supplierRebate);
      const mortalityCost = m.mortalityCost || 0;
      const finalNetProfit = Math.round(fishGrossProfit - (m.deliveryRiderPayout || 0) - m.expenses - m.salaryPaid - mortalityCost);
      const marginPercent = m.revenue > 0 ? ((finalNetProfit / m.revenue) * 100).toFixed(1) : "0.0";

      return {
        ...m,
        guttingLaborCost: laborCost,
        guttedCost,
        nonGuttedCost,
        totalFishCost,
        operationalGrossProfit,
        supplierRebate,
        fishGrossProfit,
        finalNetProfit,
        marginPercent,
        isCurrentMonth: m.monthKey === currMonthKey,
        isPreviousMonth: m.monthKey === prevMonthKey,
      };
    });

    return rows.sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }, [entries, expenses, salaryPayments, mortalityEntries, procurementAvgCost, supplierRebatesMap, surplusInfoMap, specialRules]);

  // ─── Aquarium Live Stock Calculations ───
  // All stock procured is LIVE FISH. We track what's left in the aquarium.
  // Remaining = total procured (live kg) − total vending sales (all types combined)
  const aquariumStock = useMemo(() => {
    // All-time total sold from vending log (gutted + non-gutted combined — all came from the aquarium)
    let allTimeSoldKg = 0;
    entries.forEach((e) => {
      allTimeSoldKg = Math.round((allTimeSoldKg + (Number(e.weight_kg) || 0)) * 1000) / 1000;
    });

    // Total live fish procured and total procurement cost
    let totalProcuredKg = 0;
    let totalProcuredCost = 0;
    stockEntries.forEach((s) => {
      const w = Number(s.weight_kg) || 0;
      const cost = Number(s.cost_per_kg) || 0;
      totalProcuredKg = Math.round((totalProcuredKg + w) * 1000) / 1000;
      totalProcuredCost += w * cost;
    });

    // Total live fish mortality and scrap loss
    let totalMortalityKg = 0;
    let totalMortalityCount = 0;
    let todayMortalityKg = 0;
    let todayMortalityCount = 0;
    const todayDateStr = getTodayDate();

    mortalityEntries.forEach((m) => {
      const mw = Number(m.weight_kg) || 0;
      const mc = Number(m.fish_count) || 1;
      totalMortalityKg = Math.round((totalMortalityKg + mw) * 1000) / 1000;
      totalMortalityCount += mc;
      if (m.mortality_date === todayDateStr) {
        todayMortalityKg = Math.round((todayMortalityKg + mw) * 1000) / 1000;
        todayMortalityCount += mc;
      }
    });

    // Live fish remaining in aquarium from true chronological timeline
    const netAvailableProcuredKg = Math.max(0, Math.round((totalProcuredKg - totalMortalityKg) * 1000) / 1000);
    const remainingKg = Math.max(0, Math.round(liveRemainingKg * 1000) / 1000);

    // Surplus biomass sold beyond paid procurement batches
    const surplusKg = allTimeSurplusKg;
    const isOutOfStock = remainingKg === 0;

    // Gone from aquarium = all physical fish dispatched/sold
    const soldKg = allTimeSoldKg;

    // Value of remaining stock if ALL sold as Gutted
    const valueIfGutted = Math.round(remainingKg * guttedPrice);

    // Value of remaining stock if ALL sold as Non-Gutted
    const valueIfNonGutted = Math.round(remainingKg * nonGuttedPrice);

    // Avg procurement cost per kg (Standard delivered procurement is Rs 435/Kg: Rs 410 base + Rs 25 transport)
    const avgCostPerKg = totalProcuredKg > 0 ? totalProcuredCost / totalProcuredKg : 435;

    // Financial surplus pure profit: 100% of procurement cost saved that is pure profit
    const surplusPureProfit = Math.round(surplusKg * avgCostPerKg);

    // Financial loss due to mortality
    const totalMortalityCost = Math.round(totalMortalityKg * avgCostPerKg);
    const todayMortalityCost = Math.round(todayMortalityKg * avgCostPerKg);
    const mortalityRatePercent =
      totalProcuredKg > 0 ? ((totalMortalityKg / totalProcuredKg) * 100).toFixed(1) : "0.0";

    // Procurement cost of remaining stock
    const procurementCostRemaining = Math.round(remainingKg * avgCostPerKg);

    // Expected Profit = Revenue if sold − Procurement cost − Active Gutting Incentive (₹0 after Dec 18, 2026)
    const activeGuttingRate = getIncentiveRateForDate(getIstTodayDate(), specialRules);
    const expectedProfitGutted = Math.max(0, Math.round(remainingKg * (guttedPrice - avgCostPerKg - activeGuttingRate)));
    const expectedProfitNonGutted = Math.max(0, Math.round(remainingKg * (nonGuttedPrice - avgCostPerKg)));

    return {
      totalProcuredKg,
      totalProcuredCost: Math.round(totalProcuredCost),
      soldKg,
      remainingKg,
      netAvailableProcuredKg,
      surplusKg,
      isOutOfStock,
      surplusPureProfit,
      allTimeSoldKg,
      totalMortalityKg,
      totalMortalityCount,
      totalMortalityCost,
      todayMortalityKg,
      todayMortalityCount,
      todayMortalityCost,
      mortalityRatePercent,
      mortalityCount: mortalityEntries.length,
      valueIfGutted,
      valueIfNonGutted,
      expectedProfitGutted,
      expectedProfitNonGutted,
      avgCostPerKg: Math.round(avgCostPerKg),
      procurementCostRemaining,
      batchCount: stockEntries.length,
    };
  }, [entries, stockEntries, mortalityEntries, guttedPrice, nonGuttedPrice, liveRemainingKg, allTimeSurplusKg]);

  // ─── Search & Dropdown Filtered Table List ───
  const displayEntries = useMemo(() => {
    const list = filteredEntriesByPeriod.filter((e) => {
      // Type filter
      if (filterType !== "all") {
        const isGut = (e.product_type || "").toLowerCase().includes("gutted") && !(e.product_type || "").toLowerCase().includes("non");
        const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
        if (filterType === "gutted" && (!isGut || isSelf)) return false;
        if (filterType === "self-cleaned" && (!isGut || !isSelf)) return false;
        if (filterType === "non-gutted" && !(e.product_type || "").toLowerCase().includes("non")) return false;
      }

      // Payment filter (supports Cash drawer + Split cash, HDFC, JK Bank, Cashfree, Split, Online, Credit)
      if (filterPayment !== "all") {
        const pb = getEntryPaymentBreakdown(e);
        if (filterPayment === "Credit") {
          if (!pb.isCredit) return false;
        } else if (filterPayment === "Cash") {
          // Cash filter includes pure cash sales AND split transactions where cash portion was collected
          if (pb.cashPart <= 0) return false;
        } else if (filterPayment === "HDFC Bank") {
          if (pb.channel !== "hdfc" || pb.onlinePart <= 0) return false;
        } else if (filterPayment === "JK Bank") {
          if (pb.channel !== "jk" || pb.onlinePart <= 0) return false;
        } else if (filterPayment === "Cashfree") {
          if (pb.channel !== "cashfree" || pb.onlinePart <= 0) return false;
        } else if (filterPayment === "Split") {
          if (!pb.isSplit) return false;
        } else if (filterPayment === "Online Payment") {
          if (pb.onlinePart <= 0) return false;
        }
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const inDate = e.entry_date.includes(q);
        const inTime = e.entry_time.toLowerCase().includes(q);
        const inType = e.product_type.toLowerCase().includes(q);
        const inMode = e.payment_mode.toLowerCase().includes(q);
        const inNotes = (e.notes || "").toLowerCase().includes(q);
        const inLogged = (e.logged_by || "").toLowerCase().includes(q);
        const inCustom = Object.values(e.custom_fields || {}).some((v) =>
          String(v).toLowerCase().includes(q)
        );
        return inDate || inTime || inType || inMode || inNotes || inLogged || inCustom;
      }

      return true;
    });

    return list.sort((a, b) => {
      if (sortField === "time") {
        // Primary: entry_date comparison
        const dateDiff = (b.entry_date || "").localeCompare(a.entry_date || "");
        if (dateDiff !== 0) return sortDirection === "desc" ? dateDiff : -dateDiff;

        // Same date: compare time in minutes
        const timeDiff = parseTimeToMinutes(b.entry_time) - parseTimeToMinutes(a.entry_time);
        if (timeDiff !== 0) return sortDirection === "desc" ? timeDiff : -timeDiff;

        // Tiebreaker: created_at
        const createdDiff = (b.created_at || "").localeCompare(a.created_at || "");
        return sortDirection === "desc" ? createdDiff : -createdDiff;
      } else {
        // Date sort
        const dateDiff = (b.entry_date || "").localeCompare(a.entry_date || "");
        if (dateDiff !== 0) return sortDirection === "desc" ? dateDiff : -dateDiff;

        // Secondary: time comparison
        const timeDiff = parseTimeToMinutes(b.entry_time) - parseTimeToMinutes(a.entry_time);
        return sortDirection === "desc" ? timeDiff : -timeDiff;
      }
    });
  }, [filteredEntriesByPeriod, filterType, filterPayment, searchQuery, sortField, sortDirection]);

  // ─── Filtered Stock Intake Batches by Active Period ───
  const filteredStockEntriesByPeriod = useMemo(() => {
    const todayStr = getTodayDate();
    const yesterdayStr = getIstYesterdayDate();
    const parts = todayStr.split("-").map(Number);
    const currDate =
      parts.length === 3 && parts[0] && parts[1] && parts[2]
        ? new Date(parts[0], parts[1] - 1, parts[2])
        : new Date();

    const sevenDaysAgo = new Date(currDate.getFullYear(), currDate.getMonth(), currDate.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    return (stockEntries || []).filter((s) => {
      if (!s.stock_date) return false;
      const [ey, em, ed] = s.stock_date.split("-").map(Number);
      const eDate = new Date(ey, em - 1, ed);
      if (period === "today") return s.stock_date === todayStr;
      if (period === "yesterday") return s.stock_date === yesterdayStr;
      if (period === "date") return s.stock_date === selectedDate;
      if (period === "week") return eDate >= sevenDaysAgo;
      if (period === "month") {
        const targetMonth = selectedMonth || todayStr.slice(0, 7);
        return s.stock_date.startsWith(targetMonth);
      }
      if (period === "custom") {
        if (customStartDate && s.stock_date < customStartDate) return false;
        if (customEndDate && s.stock_date > customEndDate) return false;
        return true;
      }
      return true;
    });
  }, [stockEntries, period, selectedMonth, customStartDate, customEndDate, selectedDate, getTodayDate]);

  // ─── Matching Stock Batches (Search & Type Filters) ───
  const matchingStockEntries = useMemo(() => {
    if (filterPayment !== "all") return [];
    if (filterType !== "all" && filterType !== "stock-intake") return [];
    return filteredStockEntriesByPeriod.filter((s) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const inDate = (s.stock_date || "").includes(q);
      const inTime = (s.stock_time || "").toLowerCase().includes(q);
      const inSup = (s.supplier_name || "").toLowerCase().includes(q);
      const inNotes = (s.batch_notes || "").toLowerCase().includes(q);
      const inLogged = (s.logged_by || "").toLowerCase().includes(q);
      const inWeight = String(s.weight_kg || "").includes(q);
      const inIntake = "stock".includes(q) || "intake".includes(q) || "procurement".includes(q) || "replenish".includes(q);
      return inDate || inTime || inSup || inNotes || inLogged || inWeight || inIntake;
    });
  }, [filteredStockEntriesByPeriod, filterPayment, filterType, searchQuery]);

  // ─── Unified Chronological Timeline (Sales + Stock Intakes) ───
  type TimelineRowItem =
    | { kind: "sale"; id: string; date: string; time: string; created_at?: string; entry: VendingSalesEntry }
    | { kind: "stock"; id: string; date: string; time: string; created_at?: string; stock: AquariumStockEntry };

  const unifiedTimelineEntries = useMemo(() => {
    const items: TimelineRowItem[] = [];
    if (filterType !== "stock-intake") {
      displayEntries.forEach((e) => {
        items.push({ kind: "sale", id: e.id, date: e.entry_date, time: e.entry_time, created_at: e.created_at, entry: e });
      });
    }
    matchingStockEntries.forEach((s) => {
      items.push({ kind: "stock", id: s.id, date: s.stock_date, time: s.stock_time, created_at: s.created_at, stock: s });
    });

    return items.sort((a, b) => {
      const dateDiff = (b.date || "").localeCompare(a.date || "");
      if (dateDiff !== 0) return sortDirection === "desc" ? dateDiff : -dateDiff;

      const timeDiff = parseTimeToMinutes(b.time) - parseTimeToMinutes(a.time);
      if (timeDiff !== 0) return sortDirection === "desc" ? timeDiff : -timeDiff;

      // Tie-breaker for exact same minute: in chronological time, procurement precedes sales.
      // Therefore when descending (newest first), sales appear above the intake row.
      const order = { sale: 3, stock: 1 };
      const ordDiff = (order[b.kind] || 2) - (order[a.kind] || 2);
      if (ordDiff !== 0) return sortDirection === "desc" ? ordDiff : -ordDiff;

      const createdDiff = (b.created_at || "").localeCompare(a.created_at || "");
      return sortDirection === "desc" ? createdDiff : -createdDiff;
    });
  }, [displayEntries, matchingStockEntries, filterType, sortDirection]);

  // ─── 50-Item Pagination States ───
  const [salesPage, setSalesPage] = useState(1);
  const [stockPage, setStockPage] = useState(1);
  const [mortalityPage, setMortalityPage] = useState(1);

  // Auto-reset sales page to 1 when filters, search or sort change
  useEffect(() => {
    setSalesPage(1);
  }, [unifiedTimelineEntries]);

  const paginatedTimelineEntries = useMemo(() => {
    const start = (salesPage - 1) * 50;
    return unifiedTimelineEntries.slice(start, start + 50);
  }, [unifiedTimelineEntries, salesPage]);

  const paginatedStockEntries = useMemo(() => {
    const start = (stockPage - 1) * 50;
    return stockEntries.slice(start, start + 50);
  }, [stockEntries, stockPage]);

  const paginatedMortalityEntries = useMemo(() => {
    const start = (mortalityPage - 1) * 50;
    return mortalityEntries.slice(start, start + 50);
  }, [mortalityEntries, mortalityPage]);

  // ─── Reset Form ───
  const resetForm = () => {
    const initialDate = isSuperAdmin && period === "yesterday" ? getIstYesterdayDate() : getTodayDate();
    setFormDate(initialDate);
    setFormTime(getCurrentTime());
    setFormType("Gutted");
    setFormSelfCleaned(false);
    setFormWeight("");
    setFormRate(guttedPrice);
    setFormAmount("");
    setFormAmountOverridden(false);
    setFormPayment("HDFC Bank Online");
    setFormSplitCash("");
    setFormSplitOnline("");
    setFormOnlineChannel("HDFC Bank");
    setFormOrderChannel("counter");
    setFormDeliveryPartnerType("rapido");
    setFormDeliveryDistanceKm("");
    setFormDeliveryArea("");
    setFormDeliveryCostTotal("");
    setFormDeliveryCustomerShare("");
    setFormDeliveryRiderPayout("");
    setFormDeliveryRiderNotes("");
    setFormCustomFields({});
    setFormNotes("");
    setFormCustomerName("");
    setFormCustomerPhone("");
    setSelectedCustomer(null);
    setCustomerSearchResults([]);
    setCustomerDropdownOpen(false);
    setFormBalanceAction("final_settlement");
    setEditingEntry(null);
  };

  // ─── Handle Save Entry ───
  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const w = parseFloat(formWeight);
    const amt = parseFloat(formAmount);

    if (isNaN(w) || w <= 0) {
      alert("Please enter a valid weight in Kg.");
      return;
    }
    if (isNaN(amt) || amt < 0) {
      alert("Please enter a valid Amount Paid (₹0 or more).");
      return;
    }

    const defaultStandardRate = formType === "Gutted" ? (guttedPrice || DEFAULT_GUTTED_PRICE) : (nonGuttedPrice || DEFAULT_NON_GUTTED_PRICE);
    const fishStandardExpected = Math.round(w * defaultStandardRate);
    const fishAgreedBill = Math.round(w * formRate);
    const custDelShare = formOrderChannel === "delivery" ? (parseFloat(formDeliveryCustomerShare) || 0) : 0;
    const standardExpected = fishStandardExpected + custDelShare;
    const agreedBill = fishAgreedBill + custDelShare;
    const rateDiscount = Math.max(0, standardExpected - agreedBill);
    const unpaidAmount = Math.max(0, agreedBill - amt);
    const difference = unpaidAmount;

    // Extra amount customer paid beyond standard base rate (e.g. rate > ₹580 or tip/rounding)
    const extraAmount = Math.max(0, amt - standardExpected);
    const extraPerKg = w > 0 && extraAmount > 0 ? Number(((amt - standardExpected) / w).toFixed(1)) : 0;

    if (formBalanceAction === "balance" && difference > 0) {
      if (!formCustomerPhone.trim()) {
        alert("Please enter Customer Phone Number (WhatsApp) so balance reminders & Cashfree Link/QR can be sent.");
        return;
      }
    }

    let finalDiscount = 0;
    let balanceAmount = 0;
    let balanceStatus: "pending" | "waived_final" | "settled" | "none" = "none";
    let balanceRefId = editingEntry?.custom_fields?.balance_ref_id;

    if (formBalanceAction === "balance" && difference > 0) {
      balanceAmount = difference;
      balanceStatus = "pending";
      finalDiscount = 0; // Pure credit on Khata, not a concession discount loss
      if (!balanceRefId) {
        balanceRefId = `VL-${formDate.replace(/\D/g, "")}-${Date.now().toString().slice(-4)}`;
      }
    } else if (formBalanceAction === "final_settlement" && difference > 0) {
      balanceAmount = 0;
      balanceStatus = amt > 0 ? "settled" : "waived_final";
      finalDiscount = rateDiscount + difference; // Full difference conceded as courtesy discount + rate concession
    } else {
      balanceAmount = 0;
      balanceStatus = (editingEntry?.custom_fields?.balance_ref_id || formPayment === "Credit (Khata)") ? "settled" : "none";
      finalDiscount = rateDiscount + Math.max(0, agreedBill - amt);
    }

    const riderCost = formOrderChannel === "delivery" ? (parseFloat(formDeliveryRiderPayout) || (parseFloat(formDeliveryCostTotal) || 0)) : 0;
    const activeEntryIncentiveWorker =
      editingEntry
        ? (editingEntry.custom_fields?.incentive_worker || null)
        : (formDate >= TEAM_AB_CUTOFF_DATE ? "abdul_hamid" : null);
    const submitRateBreakdown = computeEntrySellRateBreakdown({
      weightKg: w,
      ratePerKg: formRate,
      amountPaid: amt,
      isGutted: formType === "Gutted",
      isSelfCleaned: formType === "Gutted" ? formSelfCleaned : true,
      isDelivery: formOrderChannel === "delivery",
      custDelShare,
      riderPayout: riderCost,
      entryDate: formDate,
      loggedBy: formLoggedBy,
      incentiveWorker: activeEntryIncentiveWorker,
      specialRules,
      isCreditSale: balanceStatus === "pending",
      balanceAmount,
    });
    const calculatedEffectiveRate = Math.round(submitRateBreakdown.finalSellRatePerKg * 10) / 10;

    // Payment Mode & Split Payment breakdown
    let resolvedPaymentMode = formPayment;
    let cashPortion = 0;
    let onlinePortion = 0;
    let isSplit = false;

    if (formPayment === "Split (Cash + Online)") {
      isSplit = true;
      cashPortion = parseFloat(formSplitCash) || (amt > 0 ? Math.round(amt / 2) : 0);
      onlinePortion = parseFloat(formSplitOnline) || Math.max(0, amt - cashPortion);
      resolvedPaymentMode = `Split (Cash + ${formOnlineChannel})`;
    } else if (formPayment === "Credit (Khata)" || (balanceStatus === "pending" && amt === 0)) {
      resolvedPaymentMode = "Credit (Khata)";
    } else if (formPayment === "HDFC Bank Online") {
      resolvedPaymentMode = "HDFC Bank Online";
    } else if (formPayment === "JK Bank Online") {
      resolvedPaymentMode = "JK Bank Online";
    } else if (formPayment === "Cashfree Online") {
      resolvedPaymentMode = "Cashfree Online";
    } else if (formPayment === "Cash") {
      resolvedPaymentMode = "Cash";
    }

    const cleanedBaseCustomFields: Record<string, any> = { ...(formCustomFields || {}) };
    delete cleanedBaseCustomFields.is_split;
    delete cleanedBaseCustomFields.cash_portion;
    delete cleanedBaseCustomFields.online_portion;
    delete cleanedBaseCustomFields.online_channel;

    const activeDeliveryWorker =
      formOrderChannel === "delivery" && formDeliveryPartnerType !== "rapido"
        ? activeWorkers.find((wk) => wk.id === formDeliveryPartnerType)
        : undefined;
    const deliveryKmParsed =
      formOrderChannel === "delivery" && formDeliveryPartnerType !== "rapido"
        ? Math.max(0, parseFloat(formDeliveryDistanceKm) || 0)
        : 0;
    const deliveryPerKmRate = activeDeliveryWorker?.per_km_delivery_rate ?? DEFAULT_DELIVERY_PER_KM_RATE;

    const updatedCustomFields: Record<string, any> = {
      ...cleanedBaseCustomFields,
      self_cleaned: formType === "Gutted" ? formSelfCleaned : false,
      incentive_worker:
        formType === "Gutted" && !formSelfCleaned && submitRateBreakdown.workerIncentiveRatePerKg > 0 && formDate >= TEAM_AB_CUTOFF_DATE
          ? "abdul_hamid"
          : editingEntry?.custom_fields?.incentive_worker,
      is_delivery: formOrderChannel === "delivery",
      order_channel: formOrderChannel,
      delivery_partner_type: formOrderChannel === "delivery" ? formDeliveryPartnerType : undefined,
      delivery_rider_worker_id: activeDeliveryWorker ? activeDeliveryWorker.id : undefined,
      delivery_rider_worker_name: activeDeliveryWorker ? activeDeliveryWorker.name : undefined,
      delivery_distance_km: activeDeliveryWorker ? deliveryKmParsed : undefined,
      delivery_per_km_rate: activeDeliveryWorker ? deliveryPerKmRate : undefined,
      delivery_area: formOrderChannel === "delivery" ? formDeliveryArea.trim() || undefined : undefined,
      delivery_cost_total: formOrderChannel === "delivery" ? (parseFloat(formDeliveryCostTotal) || 0) : 0,
      delivery_customer_share: formOrderChannel === "delivery" ? (parseFloat(formDeliveryCustomerShare) || 0) : 0,
      delivery_farm_share: formOrderChannel === "delivery" ? Math.max(0, (parseFloat(formDeliveryCostTotal) || 0) - (parseFloat(formDeliveryCustomerShare) || 0)) : 0,
      delivery_rider_payout: formOrderChannel === "delivery" ? (parseFloat(formDeliveryRiderPayout) || (parseFloat(formDeliveryCostTotal) || 0)) : 0,
      delivery_rider_notes: formOrderChannel === "delivery" ? formDeliveryRiderNotes.trim() || undefined : undefined,
      balance_amount: balanceAmount,
      balance_status: balanceStatus,
      balance_ref_id: balanceRefId || null,
      customer_name: formCustomerName.trim() || undefined,
      customer_phone: formCustomerPhone.trim() || undefined,
      effective_rate: calculatedEffectiveRate,
      standard_expected: standardExpected,
      standard_base_rate: defaultStandardRate,
      extra_amount: extraAmount,
      extra_per_kg: extraPerKg,
      ...(isSplit ? {
        is_split: true,
        cash_portion: cashPortion,
        online_portion: onlinePortion,
        online_channel: formOnlineChannel,
      } : {}),
      ...(formPayment === "HDFC Bank Online" ? { online_channel: "HDFC Bank" } : {}),
      ...(formPayment === "JK Bank Online" ? { online_channel: "JK Bank" } : {}),
      ...(formPayment === "Cashfree Online" ? { online_channel: "Cashfree" } : {}),
    };

    setSaving(true);
    try {
      // Sync customer balance record to backend
      if (balanceStatus === "pending" && balanceAmount > 0 && balanceRefId) {
        try {
          await adminFetch("/api/customer-balance", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              invoiceId: balanceRefId,
              customerName: formCustomerName.trim() || "Counter Customer",
              customerPhone: formCustomerPhone.trim(),
              totalAmount: agreedBill,
              paidAmount: amt,
              balanceAmount: balanceAmount,
              status: "pending",
              paymentMethod: resolvedPaymentMode,
              settlementNote: `Vending Center Sale: ${w} Kg ${formType} Trout @ ₹${formRate}/Kg`,
              itemsSummary: `${w} Kg ${formType} Trout (Vending Center)`,
            }),
          });
        } catch (e) {
          console.warn("Failed to sync customer balance record:", e);
        }
      } else if (balanceRefId && (balanceStatus === "settled" || balanceStatus === "waived_final" || balanceStatus === "none" || formBalanceAction === "final_settlement" || formBalanceAction === "none")) {
        try {
          if (formBalanceAction === "none") {
            await adminFetch(`/api/customer-balance?id=${encodeURIComponent(balanceRefId)}`, {
              method: "DELETE",
            });
          } else if (amt > 0) {
            await adminFetch("/api/customer-balance", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id: balanceRefId,
                action: "RECORD_PAYMENT",
                amountReceived: amt,
                isFinalSettlement: true,
                concessionAmount: difference,
                paymentMethod: resolvedPaymentMode,
                settlementNote: `Final settlement: Received ₹${amt}, conceded ₹${difference} round-off discount`,
              }),
            });
          } else {
            await adminFetch("/api/customer-balance", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id: balanceRefId,
                action: "SETTLE_FINAL_WAIVER",
                settlementNote: "Agreed Final Settlement / Concession Discount in Vending Log",
              }),
            });
          }
        } catch (e) {
          console.warn("Failed to update/remove customer balance record:", e);
        }
      }

      if (editingEntry) {
        if (!canEditEntry(editingEntry)) {
          alert("Notice: Sales staff can only edit today's vending logs. Historical entries from yesterday or earlier can only be modified by Super Admin.");
          return;
        }
        if (!isSuperAdmin && !isAdmin && formDate !== getTodayDate()) {
          alert("Notice: Sales staff cannot change an entry date to a past date. Previous dates can only be modified by Super Admin.");
          return;
        }
        // Edit entry
        const updates = {
          entry_date: formDate,
          entry_time: formTime,
          product_type: formType,
          weight_kg: w,
          rate_per_kg: formRate,
          expected_amount: agreedBill,
          amount_paid: amt,
          discount_amount: finalDiscount,
          payment_mode: resolvedPaymentMode,
          custom_fields: updatedCustomFields,
          notes: formNotes,
          logged_by: formLoggedBy,
        };

        const res = await adminFetch("/api/vending-log", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: editingEntry.id, updates }),
        });

        if (res.ok) {
          setEntries((prev) => {
            const updated = prev.map((item) =>
              item.id === editingEntry.id ? { ...item, ...updates } : item
            );
            try {
              localStorage.setItem("ut_vending_sales_log_cache", JSON.stringify(updated));
            } catch (_) {}
            return updated;
          });
          setNewEntryModalOpen(false);
          resetForm();
          playLogChime();
          fetchKhataSummary();
        } else {
          const errData = await res.json().catch(() => ({}));
          alert(errData.error || "Failed to update entry.");
        }
      } else {
        if (!isSuperAdmin && !isAdmin && formDate !== getTodayDate()) {
          alert("Notice: Sales staff can only log entries for today. Previous dates can only be logged by Super Admin.");
          return;
        }
        // Create new entry
        const payload = {
          entry_date: formDate,
          entry_time: formTime,
          product_type: formType,
          weight_kg: w,
          rate_per_kg: formRate,
          expected_amount: agreedBill,
          amount_paid: amt,
          discount_amount: finalDiscount,
          payment_mode: resolvedPaymentMode,
          custom_fields: updatedCustomFields,
          notes: formNotes,
          logged_by: formLoggedBy,
        };

        const res = await adminFetch("/api/vending-log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (res.ok) {
          const json = await res.json();
          if (json.success && json.entry) {
            setEntries((prev) => {
              const updated = [json.entry, ...prev];
              try {
                localStorage.setItem("ut_vending_sales_log_cache", JSON.stringify(updated));
              } catch (_) {}
              return updated;
            });
            setNewEntryModalOpen(false);
            resetForm();
            playLogChime();
            fetchKhataSummary();

            // ── Sync customer to CRM database (non-blocking) ──────────────
            if (formCustomerName.trim() && formCustomerPhone.trim()) {
              const custPayload = {
                name: formCustomerName.trim(),
                phone: formCustomerPhone.trim(),
                amount: amt,
                date: formDate,
                product_type: formType,
              };
              adminFetch("/api/vending-log/customers", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(custPayload),
              }).catch((e) => console.warn("Customer database sync notice:", e));

              adminFetch("/api/vending-log/customer-sync", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(custPayload),
              }).catch((e) => console.warn("Customer sync notice:", e));
            }
          } else {
            alert(json.error || "Could not save sales log entry.");
          }
        } else {
          const errJson = await res.json().catch(() => ({}));
          alert(errJson.error || "Failed to save sales log entry.");
        }
      }
    } catch (err) {
      console.error("Error saving sales log entry:", err);
      alert("Failed to save entry. Please check connection.");
    } finally {
      setSaving(false);
    }
  };

  // ─── Handle Delete Entry ───
  const handleDeleteEntry = async (id: string) => {
    try {
      const res = await adminFetch(`/api/vending-log?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setEntries((prev) => {
          const updated = prev.filter((e) => e.id !== id);
          try {
            localStorage.setItem("ut_vending_sales_log_cache", JSON.stringify(updated));
          } catch (_) {}
          return updated;
        });
        setDeleteConfirmId(null);
        fetchKhataSummary();
      }
    } catch (err) {
      console.error("Failed to delete entry:", err);
    }
  };

  // ─── Staff Incentive Payout Handlers ───
  const handleRecordPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPayout) return;
    const amount = parseFloat(payoutFormAmount);
    if (!amount || isNaN(amount) || amount <= 0) {
      alert("Please enter a valid payout amount greater than ₹0.");
      return;
    }

    setSavingPayout(true);
    try {
      const targetMileageWorker =
        payoutModalCategory === "delivery_mileage"
          ? activeWorkers.find((w) => w.id === mileagePayoutTarget)
          : null;
      const res = await adminFetch("/api/vending-log/incentive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payout_date: payoutFormDate,
          payout_time: payoutFormTime,
          amount,
          payment_mode: payoutFormMode,
          recipient_name: targetMileageWorker ? targetMileageWorker.name : payoutFormRecipient,
          notes: payoutFormNotes,
          category: payoutModalCategory,
          worker_id:
            payoutModalCategory === "delivery_mileage"
              ? mileagePayoutTarget
              : payoutWorkerTarget,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.payout) {
          setPayouts((prev) => [data.payout, ...prev]);
          setPayoutFormAmount("");
          setPayoutFormNotes("");
        }
      } else {
        const errData = await res.json();
        alert(errData.error || "Failed to record payout.");
      }
    } catch (err) {
      console.error("Error saving payout:", err);
      alert("Failed to record payout. Please try again.");
    } finally {
      setSavingPayout(false);
    }
  };

  const handleDeletePayout = async (id: string) => {
    try {
      const res = await adminFetch(`/api/vending-log/incentive?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setPayouts((prev) => prev.filter((p) => p.id !== id));
        setDeletePayoutConfirmId(null);
      }
    } catch (err) {
      console.error("Failed to delete payout:", err);
    }
  };

  // ─── Aquarium Stock Log Handlers ───
  const handleAddStockEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingStock) return;
    const w = parseFloat(stockFormWeight);
    const cost = parseFloat(stockFormCost);

    if (isNaN(w) || w <= 0) {
      alert("Please enter a valid weight in Kg.");
      return;
    }
    if (isNaN(cost) || cost <= 0) {
      alert("Please enter a valid cost per Kg.");
      return;
    }

    setSavingStock(true);
    try {
      const resolvedStockIdentity = formatStaffDisplayName(localStorage.getItem("ut_admin_email"));
      const loggedBy =
        resolvedStockIdentity === OFFICE_LAPTOP_LABEL
          ? (formLoggedBy || activeWorkers[0]?.name || "Worker A")
          : resolvedStockIdentity;
      const presentStockVal = stockFormPresentStock !== "" && !isNaN(parseFloat(stockFormPresentStock))
        ? parseFloat(stockFormPresentStock)
        : aquariumStock.remainingKg;
      const totalAfterVal = Math.round((presentStockVal + w) * 1000) / 1000;

      const res = await adminFetch("/api/aquarium-stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stock_date: stockFormDate,
          stock_time: stockFormTime,
          supplier_name: stockFormSupplier.trim() || "Khyber Aquaculture",
          product_type: "Live Fish",
          weight_kg: w,
          cost_per_kg: cost,
          stock_before_kg: presentStockVal,
          stock_after_kg: totalAfterVal,
          batch_notes: stockFormNotes.trim() || null,
          logged_by: loggedBy,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.entry) {
          setStockEntries((prev) => {
            const updated = [data.entry, ...prev];
            try {
              localStorage.setItem("ut_aquarium_stock_cache", JSON.stringify(updated));
            } catch (_) {}
            return updated;
          });
          setStockModalOpen(false);
          setStockFormWeight("");
          setStockFormNotes("");
          setStockFormPresentStock("");
          setStockFormDate(getTodayDate());
          setStockFormTime(getCurrentTime());
          setStockTableAvailable(true);
          playLogChime();
        }
      } else {
        const errData = await res.json();
        alert(errData.error || "Failed to save stock entry.");
      }
    } catch (err) {
      console.error("Error saving stock entry:", err);
      alert("Failed to save stock entry. Please check connection.");
    } finally {
      setSavingStock(false);
    }
  };

  const handleDeleteStockEntry = async (id: string) => {
    try {
      const res = await adminFetch(`/api/aquarium-stock?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setStockEntries((prev) => {
          const updated = prev.filter((s) => s.id !== id);
          try {
            localStorage.setItem("ut_aquarium_stock_cache", JSON.stringify(updated));
          } catch (_) {}
          return updated;
        });
        setDeleteStockConfirmId(null);
      }
    } catch (err) {
      console.error("Failed to delete stock entry:", err);
    }
  };

  // ─── Aquarium Mortality Handlers ───
  const handleAddMortalityEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingMortality) return;
    const w = parseFloat(mortalityFormWeight);
    if (!w || isNaN(w) || w <= 0) {
      alert("Please enter a valid mortality weight in Kg.");
      return;
    }
    const count = parseInt(mortalityFormCount, 10) || 1;

    setSavingMortality(true);
    try {
      const resolvedMortIdentity = formatStaffDisplayName(localStorage.getItem("ut_admin_email"));
      const loggedBy =
        resolvedMortIdentity === OFFICE_LAPTOP_LABEL
          ? (mortalityFormLoggedBy || formLoggedBy || activeWorkers[0]?.name || "Worker A")
          : resolvedMortIdentity;
      const res = await adminFetch("/api/aquarium-mortality", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mortality_date: mortalityFormDate,
          mortality_time: mortalityFormTime,
          weight_kg: w,
          fish_count: count,
          reason: mortalityFormReason,
          notes: mortalityFormNotes.trim() || null,
          logged_by: loggedBy,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.entry) {
          setMortalityEntries((prev) => {
            const updated = [data.entry, ...prev];
            try {
              localStorage.setItem("ut_aquarium_mortality_cache", JSON.stringify(updated));
            } catch (_) {}
            return updated;
          });
          setMortalityModalOpen(false);
          setMortalityFormWeight("");
          setMortalityFormCount("1");
          setMortalityFormNotes("");
          setMortalityFormDate(getTodayDate());
          setMortalityFormTime(getCurrentTime());
          playLogChime();
        }
      } else {
        const errData = await res.json();
        alert(errData.error || "Failed to record mortality log.");
      }
    } catch (err) {
      console.error("Error saving mortality entry:", err);
      alert("Failed to save mortality log. Please check connection.");
    } finally {
      setSavingMortality(false);
    }
  };

  const handleDeleteMortalityEntry = async (id: string) => {
    try {
      const res = await adminFetch(`/api/aquarium-mortality?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setMortalityEntries((prev) => {
          const updated = prev.filter((m) => m.id !== id);
          try {
            localStorage.setItem("ut_aquarium_mortality_cache", JSON.stringify(updated));
          } catch (_) {}
          return updated;
        });
        setDeleteMortalityConfirmId(null);
      }
    } catch (err) {
      console.error("Failed to delete mortality entry:", err);
    }
  };

  // ─── EOD Telegram Report Handlers ───
  const handleOpenEodModal = async () => {
    setEodModalOpen(true);
    setEodSuccessNotice(null);
    setEodPreviewHtml("Loading today's report preview...");

    const todayStr = getTodayDate();
    const todayEntries = entries.filter((e) => e.entry_date === todayStr);

    let totalSoldKg = 0;
    let guttedSoldKg = 0;
    let aminGuttedSoldKg = 0;
    let nonGuttedSoldKg = 0;
    let grossRevenue = 0;
    let expectedRevenue = 0;
    let negotiationLoss = 0;
    let creditSalesAmount = 0;
    let creditSalesKg = 0;
    let creditSalesCount = 0;
    let realizedGuttedKg = 0;
    let realizedNonGuttedKg = 0;
    let cashRevenue = 0;
    let cashCount = 0;
    let onlineRevenue = 0;
    let onlineCount = 0;
    let hdfcRevenue = 0;
    let hdfcCount = 0;
    let jkBankRevenue = 0;
    let jkBankCount = 0;
    let cashfreeRevenue = 0;
    let cashfreeCount = 0;
    let splitTotalRevenue = 0;
    let splitCashRevenue = 0;
    let splitOnlineRevenue = 0;
    let splitCount = 0;

    todayEntries.forEach((e) => {
      const w = Number(e.weight_kg) || 0;
      const rev = Number(e.amount_paid) || 0;
      const rate = Number(e.rate_per_kg) || 0;
      const exp =
        e.expected_amount !== undefined && e.expected_amount !== null
          ? Number(e.expected_amount)
          : Math.round(w * rate);
      const bal = Number(e.custom_fields?.balance_amount || 0);
      const modeStr = (e.payment_mode || "").toLowerCase().trim();
      const isPendingBal =
        e.custom_fields?.balance_status === "pending" ||
        bal > 0;
      const isCredit =
        modeStr.includes("credit") ||
        modeStr.includes("khata") ||
        isPendingBal;

      totalSoldKg = Math.round((totalSoldKg + w) * 1000) / 1000;

      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      if (isGutted) {
        guttedSoldKg = Math.round((guttedSoldKg + w) * 1000) / 1000;
        if (!isSelf) {
          aminGuttedSoldKg = Math.round((aminGuttedSoldKg + w) * 1000) / 1000;
        }
      } else {
        nonGuttedSoldKg = Math.round((nonGuttedSoldKg + w) * 1000) / 1000;
      }

      if (isCredit) {
        const creditAmt = bal > 0 ? bal : (rev === 0 ? exp : Math.max(0, exp - rev));
        creditSalesAmount += creditAmt;
        creditSalesKg = Math.round((creditSalesKg + w) * 1000) / 1000;
        creditSalesCount += 1;
      }

      grossRevenue += rev;
      if (rev > 0) {
        expectedRevenue += (isCredit ? rev : exp);
        if (isGutted) {
          realizedGuttedKg = Math.round((realizedGuttedKg + w) * 1000) / 1000;
        } else {
          realizedNonGuttedKg = Math.round((realizedNonGuttedKg + w) * 1000) / 1000;
        }
      }

      if (!isCredit) {
        const loss =
          e.discount_amount !== undefined && e.discount_amount !== null
            ? Number(e.discount_amount)
            : Math.max(0, exp - rev);
        negotiationLoss += loss;
      }

      const pb = getEntryPaymentBreakdown(e);
      if (pb.isSplit && pb.rev > 0) {
        cashRevenue += pb.cashPart;
        onlineRevenue += pb.onlinePart;
        if (pb.cashPart > 0) cashCount += 1;
        if (pb.onlinePart > 0) onlineCount += 1;

        splitTotalRevenue += pb.rev;
        splitCashRevenue += pb.cashPart;
        splitOnlineRevenue += pb.onlinePart;
        splitCount += 1;

        if (pb.onlinePart > 0) {
          if (pb.channel === "jk") {
            jkBankRevenue += pb.onlinePart;
            jkBankCount += 1;
          } else if (pb.channel === "cashfree") {
            cashfreeRevenue += pb.onlinePart;
            cashfreeCount += 1;
          } else {
            hdfcRevenue += pb.onlinePart;
            hdfcCount += 1;
          }
        }
      } else if (pb.cashPart > 0) {
        cashRevenue += pb.cashPart;
        cashCount += 1;
      } else if (pb.onlinePart > 0) {
        onlineRevenue += pb.onlinePart;
        onlineCount += 1;

        if (pb.channel === "jk") {
          jkBankRevenue += pb.onlinePart;
          jkBankCount += 1;
        } else if (pb.channel === "cashfree") {
          cashfreeRevenue += pb.onlinePart;
          cashfreeCount += 1;
        } else {
          hdfcRevenue += pb.onlinePart;
          hdfcCount += 1;
        }
      }
    });

    const guttedCost = Math.round(realizedGuttedKg * procurementAvgCost);
    const nonGuttedCost = Math.round(realizedNonGuttedKg * procurementAvgCost);
    const isAbdulEra = todayStr >= ABDUL_HAMID_START_DATE;
    const aminDailyIncentive = isAbdulEra ? abdulHamidIncentiveStats.todayEarned : incentiveStats.todayEarned;
    const totalCost = guttedCost + nonGuttedCost + aminDailyIncentive;
    const netRealizedProfit = grossRevenue - totalCost;
    const profitMarginPercent =
      grossRevenue > 0 ? ((netRealizedProfit / grossRevenue) * 100).toFixed(1) : "0.0";

    const payload = {
      reportDate: new Date().toLocaleDateString("en-IN", {
        weekday: "long",
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "Asia/Kolkata",
      }),
      totalSoldKg,
      guttedSoldKg,
      nonGuttedSoldKg,
      grossRevenue,
      expectedRevenue,
      netRealizedProfit,
      profitMarginPercent,
      surplusSoldKg: kpis.periodTotalSurplusKg,
      surplusProfitAdded: kpis.surplusProfitBonus,
      onlineRevenue,
      onlineCount,
      cashRevenue,
      cashCount,
      hdfcRevenue,
      hdfcCount,
      jkBankRevenue,
      jkBankCount,
      cashfreeRevenue,
      cashfreeCount,
      splitTotalRevenue,
      splitCashRevenue,
      splitOnlineRevenue,
      splitCount,
      negotiationLoss,
      creditSalesAmount,
      creditSalesKg,
      creditSalesCount,
      allCustomersTotalCredit: khataSummary.totalPendingAmount,
      totalBills: todayEntries.length,
      liveStockRemainingKg: aquariumStock.remainingKg,
      stockWorthGutted: aquariumStock.valueIfGutted,
      stockWorthNonGutted: aquariumStock.valueIfNonGutted,
      todayMortalityKg: aquariumStock.todayMortalityKg,
      todayMortalityCost: aquariumStock.todayMortalityCost,
      todayMortalityCount: aquariumStock.todayMortalityCount,
      aminDailyIncentive: aminDailyIncentive,
      aminIncentivePending: isAbdulEra ? abdulHamidIncentiveStats.balanceRemaining : incentiveStats.balanceRemaining,
      aminSalaryMonthPaid: isAbdulEra ? abdulHamidSalaryStats.thisMonthPaid : salaryStats.thisMonthPaid,
      aminSalaryBalanceDue: isAbdulEra ? abdulHamidSalaryStats.monthBalanceDue : salaryStats.monthBalanceDue,
      aminBaseSalary: isAbdulEra ? abdulHamidSalaryStats.baseMonthly : salaryStats.baseMonthly,
      ...(isAbdulEra
        ? {
            activeCompensationWorker: {
              name: abdulHamidConfig.name,
              dailyIncentive: abdulHamidIncentiveStats.todayEarned,
              incentivePending: abdulHamidIncentiveStats.balanceRemaining,
              baseSalary: abdulHamidSalaryStats.baseMonthly,
              salaryPaid: abdulHamidSalaryStats.thisMonthPaid,
              salaryDue: abdulHamidSalaryStats.monthBalanceDue,
              offDaysUsed: abdulHamidSalaryStats.totalOffDays,
              freeOffDays: abdulHamidSalaryStats.freeOffDaysAllowed,
            },
          }
        : {}),
      workerPayrollLines: isAbdulEra
        ? []
        : activeWorkersSummary.map((ws) => {
        const delStat = workersDeliveryStats.find((ds) => ds.worker.id === ws.worker.id);
        return {
          name: ws.worker.name,
          monthPaid: ws.monthPaid,
          monthDue: ws.monthBalanceDue,
          offDaysUsed: ws.attendance.totalOffDays,
          freeOffDays: ws.attendance.freeOffDaysAllowed,
          deliveryTripsToday: delStat?.todayTrips || 0,
          deliveryKmToday: delStat?.todayKm || 0,
          deliveryEarningsToday: delStat?.todayEarned || 0,
          deliveryBalanceDue: delStat?.balanceDue || 0,
        };
      }),
      customNote: eodCustomNote,
      previewOnly: true,
    };

    try {
      const res = await adminFetch("/api/vending-log/eod-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.previewHtml) {
          setEodPreviewHtml(data.previewHtml);
        }
      }
    } catch (err) {
      console.error("Failed to generate EOD preview:", err);
    }
  };

  const handleSendEodReport = async () => {
    setSendingEodReport(true);
    setEodSuccessNotice(null);

    const todayStr = getTodayDate();
    const todayEntries = entries.filter((e) => e.entry_date === todayStr);

    let totalSoldKg = 0;
    let guttedSoldKg = 0;
    let aminGuttedSoldKg = 0;
    let nonGuttedSoldKg = 0;
    let grossRevenue = 0;
    let expectedRevenue = 0;
    let negotiationLoss = 0;
    let creditSalesAmount = 0;
    let creditSalesKg = 0;
    let creditSalesCount = 0;
    let realizedGuttedKg = 0;
    let realizedNonGuttedKg = 0;
    let cashRevenue = 0;
    let cashCount = 0;
    let onlineRevenue = 0;
    let onlineCount = 0;
    let hdfcRevenue = 0;
    let hdfcCount = 0;
    let jkBankRevenue = 0;
    let jkBankCount = 0;
    let cashfreeRevenue = 0;
    let cashfreeCount = 0;
    let splitTotalRevenue = 0;
    let splitCashRevenue = 0;
    let splitOnlineRevenue = 0;
    let splitCount = 0;

    todayEntries.forEach((e) => {
      const w = Number(e.weight_kg) || 0;
      const rev = Number(e.amount_paid) || 0;
      const rate = Number(e.rate_per_kg) || 0;
      const exp =
        e.expected_amount !== undefined && e.expected_amount !== null
          ? Number(e.expected_amount)
          : Math.round(w * rate);
      const bal = Number(e.custom_fields?.balance_amount || 0);
      const modeStr = (e.payment_mode || "").toLowerCase().trim();
      const isPendingBal =
        e.custom_fields?.balance_status === "pending" ||
        bal > 0;
      const isCredit =
        modeStr.includes("credit") ||
        modeStr.includes("khata") ||
        isPendingBal;

      totalSoldKg = Math.round((totalSoldKg + w) * 1000) / 1000;

      const isGutted =
        (e.product_type || "").toLowerCase().includes("gutted") &&
        !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      if (isGutted) {
        guttedSoldKg = Math.round((guttedSoldKg + w) * 1000) / 1000;
        if (!isSelf) {
          aminGuttedSoldKg = Math.round((aminGuttedSoldKg + w) * 1000) / 1000;
        }
      } else {
        nonGuttedSoldKg = Math.round((nonGuttedSoldKg + w) * 1000) / 1000;
      }

      if (isCredit) {
        const creditAmt = bal > 0 ? bal : (rev === 0 ? exp : Math.max(0, exp - rev));
        creditSalesAmount += creditAmt;
        creditSalesKg = Math.round((creditSalesKg + w) * 1000) / 1000;
        creditSalesCount += 1;
      }

      grossRevenue += rev;
      if (rev > 0) {
        expectedRevenue += (isCredit ? rev : exp);
        if (isGutted) {
          realizedGuttedKg = Math.round((realizedGuttedKg + w) * 1000) / 1000;
        } else {
          realizedNonGuttedKg = Math.round((realizedNonGuttedKg + w) * 1000) / 1000;
        }
      }

      if (!isCredit) {
        const loss =
          e.discount_amount !== undefined && e.discount_amount !== null
            ? Number(e.discount_amount)
            : Math.max(0, exp - rev);
        negotiationLoss += loss;
      }

      const pb = getEntryPaymentBreakdown(e);
      if (pb.isSplit && pb.rev > 0) {
        cashRevenue += pb.cashPart;
        onlineRevenue += pb.onlinePart;
        if (pb.cashPart > 0) cashCount += 1;
        if (pb.onlinePart > 0) onlineCount += 1;

        splitTotalRevenue += pb.rev;
        splitCashRevenue += pb.cashPart;
        splitOnlineRevenue += pb.onlinePart;
        splitCount += 1;

        if (pb.onlinePart > 0) {
          if (pb.channel === "jk") {
            jkBankRevenue += pb.onlinePart;
            jkBankCount += 1;
          } else if (pb.channel === "cashfree") {
            cashfreeRevenue += pb.onlinePart;
            cashfreeCount += 1;
          } else {
            hdfcRevenue += pb.onlinePart;
            hdfcCount += 1;
          }
        }
      } else if (pb.cashPart > 0) {
        cashRevenue += pb.cashPart;
        cashCount += 1;
      } else if (pb.onlinePart > 0) {
        onlineRevenue += pb.onlinePart;
        onlineCount += 1;

        if (pb.channel === "jk") {
          jkBankRevenue += pb.onlinePart;
          jkBankCount += 1;
        } else if (pb.channel === "cashfree") {
          cashfreeRevenue += pb.onlinePart;
          cashfreeCount += 1;
        } else {
          hdfcRevenue += pb.onlinePart;
          hdfcCount += 1;
        }
      }
    });

    const guttedCost = Math.round(realizedGuttedKg * procurementAvgCost);
    const nonGuttedCost = Math.round(realizedNonGuttedKg * procurementAvgCost);
    const isAbdulEra = todayStr >= ABDUL_HAMID_START_DATE;
    const aminDailyIncentive = isAbdulEra ? abdulHamidIncentiveStats.todayEarned : incentiveStats.todayEarned;
    const totalCost = guttedCost + nonGuttedCost + aminDailyIncentive;
    const netRealizedProfit = grossRevenue - totalCost;
    const profitMarginPercent =
      grossRevenue > 0 ? ((netRealizedProfit / grossRevenue) * 100).toFixed(1) : "0.0";

    const payload = {
      reportDate: new Date().toLocaleDateString("en-IN", {
        weekday: "long",
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "Asia/Kolkata",
      }),
      totalSoldKg,
      guttedSoldKg,
      nonGuttedSoldKg,
      grossRevenue,
      expectedRevenue,
      netRealizedProfit,
      profitMarginPercent,
      surplusSoldKg: kpis.periodTotalSurplusKg,
      surplusProfitAdded: kpis.surplusProfitBonus,
      onlineRevenue,
      onlineCount,
      cashRevenue,
      cashCount,
      hdfcRevenue,
      hdfcCount,
      jkBankRevenue,
      jkBankCount,
      cashfreeRevenue,
      cashfreeCount,
      splitTotalRevenue,
      splitCashRevenue,
      splitOnlineRevenue,
      splitCount,
      negotiationLoss,
      creditSalesAmount,
      creditSalesKg,
      creditSalesCount,
      allCustomersTotalCredit: khataSummary.totalPendingAmount,
      totalBills: todayEntries.length,
      liveStockRemainingKg: aquariumStock.remainingKg,
      stockWorthGutted: aquariumStock.valueIfGutted,
      stockWorthNonGutted: aquariumStock.valueIfNonGutted,
      todayMortalityKg: aquariumStock.todayMortalityKg,
      todayMortalityCost: aquariumStock.todayMortalityCost,
      todayMortalityCount: aquariumStock.todayMortalityCount,
      aminDailyIncentive: aminDailyIncentive,
      aminIncentivePending: isAbdulEra ? abdulHamidIncentiveStats.balanceRemaining : incentiveStats.balanceRemaining,
      aminSalaryMonthPaid: isAbdulEra ? abdulHamidSalaryStats.thisMonthPaid : salaryStats.thisMonthPaid,
      aminSalaryBalanceDue: isAbdulEra ? abdulHamidSalaryStats.monthBalanceDue : salaryStats.monthBalanceDue,
      aminBaseSalary: isAbdulEra ? abdulHamidSalaryStats.baseMonthly : salaryStats.baseMonthly,
      ...(isAbdulEra
        ? {
            activeCompensationWorker: {
              name: abdulHamidConfig.name,
              dailyIncentive: abdulHamidIncentiveStats.todayEarned,
              incentivePending: abdulHamidIncentiveStats.balanceRemaining,
              baseSalary: abdulHamidSalaryStats.baseMonthly,
              salaryPaid: abdulHamidSalaryStats.thisMonthPaid,
              salaryDue: abdulHamidSalaryStats.monthBalanceDue,
              offDaysUsed: abdulHamidSalaryStats.totalOffDays,
              freeOffDays: abdulHamidSalaryStats.freeOffDaysAllowed,
            },
          }
        : {}),
      workerPayrollLines: isAbdulEra
        ? []
        : activeWorkersSummary.map((ws) => {
        const delStat = workersDeliveryStats.find((ds) => ds.worker.id === ws.worker.id);
        return {
          name: ws.worker.name,
          monthPaid: ws.monthPaid,
          monthDue: ws.monthBalanceDue,
          offDaysUsed: ws.attendance.totalOffDays,
          freeOffDays: ws.attendance.freeOffDaysAllowed,
          deliveryTripsToday: delStat?.todayTrips || 0,
          deliveryKmToday: delStat?.todayKm || 0,
          deliveryEarningsToday: delStat?.todayEarned || 0,
          deliveryBalanceDue: delStat?.balanceDue || 0,
        };
      }),
      customNote: eodCustomNote,
      previewOnly: false,
    };

    try {
      const res = await adminFetch("/api/vending-log/eod-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setEodSuccessNotice("✓ EOD Report successfully delivered to Telegram!");
        playLogChime();
        setTimeout(() => {
          setEodModalOpen(false);
          setEodSuccessNotice(null);
          setEodCustomNote("");
        }, 2200);
      } else {
        alert(data.error || "Failed to deliver Telegram message. Check bot settings.");
      }
    } catch (err) {
      console.error("Error dispatching EOD report:", err);
      alert("Network error sending EOD report.");
    } finally {
      setSendingEodReport(false);
    }
  };

  // ─── Instant Telegram Backup Handler ───
  const handleTriggerBackupNow = async () => {
    if (triggeringBackup) return;
    setTriggeringBackup(true);
    setBackupSuccessNotice(null);
    try {
      const res = await adminFetch("/api/vending-log/backup?run=1", {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBackupSuccessNotice(`✓ Backup file sent to Telegram (${data.counts?.vending_log || 0} vending records, ${data.counts?.customer_balances || 0} balances)!`);
        playLogChime();
        setTimeout(() => {
          setBackupSuccessNotice(null);
        }, 6000);
      } else {
        alert(data.error || "Failed to deliver Telegram backup document.");
      }
    } catch (err: any) {
      console.error("Error triggering backup:", err);
      alert("Network error sending backup to Telegram.");
    } finally {
      setTriggeringBackup(false);
    }
  };

  // ─── Worker Salary Handlers (Mohd Amin) ───

  const handleAddSalaryPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSalary) return;
    const amount = parseFloat(salaryFormAmount);
    if (!amount || isNaN(amount) || amount <= 0) {
      alert("Please enter a valid salary amount greater than ₹0.");
      return;
    }

    setSavingSalary(true);
    try {
      const targetProfile =
        selectedSalaryWorkerId === "mohd_amin"
          ? null
          : selectedSalaryWorkerId === "abdul_hamid"
          ? abdulHamidConfig
          : activeWorkers.find((w) => w.id === selectedSalaryWorkerId);
      const res = await adminFetch("/api/vending-log/salary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          worker_id: selectedSalaryWorkerId,
          worker_name: targetProfile ? targetProfile.name : (salaryConfig.worker_name || "Mohd Amin"),
          salary_month: salaryFormMonth,
          payment_date: salaryFormDate,
          payment_time: salaryFormTime,
          amount,
          payment_mode: salaryFormMode,
          notes: salaryFormNotes,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.payment) {
          setSalaryPayments((prev) => [data.payment, ...prev]);
          setSalaryFormAmount("");
          setSalaryFormNotes("");
          playLogChime();
        }
      } else {
        const errData = await res.json();
        alert(errData.error || "Failed to record salary payment.");
      }
    } catch (err) {
      console.error("Error saving salary payment:", err);
      alert("Failed to record salary payment. Please try again.");
    } finally {
      setSavingSalary(false);
    }
  };

  const handleDeleteSalaryPayment = async (id: string) => {
    try {
      const res = await adminFetch(`/api/vending-log/salary?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setSalaryPayments((prev) => prev.filter((p) => p.id !== id));
        setDeleteSalaryConfirmId(null);
      }
    } catch (err) {
      console.error("Failed to delete salary payment:", err);
    }
  };

  const handleUpdateBaseSalary = async (e: React.FormEvent) => {
    e.preventDefault();
    const newBase = parseFloat(baseSalaryInput);
    if (isNaN(newBase) || newBase < 0) {
      alert("Please enter a valid base monthly salary.");
      return;
    }

    try {
      const payload =
        selectedSalaryWorkerId === "mohd_amin"
          ? {
              base_monthly_salary: newBase,
              worker_name: salaryConfig.worker_name || "Mohd Amin",
            }
          : selectedSalaryWorkerId === "abdul_hamid"
          ? {
              abdul_hamid: {
                ...abdulHamidConfig,
                base_monthly_salary: newBase,
              },
            }
          : {
              workers: activeWorkers.map((w) =>
                w.id === selectedSalaryWorkerId ? { ...w, base_monthly_salary: newBase } : w
              ),
            };
      const res = await adminFetch("/api/vending-log/salary", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.config) {
          setSalaryConfig(normalizeWorkerSalaryConfig(data.config));
          setEditingBaseSalary(false);
        }
      }
    } catch (err) {
      console.error("Error updating base salary:", err);
    }
  };

  const handleSaveWorkerNamesAndRates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingWorkerNames) return;
    setSavingWorkerNames(true);
    try {
      const updatedWorkers = activeWorkers.map((w) => {
        const d = w.id === "worker_a" ? workerNamesDraft.worker_a : workerNamesDraft.worker_b;
        const baseSal = Number(d.base_monthly_salary);
        const perKm = Number(d.per_km_delivery_rate);
        const freeOff = Number(d.free_off_days_per_month);
        return {
          ...w,
          name: d.name.trim() || w.name,
          base_monthly_salary: !isNaN(baseSal) && baseSal >= 0 ? baseSal : w.base_monthly_salary,
          per_km_delivery_rate: !isNaN(perKm) && perKm >= 0 ? perKm : w.per_km_delivery_rate,
          free_off_days_per_month: !isNaN(freeOff) && freeOff >= 0 ? freeOff : w.free_off_days_per_month,
          join_date: /^\d{4}-\d{2}-\d{2}$/.test(d.join_date) ? d.join_date : w.join_date,
        };
      });

      const res = await adminFetch("/api/vending-log/salary", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workers: updatedWorkers }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.config) {
          setSalaryConfig(normalizeWorkerSalaryConfig(data.config));
          setWorkerNamesOpen(false);
          playLogChime();
        }
      } else {
        const err = await res.json();
        alert(err.error || "Failed to save worker settings.");
      }
    } catch (err) {
      console.error("Error saving worker settings:", err);
      alert("Network error saving worker settings.");
    } finally {
      setSavingWorkerNames(false);
    }
  };

  // ─── Custom Column Handlers ───
  const handleAddColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;

    const colId = newColName.trim().toLowerCase().replace(/[^a-z0-9]/g, "_");
    if (customColumns.some((c) => c.id === colId)) {
      alert("A column with a similar name already exists.");
      return;
    }

    const options =
      newColType === "select"
        ? newColOptions
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

    const newCol: CustomColumnDef = {
      id: colId,
      name: newColName.trim(),
      type: newColType,
      options,
      visible: true,
    };

    const updatedCols = [...customColumns, newCol];
    setCustomColumns(updatedCols);
    setNewColName("");
    setNewColOptions("");

    await adminFetch("/api/vending-log", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customColumns: updatedCols }),
    });
  };

  const handleToggleColVisibility = async (colId: string) => {
    const updated = customColumns.map((c) => (c.id === colId ? { ...c, visible: !c.visible } : c));
    setCustomColumns(updated);
    await adminFetch("/api/vending-log", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customColumns: updated }),
    });
  };

  const handleDeleteColumn = async (colId: string) => {
    if (!confirm("Are you sure you want to remove this column? Past values won't be deleted.")) return;
    const updated = customColumns.filter((c) => c.id !== colId);
    setCustomColumns(updated);
    await adminFetch("/api/vending-log", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customColumns: updated }),
    });
  };

  // ─── Export to CSV ───
  const handleExportCSV = () => {
    if (displayEntries.length === 0) {
      alert("No entries to export in the current view.");
      return;
    }

    const activeCustomCols = customColumns.filter((c) => c.visible);

    // Headers
    const headers = [
      "Date",
      "Time",
      "Product Type",
      "Weight (Kg)",
      "Rate (Rs/Kg)",
      "Expected Amount (Rs)",
      "Amount Taken (Rs)",
      "Effective Rate (Rs/Kg)",
      "Negotiation Loss (Rs)",
      "Payment Mode",
      ...activeCustomCols.map((c) => c.name),
      "Notes",
      "Logged By",
    ];

    const rows = displayEntries.map((e) => {
      const exp =
        e.expected_amount !== undefined && e.expected_amount !== null
          ? Number(e.expected_amount)
          : Math.round(Number(e.weight_kg) * Number(e.rate_per_kg));
      const taken = Number(e.amount_paid) || 0;
      const w = Number(e.weight_kg) || 0;
      const isDel = Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery");
      const custDel = isDel ? (Number(e.custom_fields?.delivery_customer_share) || 0) : 0;
      const riderPaid = isDel ? (Number(e.custom_fields?.delivery_rider_payout) || Number(e.custom_fields?.delivery_cost_total) || 0) : 0;
      const isGut = (e.product_type || "").toLowerCase().includes("gutted") && !(e.product_type || "").toLowerCase().includes("non");
      const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
      const isCredit =
        (e.custom_fields?.balance_status === "pending" && Number(e.custom_fields?.balance_amount) > 0) ||
        (e.payment_mode || "").toLowerCase().includes("credit") ||
        (e.payment_mode || "").toLowerCase().includes("khata") ||
        (taken === 0 && e.custom_fields?.balance_status !== "waived_final");
      const csvBreakdown = computeEntrySellRateBreakdown({
        weightKg: w,
        ratePerKg: Number(e.rate_per_kg) || 0,
        amountPaid: taken,
        isGutted: isGut,
        isSelfCleaned: isSelf,
        isDelivery: isDel,
        custDelShare: custDel,
        riderPayout: riderPaid,
        entryDate: e.entry_date,
        loggedBy: e.logged_by,
        specialRules,
        isCreditSale: isCredit,
        balanceAmount: Number(e.custom_fields?.balance_amount) || 0,
      });
      const effRate = Math.round(csvBreakdown.finalSellRatePerKg * 10) / 10;
      const loss =
        e.discount_amount !== undefined && e.discount_amount !== null
          ? Number(e.discount_amount)
          : Math.max(0, exp - taken);

      return [
        `"${e.entry_date}"`,
        `"${e.entry_time}"`,
        `"${e.product_type}"`,
        formatKg(e.weight_kg),
        e.rate_per_kg,
        exp,
        taken,
        effRate,
        loss,
        `"${e.payment_mode}"`,
        ...activeCustomCols.map((c) => `"${e.custom_fields?.[c.id] ?? ""}"`),
        `"${(e.notes || "").replace(/"/g, '""')}"`,
        `"${formatStaffDisplayName(e.logged_by)}"`,
      ];
    });

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Urban_Trout_Vending_Sales_${period}_${getTodayDate()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // ─── Export Month-Wise Summary to CSV ───
  const handleExportMonthWiseCSV = () => {
    if (monthWiseData.length === 0) {
      alert("No month data available.");
      return;
    }
    const headers = [
      "Month",
      "Bills Count",
      "Total Sold (Kg)",
      "Gutted Sold (Kg)",
      "Non-Gutted Sold (Kg)",
      "Sales Revenue (Rs)",
      "Supplier Volume Rebate (Rs)",
      "Fish Procurement Cost (Rs)",
      "Gutting Labor Incentive (Rs)",
      "Fish Gross Profit (Rs)",
      "Vending Expenses (Rs)",
      "Worker Wages (Rs)",
      "Mortality Loss (Rs)",
      "Final Net Operating Profit (Rs)",
      "Net Margin (%)",
    ];
    const rows = monthWiseData.map((m) => [
      `"${m.monthLabel}"`,
      m.billsCount,
      m.totalSoldKg,
      m.guttedKg,
      m.nonGuttedKg,
      m.revenue,
      (m as any).supplierRebate || 0,
      m.guttedCost + m.nonGuttedCost,
      m.guttingLaborCost,
      m.fishGrossProfit,
      m.expenses,
      m.salaryPaid,
      (m as any).mortalityCost || 0,
      m.finalNetProfit,
      `"${m.marginPercent}%"`,
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Urban_Trout_Month_Wise_Summary_${getTodayDate()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // ─── Export Multi-Sheet Excel (.xlsx) ───
  // Contains: Sales Dispatches, Aquarium Stock Log, Mohd Amin Incentives, Mohd Amin Salary, Summary KPIs
  const handleExportExcel = () => {
    try {
      // 1. Executive Summary Sheet
      const activePeriodLabel =
        period === "month"
          ? `MONTH (${formatMonthDisplay(selectedMonth)})`
          : period === "yesterday"
          ? `YESTERDAY (${formatIstDateDisplay(getIstYesterdayDate())})`
          : period === "today"
          ? `TODAY (${formatIstDateDisplay(getTodayDate())})`
          : period.toUpperCase();

      const summaryRows = [
        { "Vending Center Metric": "Report Generated Date", "Value / Amount": getTodayDate() },
        { "Vending Center Metric": "Active Filter Period", "Value / Amount": activePeriodLabel },
        { "Vending Center Metric": "Total Vending Revenue (Rs)", "Value / Amount": kpis.totalRevenue },
        { "Vending Center Metric": "Realized Net Profit on Sold Fish (Rs)", "Value / Amount": kpis.totalSoldProfit },
        { "Vending Center Metric": "Vending Center Operational Expenses (Rs)", "Value / Amount": periodExpensesTotal },
        { "Vending Center Metric": "Worker Salaries Accounted (All Staff) (Rs)", "Value / Amount": periodSalaryTotal },
        { "Vending Center Metric": "Period Aquarium Mortality Loss (Rs)", "Value / Amount": periodMortalityCost },
        { "Vending Center Metric": "Period Aquarium Mortality Biomass (Kg)", "Value / Amount": periodMortalityKg },
        { "Vending Center Metric": "Period Aquarium Mortality Fish Count", "Value / Amount": periodMortalityCount },
        { "Vending Center Metric": "Final Net Operating Profit After Expenses, Wages & Mortality (Rs)", "Value / Amount": finalProfit },
        { "Vending Center Metric": "Final Net Operating Profit Margin (%)", "Value / Amount": `${finalProfitMargin}%` },
        { "Vending Center Metric": "Gutted Trout Sold Net Profit (Rs)", "Value / Amount": kpis.guttedProfit },
        { "Vending Center Metric": "Mohd Amin Historical Gutting Labor Incentive (Till Dec 18, Rs)", "Value / Amount": kpis.periodWorkerLaborCost },
        { "Vending Center Metric": "Non-Gutted Trout Sold Profit (Rs)", "Value / Amount": kpis.nonGuttedProfit },
        { "Vending Center Metric": "Net Profit Margin on Sold Fish (%)", "Value / Amount": `${kpis.profitMarginPercent}%` },
        { "Vending Center Metric": "Avg Procurement Cost per Kg (Rs)", "Value / Amount": procurementAvgCost },
        { "Vending Center Metric": "Surplus Stock Sold in Period (Kg)", "Value / Amount": Number(kpis.periodTotalSurplusKg.toFixed(3)) },
        { "Vending Center Metric": "Surplus Stock Whole Profit Bonus in Period (Rs)", "Value / Amount": kpis.surplusProfitBonus },
        { "Vending Center Metric": "All-Time Procurement Surplus Sold (Kg)", "Value / Amount": Number(allTimeSurplusKg.toFixed(3)) },
        { "Vending Center Metric": "Total Weight Sold (Kg)", "Value / Amount": Number(kpis.totalKg.toFixed(3)) },
        { "Vending Center Metric": "Gutted Trout Sold (Kg)", "Value / Amount": Number(kpis.guttedKg.toFixed(3)) },
        { "Vending Center Metric": "Non-Gutted Trout Sold (Kg)", "Value / Amount": Number(kpis.nonGuttedKg.toFixed(3)) },
        { "Vending Center Metric": "Online Payments (Rs)", "Value / Amount": kpis.onlineRevenue },
        { "Vending Center Metric": "Cash Drawer Payments (Rs)", "Value / Amount": kpis.cashRevenue },
        { "Vending Center Metric": "Period Credit / Khata Dispatched (Rs)", "Value / Amount": kpis.periodCreditTotal },
        { "Vending Center Metric": "Period Credit Weight (Kg)", "Value / Amount": kpis.periodCreditKg },
        { "Vending Center Metric": "All Customers Total Khata Due (Rs)", "Value / Amount": khataSummary.totalPendingAmount },
        { "Vending Center Metric": "Customer Extra / Tips Collected (Rs)", "Value / Amount": kpis.totalExtraCollected },
        { "Vending Center Metric": "Negotiation Discount Loss (Rs)", "Value / Amount": kpis.totalLoss },
        { "Vending Center Metric": "Total Live Fish Stock Procured (Kg)", "Value / Amount": Number(aquariumStock.totalProcuredKg.toFixed(3)) },
        { "Vending Center Metric": "Live Fish Dispatched / Sold (Kg)", "Value / Amount": Number(aquariumStock.soldKg.toFixed(3)) },
        { "Vending Center Metric": "Current Live Stock in Aquarium (Kg)", "Value / Amount": Number(aquariumStock.remainingKg.toFixed(3)) },
        { "Vending Center Metric": "Aquarium Live Stock Status", "Value / Amount": aquariumStock.isOutOfStock ? "OUT OF STOCK (0.000 Kg)" : `${formatKg(aquariumStock.remainingKg)} Kg Live` },
        { "Vending Center Metric": "Total Aquarium Mortality (Kg)", "Value / Amount": Number(aquariumStock.totalMortalityKg.toFixed(3)) },
        { "Vending Center Metric": "Total Mortality Fish Count", "Value / Amount": aquariumStock.totalMortalityCount },
        { "Vending Center Metric": "Total Mortality Financial Loss (Rs)", "Value / Amount": aquariumStock.totalMortalityCost },
        { "Vending Center Metric": "Aquarium Mortality Rate (%)", "Value / Amount": `${aquariumStock.mortalityRatePercent}%` },
        { "Vending Center Metric": "Aquarium Stock Worth - If Gutted (Rs)", "Value / Amount": aquariumStock.valueIfGutted },
        { "Vending Center Metric": "Aquarium Stock Worth - If Non-Gutted (Rs)", "Value / Amount": aquariumStock.valueIfNonGutted },
        { "Vending Center Metric": "Expected Profit from Live Stock - Gutted (Rs)", "Value / Amount": aquariumStock.expectedProfitGutted },
        { "Vending Center Metric": "Expected Profit from Live Stock - Non-Gutted (Rs)", "Value / Amount": aquariumStock.expectedProfitNonGutted },
        { "Vending Center Metric": "Mohd Amin - All-Time Worker Gutted (Kg)", "Value / Amount": incentiveStats.allTimeGuttedKg },
        { "Vending Center Metric": "Owner - All-Time Self-Cleaned Gutted (Kg)", "Value / Amount": incentiveStats.allTimeSelfCleanedKg },
        { "Vending Center Metric": "Mohd Amin - All-Time Incentives Earned (Rs)", "Value / Amount": incentiveStats.allTimeEarned },
        { "Vending Center Metric": "Mohd Amin - Incentives Paid Out (Rs)", "Value / Amount": incentiveStats.totalPaid },
        { "Vending Center Metric": "Mohd Amin - Incentives Balance Due (Rs)", "Value / Amount": incentiveStats.balanceRemaining },
        { "Vending Center Metric": "Mohd Amin (Archive) - Base Monthly Salary (Rs)", "Value / Amount": salaryStats.baseMonthly },
        { "Vending Center Metric": "Mohd Amin (Archive) - Salary Paid This Month (Rs)", "Value / Amount": salaryStats.thisMonthPaid },
        { "Vending Center Metric": "Mohd Amin (Archive) - All-Time Salary Paid (Rs)", "Value / Amount": salaryStats.allTimePaid },
        ...activeWorkersSummary.map((ws) => ({
          "Vending Center Metric": `${ws.worker.name} - Salary Paid (${salaryStats.currentMonthLabel}) / Effective (Rs)`,
          "Value / Amount": `${ws.monthPaid} / ${ws.attendance.effectiveSalary} (Due: ${ws.monthBalanceDue})`,
        })),
        ...workersDeliveryStats.map((ds) => ({
          "Vending Center Metric": `${ds.worker.name} - Delivery Mileage Earned / Paid / Due (Rs)`,
          "Value / Amount": `${ds.allTimeEarned} / ${ds.allTimePaid} / ${ds.balanceDue} (${ds.allTimeKm.toFixed(1)} km)`,
        })),
      ];

      // 2. Sales Dispatches Sheet
      const activeCustomCols = customColumns.filter((c) => c.visible);
      const salesRows = entries.map((e, idx) => {
        const sInfo = surplusInfoMap.get(e.id);
        const exp =
          e.expected_amount !== undefined && e.expected_amount !== null
            ? Number(e.expected_amount)
            : Math.round(Number(e.weight_kg) * Number(e.rate_per_kg));
        const taken = Number(e.amount_paid) || 0;
        const loss =
          e.discount_amount !== undefined && e.discount_amount !== null
            ? Number(e.discount_amount)
            : Math.max(0, exp - taken);

        const isGut = (e.product_type || "").toLowerCase().includes("gutted") && !(e.product_type || "").toLowerCase().includes("non");
        const isSelf = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
        const entryIncentiveRate = getIncentiveRateForDate(e.entry_date, specialRules, e.logged_by);
        const workerIncentiveRs = isGut && !isSelf ? Math.round(Number(e.weight_kg) * entryIncentiveRate) : 0;
        const cleaningType = isGut
          ? isSelf
            ? "Self Cleaned (Owner)"
            : entryIncentiveRate > 0
            ? "Worker Cleaned (Mohd Amin Inc)"
            : "Shop Cleaned (Regular)"
          : "Whole Fish (Non Gutted)";

        const isSurplusSale = Boolean(sInfo?.isSurplus);
        const surplusKg = sInfo?.surplusKg || 0;
        const regularKg = sInfo ? sInfo.regularKg : Number(e.weight_kg);
        const procCostDeducted = Math.round(regularKg * procurementAvgCost);
        const isDel = Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery");
        const custDel = isDel ? (Number(e.custom_fields?.delivery_customer_share) || 0) : 0;
        const riderPaid = isDel ? (Number(e.custom_fields?.delivery_rider_payout) || Number(e.custom_fields?.delivery_cost_total) || 0) : 0;
        const isCredit =
          (e.custom_fields?.balance_status === "pending" && Number(e.custom_fields?.balance_amount) > 0) ||
          (e.payment_mode || "").toLowerCase().includes("credit") ||
          (e.payment_mode || "").toLowerCase().includes("khata") ||
          (taken === 0 && e.custom_fields?.balance_status !== "waived_final");
        const excelBreakdown = computeEntrySellRateBreakdown({
          weightKg: Number(e.weight_kg) || 0,
          ratePerKg: Number(e.rate_per_kg) || 0,
          amountPaid: taken,
          isGutted: isGut,
          isSelfCleaned: isSelf,
          isDelivery: isDel,
          custDelShare: custDel,
          riderPayout: riderPaid,
          entryDate: e.entry_date,
          loggedBy: e.logged_by,
          specialRules,
          isCreditSale: isCredit,
          balanceAmount: Number(e.custom_fields?.balance_amount) || 0,
        });
        const netProfitRs = Math.round(taken - riderPaid - workerIncentiveRs - procCostDeducted);

        const row: Record<string, any> = {
          "#": idx + 1,
          "Date": e.entry_date,
          "Time": e.entry_time,
          "Product Type": e.product_type,
          "Cleaning / Gutting": cleaningType,
          "Worker Incentive (Rs)": workerIncentiveRs,
          "Weight (Kg)": Number(Number(e.weight_kg).toFixed(3)),
          "Surplus Stock?": isSurplusSale ? (sInfo?.isPureSurplus ? "Yes (100% Whole Profit)" : `Partial (${formatKg(surplusKg)} Kg Surplus)`) : "Regular Stock",
          "Surplus Weight (Kg)": Number(surplusKg.toFixed(3)),
          "Rate (Rs/Kg)": Number(e.rate_per_kg),
          "Expected Amount (Rs)": exp,
          "Amount Received (Rs)": taken,
          "Procurement Cost Deducted (Rs)": procCostDeducted,
          "Net Profit on Sale (Rs)": netProfitRs,
          "Effective Rate (Rs/Kg)": Number(excelBreakdown.finalSellRatePerKg.toFixed(1)),
          "Negotiation Loss (Rs)": loss,
          "Extra / Tip (Rs)": Number(e.custom_fields?.extra_amount) || 0,
          "Payment Mode": e.payment_mode,
          "Split Cash Portion (Rs)": e.custom_fields?.cash_portion ?? "",
          "Split Online Portion (Rs)": e.custom_fields?.online_portion ?? "",
          "Online Channel": e.custom_fields?.online_channel ?? "",
          "Notes": e.notes || "",
          "Logged By": formatStaffDisplayName(e.logged_by),
        };

        activeCustomCols.forEach((col) => {
          row[col.name] = e.custom_fields?.[col.id] ?? "";
        });

        return row;
      });

      // 3. Aquarium Stock Log Sheet
      const stockRows = stockEntries.map((s, idx) => {
        const totalCost = Number(s.total_cost) || Number(s.weight_kg) * Number(s.cost_per_kg);
        return {
          "#": idx + 1,
          "Procurement Date": s.stock_date,
          "Time": s.stock_time,
          "Supplier Name": s.supplier_name,
          "Stock Type": s.product_type,
          "Weight (Kg)": Number(Number(s.weight_kg).toFixed(3)),
          "Cost / Kg (Rs)": Number(s.cost_per_kg),
          "Total Cost (Rs)": Math.round(totalCost),
          "Batch Notes": s.batch_notes || "",
          "Logged By": s.logged_by || "Admin",
        };
      });

      // 4A. Mohd Amin Historical Gutting Incentives Sheet
      const incentiveRows = payouts
        .filter((p) => !p.category || p.category === "gutting_incentive")
        .map((p, idx) => ({
          "#": idx + 1,
          "Payout Date": p.payout_date,
          "Time": p.payout_time || "",
          "Worker Name": p.recipient_name || "Mohd Amin",
          "Incentive Amount (Rs)": Number(p.amount),
          "Payment Mode": p.payment_mode,
          "Notes": p.notes || "",
          "Created At": p.created_at,
        }));

      // 4B. Active Workers Delivery Mileage (₹9/Km) Sheet
      const deliveryMileageRows = payouts
        .filter((p) => p.category === "delivery_mileage")
        .map((p, idx) => ({
          "#": idx + 1,
          "Payout Date": p.payout_date,
          "Time": p.payout_time || "",
          "Worker Name": p.recipient_name || p.worker_id || "Worker",
          "Mileage Payout (Rs)": Number(p.amount),
          "Payment Mode": p.payment_mode,
          "Notes": p.notes || "",
          "Created At": p.created_at,
        }));

      // 5. All Worker Salary Payments Sheet (Worker A, Worker B & Archived Mohd Amin)
      const salaryRows = salaryPayments.map((p, idx) => ({
        "#": idx + 1,
        "Payment Date": p.payment_date,
        "Time": p.payment_time || "",
        "Worker Name": p.worker_name || "Mohd Amin",
        "Salary Month": p.salary_month,
        "Salary Amount (Rs)": Number(p.amount),
        "Payment Mode": p.payment_mode,
        "Notes": p.notes || "",
        "Created At": p.created_at,
      }));

      // Build Multi-Sheet Workbook
      const wb = XLSX.utils.book_new();

      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      XLSX.utils.book_append_sheet(wb, wsSummary, "Overview Summary");

      const wsSales = XLSX.utils.json_to_sheet(salesRows.length > 0 ? salesRows : [{ "Status": "No sales records logged yet" }]);
      XLSX.utils.book_append_sheet(wb, wsSales, "Sales Dispatches");

      const wsStock = XLSX.utils.json_to_sheet(stockRows.length > 0 ? stockRows : [{ "Status": "No stock procurement logged yet" }]);
      XLSX.utils.book_append_sheet(wb, wsStock, "Aquarium Stock Log");

      const wsMileage = XLSX.utils.json_to_sheet(deliveryMileageRows.length > 0 ? deliveryMileageRows : [{ "Status": "No worker delivery mileage payouts logged yet" }]);
      XLSX.utils.book_append_sheet(wb, wsMileage, "Delivery Mileage Payouts");

      const wsIncentives = XLSX.utils.json_to_sheet(incentiveRows.length > 0 ? incentiveRows : [{ "Status": "No Mohd Amin archive incentives logged" }]);
      XLSX.utils.book_append_sheet(wb, wsIncentives, "Mohd Amin (Archive Inc)");

      const wsSalary = XLSX.utils.json_to_sheet(salaryRows.length > 0 ? salaryRows : [{ "Status": "No salary payments logged yet" }]);
      XLSX.utils.book_append_sheet(wb, wsSalary, "Worker Salary Payments");

      // 6. Aquarium Mortality & Scrap Sheet
      const mortalityRows = mortalityEntries.map((m, idx) => ({
        "#": idx + 1,
        "Date": m.mortality_date,
        "Time": m.mortality_time,
        "Weight (Kg)": Number(Number(m.weight_kg).toFixed(3)),
        "Fish Count": m.fish_count || 1,
        "Reason / Cause": m.reason,
        "Financial Loss (Rs)": Math.round(Number(m.weight_kg) * procurementAvgCost),
        "Logged By": m.logged_by || "Admin",
        "Notes": m.notes || "",
        "Logged At": m.created_at,
      }));
      const wsMortality = XLSX.utils.json_to_sheet(
        mortalityRows.length > 0 ? mortalityRows : [{ "Status": "Zero fish mortality logged" }]
      );
      XLSX.utils.book_append_sheet(wb, wsMortality, "Mortality & Scrap Log");

      // 7. Vending Center Operational Expenses Sheet
      const expenseRows = (expenses || []).filter(Boolean).map((ex, idx) => ({
        "#": idx + 1,
        "Date": ex.expense_date || "",
        "Time": ex.expense_time || "",
        "Category": ex.category || "",
        "Expense Title": ex.title || "",
        "Amount (Rs)": Number(ex.amount) || 0,
        "Payment Mode": ex.payment_mode || "",
        "Logged By": ex.logged_by || "Staff",
        "Notes": ex.notes || "",
        "Logged At": ex.created_at || "",
      }));
      const wsExpenses = XLSX.utils.json_to_sheet(
        expenseRows.length > 0 ? expenseRows : [{ "Status": "No vending expenses logged yet" }]
      );
      XLSX.utils.book_append_sheet(wb, wsExpenses, "Vending Center Expenses");

      XLSX.writeFile(wb, `UrbanTrout_Complete_Vending_Ledger_${getTodayDate()}.xlsx`);
    } catch (err) {
      console.error("Error generating Excel file:", err);
      alert("Failed to export Excel file. Please try again.");
    }
  };

  const handleCopySql = () => {
    navigator.clipboard.writeText(VENDING_SQL_QUERY);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 3000);
  };

  // ─── Permission Check: Sales staff can ONLY edit entries of TODAY (IST) ───
  // Historical entries from yesterday or earlier can ONLY be edited by Super Admin.
  const canEditEntry = useCallback(
    (entry: VendingSalesEntry): boolean => {
      if (isSuperAdmin || isAdmin) return true;
      return entry.entry_date === getTodayDate();
    },
    [isSuperAdmin, isAdmin, getTodayDate]
  );

  // Sales staff can ONLY edit/delete expenses of TODAY (IST).
  // Historical expenses can ONLY be edited/deleted by Super Admin.
  const canEditExpense = useCallback(
    (expense: VendingExpenseEntry): boolean => {
      if (!expense) return false;
      if (isSuperAdmin || isAdmin) return true;
      return expense.expense_date === getTodayDate();
    },
    [isSuperAdmin, isAdmin, getTodayDate]
  );

  // ─── Vending Expenses Handlers ───
  const resetExpenseForm = (targetMonthKey?: string) => {
    setEditingExpense(null);
    const activeM = targetMonthKey || (period === "month" ? selectedMonth : null);
    const today = getTodayDate();
    let defaultDate = today;

    if (activeM && activeM !== today.slice(0, 7)) {
      try {
        const [y, m] = activeM.split("-").map(Number);
        const lastDay = new Date(y, m, 0).getDate();
        defaultDate = `${activeM}-${String(lastDay).padStart(2, "0")}`;
      } catch {
        defaultDate = today;
      }
    }

    setExpenseFormDate(defaultDate);
    setExpenseFormTime(getCurrentTime());
    setExpenseFormCategory("Polybags & Packaging");
    setExpenseFormTitle("");
    setExpenseFormAmount("");
    setExpenseFormPaymentMode("Cash");
    setExpenseFormNotes("");
  };

  const openEditExpenseModal = (item: VendingExpenseEntry) => {
    if (!canEditExpense(item)) {
      alert("Notice: Sales staff can only edit today's expenses. Historical entries from yesterday or earlier can only be modified by Super Admin.");
      return;
    }
    setEditingExpense(item);
    setExpenseFormDate(item.expense_date);
    setExpenseFormTime(item.expense_time || getCurrentTime());
    setExpenseFormCategory(item.category || "Polybags & Packaging");
    setExpenseFormTitle(item.title);
    setExpenseFormAmount(item.amount.toString());
    setExpenseFormPaymentMode(item.payment_mode || "Cash");
    setExpenseFormNotes(item.notes || "");
    setExpenseModalOpen(true);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingExpense) return;
    const amt = parseFloat(expenseFormAmount);
    if (isNaN(amt) || amt <= 0) {
      alert("Please enter a valid expense amount greater than 0");
      return;
    }
    if (!expenseFormTitle.trim()) {
      alert("Please enter an expense title / description");
      return;
    }

    if (!isAdmin && expenseFormDate !== getTodayDate()) {
      alert("Notice: Sales staff can only log or edit expenses for today.");
      return;
    }

    setSavingExpense(true);
    try {
      const payload = {
        ...(editingExpense ? { id: editingExpense.id } : {}),
        expense_date: expenseFormDate,
        expense_time: expenseFormTime || getCurrentTime(),
        category: expenseFormCategory,
        title: expenseFormTitle.trim(),
        amount: amt,
        payment_mode: expenseFormPaymentMode,
        notes: expenseFormNotes.trim() || undefined,
        logged_by: editingExpense ? editingExpense.logged_by : undefined,
      };

      const res = await adminFetch("/api/vending-log/expenses", {
        method: editingExpense ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        const savedItem: VendingExpenseEntry | null = data.expense || data.entry || null;
        if (savedItem && savedItem.id) {
          if (editingExpense) {
            setExpenses((prev) =>
              (prev || []).map((item) => (item?.id === editingExpense.id ? savedItem : item)).filter(Boolean)
            );
          } else {
            setExpenses((prev) => [savedItem, ...(prev || []).filter(Boolean)]);
          }
        }
        await fetchExpenses();
        setExpenseModalOpen(false);
        // Auto-switch to the month of the newly saved expense so it reflects immediately!
        const savedMonth = (payload.expense_date || "").slice(0, 7);
        if (savedMonth) {
          setPeriod("month");
          setSelectedMonth(savedMonth);
        }
        resetExpenseForm(savedMonth);
      } else {
        alert(`Error saving expense: ${data.error || "Unknown error"}`);
      }
    } catch (err: any) {
      alert(`Failed to save expense: ${err.message}`);
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    const item = expenses.find((x) => x.id === id);
    if (item && !canEditExpense(item)) {
      alert("Notice: Sales staff can only delete today's expenses. Historical entries can only be deleted by Super Admin.");
      setDeleteExpenseConfirmId(null);
      return;
    }

    try {
      const res = await adminFetch(`/api/vending-log/expenses?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setExpenses((prev) => (prev || []).filter((x) => x && x.id !== id));
        setDeleteExpenseConfirmId(null);
      } else {
        alert(`Error deleting expense: ${data.error || "Unknown error"}`);
      }
    } catch (err: any) {
      alert(`Failed to delete expense: ${err.message}`);
    }
  };

  // Open Edit modal
  const openEditModal = (entry: VendingSalesEntry) => {
    if (!canEditEntry(entry)) {
      alert("Notice: Sales staff can only edit today's vending logs. Historical entries from yesterday or earlier can only be modified by Super Admin.");
      return;
    }
    setEditingEntry(entry);
    setFormDate(entry.entry_date);
    setFormTime(entry.entry_time);
    setFormType(entry.product_type);
    setFormSelfCleaned(Boolean(entry.custom_fields?.self_cleaned || (entry as any).self_cleaned));
    setFormWeight(entry.weight_kg.toString());
    setFormRate(entry.rate_per_kg);
    setFormAmount(entry.amount_paid.toString());
    setFormAmountOverridden(true);
    const cf = entry.custom_fields || {};
    const isDel = Boolean(cf.is_delivery || cf.order_channel === "delivery");
    setFormOrderChannel(isDel ? "delivery" : "counter");
    const restoredPartner: "rapido" | ActiveWorkerId =
      cf.delivery_partner_type === "worker_a" || cf.delivery_rider_worker_id === "worker_a"
        ? "worker_a"
        : cf.delivery_partner_type === "worker_b" || cf.delivery_rider_worker_id === "worker_b"
        ? "worker_b"
        : "rapido";
    setFormDeliveryPartnerType(restoredPartner);
    setFormDeliveryDistanceKm(
      cf.delivery_distance_km !== undefined && cf.delivery_distance_km !== null
        ? cf.delivery_distance_km.toString()
        : ""
    );
    setFormDeliveryArea(cf.delivery_area || "");
    setFormDeliveryCostTotal(cf.delivery_cost_total !== undefined && cf.delivery_cost_total !== null ? cf.delivery_cost_total.toString() : "");
    setFormDeliveryCustomerShare(cf.delivery_customer_share !== undefined && cf.delivery_customer_share !== null ? cf.delivery_customer_share.toString() : "");
    setFormDeliveryRiderPayout(cf.delivery_rider_payout !== undefined && cf.delivery_rider_payout !== null ? cf.delivery_rider_payout.toString() : "");
    setFormDeliveryRiderNotes(cf.delivery_rider_notes || "");
    const mode = entry.payment_mode || "Cash";
    const isSplit = mode.toLowerCase().includes("split") || Boolean(cf.is_split);
    if (isSplit) {
      setFormPayment("Split (Cash + Online)");
      setFormSplitCash((cf.cash_portion ?? "").toString());
      setFormSplitOnline((cf.online_portion ?? "").toString());
      setFormOnlineChannel(
        cf.online_channel ||
          ((mode.includes("Cashfree") || mode.includes("Razorpay")) ? "Cashfree" : mode.includes("JK Bank") ? "JK Bank" : "HDFC Bank")
      );
    } else if (mode.includes("HDFC")) {
      setFormPayment("HDFC Bank Online");
      setFormSplitCash("");
      setFormSplitOnline("");
    } else if (mode.includes("JK Bank")) {
      setFormPayment("JK Bank Online");
      setFormSplitCash("");
      setFormSplitOnline("");
    } else if (mode.includes("Cashfree") || mode.includes("Razorpay")) {
      setFormPayment("Cashfree Online");
      setFormSplitCash("");
      setFormSplitOnline("");
    } else if (mode.toLowerCase().includes("credit") || mode.toLowerCase().includes("khata")) {
      setFormPayment("Credit (Khata)");
      setFormSplitCash("");
      setFormSplitOnline("");
    } else if (mode.toLowerCase().trim() === "cash") {
      setFormPayment("Cash");
      setFormSplitCash("");
      setFormSplitOnline("");
    } else {
      setFormPayment("HDFC Bank Online");
      setFormSplitCash("");
      setFormSplitOnline("");
    }
    setFormCustomFields(entry.custom_fields || {});
    setFormNotes(entry.notes || "");
    setFormLoggedBy(formatStaffDisplayName(entry.logged_by));

    const existingName = cf.customer_name || "";
    const existingPhone = cf.customer_phone || "";
    setFormCustomerName(existingName);
    setFormCustomerPhone(existingPhone);
    setSelectedCustomer(null);
    if (existingPhone || existingName) {
      const q = existingPhone || existingName;
      adminFetch(`/api/vending-log/customers?q=${encodeURIComponent(q)}`)
        .then((res) => res.json())
        .then((data) => {
          if (data?.customers?.length) {
            const match = data.customers.find((c: CustomerRecord) =>
              (existingPhone && c.phone === existingPhone) ||
              (existingName && c.name.toLowerCase() === existingName.toLowerCase())
            );
            if (match) setSelectedCustomer(match);
          }
        })
        .catch(() => {});
    }
    const balAmt = Number(cf.balance_amount || 0);
    if (balAmt > 0 && cf.balance_status === "pending") {
      setFormBalanceAction("balance");
    } else if (cf.balance_status === "waived_final") {
      setFormBalanceAction("final_settlement");
    } else if (cf.balance_status === "none") {
      setFormBalanceAction("none");
    } else {
      const w = Number(entry.weight_kg) || 0;
      const rate = Number(entry.rate_per_kg) || 0;
      const exp = Number(entry.expected_amount) || Math.round(w * rate);
      const paid = Number(entry.amount_paid) || 0;
      setFormBalanceAction(exp > paid ? "final_settlement" : "none");
    }

    setNewEntryModalOpen(true);
  };

  // Open Balance Reminder Modal from sales table row
  const handleOpenBalanceModalForEntry = (entry: VendingSalesEntry, tab: "remind" | "settle" = "settle") => {
    const cf = entry.custom_fields || {};
    const refId = cf.balance_ref_id || `VL-${entry.entry_date.replace(/\D/g, "")}-${entry.id.slice(-4)}`;
    const balAmt = Number(cf.balance_amount) || Math.max(0, Number(entry.expected_amount) - Number(entry.amount_paid));
    const rec: CustomerBalanceRecord = {
      id: refId,
      invoice_id: refId,
      customer_name: cf.customer_name || "Counter Customer",
      customer_phone: cf.customer_phone || "",
      total_amount: Number(entry.expected_amount || Math.round(Number(entry.weight_kg) * Number(entry.rate_per_kg))),
      paid_amount: Number(entry.amount_paid),
      balance_amount: balAmt,
      status: "pending",
      payment_method: entry.payment_mode || "Cash",
      settlement_note: `Vending Center Sale: ${entry.weight_kg} Kg ${entry.product_type}`,
      items_summary: `${entry.weight_kg} Kg ${entry.product_type} Trout`,
      created_at: `${entry.entry_date}T${entry.entry_time || "12:00:00"}`,
      updated_at: new Date().toISOString(),
    };
    setSelectedBalanceRecord(rec);
    setBalanceModalTab(tab);
    setBalanceModalOpen(true);
  };

  // Called when balance is settled or repaid via BalanceReminderModal
  const handleBalanceUpdated = async () => {
    if (selectedBalanceRecord) {
      const refId = selectedBalanceRecord.invoice_id || selectedBalanceRecord.id;
      setEntries((prev) =>
        prev.map((item) => {
          if (item.custom_fields?.balance_ref_id === refId || item.id === refId) {
            const exp = Number(item.expected_amount) || Math.round((Number(item.weight_kg) || 0) * (Number(item.rate_per_kg) || 0));
            const updatedCf = {
              ...item.custom_fields,
              balance_status: "settled",
              balance_amount: 0,
              is_full_payment: true,
              settled_at: new Date().toISOString(),
            };
            const updatedMode =
              (item.payment_mode || "").toLowerCase().includes("credit") ||
              (item.payment_mode || "").toLowerCase().includes("khata")
                ? "Cash"
                : item.payment_mode;

            adminFetch("/api/vending-log", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id: item.id,
                updates: {
                  amount_paid: exp,
                  discount_amount: 0,
                  payment_mode: updatedMode,
                  custom_fields: updatedCf,
                },
              }),
            }).catch((err) => console.warn("Could not sync settled vending entry:", err));

            return {
              ...item,
              amount_paid: exp,
              discount_amount: 0,
              payment_mode: updatedMode,
              custom_fields: updatedCf,
            };
          }
          return item;
        })
      );
      fetchKhataSummary();
      setTimeout(() => {
        fetchData(true);
      }, 600);
    }
  };

  return (
    <>
    <StackRecedeSurface className="p-3 sm:p-5 xl:p-6 w-full max-w-[1680px] mx-auto space-y-4 sm:space-y-5 pb-20">
      {/* ══════════════════════════════════════════════════════════
          TOP HEADER & ACTIONS
          ══════════════════════════════════════════════════════════ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#222222] pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
            <span className="text-[10px] uppercase font-bold tracking-widest text-emerald-400 font-mono">
              Vending Center Sales
            </span>
          </div>
          <h1
            className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1"
            style={{ fontFamily: '"Space Grotesk", sans-serif' }}
          >
            Daily Sales &amp; Weight Data Logger
          </h1>
          <p className="text-xs text-slate-400 font-mono mt-0.5">
            Log, track, and audit counter trout dispatches, live Kg sold, and revenue collection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin/dashboard/billing"
            className="py-2 px-3 rounded-xl bg-[#0a0a0a] hover:bg-slate-800 text-slate-200 border border-[#333333] text-xs font-bold transition-all flex items-center gap-1.5"
            title="Switch to live POS Billing & Invoice generator"
          >
            <span className="material-symbols-outlined text-sm">point_of_sale</span>
            POS Billing
          </Link>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setStaffAuditModalOpen(true)}
                className="py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
                title="View chronological audit trail of all staff activities, sales edits, and deletions by Mohd Amin and counter staff"
              >
                <span className="material-symbols-outlined text-sm">history_edu</span>
                <span>Staff Audit Log</span>
              </button>

              <button
                type="button"
                onClick={handleOpenEodModal}
                className="py-2 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/40 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
                title="Preview and dispatch End-of-Day (EOD) sales & aquarium audit to Telegram"
              >
                <span className="material-symbols-outlined text-sm">send</span>
                <span>EOD Report</span>
              </button>

              <ProgressActionButton
                onClick={handleTriggerBackupNow}
                phase={triggeringBackup ? "loading" : "idle"}
                loadingLabel="Backing up..."
                successLabel="Backup Sent!"
                disabled={triggeringBackup}
                className="py-2 px-3 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/40 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95 disabled:opacity-50"
                title="Export complete database backup and send JSON document to Telegram bot right now"
              >
                <span className="material-symbols-outlined text-sm">backup</span>
                <span>Backup Telegram</span>
              </ProgressActionButton>
            </>
          )}


          <button
            type="button"
            onClick={handleExportExcel}
            className="py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
            title="Export complete multi-sheet Excel file (Sales, Stock, Mohd Amin Incentives & Salary, Summary)"
          >
            <span className="material-symbols-outlined text-sm">table_chart</span>
            Export Excel
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            className="py-2 px-3 rounded-xl bg-[#0a0a0a] hover:bg-slate-800 text-cyan-300 border border-cyan-500/30 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            title="Export filtered records to CSV"
          >
            <span className="material-symbols-outlined text-sm">download</span>
            Export CSV
          </button>

          <button
            type="button"
            onClick={() => setExpensesLogOpen((prev) => !prev)}
            className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95 ${
              expensesLogOpen
                ? "bg-rose-500/25 border-rose-400 text-rose-200"
                : "bg-[#0a0a0a] hover:bg-slate-800 text-rose-300 border-rose-500/30"
            }`}
            title="Toggle Vending Center Expenses Ledger"
          >
            <span className="material-symbols-outlined text-sm">receipt_long</span>
            <span>Expenses ({filteredExpensesByPeriod.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetExpenseForm();
              setExpenseModalOpen(true);
            }}
            className="py-2 px-3.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-600/20 flex items-center gap-1.5 cursor-pointer active:scale-95"
            title="Log Vending Center Operational Expense (Ice, Polybags, Sanitation, Transport, etc.)"
          >
            <span className="material-symbols-outlined text-base">receipt_long</span>
            Log Expense
          </button>

          <button
            type="button"
            onClick={(e) => {
              captureSharedOrigin(e, "vending-log-sale-modal");
              resetForm();
              setNewEntryModalOpen(true);
            }}
            className="py-2 px-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-slate-950 text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 cursor-pointer active:scale-[0.98]"
          >
            <span className="material-symbols-outlined text-base">add</span>
            Log Sale
          </button>
        </div>
      </div>

      {/* Instant Telegram Backup Success Banner */}
      {backupSuccessNotice && (
        <div className="p-3 bg-indigo-500/15 border border-indigo-500/40 rounded-2xl flex items-center justify-between gap-3 text-xs text-indigo-300 font-mono font-bold animate-fadeIn">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-base text-indigo-400">cloud_done</span>
            <span>{backupSuccessNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setBackupSuccessNotice(null)}
            className="p-1 rounded-lg hover:bg-indigo-500/20 text-indigo-400 hover:text-white transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined text-sm">close</span>
          </button>
        </div>
      )}


      {/* Notice if table is ready or in fallback mode */}
      {!isTableAvailable && !bannerDismissed && (
        <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-300">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-base text-amber-400">info</span>
            <span>
              <strong>Active in Safe-Cache Mode:</strong> Your sales are being saved safely! To unlock dedicated PostgreSQL tables in Supabase, run <code className="text-amber-200 bg-amber-950/60 px-1 py-0.5 rounded">supabase_vending_logger.sql</code> in your Supabase SQL Editor.
            </span>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0 self-end sm:self-auto">
            <button
              type="button"
              onClick={handleCopySql}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 text-[11px] font-bold font-mono transition-all flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-xs">content_copy</span>
              {copiedSql ? "✓ Copied!" : "Copy SQL"}
            </button>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className="p-1 rounded-lg hover:bg-amber-500/20 text-amber-400/80 hover:text-amber-200 transition-all cursor-pointer"
              title="Dismiss Notice"
            >
              <span className="material-symbols-outlined text-sm">close</span>
            </button>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          PROCUREMENT SURPLUS PROFIT BANNER (Admin Only — Explicit Surplus Only)
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && (allTimeSurplusKg > 0 || kpis.periodTotalSurplusKg > 0) && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-emerald-950/60 via-slate-900/90 to-teal-950/50 border border-emerald-500/40 shadow-xl shadow-emerald-950/20 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs animate-fadeIn">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0 text-xl">
              🎁
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-black text-emerald-300 text-xs sm:text-sm tracking-wide">
                  Procurement Surplus Active · 100% Whole Profit
                </span>
                {aquariumStock.isOutOfStock && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono text-[10px] font-bold">
                    Tank Out of Stock (0.000 Kg)
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-500/40 font-mono text-[10px] font-bold">
                  ₹0 Proc. Deduction
                </span>
              </div>
              <p className="text-slate-300/90 text-[11px] leading-relaxed">
                Extra biomass delivered during procurement is recognized as whole profit. Every sale beyond procured stock incurs{" "}
                <strong className="text-emerald-300">₹0 procurement cost</strong>, counting revenue directly as pure profit.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-[#222222]">
            {kpis.periodTotalSurplusKg > 0 ? (
              <div className="bg-emerald-950/80 border border-emerald-500/40 rounded-xl px-3 py-1.5 text-right font-mono">
                <span className="text-[10px] text-emerald-400 block font-bold">Period Surplus Bonus</span>
                <span className="text-emerald-200 font-black text-sm">
                  +₹{kpis.surplusProfitBonus.toLocaleString("en-IN")}
                </span>
                <span className="text-[10px] text-slate-400 block">
                  ({formatKg(kpis.periodTotalSurplusKg)} Kg pure profit)
                </span>
              </div>
            ) : (
              <div className="bg-black/80 border border-[#222222] rounded-xl px-3 py-1.5 text-right font-mono">
                <span className="text-[10px] text-slate-400 block font-bold">All-Time Surplus Sold</span>
                <span className="text-emerald-300 font-bold text-xs">
                  +{formatKg(allTimeSurplusKg)} Kg
                </span>
                <span className="text-[10px] text-slate-500 block">Whole Profit</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          STAFF FLASH CARD: CURRENT AQUARIUM STOCK & TODAY'S ENTRIES ONLY (MOHD AMIN)
          Pure operational metrics only: biomass in tank and number of entries made today.
          Strictly NO procurement costs, delivery profits, or financial revenue margins shown.
          ══════════════════════════════════════════════════════════ */}
      {!isAdmin && (
        <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-blue-950/60 via-slate-900 to-slate-950 border border-blue-500/40 shadow-xl relative overflow-hidden animate-fadeIn">
          <div className="absolute top-0 right-0 w-48 h-48 bg-blue-500/5 rounded-full blur-2xl pointer-events-none" />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-blue-500/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                <span className="material-symbols-outlined text-2xl">water</span>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-blue-300">
                    Current Stock in Aquarium
                  </span>
                  {aquariumStock.isOutOfStock ? (
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono text-[10.5px] font-bold">
                      Tank Out of Stock
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono text-[10.5px] font-bold flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                      Live in Tank
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400 font-['Manrope'] mt-0.5">
                  Live trout biomass currently available in the counter aquarium
                </p>
              </div>
            </div>

            <div className="flex items-center flex-wrap gap-3 self-start sm:self-auto">
              {/* CURRENT LIVE STOCK */}
              <div className="flex items-baseline gap-2 bg-black/90 px-4 py-2.5 rounded-2xl border border-blue-500/30 shadow-inner">
                <div className="text-right">
                  <div className="text-[10px] uppercase font-bold tracking-wider text-slate-400 font-mono">Live Stock</div>
                  <div className="flex items-baseline gap-1">
                    <span
                      className={`text-2xl sm:text-3xl font-semibold font-mono tabular-nums font-['Space_Grotesk'] ${
                        aquariumStock.isOutOfStock ? "text-amber-300" : "text-white"
                      }`}
                    >
                      {(stockLoading && stockEntries.length === 0) || (loading && entries.length === 0)
                        ? "..."
                        : formatKg(aquariumStock.remainingKg)}
                    </span>
                    <span className="text-blue-400 font-bold font-mono text-sm">Kg</span>
                  </div>
                </div>
              </div>

              {/* TOTAL NUMBER OF ENTRIES FOR THE DAY */}
              <div className="flex items-baseline gap-2 bg-black/90 px-4 py-2.5 rounded-2xl border border-emerald-500/30 shadow-inner">
                <div className="text-right">
                  <div className="text-[10px] uppercase font-bold tracking-wider text-emerald-400 font-mono">Today's Entries</div>
                  <div className="flex items-baseline gap-1 justify-end">
                    <span className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums font-['Space_Grotesk'] text-emerald-400">
                      {loading && entries.length === 0
                        ? "..."
                        : <RollingNumber value={entries.filter((e) => e.entry_date === getTodayDate()).length} />}
                    </span>
                    <span className="text-emerald-300/80 font-bold font-mono text-xs">entries</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          PERIOD SWITCHER & LIVE SUMMARY RIBBON
          ══════════════════════════════════════════════════════════ */}
      <div className="space-y-3">
        {/* Period Selector Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <GlidingTabBar<string>
              size="sm"
              className="flex-wrap !p-1 !bg-[#0a0a0a]/90 !border-[#222222] font-mono gap-0.5"
              pillClassName="bg-[#161616] border border-zinc-600 shadow-sm"
              activeTextClassName="text-zinc-100 font-bold"
              inactiveTextClassName="text-slate-400 hover:text-white font-bold"
              tabClassName="!py-1 !px-2.5 !rounded-lg"
              value={period}
              onChange={(tabId) => setPeriod(tabId as any)}
              options={(isAdmin
                ? [
                    { id: "today", label: `Today · ${formatIstDateDisplay(getTodayDate())}` },
                    { id: "yesterday", label: `Yesterday · ${formatIstDateDisplay(getIstYesterdayDate())}` },
                    {
                      id: "month",
                      label: "📅 Month Wise",
                      badge: (
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                            period === "month"
                              ? "bg-emerald-500/30 text-emerald-200 border border-emerald-400/50"
                              : "bg-slate-800 text-slate-300 border border-[#333333]"
                          }`}
                        >
                          {formatMonthDisplay(selectedMonth)}
                        </span>
                      ),
                    },
                    { id: "date", label: "🗓️ By Date" },
                    { id: "week", label: "This Week" },
                    { id: "all", label: "All Time" },
                    { id: "custom", label: "Custom Range" },
                  ]
                : [
                    { id: "today", label: `Today · ${formatIstDateDisplay(getTodayDate())}` },
                    { id: "yesterday", label: `Yesterday · ${formatIstDateDisplay(getIstYesterdayDate())}` },
                    { id: "date", label: "🗓️ By Date" },
                  ]
              )}
            />

            {/* Live IST Status, Histogram & All Months Table button (Strictly Admin Only) */}
            <div className="flex items-center gap-1.5">
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (period !== "month") {
                        setPeriod("month");
                      }
                      setShowDailyHistogram((prev) => !prev);
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-bold transition-all cursor-pointer active:scale-95 shadow-sm ${
                      showDailyHistogram && period === "month"
                        ? "bg-emerald-500 text-slate-950 border border-emerald-400 font-extrabold shadow-emerald-500/20 shadow-md"
                        : "bg-[#0a0a0a]/90 hover:bg-slate-800 text-cyan-300 hover:text-cyan-200 border border-cyan-500/30"
                    }`}
                    title="Toggle Everyday Sales Histogram & Detailed Flashcards"
                  >
                    <span className="material-symbols-outlined text-sm">bar_chart</span>
                    <span className="hidden sm:inline">Sales Histogram</span>
                    <span className="sm:hidden">Histogram</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMonthWiseModalOpen(true)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#0a0a0a]/90 hover:bg-slate-800 text-emerald-300 hover:text-emerald-200 border border-emerald-500/30 text-[11px] font-mono font-bold transition-all cursor-pointer active:scale-95 shadow-sm"
                    title="Open Month-Wise All Months Comparison Table"
                  >
                    <span className="material-symbols-outlined text-sm text-emerald-400">table_chart</span>
                    <span className="hidden sm:inline">Month-Wise Summary</span>
                    <span className="sm:hidden">Summary</span>
                  </button>
                </>
              )}

              <div className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0a0a0a]/80 border border-[#222222]/80 text-[11px] font-mono text-slate-400">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-emerald-400 font-semibold">IST</span>
                <span>·</span>
                <span className="text-slate-300">{serverDateFormatted || formatIstDateDisplay(getTodayDate())}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Single Date Picker (Date tab) */}
            {period === "date" && (
              <div className="flex items-center gap-2 text-xs font-mono">
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date(selectedDate);
                    d.setDate(d.getDate() - 1);
                    setSelectedDate(d.toISOString().split("T")[0]);
                  }}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all cursor-pointer"
                  title="Previous Day"
                >
                  <span className="material-symbols-outlined text-sm">chevron_left</span>
                </button>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="bg-[#0a0a0a] border border-[#333333] rounded-lg px-2.5 py-1 text-white focus:outline-none focus:border-emerald-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date(selectedDate);
                    d.setDate(d.getDate() + 1);
                    setSelectedDate(d.toISOString().split("T")[0]);
                  }}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all cursor-pointer"
                  title="Next Day"
                >
                  <span className="material-symbols-outlined text-sm">chevron_right</span>
                </button>
                {selectedDate && (
                  <span className="text-[11px] text-emerald-400 font-bold hidden sm:inline">
                    {formatIstDateDisplay(selectedDate)}
                  </span>
                )}
              </div>
            )}

            {/* Single Month Picker (Month tab - Admin Only) */}
            {isAdmin && period === "month" && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono bg-[#0a0a0a]/90 p-1 rounded-xl border border-emerald-500/40">
                <span className="text-[10px] uppercase font-bold text-emerald-400 px-1 flex items-center gap-1">
                  <span className="material-symbols-outlined text-[13px]">calendar_month</span>
                  <span>Month:</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMonth(getPreviousMonthKey(selectedMonth));
                  }}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all cursor-pointer active:scale-95"
                  title="Previous Month"
                >
                  <span className="material-symbols-outlined text-sm">chevron_left</span>
                </button>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="bg-black border border-emerald-500/60 rounded-lg px-2.5 py-1 text-emerald-300 font-bold focus:outline-none focus:border-emerald-400 cursor-pointer shadow-sm text-xs font-mono"
                >
                  {availableSalaryMonths.map((m) => (
                    <option key={m.key} value={m.key} className="bg-[#0a0a0a] text-white">
                      {m.displayLabel}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMonth(getNextMonthKey(selectedMonth));
                  }}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-all cursor-pointer active:scale-95"
                  title="Next Month"
                >
                  <span className="material-symbols-outlined text-sm">chevron_right</span>
                </button>
                {selectedMonth !== getIstTodayDate().slice(0, 7) && (
                  <button
                    type="button"
                    onClick={() => setSelectedMonth(getIstTodayDate().slice(0, 7))}
                    className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] hover:bg-emerald-500/30 transition-all cursor-pointer"
                    title="Jump to Current Month"
                  >
                    Current Month
                  </button>
                )}
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => setMonthWiseModalOpen(true)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 shadow-sm active:scale-95 ml-1"
                      title="Open Month-Wise All Months Comparison Table"
                    >
                      <span className="material-symbols-outlined text-xs">table_chart</span>
                      <span>All Months Summary</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowDailyHistogram((prev) => !prev)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 shadow-sm active:scale-95 ml-1 ${
                        showDailyHistogram
                          ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                          : "bg-slate-800 text-slate-400 border border-[#333333] hover:text-white"
                      }`}
                      title={showDailyHistogram ? "Hide Everyday Sales Histogram" : "Show Everyday Sales Histogram"}
                    >
                      <span className="material-symbols-outlined text-xs">bar_chart</span>
                      <span>{showDailyHistogram ? "Histogram: Visible" : "Show Histogram"}</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Custom Range Picker */}
            {period === "custom" && (
              <div className="flex items-center gap-2 text-xs font-mono">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="bg-[#0a0a0a] border border-[#333333] rounded-lg px-2.5 py-1 text-white focus:outline-none focus:border-emerald-400"
                />
                <span className="text-slate-500">to</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="bg-[#0a0a0a] border border-[#333333] rounded-lg px-2.5 py-1 text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
            )}



            {/* Admin Financial Cards Visibility Toggle (Hidden for Staff) */}
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAdminCards((prev) => !prev)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0a0a0a]/90 hover:bg-slate-800 text-emerald-400 border border-emerald-500/30 text-xs font-mono font-bold transition-all cursor-pointer shadow-sm active:scale-95"
                title={showAdminCards ? "Hide financial metric cards" : "Show financial metric cards"}
              >
                <span className="material-symbols-outlined text-sm">
                  {showAdminCards ? "visibility" : "visibility_off"}
                </span>
                <span className="hidden sm:inline">
                  {showAdminCards ? "Admin Cards: Visible" : "Admin Cards: Hidden"}
                </span>
                <span className="sm:hidden">
                  {showAdminCards ? "Visible" : "Hidden"}
                </span>
              </button>
            )}

          </div>
        </div>

        {/* ─── ORGANIZED CATEGORY NAVIGATION BAR ─── */}
        {isAdmin && showAdminCards && (
          <div className="flex flex-wrap items-center justify-between gap-2 p-1.5 bg-[#0a0a0a] border border-[#222222] rounded-xl animate-in fade-in duration-200">
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={() => setKpiCategory("sales")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                  kpiCategory === "sales"
                    ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                }`}
              >
                <span className="material-symbols-outlined text-sm text-emerald-400">query_stats</span>
                <span>Sales &amp; Cash</span>
                <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-[10px] text-emerald-300 font-mono">
                  ₹{kpis.totalRevenue.toLocaleString("en-IN")}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setKpiCategory("aquarium")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                  kpiCategory === "aquarium"
                    ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                }`}
              >
                <span className="material-symbols-outlined text-sm text-blue-400">set_meal</span>
                <span>Aquarium Stock</span>
                <span className="px-1.5 py-0.2 rounded bg-blue-500/20 text-[10px] text-blue-300 font-mono">
                  {(stockLoading && stockEntries.length === 0) || (loading && entries.length === 0) ? "..." : `${formatKg(aquariumStock.remainingKg)} Kg`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setKpiCategory("staff")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                  kpiCategory === "staff"
                    ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                }`}
              >
                <span className="material-symbols-outlined text-sm text-purple-400">badge</span>
                <span>Staff Wages</span>
                {totalWorkersSalaryBalanceDue + totalWorkersDeliveryBalanceDue > 0 ? (
                  <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-[10px] text-amber-300 font-mono border border-amber-500/30">
                    ₹{(totalWorkersSalaryBalanceDue + totalWorkersDeliveryBalanceDue).toLocaleString("en-IN")} Due
                  </span>
                ) : (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-[10px] text-emerald-300 font-mono border border-emerald-500/30">
                    Settled ✓
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setKpiCategory("expenses")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                  kpiCategory === "expenses"
                    ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                }`}
              >
                <span className="material-symbols-outlined text-sm text-rose-400">receipt_long</span>
                <span>Expenses</span>
                {periodExpensesTotal > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-[10px] text-rose-300 font-mono">
                    ₹{periodExpensesTotal.toLocaleString("en-IN")}
                  </span>
                )}
              </button>

                            <button
                type="button"
                onClick={() => setKpiCategory("wallet")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                  kpiCategory === "wallet"
                    ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                }`}
              >
                <span className="material-symbols-outlined text-sm text-purple-400">account_balance_wallet</span>
                <span>Owner Wallet</span>
                {ownerPersonalSpentMonth > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-[10px] text-purple-300 font-mono border border-purple-500/30">
                    ₹{ownerPersonalSpentMonth.toLocaleString("en-IN")}
                  </span>
                )}
              </button>

<button
                type="button"
                onClick={() => setKpiCategory("all")}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                  kpiCategory === "all"
                    ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                }`}
              >
                <span className="material-symbols-outlined text-sm text-cyan-400">dashboard_customize</span>
                <span>View All</span>
              </button>
            </div>

            <div className="text-[11px] font-mono text-slate-500 pr-2 hidden lg:block">
              {kpiCategory === "sales" && "Showing counter sales, revenue & cash flow"}
              {kpiCategory === "aquarium" && "Showing live aquarium biomass, stock & mortality"}
              {kpiCategory === "staff" && `Showing active team (${activeWorkers.map((w) => w.name).join(" & ")}), ₹9/Km delivery mileage & archived history`}
              {kpiCategory === "expenses" && "Showing Vending Center operational overheads, ice, packaging & maintenance"}
              {kpiCategory === "all" && "Showing all sections"}
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════
            SECTION 1: SALES & REVENUE PERFORMANCE (6 Spacious Cards)
            ══════════════════════════════════════════════════════════ */}
        {isAdmin && showAdminCards && (kpiCategory === "sales" || kpiCategory === "all") && (
          <div className="space-y-3 animate-in fade-in duration-200">
            {kpiCategory === "all" && (
              <div className="flex items-center gap-2 text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider pt-1">
                <span className="material-symbols-outlined text-sm">query_stats</span>
                <span>Section 1: Sales &amp; Revenue Performance</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-4">
              {/* Card 1: Total Weight Sold */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="font-bold tracking-wider">TOTAL KG SOLD</span>
                    <span className="material-symbols-outlined text-emerald-400 text-lg">scale</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2 min-h-[32px]">
                    {loading && entries.length === 0 ? (
                      <div className="h-7 w-28 bg-emerald-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {formatKg(kpis.totalKg)}
                        </span>
                        <span className="text-emerald-400 font-bold font-mono text-sm">Kg</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="text-emerald-300 font-bold">Gutted: {formatKg(kpis.guttedKg)} Kg</span>
                    <span className="text-cyan-300">Non: {formatKg(kpis.nonGuttedKg)} Kg</span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    {kpis.count} total dispatches {kpis.periodCreditCount > 0 ? `(${kpis.periodCreditCount} on credit)` : ""}
                  </div>
                </div>
              </div>

              {/* Card 2: Total Revenue Collected */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="font-bold tracking-wider">REVENUE</span>
                    <span className="material-symbols-outlined text-cyan-400 text-lg">payments</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {loading && entries.length === 0 ? (
                      <div className="h-7 w-28 bg-cyan-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span className="text-cyan-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {kpis.totalRevenue.toLocaleString("en-IN")}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span>Expected: ₹{kpis.totalExpected.toLocaleString("en-IN")}</span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    {kpis.payingCount} bills • Avg ₹{kpis.avgBillValue}/bill
                  </div>
                </div>
              </div>

              {/* Card 3: Credit & Khata Balance (All Customers) */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between group hover:border-purple-400/70 transition-all">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-purple-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>CREDIT</span>
                      <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-[9px] text-purple-200 border border-purple-500/30 font-bold">
                        Khata
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-purple-400 text-lg">account_balance_wallet</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {khataSummary.loading ? (
                      <div className="h-7 w-24 bg-purple-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span className="text-purple-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {khataSummary.totalPendingAmount.toLocaleString("en-IN")}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-purple-300 font-medium truncate">
                      All Customers ({khataSummary.pendingCustomersCount})
                    </span>
                    {kpis.periodCreditTotal > 0 && (
                      <span className="text-purple-200 font-bold font-mono">
                        +₹{kpis.periodCreditTotal.toLocaleString("en-IN")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                    <span>
                      {kpis.periodCreditCount > 0
                        ? `${kpis.periodCreditCount} order · ${formatKg(kpis.periodCreditKg)} Kg`
                        : "0 in period"}
                    </span>
                    <Link
                      href="/admin/dashboard/billing?tab=customer_balances"
                      className="text-purple-400 hover:text-purple-200 underline flex items-center gap-0.5 transition-colors font-mono"
                      title="Open Khata & Balances ledger"
                    >
                      <span>Ledger</span>
                      <span className="material-symbols-outlined text-[10px]">arrow_forward</span>
                    </Link>
                  </div>
                </div>
              </div>

              {/* Card 4: Realized Profit on Sold Trout */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-teal-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>PROFIT ON FISH SOLD</span>
                      <span className="px-1.5 py-0.2 rounded bg-teal-500/20 text-[9px] text-teal-200 border border-teal-500/30 font-bold">
                        Pure Fish
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-teal-400 text-lg">trending_up</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {(loading && entries.length === 0) || (stockLoading && stockEntries.length === 0) ? (
                      <div className="h-7 w-28 bg-teal-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span className="text-teal-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {kpis.pureSoldProfit.toLocaleString("en-IN")}
                        </span>
                        <span className="text-[11px] font-bold text-teal-400 font-mono ml-1">
                          {kpis.pureProfitMarginPercent}%
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-emerald-300 font-bold" title="Pure Gutted Trout Margin after procurement and gutting labor">
                      G: ₹{kpis.pureGuttedProfit.toLocaleString("en-IN")}
                    </span>
                    <span className="text-cyan-300 font-bold" title="Pure Whole/Non-Gutted Trout Margin">
                      NG: ₹{kpis.pureNonGuttedProfit.toLocaleString("en-IN")}
                    </span>
                  </div>
                  {kpis.periodTotalSurplusKg > 0 && (
                    <div className="flex items-center justify-between text-[10.5px] bg-emerald-500/15 border border-emerald-500/30 rounded px-1.5 py-0.5 text-emerald-300 font-bold shadow-sm">
                      <span className="flex items-center gap-1">
                        <span>🎁</span>
                        <span>Surplus Bonus:</span>
                      </span>
                      <span>+₹{kpis.surplusProfitBonus.toLocaleString("en-IN")} (100% Margin · {formatKg(kpis.periodTotalSurplusKg)} Kg)</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                    <span>Proc: {stockLoading && stockEntries.length === 0 ? "..." : `₹${kpis.procurementAvgCost}/Kg`}</span>
                    <span
                      className={kpis.periodWorkerLaborCost > 0 ? "text-amber-300/90 font-medium" : "text-slate-500"}
                      title={kpis.periodWorkerLaborCost > 0 ? "Historical ₹5/Kg gutting incentive deducted from gutted profit" : "Worker A & Worker B are on fixed monthly salary (₹0/Kg gutting incentive)"}
                    >
                      {kpis.periodWorkerLaborCost > 0
                        ? `Hist. Inc: -₹${kpis.periodWorkerLaborCost.toLocaleString("en-IN")}`
                        : "Gutting Inc: ₹0 (Fixed Wage)"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Card 4.5: Delivery Logistics & Farm Subsidies (Admin Only) */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between group hover:border-blue-400/70 transition-all">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-blue-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>DELIVERY LOGISTICS</span>
                      <span className="px-1.5 py-0.2 rounded bg-blue-500/20 text-[9px] text-blue-200 border border-blue-500/30 font-bold">
                        {kpis.totalDeliveryOrdersCount} Orders
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-blue-400 text-lg">local_shipping</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    <span className="text-rose-400 font-bold text-lg">-₹</span>
                    <span
                      className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-rose-300"
                      style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                    >
                      {kpis.totalFarmDeliverySubsidy.toLocaleString("en-IN")}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400 font-mono ml-1">
                      Farm Subsidy
                    </span>
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300">Riders Paid: ₹{kpis.totalDeliveryRiderPayout.toLocaleString("en-IN")}</span>
                    <span className="text-emerald-300 font-bold">Cust Paid: ₹{kpis.totalCustomerDeliveryCollected.toLocaleString("en-IN")}</span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Net delivery cost subsidized by Urban Trout
                  </div>
                </div>
              </div>

              {/* Card 4.6: Delivery Net Profit (Admin Only) */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between group hover:border-emerald-400/70 transition-all">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-emerald-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>DELIVERY NET PROFIT</span>
                      <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                        kpis.totalDeliveryNetProfit >= 0
                          ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                          : "bg-rose-500/20 text-rose-300 border-rose-500/30"
                      }`}>
                        {kpis.deliveryProfitMarginPercent}% Margin
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-emerald-400 text-lg">paid</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    <span className={`font-bold text-lg ${kpis.totalDeliveryNetProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {kpis.totalDeliveryNetProfit >= 0 ? "+₹" : "-₹"}
                    </span>
                    <span
                      className={`text-2xl sm:text-3xl font-semibold font-mono tabular-nums ${
                        kpis.totalDeliveryNetProfit >= 0 ? "text-emerald-300" : "text-rose-300"
                      }`}
                      style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                    >
                      {Math.abs(Math.round(kpis.totalDeliveryNetProfit)).toLocaleString("en-IN")}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400 font-mono ml-1">
                      In-Hand Net
                    </span>
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300">{formatKg(kpis.totalDeliveryBiomassKg)} Kg Delivered</span>
                    <span className="text-emerald-300 font-semibold">Rev: ₹{kpis.totalDeliveryRevenueCollected.toLocaleString("en-IN")}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 flex items-center justify-between">
                    <span>After all procurement & riders</span>
                    <span className="text-emerald-400 font-medium">₹{kpis.avgDeliveryProfitPerKg}/Kg clean</span>
                  </div>
                </div>
              </div>

              {/* Card 5: Online Payments */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="font-bold tracking-wider">ONLINE</span>
                    <span className="material-symbols-outlined text-indigo-400 text-lg">contactless</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {loading && entries.length === 0 ? (
                      <div className="h-7 w-28 bg-indigo-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span className="text-indigo-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {kpis.onlineRevenue.toLocaleString("en-IN")}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                  <div className="flex items-center justify-between text-indigo-300">
                    <span>{kpis.onlineCount} orders</span>
                    <span>{formatKg(kpis.onlineKg)} Kg</span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">J&amp;K Soundbox, UPI &amp; Cards</div>
                </div>
              </div>

              {/* Card 6: Cash Payments */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="font-bold tracking-wider">CASH DRAWER</span>
                    <span className="material-symbols-outlined text-blue-400 text-lg">point_of_sale</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {loading && entries.length === 0 ? (
                      <div className="h-7 w-28 bg-blue-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span className="text-blue-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {kpis.cashRevenue.toLocaleString("en-IN")}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                  <div className="flex items-center justify-between text-blue-300">
                    <span>{kpis.cashCount} sales</span>
                    <span>{formatKg(kpis.cashKg)} Kg</span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">Counter Cash Drawer</div>
                </div>
              </div>

              {/* Card 7: Average Sell Rate (₹/Kg) */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-violet-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>AVG SELL RATE</span>
                      <span className="px-1.5 py-0.2 rounded bg-violet-500/20 text-[9px] text-violet-200 border border-violet-500/30 font-bold">
                        /Kg
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-violet-400 text-lg">trending_up</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {loading && entries.length === 0 ? (
                      <div className="h-7 w-28 bg-violet-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span className="text-violet-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {kpis.pureAvgSellRate > 0 ? kpis.pureAvgSellRate.toLocaleString("en-IN") : "—"}
                        </span>
                        {kpis.pureAvgSellRate > 0 && (
                          <span className="text-[11px] font-bold text-violet-400 font-mono ml-0.5">/Kg</span>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="text-emerald-300 font-bold">
                      G: ₹{kpis.pureGuttedAvgRate > 0 ? kpis.pureGuttedAvgRate.toLocaleString("en-IN") : "—"}/Kg
                    </span>
                    <span className="text-cyan-300">
                      NG: {kpis.pureNonGuttedAvgRate > 0 ? `₹${kpis.pureNonGuttedAvgRate.toLocaleString("en-IN")}/Kg` : "—"}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    After Delivery{kpis.periodWorkerLaborCost > 0 ? " & Hist. Inc" : ""} ÷ Kg
                  </div>
                </div>
              </div>

              {/* Card 8: Negotiation Concession / Loss */}
              <div
                className={`p-3.5 sm:p-4 rounded-2xl border shadow-xl relative overflow-hidden flex flex-col justify-between ${
                  kpis.totalLoss > 0
                    ? "bg-[#0a0a0a] border-[#222222]"
                    : "bg-[#0a0a0a] border-[#222222]"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className={kpis.totalLoss > 0 ? "text-amber-300 font-bold tracking-wider" : "tracking-wider"}>
                      NEGOTIATION LOSS
                    </span>
                    <span
                      className={`material-symbols-outlined text-lg ${
                        kpis.totalLoss > 0 ? "text-amber-400 animate-pulse" : "text-emerald-400"
                      }`}
                    >
                      {kpis.totalLoss > 0 ? "price_change" : "verified"}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {loading && entries.length === 0 ? (
                      <div className="h-7 w-24 bg-amber-500/10 rounded animate-pulse" />
                    ) : kpis.totalLoss > 0 ? (
                      <>
                        <span className="text-amber-400 font-bold text-lg">-₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-amber-300"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {kpis.totalLoss.toLocaleString("en-IN")}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="text-emerald-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-emerald-400"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          0
                        </span>
                        <span className="text-[11px] font-mono text-emerald-400 font-bold ml-1">
                          Full Price ✓
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                  <div className="flex items-center justify-between">
                    {kpis.totalLoss > 0 ? (
                      <span className="text-amber-300 font-bold">
                        ⚠️ {kpis.lossPercent}% Conceded
                      </span>
                    ) : (
                      <span className="text-emerald-400 font-bold">Zero discount loss</span>
                    )}
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    {kpis.totalLoss > 0
                      ? "Lost to customer bargaining (0 on credit)"
                      : "All orders at full inventory price"}
                  </div>
                </div>
              </div>

              {/* Card 8b: Extra / Tips Collected over Base Rate */}
              {kpis.totalExtraCollected > 0 && (
                <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                      <span className="text-amber-300 font-bold tracking-wider flex items-center gap-1.5">
                        <span>EXTRA / TIPS</span>
                        <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-[9px] text-amber-200 border border-amber-500/30 font-bold">
                          Bonus
                        </span>
                      </span>
                      <span className="text-base">⭐</span>
                    </div>
                    <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                      <span className="text-amber-400 font-bold text-lg">+₹</span>
                      <span
                        className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-amber-300"
                        style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                      >
                        {kpis.totalExtraCollected.toLocaleString("en-IN")}
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                    <div className="text-amber-200 font-bold">
                      Paid Above ₹580/kg Base Rate
                    </div>
                    <div className="text-[10.5px] text-slate-500 truncate">
                      Customer rounding / tips / premium rate
                    </div>
                  </div>
                </div>
              )}

              {/* Card 9: Vending Center Operational Expenses */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-rose-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>VENDING EXPENSES</span>
                      <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-[9px] text-rose-200 border border-rose-500/30 font-bold">
                        Overheads
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-rose-400 text-lg">receipt_long</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {expensesLoading && expenses.length === 0 ? (
                      <div className="h-7 w-28 bg-rose-500/10 rounded animate-pulse" />
                    ) : (
                      <>
                        <span className="text-rose-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {periodExpensesTotal.toLocaleString("en-IN")}
                        </span>
                        <span className="text-[11px] font-bold text-rose-400 font-mono ml-1">
                          {filteredExpensesByPeriod.length} {filteredExpensesByPeriod.length === 1 ? "bill" : "bills"}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-0.5">
                  <div className="flex items-center justify-between text-rose-300">
                    <span>Operational Costs</span>
                    <button
                      type="button"
                      onClick={() => {
                        setKpiCategory("expenses");
                        setExpensesLogOpen(true);
                      }}
                      className="text-[10px] text-rose-400 hover:text-rose-300 underline font-bold cursor-pointer"
                    >
                      View Ledger
                    </button>
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    Ice, Bags, Sanitation &amp; Transport
                  </div>
                </div>
              </div>

              {/* Card 9b: Aquarium Mortality Loss (Dead Loss / Scrap Biomass) */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between group hover:border-rose-400/80 transition-all">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-rose-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>MORTALITY LOSS</span>
                      <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-[9px] text-rose-200 border border-rose-500/30 font-bold uppercase">
                        Dead Loss
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-rose-400 text-lg">skull</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    {periodMortalityCost > 0 ? (
                      <>
                        <span className="text-rose-400 font-bold text-lg">-₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-rose-300"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          {periodMortalityCost.toLocaleString("en-IN")}
                        </span>
                        <span className="text-[11px] font-bold text-rose-400 font-mono ml-1">
                          ({formatKg(periodMortalityKg)} Kg)
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="text-emerald-400 font-bold text-lg">₹</span>
                        <span
                          className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-emerald-400"
                          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                        >
                          0
                        </span>
                        <span className="text-[11px] font-mono text-emerald-400 font-bold ml-1">
                          Zero Loss ✓
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-1">
                  <div className="flex items-center justify-between text-rose-300">
                    <span>
                      {periodMortalityCount > 0
                        ? `${periodMortalityCount} ${periodMortalityCount === 1 ? "fish" : "fishes"} lost`
                        : "No fish lost"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setKpiCategory("aquarium");
                        setShowMortalityTable(true);
                      }}
                      className="text-[10px] text-rose-400 hover:text-rose-300 underline font-bold cursor-pointer"
                    >
                      View Ledger
                    </button>
                  </div>
                  <div className="text-[10px] text-slate-500 flex items-center justify-between">
                    <span>Procurement @ ₹{procurementAvgCost}/Kg</span>
                    <button
                      type="button"
                      onClick={() => {
                        setMortalityFormDate(getTodayDate());
                        setMortalityFormTime(getCurrentTime());
                        setMortalityModalOpen(true);
                      }}
                      className="text-[10px] text-amber-400 hover:text-amber-300 font-bold cursor-pointer"
                    >
                      + Log Mortality
                    </button>
                  </div>
                </div>
              </div>

              {/* Card 9.8: Team Payroll & Delivery Mileage Due */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between group hover:border-purple-500/40 transition-all">
                <div>
                  <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                    <span className="text-purple-300 font-bold tracking-wider flex items-center gap-1.5">
                      <span>TEAM WAGES &amp; DELIVERY DUE</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                          totalWorkersSalaryBalanceDue + totalWorkersDeliveryBalanceDue > 0
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                            : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                        }`}
                      >
                        {totalWorkersSalaryBalanceDue + totalWorkersDeliveryBalanceDue > 0
                          ? "Due"
                          : "Settled ✓"}
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-purple-400 text-lg">badge</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                    <span
                      className={
                        totalWorkersSalaryBalanceDue + totalWorkersDeliveryBalanceDue > 0
                          ? "text-amber-400 font-bold text-lg"
                          : "text-emerald-400 font-bold text-lg"
                      }
                    >
                      ₹
                    </span>
                    <span
                      className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                      style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                    >
                      {(totalWorkersSalaryBalanceDue + totalWorkersDeliveryBalanceDue).toLocaleString("en-IN")}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 ml-1">
                      {activeWorkers.map((w) => w.name).join(" & ")}
                    </span>
                  </div>
                </div>
                <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300 truncate">
                      Salary: ₹{totalWorkersSalaryBalanceDue.toLocaleString("en-IN")} · 🛵 ₹{totalWorkersDeliveryBalanceDue.toLocaleString("en-IN")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setKpiCategory("staff")}
                      className="text-[10px] text-purple-400 hover:text-purple-300 underline font-bold cursor-pointer shrink-0 ml-1"
                    >
                      View Team →
                    </button>
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    ₹11,500/mo each · 4 free off days · ₹9/Km delivery
                  </div>
                </div>
              </div>

              {/* Card 10: Final Profit with Step-by-Step Deduction Waterfall */}
              {(() => {
                const netDeliv = (kpis.totalCustomerDeliveryCollected || 0) - (kpis.totalDeliveryRiderPayout || 0);
                const afterFish = Math.round(kpis.pureSoldProfit);
                const afterDelivery = Math.round(afterFish + netDeliv);
                const afterRebate = Math.round(afterDelivery + periodSupplierRebate);
                const afterExpenses = Math.round(afterRebate - periodExpensesTotal);
                const afterSalary = Math.round(afterExpenses - periodSalaryTotal);
                const afterMortality = Math.round(afterSalary - periodMortalityCost);
                const afterWallet = Math.round(afterMortality - (ownerPersonalSpentMonth || 0));
                const fishTotalProcCost = kpis.guttedProcurementCost + kpis.nonGuttedCost;
                const isSingleDayView = period === "today" || period === "yesterday" || period === "date";

                return (
                  <div className="sm:col-span-2 lg:col-span-2 xl:col-span-2 p-4 sm:p-5 rounded-2xl bg-[#0a0a0a] border border-emerald-500/35 relative overflow-hidden flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                        <span className="text-emerald-300 font-black tracking-wider flex items-center gap-1.5">
                          <span>FINAL PROFIT · STEP-BY-STEP P&amp;L</span>
                          <span className="px-1.5 py-0.2 rounded bg-emerald-500/30 text-[9px] text-emerald-200 border border-emerald-400/50 font-black uppercase">
                            Net Net
                          </span>
                        </span>
                        <span className="material-symbols-outlined text-emerald-400 text-lg">account_balance_wallet</span>
                      </div>
                      <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                        {loading && entries.length === 0 ? (
                          <div className="h-7 w-28 bg-emerald-500/10 rounded animate-pulse" />
                        ) : (
                          <>
                            <span className={finalProfit >= 0 ? "text-emerald-400 font-bold text-lg" : "text-rose-400 font-bold text-lg"}>
                              {finalProfit >= 0 ? "₹" : "-₹"}
                            </span>
                            <span
                              className={`text-2xl sm:text-3xl font-semibold font-mono tabular-nums ${finalProfit >= 0 ? "text-white" : "text-rose-300"}`}
                              style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                            >
                              {Math.abs(finalProfit).toLocaleString("en-IN")}
                            </span>
                            <span className={`text-[11px] font-bold font-mono ml-1 ${finalProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {finalProfitMargin}% Margin
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Step-by-Step Running Balance Waterfall */}
                    <div className="mt-3 border-t border-[#222222]/90 pt-2.5 font-mono text-[10.5px] sm:text-[11px]">
                      <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1 text-[9.5px] uppercase tracking-wider text-slate-500 pb-1 border-b border-[#1c1c1c]">
                        <span>P&amp;L Step</span>
                        <span className="text-right">Add / Deduct</span>
                        <span className="text-right">Balance After</span>
                      </div>

                      <div className="divide-y divide-[#181818]">
                        {/* Step 1: Fish Sold Gross Profit */}
                        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 py-1.5 items-center">
                          <div className="min-w-0">
                            <span className="text-teal-300 font-bold block">1. Pure Fish Sold Profit</span>
                            <span className="text-[9.5px] text-slate-500 block truncate">
                              Fish Rev ₹{kpis.pureFishRevenue.toLocaleString("en-IN")} − Stock ₹{fishTotalProcCost.toLocaleString("en-IN")}
                              {kpis.periodWorkerLaborCost > 0 ? ` − Hist. Inc ₹${kpis.periodWorkerLaborCost.toLocaleString("en-IN")}` : ""}
                            </span>
                          </div>
                          <span className="text-teal-300 font-bold text-right tabular-nums">
                            {afterFish >= 0 ? `+₹${afterFish.toLocaleString("en-IN")}` : `-₹${Math.abs(afterFish).toLocaleString("en-IN")}`}
                          </span>
                          <span className="text-white font-bold text-right tabular-nums min-w-[74px]">
                            {afterFish >= 0 ? `₹${afterFish.toLocaleString("en-IN")}` : `-₹${Math.abs(afterFish).toLocaleString("en-IN")}`}
                          </span>
                        </div>

                        {/* Step 2: Delivery Costs & Customer Fee Net */}
                        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 py-1.5 items-center">
                          <div className="min-w-0">
                            <span className="text-blue-300 font-bold block">2. Delivery Cost &amp; Fee Net</span>
                            <span className="text-[9.5px] text-slate-500 block truncate">
                              Cust Paid +₹{kpis.totalCustomerDeliveryCollected.toLocaleString("en-IN")} − Riders/Staff ₹{kpis.totalDeliveryRiderPayout.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <span className={`font-bold text-right tabular-nums ${netDeliv < 0 ? "text-rose-400" : netDeliv > 0 ? "text-emerald-400" : "text-slate-500"}`}>
                            {netDeliv > 0 ? `+₹${netDeliv.toLocaleString("en-IN")}` : netDeliv < 0 ? `-₹${Math.abs(netDeliv).toLocaleString("en-IN")}` : "₹0"}
                          </span>
                          <span className="text-slate-200 font-bold text-right tabular-nums min-w-[74px]">
                            {afterDelivery >= 0 ? `₹${afterDelivery.toLocaleString("en-IN")}` : `-₹${Math.abs(afterDelivery).toLocaleString("en-IN")}`}
                          </span>
                        </div>

                        {/* Step 3: Khyber Volume Rebate (only when > 0) */}
                        {periodSupplierRebate > 0 && (
                          <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 py-1.5 items-center">
                            <div className="min-w-0">
                              <span className="text-emerald-300 font-bold block">3. Khyber Volume Rebate</span>
                              <span className="text-[9.5px] text-slate-500 block truncate">Supplier monthly volume bonus</span>
                            </div>
                            <span className="text-emerald-400 font-bold text-right tabular-nums">
                              +₹{periodSupplierRebate.toLocaleString("en-IN")}
                            </span>
                            <span className="text-slate-200 font-bold text-right tabular-nums min-w-[74px]">
                              {afterRebate >= 0 ? `₹${afterRebate.toLocaleString("en-IN")}` : `-₹${Math.abs(afterRebate).toLocaleString("en-IN")}`}
                            </span>
                          </div>
                        )}

                        {/* Step 4: Operational Expenses */}
                        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 py-1.5 items-center">
                          <div className="min-w-0">
                            <span className="text-rose-300 font-bold block">
                              {periodSupplierRebate > 0 ? "4." : "3."} Center Operational Expenses
                            </span>
                            <span className="text-[9.5px] text-slate-500 block truncate">
                              {filteredExpensesByPeriod.length} bills (Ice, Bags, Supplies, etc.)
                            </span>
                          </div>
                          <span className={`font-bold text-right tabular-nums ${periodExpensesTotal > 0 ? "text-rose-400" : "text-slate-500"}`}>
                            {periodExpensesTotal > 0 ? `-₹${periodExpensesTotal.toLocaleString("en-IN")}` : "₹0"}
                          </span>
                          <span className="text-slate-200 font-bold text-right tabular-nums min-w-[74px]">
                            {afterExpenses >= 0 ? `₹${afterExpenses.toLocaleString("en-IN")}` : `-₹${Math.abs(afterExpenses).toLocaleString("en-IN")}`}
                          </span>
                        </div>

                        {/* Step 5: Team Salary / Wages */}
                        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 py-1.5 items-center">
                          <div className="min-w-0">
                            <span className="text-sky-300 font-bold block">
                              {periodSupplierRebate > 0 ? "5." : "4."} Team Wages / Salary Paid
                            </span>
                            <span className="text-[9.5px] text-slate-500 block truncate">
                              {isSingleDayView ? "Deducted in Monthly/All P&L view" : "Worker A, Worker B & Archive accrued"}
                            </span>
                          </div>
                          <span className={`font-bold text-right tabular-nums ${periodSalaryTotal > 0 ? "text-rose-400" : "text-slate-500"}`}>
                            {periodSalaryTotal > 0 ? `-₹${periodSalaryTotal.toLocaleString("en-IN")}` : "₹0"}
                          </span>
                          <span className="text-slate-200 font-bold text-right tabular-nums min-w-[74px]">
                            {afterSalary >= 0 ? `₹${afterSalary.toLocaleString("en-IN")}` : `-₹${Math.abs(afterSalary).toLocaleString("en-IN")}`}
                          </span>
                        </div>

                        {/* Step 6: Aquarium Mortality Loss */}
                        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 py-1.5 items-center">
                          <div className="min-w-0">
                            <span className="text-rose-300 font-bold block">
                              {periodSupplierRebate > 0 ? "6." : "5."} Aquarium Mortality Loss
                            </span>
                            <span className="text-[9.5px] text-slate-500 block truncate">
                              {periodMortalityKg > 0 ? `${formatKg(periodMortalityKg)} Kg @ ₹${procurementAvgCost}/Kg` : "Zero dead fish loss"}
                            </span>
                          </div>
                          <span className={`font-bold text-right tabular-nums ${periodMortalityCost > 0 ? "text-rose-400" : "text-slate-500"}`}>
                            {periodMortalityCost > 0 ? `-₹${periodMortalityCost.toLocaleString("en-IN")}` : "₹0"}
                          </span>
                          <span className={`font-black text-right tabular-nums min-w-[74px] ${afterMortality >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                            {afterMortality >= 0 ? `₹${afterMortality.toLocaleString("en-IN")}` : `-₹${Math.abs(afterMortality).toLocaleString("en-IN")}`}
                          </span>
                        </div>

                        {/* Final Net Operating Profit Row */}
                        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 pt-2 pb-1 items-center border-t-2 border-emerald-500/40 bg-emerald-950/20 px-1.5 rounded-lg mt-1">
                          <span className="text-emerald-300 font-black uppercase tracking-wider text-[10px]">
                            = Final Operating Net Profit
                          </span>
                          <span className="text-[10px] text-emerald-400 font-bold text-right">
                            {finalProfitMargin}%
                          </span>
                          <span className={`text-sm font-black text-right tabular-nums min-w-[74px] ${afterMortality >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                            {afterMortality >= 0 ? `₹${afterMortality.toLocaleString("en-IN")}` : `-₹${Math.abs(afterMortality).toLocaleString("en-IN")}`}
                          </span>
                        </div>
                      </div>

                      {ownerPersonalSpentMonth > 0 && (
                        <div
                          onClick={() => setKpiCategory("wallet")}
                          className="grid grid-cols-[1fr_auto_auto] gap-x-3 text-purple-300 font-bold text-[10.5px] bg-purple-950/40 hover:bg-purple-900/50 px-2 py-1.5 rounded-lg border border-purple-500/30 cursor-pointer transition-all mt-2 items-center"
                          title="Click to open Owner Personal Wallet & Drawings"
                        >
                          <span className="flex items-center gap-1 min-w-0 truncate">
                            <span className="material-symbols-outlined text-[13px] text-purple-400">account_balance_wallet</span>
                            <span>Less: Owner Wallet Drawings</span>
                          </span>
                          <span className="text-rose-300 text-right tabular-nums">-₹{ownerPersonalSpentMonth.toLocaleString("en-IN")}</span>
                          <span className="text-white text-right tabular-nums min-w-[74px]">
                            {afterWallet >= 0 ? `₹${afterWallet.toLocaleString("en-IN")}` : `-₹${Math.abs(afterWallet).toLocaleString("en-IN")}`}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Mode of Payment EOD Audit Breakdown (Cash, HDFC, JK Bank, Cashfree, Split, Credit) */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-[#080808] border border-[#222222] space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-cyan-400 text-lg">account_balance_wallet</span>
                  <div>
                    <h4 className="text-xs font-bold text-white uppercase font-mono tracking-wider">
                      Mode of Payment Breakdown (EOD Channel Audit)
                    </h4>
                    <p className="text-[10.5px] text-slate-400 font-mono">
                      Exact channel reconciliation: Cash Drawer, Banks, POS &amp; Khata · Click any card to filter ledger
                    </p>
                  </div>
                </div>
                {filterPayment !== "all" && (
                  <button
                    type="button"
                    onClick={() => setFilterPayment("all")}
                    className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-cyan-300 text-[10.5px] font-mono font-bold transition-all cursor-pointer flex items-center gap-1 border border-zinc-700"
                  >
                    <span>Clear Filter ({filterPayment})</span>
                    <span className="material-symbols-outlined text-xs">close</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {/* 1. Cash (Counter Drawer + Split Cash) */}
                <button
                  type="button"
                  onClick={() => setFilterPayment(filterPayment === "Cash" ? "all" : "Cash")}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    filterPayment === "Cash"
                      ? "bg-teal-500/20 border-teal-400 ring-1 ring-teal-400/40 shadow-md shadow-teal-950/40"
                      : "bg-[#0f0f0f] border-[#222222] hover:border-teal-500/50"
                  }`}
                  title="Filter ledger to Cash Drawer & Split Cash"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-teal-300 font-bold flex items-center gap-1">
                      <span>💵</span>
                      <span>Total Cash</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{kpis.cashCount} txns</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-lg sm:text-xl font-bold font-mono text-white">
                      ₹{kpis.cashRevenue.toLocaleString("en-IN")}
                    </div>
                    <div className="text-[10px] text-teal-300/80 font-mono mt-0.5 truncate">
                      Drawer + Split Cash
                    </div>
                  </div>
                </button>

                {/* 2. HDFC Bank (SmartHub / UPI) */}
                <button
                  type="button"
                  onClick={() => setFilterPayment(filterPayment === "HDFC Bank" ? "all" : "HDFC Bank")}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    filterPayment === "HDFC Bank"
                      ? "bg-indigo-500/20 border-indigo-400 ring-1 ring-indigo-400/40 shadow-md shadow-indigo-950/40"
                      : "bg-[#0f0f0f] border-[#222222] hover:border-indigo-500/50"
                  }`}
                  title="Filter ledger to HDFC Bank SmartHub / UPI"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-indigo-300 font-bold flex items-center gap-1">
                      <span>🏦</span>
                      <span>HDFC Bank</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{kpis.hdfcCount} txns</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-lg sm:text-xl font-bold font-mono text-white">
                      ₹{kpis.hdfcRevenue.toLocaleString("en-IN")}
                    </div>
                    <div className="text-[10px] text-indigo-300/80 font-mono mt-0.5 truncate">
                      SmartHub / UPI
                    </div>
                  </div>
                </button>

                {/* 3. JK Bank (mPay / QR) */}
                <button
                  type="button"
                  onClick={() => setFilterPayment(filterPayment === "JK Bank" ? "all" : "JK Bank")}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    filterPayment === "JK Bank"
                      ? "bg-blue-500/20 border-blue-400 ring-1 ring-blue-400/40 shadow-md shadow-blue-950/40"
                      : "bg-[#0f0f0f] border-[#222222] hover:border-blue-500/50"
                  }`}
                  title="Filter ledger to JK Bank mPay / Transfer"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-blue-300 font-bold flex items-center gap-1">
                      <span>🏛️</span>
                      <span>JK Bank</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{kpis.jkBankCount} txns</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-lg sm:text-xl font-bold font-mono text-white">
                      ₹{kpis.jkBankRevenue.toLocaleString("en-IN")}
                    </div>
                    <div className="text-[10px] text-blue-300/80 font-mono mt-0.5 truncate">
                      mPay / Transfer
                    </div>
                  </div>
                </button>

                {/* 4. Cashfree (Link / QR) */}
                <button
                  type="button"
                  onClick={() => setFilterPayment(filterPayment === "Cashfree" ? "all" : "Cashfree")}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    filterPayment === "Cashfree"
                      ? "bg-purple-500/20 border-purple-400 ring-1 ring-purple-400/40 shadow-md shadow-purple-950/40"
                      : "bg-[#0f0f0f] border-[#222222] hover:border-purple-500/50"
                  }`}
                  title="Filter ledger to Cashfree Payment Links & QR"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-purple-300 font-bold flex items-center gap-1">
                      <span>⚡</span>
                      <span>Cashfree</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{kpis.cashfreeCount} txns</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-lg sm:text-xl font-bold font-mono text-white">
                      ₹{kpis.cashfreeRevenue.toLocaleString("en-IN")}
                    </div>
                    <div className="text-[10px] text-purple-300/80 font-mono mt-0.5 truncate">
                      POS / Instant QR
                    </div>
                  </div>
                </button>

                {/* 5. Split Payments */}
                <button
                  type="button"
                  onClick={() => setFilterPayment(filterPayment === "Split" ? "all" : "Split")}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    filterPayment === "Split"
                      ? "bg-cyan-500/20 border-cyan-400 ring-1 ring-cyan-400/40 shadow-md shadow-cyan-950/40"
                      : "bg-[#0f0f0f] border-[#222222] hover:border-cyan-500/50"
                  }`}
                  title="Filter ledger to Split Payments"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-cyan-300 font-bold flex items-center gap-1">
                      <span>🔀</span>
                      <span>Split Volume</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{kpis.splitCount} orders</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-lg sm:text-xl font-bold font-mono text-white">
                      ₹{kpis.splitTotalRevenue.toLocaleString("en-IN")}
                    </div>
                    <div className="text-[9.5px] text-cyan-300/80 font-mono mt-0.5 truncate">
                      ₹{kpis.splitCashRevenue} C + ₹{kpis.splitOnlineRevenue} On
                    </div>
                  </div>
                </button>

                {/* 6. Credit (Khata) */}
                <button
                  type="button"
                  onClick={() => setFilterPayment(filterPayment === "Credit" ? "all" : "Credit")}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    filterPayment === "Credit"
                      ? "bg-amber-500/20 border-amber-400 ring-1 ring-amber-400/40 shadow-md shadow-amber-950/40"
                      : "bg-[#0f0f0f] border-[#222222] hover:border-amber-500/50"
                  }`}
                  title="Filter ledger to Khata / Pending Credit"
                >
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-amber-300 font-bold flex items-center gap-1">
                      <span>📒</span>
                      <span>Credit Due</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{kpis.creditCount} sales</span>
                  </div>
                  <div className="mt-2">
                    <div className="text-lg sm:text-xl font-bold font-mono text-white">
                      ₹{kpis.creditPendingTotal.toLocaleString("en-IN")}
                    </div>
                    <div className="text-[10px] text-amber-300/80 font-mono mt-0.5 truncate">
                      Khata Ledger Pending
                    </div>
                  </div>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════
            SECTION 2: TEAM COMPENSATION, ₹9/KM DELIVERY & OFF DAYS
            ══════════════════════════════════════════════════════════ */}
        {isAdmin && showAdminCards && (kpiCategory === "staff" || kpiCategory === "all") && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2 text-xs font-mono font-bold text-purple-400 uppercase tracking-wider">
                <span className="material-symbols-outlined text-sm">groups</span>
                <span>Section 2: Team Compensation, Delivery Mileage &amp; Off Days</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-[#2a2a2a] text-[10.5px] font-mono text-slate-300">
                  🖥️ Terminal: <strong className="text-cyan-300">{OFFICE_LAPTOP_LABEL}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setWorkerNamesOpen((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 border border-purple-500/40 text-[11px] font-bold font-mono cursor-pointer transition-all"
                >
                  <span className="material-symbols-outlined text-sm">manage_accounts</span>
                  <span>{workerNamesOpen ? "Close Team Setup" : "Manage Worker Names & Rates"}</span>
                </button>
              </div>
            </div>

            {/* Inline Team Setup Panel (Rename Worker A / Worker B, Base ₹11,500, 4 Free Off Days, ₹9/Km) */}
            {workerNamesOpen && (
              <form
                onSubmit={handleSaveWorkerNamesAndRates}
                className="p-4 rounded-2xl bg-[#070b14] border border-purple-500/40 space-y-3 animate-in fade-in"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e2638] pb-2">
                  <div>
                    <h4 className="text-xs font-bold font-mono uppercase tracking-wider text-purple-300">
                      Configure Vending Center Team (Dec 19, 2026 Onwards)
                    </h4>
                    <p className="text-[10.5px] text-slate-400 font-mono">
                      Login account <code className="text-cyan-300">work.suhail007@gmail.com</code> operates as{" "}
                      <strong>{OFFICE_LAPTOP_LABEL}</strong>; either worker selects their name when logging entries.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(["worker_a", "worker_b"] as const).map((wKey, idx) => {
                    const draft = workerNamesDraft[wKey];
                    return (
                      <div key={wKey} className="p-3 rounded-xl bg-black border border-[#222222] space-y-2">
                        <span className="text-[10px] font-mono font-bold uppercase text-sky-300 block">
                          Slot {idx === 0 ? "A" : "B"} ({wKey === "worker_a" ? "Worker A" : "Worker B"})
                        </span>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="col-span-2">
                            <label className="text-[9.5px] text-slate-400 font-mono uppercase block mb-0.5">Display Name</label>
                            <input
                              type="text"
                              value={draft.name}
                              onChange={(e) =>
                                setWorkerNamesDraft((prev) => ({
                                  ...prev,
                                  [wKey]: { ...prev[wKey], name: e.target.value },
                                }))
                              }
                              required
                              className="w-full px-2.5 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-lg text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <div>
                            <label className="text-[9.5px] text-slate-400 font-mono uppercase block mb-0.5">Monthly Salary (₹)</label>
                            <input
                              type="number"
                              value={draft.base_monthly_salary}
                              onChange={(e) =>
                                setWorkerNamesDraft((prev) => ({
                                  ...prev,
                                  [wKey]: { ...prev[wKey], base_monthly_salary: e.target.value },
                                }))
                              }
                              required
                              className="w-full px-2.5 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-lg text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <div>
                            <label className="text-[9.5px] text-slate-400 font-mono uppercase block mb-0.5">Free Off Days / Mo</label>
                            <input
                              type="number"
                              min="0"
                              value={draft.free_off_days_per_month}
                              onChange={(e) =>
                                setWorkerNamesDraft((prev) => ({
                                  ...prev,
                                  [wKey]: { ...prev[wKey], free_off_days_per_month: e.target.value },
                                }))
                              }
                              required
                              className="w-full px-2.5 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-lg text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <div>
                            <label className="text-[9.5px] text-slate-400 font-mono uppercase block mb-0.5">Delivery Mileage Rate (₹/Km)</label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={draft.per_km_delivery_rate}
                              onChange={(e) =>
                                setWorkerNamesDraft((prev) => ({
                                  ...prev,
                                  [wKey]: { ...prev[wKey], per_km_delivery_rate: e.target.value },
                                }))
                              }
                              required
                              className="w-full px-2.5 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-lg text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <div>
                            <label className="text-[9.5px] text-slate-400 font-mono uppercase block mb-0.5">Join Date</label>
                            <input
                              type="date"
                              value={draft.join_date}
                              onChange={(e) =>
                                setWorkerNamesDraft((prev) => ({
                                  ...prev,
                                  [wKey]: { ...prev[wKey], join_date: e.target.value },
                                }))
                              }
                              required
                              className="w-full px-2.5 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-lg text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setWorkerNamesOpen(false)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingWorkerNames}
                    className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold font-mono cursor-pointer shadow"
                  >
                    {savingWorkerNames ? "Saving…" : "Save Worker Names & Rates"}
                  </button>
                </div>
              </form>
            )}

            {/* 1. Primary Active Worker: Abdul Hamid (Jan 1, 2027 Onwards — ₹11,000/mo + ₹5/Kg Gutting) */}
            <StaffIncentiveCard
              isAdmin={true}
              workerName={abdulHamidConfig.name}
              todayStr={getTodayDate()}
              todayGuttedKg={abdulHamidIncentiveStats.todayGuttedKg}
              todayEarned={abdulHamidIncentiveStats.todayEarned}
              todayRate={abdulHamidConfig.gutting_rate_per_kg ?? ABDUL_HAMID_INCENTIVE_PER_KG}
              allTimeEarned={abdulHamidIncentiveStats.allTimeEarned}
              allTimeGuttedKg={abdulHamidIncentiveStats.allTimeGuttedKg}
              allTimeSelfCleanedKg={abdulHamidIncentiveStats.allTimeSelfCleanedKg}
              totalPaid={abdulHamidIncentiveStats.totalPaid}
              balanceRemaining={abdulHamidIncentiveStats.balanceRemaining}
              surplusCredit={abdulHamidIncentiveStats.surplusCredit}
              lastPayout={abdulHamidIncentiveStats.lastPayout}
              thisMonthKey={abdulHamidIncentiveStats.thisMonthKey}
              thisMonthLabel={abdulHamidIncentiveStats.thisMonthLabel}
              thisMonthEarned={abdulHamidIncentiveStats.thisMonthEarned}
              thisMonthGuttedKg={abdulHamidIncentiveStats.thisMonthGuttedKg}
              thisMonthPaid={abdulHamidIncentiveStats.thisMonthPaid}
              prevMonthKey={abdulHamidIncentiveStats.prevMonthKey}
              prevMonthLabel={abdulHamidIncentiveStats.prevMonthLabel}
              prevMonthEarned={abdulHamidIncentiveStats.prevMonthEarned}
              prevMonthGuttedKg={abdulHamidIncentiveStats.prevMonthGuttedKg}
              prevMonthPaid={abdulHamidIncentiveStats.prevMonthPaid}
              monthWiseIncentives={abdulHamidIncentiveStats.monthWiseIncentives}
              payoutsList={abdulHamidIncentiveStats.payoutsList}
              salaryPaymentsList={abdulHamidSalaryStats.payments}
              salaryStats={abdulHamidSalaryStats}
              onOpenPayoutModal={() => {
                setPayoutModalCategory("gutting_incentive");
                setPayoutWorkerTarget("abdul_hamid");
                setPayoutFormRecipient(abdulHamidConfig.name);
                setPayoutFormAmount(
                  abdulHamidIncentiveStats.balanceRemaining > 0
                    ? String(abdulHamidIncentiveStats.balanceRemaining)
                    : ""
                );
                setPayoutModalOpen(true);
              }}
              onOpenLeaveModal={() => {
                setLeaveModalWorkerId("abdul_hamid");
                setLeaveModalOpen(true);
              }}
              onOpenSalaryModal={() => {
                setSelectedSalaryWorkerId("abdul_hamid");
                setBaseSalaryInput(String(abdulHamidConfig.base_monthly_salary || 11000));
                setSalaryModalOpen(true);
              }}
            />

            {/* 2. Collapsible Archive: Tariq & Mohd. Amin (New) (Dec 19 – Dec 31, 2026) */}
            <div className="rounded-2xl bg-[#07090e] border border-[#222222] overflow-hidden">
              <button
                type="button"
                onClick={() => setTeamArchiveOpen((p) => !p)}
                className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 font-mono">
                  <span className="material-symbols-outlined text-slate-400 text-base">inventory_2</span>
                  <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Archived Team: Tariq &amp; Mohd. Amin (New) (Dec 19 – {TEAM_AB_CUTOFF_DATE})
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 text-[10px]">
                    Preserved for Expense &amp; P&amp;L History
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
                  {activeWorkersSummary.map((ws) => (
                    <span key={ws.worker.id}>
                      {ws.worker.name}:{" "}
                      <strong className={ws.monthBalanceDue > 0 ? "text-amber-300" : "text-emerald-400"}>
                        ₹{ws.allTimePaid.toLocaleString("en-IN")} {ws.monthBalanceDue > 0 ? `(${ws.monthBalanceDue} Due)` : "✓"}
                      </strong>
                    </span>
                  ))}
                  <span>•</span>
                  <span>
                    Mileage Due:{" "}
                    <strong className={totalWorkersDeliveryBalanceDue > 0 ? "text-amber-300" : "text-emerald-400"}>
                      ₹{totalWorkersDeliveryBalanceDue.toLocaleString("en-IN")}
                    </strong>
                  </span>
                  <span className="material-symbols-outlined text-slate-400 text-lg">
                    {teamArchiveOpen ? "expand_less" : "expand_more"}
                  </span>
                </div>
              </button>

              {teamArchiveOpen && (
                <div className="p-4 pt-2 border-t border-[#1d1d1d] space-y-4">
                  <WorkerDeliveryMileageCard
                    workers={activeWorkers}
                    entries={entries}
                    payouts={payouts}
                    todayStr={getTodayDate()}
                    activeMonthKey={salaryStats.activeMonthKey}
                    activeMonthLabel={salaryStats.currentMonthLabel}
                    onOpenMileagePayoutModal={(wId) => {
                      const w = activeWorkers.find((x) => x.id === wId);
                      const due = workersDeliveryStats.find((s) => s.worker.id === wId)?.balanceDue || 0;
                      setPayoutModalCategory("delivery_mileage");
                      setMileagePayoutTarget(wId);
                      setPayoutFormRecipient(w?.name || (wId === "worker_a" ? "Worker A" : "Worker B"));
                      setPayoutFormAmount(due > 0 ? String(due) : "");
                      setPayoutModalOpen(true);
                    }}
                    onDeleteMileagePayout={handleDeletePayout}
                  />

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                    {activeWorkersSummary.map(({ worker, attendance, monthPaid, allTimePaid, monthBalanceDue }) => (
                      <div
                        key={worker.id}
                        className="p-4 rounded-2xl bg-gradient-to-br from-sky-950/45 via-slate-900/95 to-slate-950 border border-sky-500/40 shadow-xl shadow-sky-950/15 flex flex-col justify-between gap-3"
                      >
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                            <span className="text-sky-300 font-bold flex items-center gap-1.5">
                              <span className="material-symbols-outlined text-sky-400 text-base">badge</span>
                              <span className="uppercase">{worker.name}</span>
                              <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-[10px] text-sky-200 border border-sky-500/30">
                                ₹{worker.base_monthly_salary.toLocaleString("en-IN")}/mo
                              </span>
                              {attendance.isJoinMonth && (
                                <span
                                  className="px-2 py-0.5 rounded-full bg-purple-500/20 text-[10px] text-purple-200 border border-purple-500/30"
                                  title={`Joined ${worker.join_date}: ${attendance.activeDays}/${attendance.daysInMonth} days`}
                                >
                                  {new Date(`${worker.join_date}T00:00:00`).toLocaleDateString("en-US", { month: "short" })} {Number((worker.join_date || "2026-12-19").slice(8, 10))}–{attendance.daysInMonth} Pro-Rata: ₹{attendance.proRatedBase.toLocaleString("en-IN")}
                                </span>
                              )}
                            </span>
                            <span
                              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                                attendance.excessOffDays > 0
                                  ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                                  : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                              }`}
                            >
                              Off: {attendance.totalOffDays} / {attendance.freeOffDaysAllowed} Free
                            </span>
                          </div>

                          <div className="mt-2.5 flex items-baseline gap-2 flex-wrap">
                            <div className="flex items-baseline gap-1">
                              <span className="text-sky-400 font-bold text-lg">₹</span>
                              <span
                                className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                                style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                              >
                                {monthPaid.toLocaleString("en-IN")}
                              </span>
                              <span className="text-xs text-slate-400 font-mono ml-1">paid ({salaryStats.currentMonthLabel})</span>
                            </div>
                            <span
                              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                                attendance.isPostEndMonth
                                  ? "bg-slate-800 text-slate-300 border border-slate-700"
                                  : attendance.isPreJoinMonth
                                  ? "bg-slate-800 text-slate-400 border border-slate-700"
                                  : monthBalanceDue > 0
                                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                                  : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                              }`}
                            >
                              {attendance.isPostEndMonth
                                ? `Left ${TEAM_AB_CUTOFF_DATE} ✓`
                                : attendance.isPreJoinMonth
                                ? `Starts ${new Date(`${worker.join_date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                                : monthBalanceDue > 0
                                ? `₹${monthBalanceDue.toLocaleString("en-IN")} Due`
                                : "Settled ✓"}
                            </span>
                          </div>
                        </div>

                        <div className="text-[11px] font-mono text-slate-400 border-t border-[#222222]/80 pt-2.5 space-y-2">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sky-200/90">
                            <span>
                              Net Payable: <strong className="text-white">₹{attendance.effectiveSalary.toLocaleString("en-IN")}</strong>
                            </span>
                            {(attendance.excessOffDays > 0 || attendance.forcedUnpaidDays > 0) && (
                              <>
                                <span>•</span>
                                <span className="text-rose-300 font-bold">
                                  -{attendance.excessOffDays + attendance.forcedUnpaidDays} unpaid/excess day(s) × ₹{attendance.dailyDeductionRate} = -₹{attendance.deductionAmount.toLocaleString("en-IN")}
                                </span>
                              </>
                            )}
                            <span>•</span>
                            <span className="text-slate-400">All-time Paid: ₹{allTimePaid.toLocaleString("en-IN")}</span>
                          </div>

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setLeaveModalWorkerId(worker.id);
                                setLeaveModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-xs font-bold font-mono transition-all cursor-pointer active:scale-95"
                            >
                              <span className="material-symbols-outlined text-sm">event_busy</span>
                              <span>Off Log ({attendance.totalOffDays})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSalaryWorkerId(worker.id);
                                setBaseSalaryInput(String(worker.base_monthly_salary));
                                setSalaryModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/40 text-xs font-bold font-mono transition-all cursor-pointer active:scale-95"
                            >
                              <span className="material-symbols-outlined text-sm">account_balance_wallet</span>
                              <span>Salary History</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 3. Collapsible Archive: Previous Mohd Amin Historical Records (Till Dec 18, 2026) */}
            <div className="rounded-2xl bg-[#07090e] border border-[#222222] overflow-hidden">
              <button
                type="button"
                onClick={() => setAminArchiveOpen((p) => !p)}
                className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 font-mono">
                  <span className="material-symbols-outlined text-slate-400 text-base">inventory_2</span>
                  <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Previous Mohd Amin — Archived Ledger (Till {MOHD_AMIN_CUTOFF_DATE})
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 text-[10px]">
                    Preserved for Profit &amp; P&amp;L History
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
                  <span>
                    Gutting Due:{" "}
                    <strong className={incentiveStats.balanceRemaining > 0 ? "text-amber-300" : "text-emerald-400"}>
                      ₹{incentiveStats.balanceRemaining.toLocaleString("en-IN")}
                    </strong>
                  </span>
                  <span>•</span>
                  <span>Salary Paid: <strong className="text-slate-200">₹{salaryStats.allTimePaid.toLocaleString("en-IN")}</strong></span>
                  <span className="material-symbols-outlined text-slate-400 text-lg">
                    {aminArchiveOpen ? "expand_less" : "expand_more"}
                  </span>
                </div>
              </button>

              {aminArchiveOpen && (
                <div className="p-4 pt-1 border-t border-[#1d1d1d] space-y-3">
                  <StaffIncentiveCard
                    isAdmin={true}
                    workerName={salaryConfig.worker_name || "Mohd Amin"}
                    todayStr={getTodayDate()}
                    todayGuttedKg={incentiveStats.todayGuttedKg}
                    todayEarned={incentiveStats.todayEarned}
                    todayRate={INCENTIVE_RATE_PER_KG}
                    allTimeEarned={incentiveStats.allTimeEarned}
                    allTimeGuttedKg={incentiveStats.allTimeGuttedKg}
                    allTimeSelfCleanedKg={incentiveStats.allTimeSelfCleanedKg}
                    totalPaid={incentiveStats.totalPaid}
                    balanceRemaining={incentiveStats.balanceRemaining}
                    surplusCredit={incentiveStats.surplusCredit}
                    lastPayout={incentiveStats.lastPayout}
                    thisMonthKey={incentiveStats.thisMonthKey}
                    thisMonthLabel={incentiveStats.thisMonthLabel}
                    thisMonthEarned={incentiveStats.thisMonthEarned}
                    thisMonthGuttedKg={incentiveStats.thisMonthGuttedKg}
                    thisMonthPaid={incentiveStats.thisMonthPaid}
                    prevMonthKey={incentiveStats.prevMonthKey}
                    prevMonthLabel={incentiveStats.prevMonthLabel}
                    prevMonthEarned={incentiveStats.prevMonthEarned}
                    prevMonthGuttedKg={incentiveStats.prevMonthGuttedKg}
                    prevMonthPaid={incentiveStats.prevMonthPaid}
                    monthWiseIncentives={incentiveStats.monthWiseIncentives}
                    payoutsList={incentiveStats.payoutsList}
                    salaryPaymentsList={salaryPayments.filter((p) =>
                      doesRecordBelongToWorker(p, "mohd_amin", salaryConfig.worker_name || "Mohd Amin")
                    )}
                    salaryStats={salaryStats}
                    onOpenPayoutModal={() => {
                      setPayoutModalCategory("gutting_incentive");
                      setPayoutWorkerTarget("mohd_amin");
                      setPayoutFormRecipient(salaryConfig.worker_name || "Mohd Amin");
                      setPayoutFormAmount(
                        incentiveStats.balanceRemaining > 0 ? String(incentiveStats.balanceRemaining) : ""
                      );
                      setPayoutModalOpen(true);
                    }}
                    onOpenLeaveModal={() => {
                      setLeaveModalWorkerId("mohd_amin");
                      setLeaveModalOpen(true);
                    }}
                    onOpenSalaryModal={() => {
                      setSelectedSalaryWorkerId("mohd_amin");
                      setBaseSalaryInput(String(salaryConfig.base_monthly_salary || 10500));
                      setSalaryModalOpen(true);
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}
    </div>

      {/* ══════════════════════════════════════════════════════════
          AQUARIUM BIOMASS STOCK TRACKER — Flash Cards + Log
          Visible to Admin only. Shows live stock remaining in aquarium.
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && showAdminCards && (kpiCategory === "aquarium" || kpiCategory === "all") && (
        <div className="space-y-3 animate-in fade-in duration-200">
          {kpiCategory === "all" && (
            <div className="flex items-center gap-2 text-xs font-mono font-bold text-blue-400 uppercase tracking-wider pt-1">
              <span className="material-symbols-outlined text-sm">water</span>
              <span>Section 3: Aquarium Live Biomass &amp; Mortality</span>
            </div>
          )}
          {/* Section Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-blue-400 text-base">set_meal</span>
              <span className="text-[11px] font-black uppercase tracking-widest text-blue-300 font-mono">
                Aquarium Live Stock
              </span>
              {!stockTableAvailable && (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-mono font-bold">
                  Run SQL to enable
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSupplierRebatesOpen((p) => !p)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold transition-all cursor-pointer ${
                  supplierRebatesOpen
                    ? "bg-blue-600 text-white border-blue-500 shadow-md shadow-blue-500/30"
                    : "bg-[#0a0a0a]/80 hover:bg-slate-800 text-blue-300 border-blue-500/30"
                }`}
                title="Toggle Khyber Aquaculture Volume Rebate Tracker & Credit Ledger"
              >
                <span className="material-symbols-outlined text-xs">
                  {supplierRebatesOpen ? "expand_less" : "expand_more"}
                </span>
                <span>🏢 Khyber Rebates</span>
                <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9.5px]">
                  ₹3,020 Credit
                </span>
              </button>
              <button
                type="button"
                onClick={() => setStockLogOpen((p) => !p)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0a0a0a]/80 hover:bg-slate-800 text-slate-300 border border-[#333333]/60 text-[11px] font-mono font-bold transition-all cursor-pointer"
                title="Toggle procurement log"
              >
                <span className="material-symbols-outlined text-xs">
                  {stockLogOpen ? "expand_less" : "expand_more"}
                </span>
                {stockLogOpen ? "Hide" : "Show"} Stock ({stockEntries.length})
              </button>
              <button
                type="button"
                onClick={() => setShowMortalityTable((p) => !p)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0a0a0a]/80 hover:bg-slate-800 text-rose-300 border border-rose-500/30 text-[11px] font-mono font-bold transition-all cursor-pointer"
                title="Toggle mortality & scrap loss table"
              >
                <span className="material-symbols-outlined text-xs">
                  {showMortalityTable ? "expand_less" : "expand_more"}
                </span>
                {showMortalityTable ? "Hide" : "Show"} Mortality ({mortalityEntries.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setStockFormDate(getTodayDate());
                  setStockFormTime(getCurrentTime());
                  setStockModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white text-[11px] font-black uppercase tracking-wider transition-all shadow-lg shadow-blue-500/20 cursor-pointer active:scale-95"
              >
                <span className="material-symbols-outlined text-sm">add</span>
                Log Stock
              </button>
              <button
                type="button"
                onClick={() => setMortalityModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-red-500 hover:from-rose-500 hover:to-red-400 text-white text-[11px] font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-500/20 cursor-pointer active:scale-95"
              >
                <span className="material-symbols-outlined text-sm">emergency</span>
                Log Mortality
              </button>
            </div>
          </div>

          {/* 🏢 Dedicated Khyber Aquaculture Volume Rebate & Slab Intelligence System */}
          {supplierRebatesOpen && (
            <div className="animate-in fade-in duration-200">
              <SupplierRebateTracker
                onRebateUpdated={() => {
                  fetchStockEntries();
                  fetchSupplierRebates();
                }}
                currentFilterMonth={selectedMonth}
                monthWiseData={monthWiseData}
                onFilterToMonth={(mKey) => {
                  setPeriod("month");
                  setSelectedMonth(mKey);
                }}
              />
            </div>
          )}

          {/* Flash Cards Row — 6 cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-3.5">

            {/* Card 1: Live Stock Remaining in Aquarium */}
            <div className={`p-3.5 sm:p-4 rounded-2xl border shadow-xl relative overflow-hidden flex flex-col justify-between ${
              aquariumStock.isOutOfStock
                ? "bg-gradient-to-br from-amber-950/40 via-slate-900/90 to-slate-900 border-amber-500/40 shadow-amber-950/20"
                : "bg-gradient-to-br from-blue-950/50 via-slate-900/90 to-slate-900 border-blue-500/40 shadow-blue-950/20"
            }`}>
              <div>
                <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                  <span className={aquariumStock.isOutOfStock ? "text-amber-300 font-bold flex items-center gap-1.5" : "text-blue-300 font-bold"}>
                    <span>LIVE IN AQUARIUM</span>
                    {aquariumStock.isOutOfStock && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-bold">
                        OUT OF STOCK
                      </span>
                    )}
                  </span>
                  <span className={`material-symbols-outlined text-lg ${aquariumStock.isOutOfStock ? "text-amber-400" : "text-blue-400"}`}>
                    {aquariumStock.isOutOfStock ? "inventory_2" : "water"}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline gap-2 min-h-[32px]">
                  {(stockLoading && stockEntries.length === 0) || (loading && entries.length === 0) ? (
                    <div className="h-7 w-28 bg-blue-500/10 rounded animate-pulse" />
                  ) : (
                    <>
                      <span
                        className={`text-2xl sm:text-3xl font-semibold font-mono tabular-nums ${aquariumStock.isOutOfStock ? "text-amber-300" : "text-white"}`}
                        style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                      >
                        {formatKg(aquariumStock.remainingKg)}
                      </span>
                      <span className={`${aquariumStock.isOutOfStock ? "text-amber-400" : "text-blue-400"} font-bold font-mono text-sm`}>Kg</span>
                      {aquariumStock.isOutOfStock && (
                        <span className="text-[10px] font-mono text-slate-400 ml-auto">
                          Tank Empty (10th Oct)
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
              <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2 space-y-1">
                {isAdmin && aquariumStock.surplusKg > 0 && (
                  <div className="flex items-center justify-between text-[10.5px] bg-emerald-500/15 border border-emerald-500/30 rounded px-1.5 py-0.5 text-emerald-300 font-bold shadow-sm">
                    <span>🎁 All-Time Surplus Dispatched:</span>
                    <span>+{formatKg(aquariumStock.surplusKg)} Kg (+₹{aquariumStock.surplusPureProfit.toLocaleString("en-IN")})</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Procured:</span>
                  <span className="text-blue-200 font-bold">
                    {stockLoading && stockEntries.length === 0 ? "..." : `${formatKg(aquariumStock.totalProcuredKg)} Kg`}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="text-rose-400">
                    Mortality: {stockLoading && stockEntries.length === 0 ? "..." : `-${formatKg(aquariumStock.totalMortalityKg)} Kg`}
                  </span>
                  <span className="text-slate-500">
                    {stockLoading && stockEntries.length === 0 ? "..." : `₹${aquariumStock.avgCostPerKg}/Kg`}
                  </span>
                </div>
              </div>
            </div>

            {/* Card 2: Gone from Aquarium (Sold) */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-rose-950/40 via-slate-900/80 to-slate-900 border border-rose-500/30 shadow-xl shadow-rose-950/20 relative overflow-hidden flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                  <span className="text-rose-300 font-bold">GONE · SOLD OUT</span>
                  <span className="material-symbols-outlined text-rose-400 text-lg">output</span>
                </div>
                <div className="mt-2 flex items-baseline gap-2 min-h-[32px]">
                  <span
                    className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                    style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                  >
                    {formatKg(aquariumStock.soldKg)}
                  </span>
                  <span className="text-rose-400 font-bold font-mono text-sm">Kg</span>
                </div>
              </div>
              <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-rose-300/80">Dispatched all-time</span>
                  <span className="text-rose-200 font-bold">
                    {aquariumStock.totalProcuredKg > 0
                      ? `${((aquariumStock.soldKg / aquariumStock.totalProcuredKg) * 100).toFixed(1)}%`
                      : "—"}
                  </span>
                </div>
                <div className="text-[10.5px] text-slate-500">of total procured stock</div>
              </div>
            </div>

            {/* Card 3: Value if Sold as Gutted */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                  <span className="text-emerald-300 font-bold">VALUE · IF GUTTED</span>
                  <span className="material-symbols-outlined text-emerald-400 text-lg">set_meal</span>
                </div>
                <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                  <span className="text-emerald-400 font-bold text-lg">₹</span>
                  <span
                    className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                    style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                  >
                    {aquariumStock.valueIfGutted.toLocaleString("en-IN")}
                  </span>
                </div>
              </div>
              <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span>{formatKg(aquariumStock.remainingKg)} Kg remaining</span>
                  <span className="text-emerald-300">@ ₹{guttedPrice}/Kg</span>
                </div>
                <div className="text-[10.5px] text-slate-500">At current Gutted sell rate</div>
              </div>
            </div>

            {/* Card 4: Value if Sold as Non-Gutted */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                  <span className="text-cyan-300 font-bold">VALUE · IF NON-GUTTED</span>
                  <span className="material-symbols-outlined text-cyan-400 text-lg">phishing</span>
                </div>
                <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                  <span className="text-cyan-400 font-bold text-lg">₹</span>
                  <span
                    className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                    style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                  >
                    {aquariumStock.valueIfNonGutted.toLocaleString("en-IN")}
                  </span>
                </div>
              </div>
              <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span>{formatKg(aquariumStock.remainingKg)} Kg remaining</span>
                  <span className="text-cyan-300">@ ₹{nonGuttedPrice}/Kg</span>
                </div>
                <div className="text-[10.5px] text-slate-500">At current Non-Gutted sell rate</div>
              </div>
            </div>

            {/* Card 5: Expected Profit (Gutted & Non-Gutted) */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-amber-950/50 via-slate-900/90 to-slate-900 border border-amber-500/40 shadow-xl shadow-amber-950/20 relative overflow-hidden flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                  <span className="text-amber-300 font-bold">EXPECTED PROFIT</span>
                  <span className="material-symbols-outlined text-amber-400 text-lg">trending_up</span>
                </div>
                <div className="mt-2 flex items-baseline gap-1 min-h-[32px]">
                  <span className="text-amber-400 font-bold text-lg">₹</span>
                  <span
                    className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-white"
                    style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                  >
                    {aquariumStock.expectedProfitGutted.toLocaleString("en-IN")}
                  </span>
                  <span className="text-[10px] font-bold text-emerald-300 font-mono ml-1">Gutted</span>
                </div>
              </div>
              <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">If Non-Gutted:</span>
                  <span className="text-cyan-300 font-bold font-mono">
                    ₹{aquariumStock.expectedProfitNonGutted.toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="text-[10.5px] text-slate-500 truncate">
                  Margin: ₹{guttedPrice - aquariumStock.avgCostPerKg}/Kg G · ₹{nonGuttedPrice - aquariumStock.avgCostPerKg}/Kg NG
                </div>
              </div>
            </div>

            {/* Card 6: Mortality & Scrap Wastage */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-[#0a0a0a] border border-[#222222] relative overflow-hidden flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                  <span className="text-rose-300 font-bold flex items-center gap-1.5">
                    <span>MORTALITY &amp; SCRAP</span>
                    <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-[9px] text-rose-200 border border-rose-500/30 font-bold">
                      {period.toUpperCase()} LOSS
                    </span>
                  </span>
                  <span className="material-symbols-outlined text-rose-400 text-lg">emergency</span>
                </div>
                <div className="mt-2 flex items-baseline gap-2 min-h-[32px]">
                  <span
                    className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-rose-300"
                    style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                  >
                    {formatKg(periodMortalityKg)}
                  </span>
                  <span className="text-rose-400 font-bold font-mono text-sm">Kg</span>
                  <span className="text-[10px] font-mono text-slate-400 ml-auto">
                    {periodMortalityCount} fish
                  </span>
                </div>
              </div>
              <div className="mt-3 text-[11px] text-slate-400 font-mono border-t border-[#222222]/80 pt-2 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Period Loss:</span>
                  <span className="text-rose-300 font-bold">
                    ₹{periodMortalityCost.toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                  <span>All-Time: {formatKg(aquariumStock.totalMortalityKg)} Kg (₹{aquariumStock.totalMortalityCost.toLocaleString("en-IN")})</span>
                  <span>{aquariumStock.mortalityRatePercent}% loss rate</span>
                </div>
              </div>
            </div>
          </div>

          {/* Procurement Log Table (collapsible) */}
          {stockLogOpen && (
            <div id="stock-procurement-ledger" className="bg-[#0a0a0a]/60 border border-[#222222] rounded-2xl overflow-hidden animate-in fade-in duration-200">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#222222] bg-black/80 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      <th className="py-3 px-3 text-center w-8">#</th>
                      <th className="py-3 px-3">Date</th>
                      <th className="py-3 px-3">Time</th>
                      <th className="py-3 px-3">Supplier</th>
                      <th className="py-3 px-3">Stock</th>
                      <th className="py-3 px-3 text-right text-cyan-300">Present in Aquarium</th>
                      <th className="py-3 px-3 text-right">Added Weight (Kg)</th>
                      <th className="py-3 px-3 text-right">Cost/Kg (₹)</th>
                      <th className="py-3 px-3 text-right text-violet-300">Total Cost (₹)</th>
                      <th className="py-3 px-3">Notes</th>
                      <th className="py-3 px-3">Logged By</th>
                      <th className="py-3 px-3 text-center">Del</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222222]/60 font-mono">
                    {stockEntries.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="py-10 text-center text-slate-500 text-xs">
                          <span className="material-symbols-outlined text-2xl block mb-1 text-slate-600">inventory_2</span>
                          No procurement entries yet. Click &ldquo;Log Stock&rdquo; to add your first batch.
                        </td>
                      </tr>
                    ) : (
                      paginatedStockEntries.map((s, idx) => {
                        const totalCost = Number(s.total_cost) || Number(s.weight_kg) * Number(s.cost_per_kg);
                        return (
                          <tr
                            key={s.id}
                            className="hover:bg-slate-800/30 transition-colors group"
                          >
                            <td className="py-2.5 px-3 text-center text-slate-500">{(stockPage - 1) * 50 + idx + 1}</td>
                            <td className="py-2.5 px-3 text-slate-300">{s.stock_date}</td>
                            <td className="py-2.5 px-3 text-slate-400">{s.stock_time}</td>
                            <td className="py-2.5 px-3 text-blue-300 font-semibold">{s.supplier_name}</td>
                            <td className="py-2.5 px-3">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/15 text-blue-300 border border-blue-500/30 flex items-center gap-1 w-fit">
                                <span className="material-symbols-outlined text-[11px]">water</span>
                                Live Fish
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono">
                              {s.stock_before_kg !== undefined ? (
                                <div className="flex flex-col items-end">
                                  <span className="text-xs font-black text-cyan-300">
                                    {formatKg(s.stock_before_kg)} Kg
                                  </span>
                                  <span className="text-[9.5px] text-slate-400">
                                    After: <strong className="text-emerald-400">{formatKg(s.stock_after_kg ?? (s.stock_before_kg + s.weight_kg))} Kg</strong>
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-500">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right text-white font-bold">{formatKg(s.weight_kg)}</td>
                            <td className="py-2.5 px-3 text-right text-slate-300">₹{Number(s.cost_per_kg).toLocaleString("en-IN")}</td>
                            <td className="py-2.5 px-3 text-right text-violet-300 font-bold">
                              ₹{Math.round(totalCost).toLocaleString("en-IN")}
                            </td>
                            <td className="py-2.5 px-3 text-slate-400 max-w-[120px] truncate">{s.batch_notes || "—"}</td>
                            <td className="py-2.5 px-3 text-slate-500">{s.logged_by || "—"}</td>
                            <td className="py-2.5 px-3 text-center">
                              {deleteStockConfirmId === s.id ? (
                                <div className="flex items-center gap-1 justify-center">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteStockEntry(s.id)}
                                    className="px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40 text-[10px] font-bold cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteStockConfirmId(null)}
                                    className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setDeleteStockConfirmId(s.id)}
                                  className="p-1 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-red-500/15 text-red-400 transition-all cursor-pointer"
                                  title="Delete this stock entry"
                                >
                                  <span className="material-symbols-outlined text-sm">delete</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                currentPage={stockPage}
                totalItems={stockEntries.length}
                pageSize={50}
                onPageChange={setStockPage}
                itemLabel="stock batches"
                themeColor="sky"
              />
            </div>
          )}

          {/* Mortality & Scrap Wastage Table (collapsible) */}
          {showMortalityTable && (
            <div className="bg-[#0a0a0a]/60 border border-rose-500/30 rounded-2xl overflow-hidden animate-in fade-in duration-200">
              <div className="px-4 py-3 bg-rose-950/20 border-b border-rose-500/20 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-rose-400 text-sm">emergency</span>
                  <span className="text-xs font-bold font-mono text-rose-300 uppercase tracking-wider">
                    Aquarium Mortality &amp; Scrap Wastage Log ({mortalityEntries.length} entries)
                  </span>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  Total Dead: <strong className="text-rose-300">{formatKg(aquariumStock.totalMortalityKg)} Kg</strong> ({aquariumStock.totalMortalityCount} fish) · Loss: <strong className="text-rose-300">₹{aquariumStock.totalMortalityCost.toLocaleString("en-IN")}</strong>
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#222222] bg-black/80 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      <th className="py-3 px-3 text-center w-8">#</th>
                      <th className="py-3 px-3">Date</th>
                      <th className="py-3 px-3">Time</th>
                      <th className="py-3 px-3">Reason / Cause</th>
                      <th className="py-3 px-3 text-right">Dead Fish</th>
                      <th className="py-3 px-3 text-right text-rose-300">Weight (Kg)</th>
                      <th className="py-3 px-3 text-right text-rose-300">Loss Value (₹)</th>
                      <th className="py-3 px-3">Notes</th>
                      <th className="py-3 px-3">Logged By</th>
                      <th className="py-3 px-3 text-center">Del</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222222]/60 font-mono">
                    {mortalityEntries.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-10 text-center text-slate-500 text-xs">
                          <span className="material-symbols-outlined text-2xl block mb-1 text-slate-600">verified</span>
                          Zero aquarium mortality logged! Live fish stock is 100% healthy.
                        </td>
                      </tr>
                    ) : (
                      paginatedMortalityEntries.map((m, idx) => {
                        const lossValue = Math.round(Number(m.weight_kg) * procurementAvgCost);
                        return (
                          <tr key={m.id} className="hover:bg-slate-800/40 transition-colors group">
                            <td className="py-2.5 px-3 text-center text-slate-500 text-[11px]">{(mortalityPage - 1) * 50 + idx + 1}</td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-300">{m.mortality_date}</td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-500 text-[11px]">{m.mortality_time || "—"}</td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded text-[10px] bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                {m.reason}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-300">
                              {m.fish_count || 1}
                            </td>
                            <td className="py-2.5 px-3 text-right font-black text-rose-400">
                              {formatKg(m.weight_kg)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-black text-rose-300">
                              ₹{lossValue.toLocaleString("en-IN")}
                            </td>
                            <td className="py-2.5 px-3 text-slate-400 max-w-[130px] truncate">{m.notes || "—"}</td>
                            <td className="py-2.5 px-3 text-slate-500">{m.logged_by || "—"}</td>
                            <td className="py-2.5 px-3 text-center">
                              {deleteMortalityConfirmId === m.id ? (
                                <div className="flex items-center gap-1 justify-center">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMortalityEntry(m.id)}
                                    className="px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40 text-[10px] font-bold cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteMortalityConfirmId(null)}
                                    className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setDeleteMortalityConfirmId(m.id)}
                                  className="p-1 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-red-500/15 text-red-400 transition-all cursor-pointer"
                                  title="Delete this mortality entry"
                                >
                                  <span className="material-symbols-outlined text-sm">delete</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                currentPage={mortalityPage}
                totalItems={mortalityEntries.length}
                pageSize={50}
                onPageChange={setMortalityPage}
                itemLabel="mortality records"
                themeColor="sky"
              />
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          SECTION 4: VENDING CENTER OPERATIONAL EXPENSES (Ice, Polybags, Packaging, Sanitation, etc.)
          ══════════════════════════════════════════════════════════ */}
      {(((isAdmin && showAdminCards && (kpiCategory === "expenses" || kpiCategory === "all"))) || expensesLogOpen) && (
        <div className="space-y-3 animate-in fade-in duration-200">
          {(kpiCategory === "all" || expensesLogOpen) && (
            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-2 text-xs font-mono font-bold text-rose-400 uppercase tracking-wider">
                <span className="material-symbols-outlined text-sm">receipt_long</span>
                <span>Section 4: Vending Center Operational Expenses</span>
              </div>
              {expensesLogOpen && kpiCategory !== "expenses" && kpiCategory !== "all" && (
                <button
                  type="button"
                  onClick={() => setExpensesLogOpen(false)}
                  className="text-[10px] text-slate-400 hover:text-white font-mono px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 transition-all cursor-pointer"
                >
                  ✕ Close Section
                </button>
              )}
            </div>
          )}

          {/* Section Header Toolbar with Month Switcher */}
          <div className="p-3 bg-[#0a0a0a]/90 border border-rose-500/30 rounded-2xl shadow-md space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400">
                  <span className="material-symbols-outlined text-base">receipt_long</span>
                </div>
                <div>
                  <div className="flex items-center flex-wrap gap-2">
                    <h4 className="text-sm font-black text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                      Center Operating Expenses Ledger
                    </h4>
                    <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-[10px] font-mono font-bold text-rose-300 border border-rose-500/30">
                      {period === "month" ? formatMonthDisplay(selectedMonth).toUpperCase() : period.toUpperCase()}: ₹{periodExpensesTotal.toLocaleString("en-IN")}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      ({filteredExpensesByPeriod.length} {filteredExpensesByPeriod.length === 1 ? "bill" : "bills"})
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 font-mono">
                    Ice, Polybags, Packaging, Sanitation, Transport &amp; Utilities
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    resetExpenseForm(selectedMonth);
                    setExpenseModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white text-[11px] font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-600/20 cursor-pointer active:scale-95"
                >
                  <span className="material-symbols-outlined text-sm">add</span>
                  <span>Log Expense</span>
                </button>
              </div>
            </div>

            {/* Month-Wise Tabs Quick Switcher */}
            <div className="pt-2 border-t border-[#222222]/80 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] text-slate-500 uppercase font-bold tracking-wider mr-1">
                  Filter Month:
                </span>
                {expenseMonths.map((em) => {
                  const isCurrentLive = em.monthKey === getIstTodayDate().slice(0, 7);
                  const isSelected = period === "month" && selectedMonth === em.monthKey;
                  return (
                    <button
                      key={em.monthKey}
                      type="button"
                      onClick={() => {
                        setPeriod("month");
                        setSelectedMonth(em.monthKey);
                      }}
                      className={`px-2.5 py-1 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                        isSelected
                          ? "bg-rose-600 text-white shadow-md shadow-rose-600/30 border border-rose-500"
                          : "bg-black/80 text-slate-400 hover:text-white border border-[#222222] hover:border-[#333333]"
                      }`}
                    >
                      {isCurrentLive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping" />
                      )}
                      <span>{em.monthLabel}</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded ${
                        isSelected ? "bg-rose-950/80 text-rose-200" : "bg-[#0a0a0a] text-slate-400"
                      }`}>
                        ₹{em.totalAmount.toLocaleString("en-IN")}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setPeriod("all")}
                  className={`px-2.5 py-1 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                    period === "all"
                      ? "bg-rose-600 text-white shadow-md shadow-rose-600/30 border border-rose-500"
                      : "bg-black/80 text-slate-400 hover:text-white border border-[#222222] hover:border-[#333333]"
                  }`}
                >
                  All Time
                </button>
              </div>

              {/* Month Steppers */}
              {period === "month" && (
                <div className="flex items-center gap-1 bg-black/80 p-0.5 rounded-xl border border-[#222222]">
                  <button
                    type="button"
                    onClick={() => setSelectedMonth(getPreviousMonthKey(selectedMonth))}
                    className="p-1 text-slate-400 hover:text-white transition-all cursor-pointer"
                    title="Previous Month"
                  >
                    <span className="material-symbols-outlined text-xs">chevron_left</span>
                  </button>
                  <span className="px-2 text-[11px] font-bold text-white">
                    {formatMonthDisplay(selectedMonth)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedMonth(getNextMonthKey(selectedMonth))}
                    className="p-1 text-slate-400 hover:text-white transition-all cursor-pointer"
                    title="Next Month"
                  >
                    <span className="material-symbols-outlined text-xs">chevron_right</span>
                  </button>
                  {selectedMonth !== getIstTodayDate().slice(0, 7) && (
                    <button
                      type="button"
                      onClick={() => setSelectedMonth(getIstTodayDate().slice(0, 7))}
                      className="ml-1 px-1.5 py-0.5 rounded text-[9.5px] bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30 transition-all cursor-pointer"
                      title="Jump to Current Month"
                    >
                      Current
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Category Breakdown Chips */}
          <div className="flex flex-wrap items-center gap-1.5 p-2 bg-black/70 border border-[#222222]/80 rounded-xl text-xs font-mono">
            <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider px-1">
              Breakdown:
            </span>
            {EXPENSE_CATEGORIES.map((cat) => {
              const catTotal = (filteredExpensesByPeriod || [])
                .filter((ex) => ex && ex.category === cat)
                .reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
              if (catTotal === 0) return null;
              return (
                <span
                  key={cat}
                  className="px-2 py-0.5 rounded-lg bg-[#0a0a0a] border border-[#222222] text-[10.5px] text-slate-300 flex items-center gap-1"
                >
                  <span className="text-slate-400">{cat}:</span>
                  <strong className="text-rose-300">₹{catTotal.toLocaleString("en-IN")}</strong>
                </span>
              );
            })}
          </div>

          {/* Expenses Table */}
          <div className="bg-[#0a0a0a]/60 border border-[#222222] rounded-2xl overflow-hidden shadow-lg animate-in fade-in duration-200">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#222222] bg-black/80 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-3 text-center w-8">#</th>
                    <th className="py-3 px-3">Date</th>
                    <th className="py-3 px-3">Time</th>
                    <th className="py-3 px-3">Category</th>
                    <th className="py-3 px-3">Expense Details / Title</th>
                    <th className="py-3 px-3 text-right text-rose-300">Amount (₹)</th>
                    <th className="py-3 px-3">Paid Via</th>
                    <th className="py-3 px-3">Notes</th>
                    <th className="py-3 px-3">Logged By</th>
                    <th className="py-3 px-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222222]/60 font-mono">
                  {filteredExpensesByPeriod.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-500 text-xs">
                        <span className="material-symbols-outlined text-2xl block mb-1 text-slate-600">receipt_long</span>
                        No operational expenses logged for {period === "today" ? "today" : "this period"}.
                        <button
                          type="button"
                          onClick={() => {
                            resetExpenseForm();
                            setExpenseModalOpen(true);
                          }}
                          className="ml-2 text-rose-400 underline font-bold cursor-pointer"
                        >
                          + Log an Expense
                        </button>
                      </td>
                    </tr>
                  ) : (
                    filteredExpensesByPeriod.filter(Boolean).map((ex, idx) => {
                      const canModify = canEditExpense(ex);
                      return (
                        <tr key={ex.id} className="hover:bg-slate-800/30 transition-colors group">
                          <td className="py-2.5 px-3 text-center text-slate-500 text-[11px]">{idx + 1}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-slate-200">
                            {formatIstDateDisplay(ex.expense_date) || ex.expense_date}
                          </td>
                          <td className="py-2.5 px-3 text-slate-400 text-[11px] whitespace-nowrap">
                            {ex.expense_time || "—"}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[10px] text-rose-300 font-bold whitespace-nowrap">
                              {ex.category}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-sans font-medium text-white max-w-[240px] truncate" title={ex.title}>
                            {ex.title}
                          </td>
                          <td className="py-2.5 px-3 text-right font-black text-rose-300 text-sm whitespace-nowrap">
                            ₹{Number(ex.amount).toLocaleString("en-IN")}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300 border border-[#333333]">
                              {ex.payment_mode || "Cash"}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-sans text-slate-400 max-w-[180px] truncate" title={ex.notes || ""}>
                            {ex.notes || "—"}
                          </td>
                          <td className="py-2.5 px-3 text-slate-400 text-[11px] whitespace-nowrap">
                            {formatStaffDisplayName(ex.logged_by)}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1">
                              {canModify ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditExpenseModal(ex)}
                                    className="p-1 rounded-lg hover:bg-emerald-500/20 text-slate-400 hover:text-emerald-300 transition-all cursor-pointer"
                                    title="Edit expense"
                                  >
                                    <span className="material-symbols-outlined text-sm">edit</span>
                                  </button>
                                  {deleteExpenseConfirmId === ex.id ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteExpense(ex.id)}
                                        className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                                      >
                                        Del
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setDeleteExpenseConfirmId(null)}
                                        className="px-1 py-0.5 rounded bg-slate-700 text-slate-300 text-[10px] cursor-pointer"
                                      >
                                        ✕
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setDeleteExpenseConfirmId(ex.id)}
                                      className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-all cursor-pointer"
                                      title="Delete expense"
                                    >
                                      <span className="material-symbols-outlined text-sm">delete</span>
                                    </button>
                                  )}
                                </>
                              ) : (
                                <span
                                  className="w-6 h-6 rounded bg-[#0a0a0a]/60 text-slate-600 border border-[#222222]/60 flex items-center justify-center cursor-not-allowed"
                                  title="Locked: Historical expenses can only be edited or deleted by Super Admin"
                                >
                                  <span className="material-symbols-outlined text-[13px]">lock</span>
                                </span>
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
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          SECTION 5: OWNER PERSONAL WALLET & PROFIT DRAWINGS (PEACE-OF-MIND TRACKER)
          Visible to Super Admin only. Deducted only from Final Profit.
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && showAdminCards && (kpiCategory === "wallet" || kpiCategory === "all") && (
        <div className="space-y-3 animate-in fade-in duration-200 mb-6">
          {kpiCategory === "all" && (
            <div className="flex items-center gap-2 text-xs font-mono font-bold text-purple-400 uppercase tracking-wider pt-1">
              <span className="material-symbols-outlined text-sm">account_balance_wallet</span>
              <span>Section 5: Owner Personal Wallet &amp; Profit Drawings</span>
            </div>
          )}
          <OwnerPersonalWallet
            finalProfit={finalProfit}
            activeMonth={selectedMonth}
            isAdmin={isAdmin}
            onSpentChange={(val) => setOwnerPersonalSpentMonth(val)}
          />
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          MONTH-WISE EVERYDAY SALES HISTOGRAM & DETAILED FLASHCARDS
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && (period === "month" || showDailyHistogram) && (
        <DailySalesHistogram
          entries={entries}
          selectedMonth={selectedMonth}
          onSelectMonth={(m) => setSelectedMonth(m)}
          onFilterToDate={(d) => {
            setSelectedDate(d);
            setPeriod("date");
          }}
          availableMonths={availableSalaryMonths}
          onClose={() => setShowDailyHistogram(false)}
          surplusInfoMap={surplusInfoMap}
          isAdmin={isAdmin}
        />
      )}

      {/* ══════════════════════════════════════════════════════════
          TABLE FILTERS & CONTROLS
          ══════════════════════════════════════════════════════════ */}
      <div className="bg-[#0a0a0a]/80 border border-[#222222] rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        {/* Search */}
        <div className="relative flex-1 min-w-[220px]">
          <span className="material-symbols-outlined absolute left-3 top-2.5 text-slate-500 text-sm">
            search
          </span>
          <input
            type="text"
            placeholder="Search date, time, customer, notes, payment..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-[#000000] border border-[#222222] rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#555555] font-mono"
          />
        </div>

        {/* Filter by Type */}
        <div className="flex items-center gap-1.5 text-xs font-mono">
          <span className="text-slate-400 text-[11px]">Type:</span>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="bg-[#000000] border border-[#222222] rounded-lg px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#555555] cursor-pointer"
          >
            <option value="all">All Types</option>
            <option value="gutted">Gutted (Worker Incentive)</option>
            <option value="self-cleaned">⚡ Gutted (Self Cleaned / No Inc.)</option>
            <option value="non-gutted">Non Gutted</option>
            <option value="stock-intake">🚚 Stock Intakes Only</option>
          </select>
        </div>

        {/* Filter by Payment */}
        <div className="flex items-center gap-1.5 text-xs font-mono">
          <span className="text-slate-400 text-[11px]">Payment:</span>
          <select
            value={filterPayment}
            onChange={(e) => setFilterPayment(e.target.value)}
            className="bg-[#000000] border border-[#222222] rounded-lg px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#555555] cursor-pointer"
          >
            <option value="all">All Payments</option>
            <option value="Cash">💵 Cash (Drawer + Split Cash)</option>
            <option value="HDFC Bank">🏦 HDFC Bank (SmartHub / UPI)</option>
            <option value="JK Bank">🏛️ JK Bank (mPay / Transfer)</option>
            <option value="Cashfree">⚡ Cashfree (Link / QR)</option>
            <option value="Split">🔀 Split (Cash + Online)</option>
            <option value="Online Payment">🌐 All Online Payments</option>
            <option value="Credit">📒 Credit / Khata</option>
          </select>
        </div>

        {/* View Mode Toggle: Table vs Cards */}
        <div className="flex items-center p-0.5 rounded-lg bg-[#000000] border border-[#222222]">
          <button
            type="button"
            onClick={() => handleSetViewMode("table")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-mono transition-colors cursor-pointer ${
              viewMode === "table"
                ? "bg-[#161616] text-white border border-[#333333] shadow-sm font-medium"
                : "text-zinc-400 hover:text-white"
            }`}
            title="Compact Ledger Table View"
          >
            <span className="material-symbols-outlined text-[15px]">table_rows</span>
            Table
          </button>
          <button
            type="button"
            onClick={() => handleSetViewMode("cards")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-mono transition-colors cursor-pointer ${
              viewMode === "cards"
                ? "bg-[#161616] text-white border border-[#333333] shadow-sm font-medium"
                : "text-zinc-400 hover:text-white"
            }`}
            title="Visual Cards View"
          >
            <span className="material-symbols-outlined text-[15px]">grid_view</span>
            Cards
          </button>
        </div>

        {/* Table Density Quick Toggle (Ultra-Compact vs Comfortable) */}
        {viewMode === "table" && (
          <div className="flex items-center p-0.5 rounded-lg bg-[#000000] border border-[#222222]">
            <button
              type="button"
              onClick={() => handleSetTableDensity("compact")}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-mono transition-colors cursor-pointer ${
                tableDensity === "compact"
                  ? "bg-[#161616] text-white border border-[#333333] font-medium shadow-sm"
                  : "text-zinc-400 hover:text-white"
              }`}
              title="Compact View (Fits 12–18 entries on screen without scrolling)"
            >
              <span className="material-symbols-outlined text-[14px]">density_small</span>
              <span>Compact</span>
            </button>
            <button
              type="button"
              onClick={() => handleSetTableDensity("normal")}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-mono transition-colors cursor-pointer ${
                tableDensity === "normal"
                  ? "bg-[#161616] text-white border border-[#333333] font-medium shadow-sm"
                  : "text-zinc-400 hover:text-white"
              }`}
              title="Comfortable Row Spacing"
            >
              <span className="material-symbols-outlined text-[14px]">density_medium</span>
              <span>Comfort</span>
            </button>
          </div>
        )}

        {/* Quick KPI Stats Visibility Pill (Collapse stats to maximize table rows) */}
        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowAdminCards((prev) => !prev)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-mono transition-all cursor-pointer ${
              !showAdminCards
                ? "bg-[#161616] text-white border-[#333333] font-medium shadow-sm"
                : "bg-[#0a0a0a] hover:bg-[#161616] text-zinc-400 border-[#222222] hover:text-zinc-200"
            }`}
            title={showAdminCards ? "Minimize KPI Stats cards to view more sales entries" : "Show KPI Stats cards"}
          >
            <span className="material-symbols-outlined text-[14px]">
              {showAdminCards ? "visibility_off" : "visibility"}
            </span>
            <span className="hidden sm:inline">{showAdminCards ? "Hide Stats" : "Show Stats"}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            fetchData();
            fetchStockEntries();
            if (isAdmin) fetchPayouts();
          }}
          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-all cursor-pointer"
          title="Refresh Data"
        >
          <span className="material-symbols-outlined text-sm">sync</span>
        </button>
      </div>

      {/* ══════════════════════════════════════════════════════════
          SALES ENTRIES — MODERN LEDGER TABLE OR CARD GRID
          ══════════════════════════════════════════════════════════ */}
      <SkeletonHandoff
        loading={loading && entries.length === 0}
        skeleton={<AdminSkeletonList rows={6} />}
      >
      {unifiedTimelineEntries.length === 0 ? (
        <div className="py-16 flex flex-col items-center gap-3 text-slate-400 bg-[#0a0a0a]/60 rounded-3xl border border-[#222222]/70">
          <span className="material-symbols-outlined text-5xl text-slate-700">set_meal</span>
          <p className="font-bold text-sm text-white">No sales or stock intake entries found</p>
          <p className="text-xs text-slate-500">Click &quot;Log Sale&quot; or &quot;Log Stock&quot; to record today&apos;s entries.</p>
        </div>
      ) : viewMode === "table" ? (
        /* ────────────── VIEW 1: EXECUTIVE LEDGER TABLE ────────────── */
        <div className="rounded-xl border border-[#222222] bg-[#0a0a0a] shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-xs">
              <thead>
                <tr className="bg-[#000000] border-b border-[#222222] text-[10.5px] font-medium text-zinc-400 uppercase tracking-wider select-none">
                  <th className={`${tableDensity === "compact" ? "py-2 px-2" : "py-3 px-2.5"} text-center w-9 text-slate-500`}>#</th>
                  <th className={`${tableDensity === "compact" ? "py-2 px-2.5" : "py-3 px-3"} text-left w-32`}>
                    <button
                      type="button"
                      onClick={() => toggleSort("time")}
                      className="flex items-center gap-1 hover:text-white transition-colors cursor-pointer"
                    >
                      Time &amp; Staff
                      {sortField === "time" && (
                        <span className="material-symbols-outlined text-[13px] text-emerald-400">
                          {sortDirection === "desc" ? "arrow_downward" : "arrow_upward"}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className={`${tableDensity === "compact" ? "py-2 px-3" : "py-3 px-3.5"} text-left`}>Product &amp; Details</th>
                  <th className={`${tableDensity === "compact" ? "py-2 px-2.5" : "py-3 px-3"} text-right w-24`}>Weight / Rate</th>
                  <th className={`${tableDensity === "compact" ? "py-2 px-2.5" : "py-3 px-3"} text-right w-28 text-zinc-400`}>Collected</th>
                  <th className={`${tableDensity === "compact" ? "py-2 px-3" : "py-3 px-3"} text-left w-36`}>Payment &amp; Status</th>
                  <th className={`${tableDensity === "compact" ? "py-2 px-2.5" : "py-3 px-3"} text-right w-24`}>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222222]/60">
                {paginatedTimelineEntries.map((item, index) => {
                  if (item.kind === "stock") {
                    const stock = item.stock;
                    const cellPad = tableDensity === "compact" ? "py-1.5 px-2.5" : "py-2.5 px-3";
                    return (
                      <tr
                        key={`stock-row-${stock.id}`}
                        className="bg-gradient-to-r from-cyan-950/40 via-blue-950/20 to-transparent border-y-2 border-cyan-500/40 hover:bg-cyan-950/50 transition-colors shadow-inner"
                      >
                        {/* 1. # */}
                        <td className={`${cellPad} text-center align-middle w-9`}>
                          <span
                            className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold shadow-sm"
                            title="Aquarium Stock Intake / Procurement Batch"
                          >
                            🚚
                          </span>
                        </td>

                        {/* 2. Time & Staff */}
                        <td className={`${cellPad} whitespace-nowrap align-middle w-32`}>
                          <div className="flex flex-col gap-0.5 leading-tight font-mono">
                            <div className="flex items-center gap-1.5">
                              <span className="text-cyan-200 font-bold text-xs">{stock.stock_time || "12:00 am"}</span>
                              <span className="text-slate-400 text-[10px] font-sans">
                                {formatIstDateDisplay(stock.stock_date) || stock.stock_date}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 text-[10px] text-cyan-400/90 font-sans">
                              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 flex-shrink-0 animate-pulse"></span>
                              <span className="truncate max-w-[105px] font-medium">
                                {formatStaffDisplayName(stock.logged_by) || "Admin"}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* 3. Product & Details */}
                        <td className={`${cellPad} align-middle`}>
                          <div className="flex flex-col gap-1 min-w-0 leading-tight">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-cyan-500/25 text-cyan-200 border border-cyan-500/45 inline-flex items-center gap-1 shadow-sm">
                                <span className="material-symbols-outlined text-[13px] text-cyan-300">water</span>
                                AQUARIUM STOCK INTAKE
                              </span>
                              <span className="text-white font-bold text-xs">
                                {isSuperAdmin ? (stock.supplier_name || "Khyber Aquaculture") : "Farm Consignment"}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-mono">
                                Live Fish
                              </span>
                            </div>
                            {isSuperAdmin && stock.batch_notes && (
                              <div className="text-[11px] text-cyan-300/80 italic line-clamp-2 max-w-xl font-sans">
                                &ldquo;{stock.batch_notes}&rdquo;
                              </div>
                            )}
                          </div>
                        </td>

                        {/* 4. Weight / Rate & Tank Baseline */}
                        <td className={`${cellPad} text-right align-middle whitespace-nowrap`}>
                          <div className="font-mono flex flex-col items-end">
                            <div className="text-sm font-black text-cyan-300 flex items-center justify-end gap-1">
                              <span>+{formatKg(stock.weight_kg)}</span>
                              <span className="text-xs text-cyan-400 font-normal">Kg</span>
                            </div>
                            {isSuperAdmin && (
                              <div className="text-[10.5px] text-slate-400">
                                @ ₹{stock.cost_per_kg || 435}/Kg
                              </div>
                            )}
                            {(stock.stock_before_kg !== undefined || stock.stock_after_kg !== undefined) && (
                              <div className="text-[9.5px] text-cyan-300/90 font-mono mt-0.5 bg-cyan-950/70 rounded px-1.5 py-0.5 border border-cyan-500/30 flex items-center gap-1">
                                <span>Tank: {stock.stock_before_kg ?? 0}</span>
                                <span className="text-cyan-400">➔</span>
                                <span className="text-emerald-300 font-bold">{stock.stock_after_kg ?? stock.weight_kg} Kg</span>
                              </div>
                            )}
                          </div>
                        </td>

                        {/* 5. Cost / Outflow (Strictly Super Admin Only) */}
                        <td className={`${cellPad} text-right align-middle whitespace-nowrap font-mono`}>
                          {isSuperAdmin ? (
                            <>
                              <div className="text-sm font-bold text-amber-300">
                                -₹{(stock.total_cost || Math.round(Number(stock.weight_kg || 0) * (stock.cost_per_kg || 435))).toLocaleString("en-IN")}
                              </div>
                              <div className="text-[9.5px] text-slate-400">Procurement Outflow</div>
                            </>
                          ) : (
                            <>
                              <div className="text-xs font-bold text-cyan-300/70">—</div>
                              <div className="text-[9.5px] text-slate-500">Stock Intake</div>
                            </>
                          )}
                        </td>

                        {/* 6. Payment & Status */}
                        <td className={`${cellPad} align-middle whitespace-nowrap`}>
                          <div className="flex flex-col gap-1 font-mono">
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold w-fit">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              Stock Replenished
                            </span>
                            {isSuperAdmin && (
                              <span className="text-[9.5px] text-slate-400 font-sans">
                                Supplier Ledger Credit
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 7. Actions */}
                        <td className={`${cellPad} text-right whitespace-nowrap align-middle w-24`}>
                          <div className="flex items-center justify-end gap-1">
                            {isSuperAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStockLogOpen(true);
                                  setTimeout(() => {
                                    document.getElementById("stock-procurement-ledger")?.scrollIntoView({ behavior: "smooth", block: "center" });
                                  }, 120);
                                }}
                                title="Open Procurement Stock Ledger"
                                className="p-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 transition-colors cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-sm">inventory_2</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  const e = item.entry;
                  const sInfo = surplusInfoMap.get(e.id);
                  const isGutted =
                    (e.product_type || "").toLowerCase().includes("gutted") &&
                    !(e.product_type || "").toLowerCase().includes("non");
                  const w = Number(e.weight_kg) || 0;
                  const rate = Number(e.rate_per_kg) || 0;
                  const exp =
                    e.expected_amount !== undefined && e.expected_amount !== null && Number(e.expected_amount) > 0
                      ? Number(e.expected_amount)
                      : e.custom_fields?.expected_amount !== undefined && Number(e.custom_fields.expected_amount) > 0
                      ? Number(e.custom_fields.expected_amount)
                      : Math.round(w * rate);
                  const taken = Number(e.amount_paid) || 0;
                  const isPendingBal =
                    (e.custom_fields?.balance_status === "pending" && Number(e.custom_fields?.balance_amount) > 0) ||
                    (e.payment_mode || "").toLowerCase().includes("credit") ||
                    (e.payment_mode || "").toLowerCase().includes("khata");
                  const isCreditSale =
                    isPendingBal ||
                    (Number(e.amount_paid) === 0 && e.custom_fields?.balance_status !== "waived_final");
                  const loss = isCreditSale
                    ? 0
                    : e.discount_amount !== undefined && e.discount_amount !== null && Number(e.discount_amount) > 0
                    ? Number(e.discount_amount)
                    : e.custom_fields?.discount_amount !== undefined && Number(e.custom_fields.discount_amount) > 0
                    ? Number(e.custom_fields.discount_amount)
                    : Math.max(0, exp - taken);
                  const isSelfCleaned = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
                  const isCash = (e.payment_mode || "").toLowerCase().trim() === "cash";

                  const isDelivery = Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery");
                  const custDelShare = isDelivery ? (Number(e.custom_fields?.delivery_customer_share) || 0) : 0;
                  const riderPayout = isDelivery ? (Number(e.custom_fields?.delivery_rider_payout) || Number(e.custom_fields?.delivery_cost_total) || 0) : 0;
                  const farmDelSubsidy = isDelivery ? Math.max(0, riderPayout - custDelShare) : 0;
                  const fishAmountPaid = isDelivery ? Math.max(0, taken - custDelShare) : taken;
                  const rowRateBreakdown = computeEntrySellRateBreakdown({
                    weightKg: w,
                    ratePerKg: rate,
                    amountPaid: taken,
                    isGutted,
                    isSelfCleaned,
                    isDelivery,
                    custDelShare,
                    riderPayout,
                    entryDate: e.entry_date,
                    loggedBy: e.logged_by,
                    incentiveWorker: e.custom_fields?.incentive_worker,
                    specialRules,
                    isCreditSale,
                    balanceAmount: Number(e.custom_fields?.balance_amount) || 0,
                  });
                  const netFishRealized = rowRateBreakdown.netRealizedTotal;
                  const extraVal = isDelivery
                    ? Math.max(0, taken - (exp + custDelShare))
                    : (Number(e.custom_fields?.extra_amount) || (!isCreditSale && taken > exp && exp > 0 ? taken - exp : 0));
                  // Exclusive final trout rate realized per kg (Base Rate -> Delivery Cost if any -> Mohd Amin Gutting Incentive if gutted)
                  const effRate = rowRateBreakdown.finalSellRatePerKg;
                  const standardBenchmarkRate = isGutted ? (guttedPrice || DEFAULT_GUTTED_PRICE) : rate;
                  const rateDiff = standardBenchmarkRate - effRate;

                  const cellPad = tableDensity === "compact" ? "py-1.5 px-2.5" : "py-2.5 px-3";

                  return (
                    <tr
                      key={e.id}
                      className={`group transition-colors ${
                        isCreditSale
                          ? "bg-purple-950/25 hover:bg-purple-950/40 border-l-4 border-l-purple-400"
                          : isSelfCleaned
                          ? "bg-amber-950/20 hover:bg-amber-950/35 border-l-4 border-l-amber-400"
                          : index % 2 === 0
                          ? "bg-transparent hover:bg-[#161616]/30"
                          : "bg-[#0a0a0a]/20 hover:bg-[#161616]/30"
                      }`}
                    >
                      {/* 1. # */}
                      <td className={`${cellPad} text-center text-slate-500 font-bold text-xs align-middle w-9`}>
                        {(salesPage - 1) * 50 + index + 1}
                      </td>

                      {/* 2. Time & Staff */}
                      <td className={`${cellPad} whitespace-nowrap align-middle w-32`}>
                        <div className="flex flex-col gap-0.5 leading-tight">
                          <div className="flex items-center gap-1.5">
                            <span className="text-white font-bold text-xs font-mono">{e.entry_time}</span>
                            <span className="text-slate-400 text-[10px] font-sans">
                              {formatIstDateDisplay(e.entry_date) || e.entry_date}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 text-[10px] text-slate-400 font-sans">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0"></span>
                            <span className="truncate max-w-[105px] font-medium">{formatStaffDisplayName(e.logged_by)}</span>
                          </div>
                        </div>
                      </td>

                      {/* 3. Product & Customer / Destination */}
                      <td className={`${cellPad} align-middle`}>
                        <div className="flex flex-col gap-1 min-w-0 leading-tight">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {isGutted && isSelfCleaned ? (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1">
                                🐟 Gutted
                                <span className="text-[8px] px-1 rounded bg-amber-500/30 text-amber-200 font-bold">Self</span>
                              </span>
                            ) : isGutted ? (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1">
                                🐟 Gutted
                                {getIncentiveRateForDate(e.entry_date, specialRules, e.logged_by, abdulHamidConfig.gutting_rate_per_kg, e.custom_fields?.incentive_worker) > 0 && (
                                  <span className="text-[9px] text-emerald-400 font-mono font-bold">
                                    (+₹{Math.round(w * getIncentiveRateForDate(e.entry_date, specialRules, e.logged_by, abdulHamidConfig.gutting_rate_per_kg, e.custom_fields?.incentive_worker))} inc)
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                                🐟 {e.product_type}
                              </span>
                            )}

                            {/* Fish Count if recorded */}
                            {e.custom_fields?.fish_count && (
                              <span className="text-[10px] text-slate-400 font-mono">
                                {e.custom_fields.fish_count} fish
                              </span>
                            )}

                            {/* Delivery Order Badge */}
                            {Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery") && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#161616] text-zinc-300 border border-[#333333] inline-flex items-center gap-1 flex-wrap">
                                <span className="material-symbols-outlined text-[12px]">local_shipping</span>
                                <span>Delivery {e.custom_fields?.delivery_area ? `(${e.custom_fields?.delivery_area})` : ""}</span>
                                {Number(e.custom_fields?.delivery_customer_share) > 0 ? (
                                  <span className="text-[9px] text-emerald-300 font-mono font-bold">+₹{e.custom_fields?.delivery_customer_share}</span>
                                ) : (
                                  <span className="text-[9px] text-emerald-400 font-mono font-bold">Free</span>
                                )}
                                {(e.custom_fields?.delivery_partner_type === "worker_a" ||
                                  e.custom_fields?.delivery_partner_type === "worker_b" ||
                                  e.custom_fields?.delivery_rider_worker_id) && (
                                  <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-200 border border-purple-500/40 text-[9px] font-mono font-bold">
                                    🛵 {e.custom_fields?.delivery_rider_worker_name || (e.custom_fields?.delivery_rider_worker_id === "worker_a" ? "Worker A" : "Worker B")} · {e.custom_fields?.delivery_distance_km || 0}km
                                  </span>
                                )}
                              </span>
                            )}

                            {/* Surplus Stock Tag */}
                            {isAdmin && sInfo?.isSurplus && (
                              <span
                                className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[9px] font-bold font-mono inline-flex items-center gap-0.5"
                                title={sInfo.isPureSurplus ? "100% Surplus (Pure Profit)" : `+${formatKg(sInfo.surplusKg)} Kg Surplus`}
                              >
                                🎁 Surplus
                              </span>
                            )}
                          </div>

                          {/* Delivery Financial Triad (Rider Cost, Cust Share, Farm Subsidy) */}
                          {Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery") && (
                            <div className="flex items-center gap-2 text-[10px] font-mono flex-wrap bg-[#000000] px-2 py-0.5 rounded-md border border-[#222222] text-zinc-400">
                              <span>🚚 Rider: ₹{e.custom_fields?.delivery_cost_total || 0}</span>
                              <span className="text-slate-500">•</span>
                              <span className="text-emerald-300">Cust: ₹{e.custom_fields?.delivery_customer_share || 0}</span>
                              <span className="text-slate-500">•</span>
                              <span>Paid: ₹{e.custom_fields?.delivery_rider_payout || 0}</span>
                              {isAdmin && Number(e.custom_fields?.delivery_farm_share) > 0 && (
                                <>
                                  <span className="text-slate-500">•</span>
                                  <span className="text-rose-400 font-bold">Farm: -₹{e.custom_fields?.delivery_farm_share}</span>
                                </>
                              )}
                              <span className="text-slate-500">•</span>
                              <span
                                className="text-cyan-300 font-bold"
                                title={`Final Sell Rate = Base ₹${rate}/Kg${rowRateBreakdown.deliveryNetDelta !== 0 ? ` ${rowRateBreakdown.deliveryNetDelta < 0 ? "-" : "+"} ₹${Math.abs(rowRateBreakdown.deliveryPerKgDelta).toFixed(1)}/Kg Delivery` : ""}${rowRateBreakdown.workerIncentiveRatePerKg > 0 ? ` − ₹${rowRateBreakdown.workerIncentiveRatePerKg}/Kg Mohd Amin Inc` : ""}`}
                              >
                                Final: ₹{effRate.toFixed(1)}/Kg
                              </span>
                              {e.custom_fields?.delivery_rider_notes && (
                                <span className="text-slate-400 italic">({e.custom_fields?.delivery_rider_notes})</span>
                              )}
                            </div>
                          )}

                          {/* Destination / Customer / Notes row (renders only if present) */}
                          {(e.notes || e.custom_fields?.customer_name) && (
                            <div className="flex items-center gap-1.5 text-[10.5px] truncate max-w-sm sm:max-w-md">
                              {e.custom_fields?.customer_name && (
                                <span className="text-purple-300 font-semibold inline-flex items-center gap-0.5 flex-shrink-0">
                                  <span className="material-symbols-outlined text-[12px] text-purple-400">person</span>
                                  <span>{e.custom_fields.customer_name}</span>
                                  {e.custom_fields.customer_phone && <span className="text-slate-400 text-[9px] font-mono">({e.custom_fields.customer_phone})</span>}
                                  {e.notes && <span className="text-slate-600 mx-0.5">•</span>}
                                </span>
                              )}
                              {e.notes && (
                                <span className="text-slate-300/95 inline-flex items-center gap-0.5 truncate" title={e.notes}>
                                  <span className="material-symbols-outlined text-[12px] text-emerald-400 flex-shrink-0">location_on</span>
                                  <span className="truncate">{e.notes}</span>
                                </span>
                              )}
                            </div>
                          )}

                          {/* Custom Columns if any */}
                          {customColumns.filter((c) => c.visible && e.custom_fields?.[c.id]).map((c) => (
                            <span key={c.id} className="text-[9px] text-cyan-400/90 font-mono">
                              <span className="text-slate-500">{c.name}:</span> {e.custom_fields?.[c.id]}
                            </span>
                          ))}
                        </div>
                      </td>

                      {/* 4. Weight / Rate */}
                      <td className={`${cellPad} text-right whitespace-nowrap align-middle font-mono w-28`}>
                        <div className="flex flex-col items-end gap-0.5 leading-tight">
                          <div>
                            <span className="text-emerald-400 font-bold font-mono text-xs tracking-tight tabular-nums">{formatKg(e.weight_kg)}</span>
                            <span className="text-emerald-400/80 text-[10px] ml-1 font-sans font-medium">Kg</span>
                          </div>
                          <span className="text-slate-400 text-[10px] font-sans">
                            Base ₹{e.rate_per_kg}/Kg
                          </span>
                          {(isDelivery || rowRateBreakdown.workerIncentiveTotal > 0 || Math.abs(effRate - rate) > 0.1) && (
                            <div className="flex flex-col items-end gap-0.5">
                              {rowRateBreakdown.workerIncentiveRatePerKg > 0 ? (
                                <>
                                  <span
                                    className="text-[9.5px] font-mono font-bold text-cyan-300"
                                    title={`Customer Rate (before Amin incentive): ₹${rowRateBreakdown.customerRatePerKg.toFixed(1)}/Kg`}
                                  >
                                    Cust: ₹{rowRateBreakdown.customerRatePerKg % 1 === 0 ? rowRateBreakdown.customerRatePerKg.toFixed(0) : rowRateBreakdown.customerRatePerKg.toFixed(1)}/Kg
                                  </span>
                                  <span
                                    className={`text-[9px] font-mono font-semibold ${
                                      effRate < rate - 0.5
                                        ? "text-amber-300"
                                        : effRate > rate + 0.5
                                        ? "text-cyan-300"
                                        : "text-emerald-300"
                                    }`}
                                    title={`Net Realized Farm Rate (after Amin cut): ₹${effRate.toFixed(1)}/Kg`}
                                  >
                                    Net: ₹{effRate % 1 === 0 ? effRate.toFixed(0) : effRate.toFixed(1)}/Kg
                                  </span>
                                </>
                              ) : (
                                <span
                                  className={`text-[9.5px] font-mono font-bold ${
                                    effRate < rate - 0.5
                                      ? "text-amber-300"
                                      : effRate > rate + 0.5
                                      ? "text-cyan-300"
                                      : "text-emerald-300"
                                  }`}
                                  title={`Base ₹${rate}/Kg${isDelivery && rowRateBreakdown.deliveryRiderPayout > 0 ? ` | Del ${rowRateBreakdown.deliveryNetDelta < 0 ? "-" : "+"}₹${Math.abs(rowRateBreakdown.deliveryPerKgDelta).toFixed(1)}/Kg` : ""}`}
                                >
                                  Final: ₹{effRate % 1 === 0 ? effRate.toFixed(0) : effRate.toFixed(1)}/Kg
                                </span>
                              )}
                            </div>
                          )}
                          {(isDelivery && rowRateBreakdown.deliveryNetDelta !== 0) || rowRateBreakdown.workerIncentiveRatePerKg > 0 ? (
                            <span className="text-[8.5px] font-mono text-slate-400">
                              {[
                                isDelivery && rowRateBreakdown.deliveryNetDelta !== 0
                                  ? `Del ${rowRateBreakdown.deliveryNetDelta < 0 ? "-" : "+"}₹${Math.abs(rowRateBreakdown.deliveryPerKgDelta).toFixed(1)}`
                                  : null,
                                rowRateBreakdown.workerIncentiveRatePerKg > 0
                                  ? `${e.entry_date >= TEAM_AB_CUTOFF_DATE ? "Hamid" : "Amin"} -₹${rowRateBreakdown.workerIncentiveRatePerKg}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          ) : null}
                        </div>
                      </td>

                      {/* 5. Collected / Expected */}
                      <td className={`${cellPad} text-right whitespace-nowrap align-middle font-mono w-28`}>
                        <div className="flex flex-col items-end gap-0.5 leading-tight">
                          <div className="flex items-center justify-end gap-1">
                            {taken === 0 && isCreditSale ? (
                              <span className="text-rose-400 font-black text-sm">₹0</span>
                            ) : (
                              <span className="text-cyan-300 font-bold font-mono text-xs tabular-nums">₹{taken.toLocaleString("en-IN")}</span>
                            )}
                            {extraVal > 0 && (
                              <span
                                className="text-[9px] font-bold text-amber-300 bg-amber-500/20 px-1 py-0.2 rounded border border-amber-500/40"
                                title={`Customer paid ₹${extraVal} extra over standard bill (Tip / Premium)`}
                              >
                                ⭐+₹{extraVal}
                              </span>
                            )}
                            {loss > 0 && !isCreditSale && (
                              <span className="text-[9px] font-medium text-rose-400/90" title={`Negotiation Loss: -₹${loss}`}>
                                (-₹{loss})
                              </span>
                            )}
                          </div>

                          {Boolean(e.payment_mode?.toLowerCase().includes("split") || e.custom_fields?.is_split) && (
                            <div className="text-[9.5px] font-mono text-teal-300 font-bold flex items-center justify-end gap-1">
                              <span>💵 Cash Portion: ₹{Number(e.custom_fields?.cash_portion ?? Math.round(taken / 2)).toLocaleString("en-IN")}</span>
                            </div>
                          )}

                          {isDelivery && custDelShare > 0 && (
                            <div className="text-[9px] font-mono text-slate-400 flex items-center justify-end gap-1">
                              <span className="text-slate-300">Fish: ₹{fishAmountPaid.toLocaleString("en-IN")}</span>
                              <span className="text-slate-500">+</span>
                              <span className="text-emerald-300 font-bold">🚚 ₹{custDelShare}</span>
                            </div>
                          )}

                          <div className="text-[10px] text-slate-400 flex items-center justify-end gap-1 font-sans">
                            <span>Exp: ₹{exp.toLocaleString("en-IN")}</span>
                            {isCreditSale ? (
                              <span className="text-purple-400 text-[9px] font-mono">(Credit)</span>
                            ) : Math.abs(rateDiff) > 0.5 ? (
                              <span className={`font-mono text-[9px] ${rateDiff > 0 ? "text-amber-400/90" : "text-emerald-400"}`}>
                                · ₹{effRate.toFixed(0)}/Kg
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      {/* 6. Payment & Status */}
                      <td className={`${cellPad} whitespace-nowrap align-middle w-36`}>
                        <div className="flex flex-col items-start gap-1 leading-tight">
                          {/* Line 1: Payment Mode */}
                          <div className="flex items-center gap-1">
                            {isCreditSale && taken === 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/20 border border-purple-500/40 text-purple-200 text-[9.5px] font-bold">
                                📒 Credit (Khata)
                              </span>
                            ) : isCreditSale && taken > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/20 border border-purple-500/40 text-purple-200 text-[9.5px] font-bold">
                                💵 ₹{taken} + 📒 Khata
                              </span>
                            ) : (e.payment_mode || "").toLowerCase().includes("credit") ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/20 border border-purple-500/40 text-purple-200 text-[9.5px] font-bold">
                                📒 Credit (Khata)
                              </span>
                            ) : isCash ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-500/20 border border-teal-500/40 text-teal-200 text-[9.5px] font-bold">
                                💵 Cash
                              </span>
                            ) : (e.payment_mode || "").toLowerCase().includes("split") || Boolean(e.custom_fields?.is_split) ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-[9px] font-bold font-mono">
                                💵 ₹{e.custom_fields?.cash_portion ?? Math.round(taken / 2)} + {(e.payment_mode?.includes("Cashfree") || e.custom_fields?.online_channel === "Cashfree" || e.payment_mode?.includes("Razorpay") || e.custom_fields?.online_channel === "Razorpay") ? "⚡ CF" : (e.payment_mode?.includes("JK") || e.custom_fields?.online_channel === "JK Bank") ? "🏛️ JK" : "🏦 HDFC"} ₹{e.custom_fields?.online_portion ?? (taken - Math.round(taken / 2))}
                              </span>
                            ) : (e.payment_mode || "").includes("HDFC") || e.custom_fields?.online_channel === "HDFC Bank" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/25 border border-indigo-400/50 text-indigo-200 text-[9.5px] font-bold">
                                🏦 HDFC Bank
                              </span>
                            ) : (e.payment_mode || "").includes("JK Bank") || e.custom_fields?.online_channel === "JK Bank" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/20 border border-blue-500/40 text-blue-200 text-[9.5px] font-bold">
                                🏛️ JK Bank
                              </span>
                            ) : (e.payment_mode || "").includes("Cashfree") || e.payment_mode === "Cashfree" || (e.payment_mode || "").includes("Razorpay Online") || e.payment_mode === "Razorpay" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 text-[9.5px] font-bold">
                                ⚡ Cashfree
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-[9.5px] font-bold">
                                ⚡ Online
                              </span>
                            )}
                          </div>

                          {/* Line 2: Status / 1-Click Settle button */}
                          {isCreditSale && e.custom_fields?.balance_status !== "waived_final" && e.custom_fields?.balance_status !== "settled" ? (
                            <button
                              type="button"
                              onClick={() => handleOpenBalanceModalForEntry(e, "settle")}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[9px] font-bold bg-gradient-to-r from-purple-500/30 to-indigo-500/30 text-purple-200 border border-purple-400/60 hover:from-purple-500/50 hover:to-indigo-500/50 transition-all cursor-pointer shadow-sm active:scale-95 font-mono"
                              title="1-Click Settle Khata"
                            >
                              <span className="material-symbols-outlined text-[10px] text-amber-300">payments</span>
                              <span>Settle: ₹{Number(e.custom_fields?.balance_amount || exp).toLocaleString("en-IN")}</span>
                            </button>
                          ) : e.custom_fields?.balance_status === "waived_final" ? (
                            <span className="text-[9px] text-slate-400 font-medium">
                              🤝 Waived (-₹{loss})
                            </span>
                          ) : e.custom_fields?.balance_status === "settled" || e.custom_fields?.settled_at || (e.custom_fields?.is_full_payment && !isCreditSale) ? (
                            <span className="text-[9px] font-bold text-emerald-400 flex items-center gap-0.5">
                              <span>✓</span> Full Paid
                            </span>
                          ) : loss > 0 ? (
                            <span className="text-[9px] font-medium text-amber-300/90">
                              Waived (-₹{loss})
                            </span>
                          ) : (
                            <span className="text-[9px] font-medium text-slate-500">
                              ✓ Exact
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 7. Actions */}
                      <td className={`${cellPad} text-right whitespace-nowrap align-middle w-24`}>
                        <div className="flex items-center justify-end gap-1">
                          {/* Audit History Button */}
                          <button
                            type="button"
                            onClick={() => setSelectedHistoryEntry(e)}
                            className={`w-6 h-6 rounded-md transition-all flex items-center justify-center cursor-pointer shadow-sm active:scale-95 border ${
                              Array.isArray(e.custom_fields?.edit_history) && e.custom_fields.edit_history.length > 0
                                ? "bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30"
                                : "bg-slate-800/90 text-slate-400 hover:text-sky-300 border-[#333333]/80 hover:border-sky-500/40"
                            }`}
                            title={
                              Array.isArray(e.custom_fields?.edit_history) && e.custom_fields.edit_history.length > 0
                                ? `Modified ${e.custom_fields.edit_history.length} time(s). Click to view edit audit trail.`
                                : "View provenance & creation history"
                            }
                          >
                            <span className="material-symbols-outlined text-[12px]">history</span>
                          </button>

                          {canEditEntry(e) ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(e)}
                              className="w-6 h-6 rounded-md bg-slate-800/90 hover:bg-emerald-500/25 text-slate-400 hover:text-emerald-300 border border-[#333333]/80 hover:border-emerald-500/40 transition-all flex items-center justify-center cursor-pointer shadow-sm active:scale-95"
                              title="Edit entry"
                            >
                              <span className="material-symbols-outlined text-[12px]">edit</span>
                            </button>
                          ) : (
                            <span
                              className="w-6 h-6 rounded-md bg-[#0a0a0a]/60 text-slate-600 border border-[#222222]/60 flex items-center justify-center cursor-not-allowed"
                              title="Locked: Past entries can only be edited by Super Admin"
                            >
                              <span className="material-symbols-outlined text-[11px]">lock</span>
                            </span>
                          )}

                          {canDelete && (
                            <HoldToConfirmButton
                              onConfirm={() => handleDeleteEntry(e.id)}
                              holdingLabel="..."
                              confirmedLabel="✓"
                              holdMs={750}
                              className="h-6 px-1.5 rounded-md bg-slate-800/90 hover:bg-rose-500/25 text-slate-400 hover:text-rose-300 border border-[#333333]/80 hover:border-rose-500/40 transition-all flex items-center justify-center cursor-pointer shadow-sm"
                              title="Hold to delete entry"
                            >
                              <span className="material-symbols-outlined text-[12px]">delete</span>
                            </HoldToConfirmButton>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* ────────────── VIEW 2: VISUAL CARD GRID ────────────── */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {paginatedTimelineEntries.map((item, index) => {
            if (item.kind === "stock") {
              const stock = item.stock;
              return (
                <div
                  key={`stock-card-${stock.id}`}
                  className="p-4 rounded-2xl bg-gradient-to-br from-cyan-950/40 via-slate-900/90 to-slate-900 border border-cyan-500/40 shadow-xl shadow-cyan-950/20 relative overflow-hidden flex flex-col justify-between transition-all hover:border-cyan-400 gap-3"
                >
                  {/* Card Top: Index, Date/Time & Actions */}
                  <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-mono text-[10px] font-bold">
                        🚚 STOCK INTAKE
                      </span>
                      <span className="text-slate-200 font-bold text-xs">
                        {formatIstDateDisplay(stock.stock_date) || stock.stock_date}
                      </span>
                      <span className="text-cyan-400 text-[10.5px] font-mono">
                        {stock.stock_time || "12:00 am"}
                      </span>
                    </div>
                    <span className="text-[10px] text-cyan-400 font-mono">
                      Logged by {formatStaffDisplayName(stock.logged_by) || "Admin"}
                    </span>
                  </div>

                  {/* Card Body */}
                  <div className="py-2 space-y-2.5">
                    <div className="flex items-baseline justify-between">
                      <div>
                        <div className="text-base font-bold text-white tracking-wide flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-sm text-cyan-300">water</span>
                          {isSuperAdmin ? (stock.supplier_name || "Khyber Aquaculture") : "Farm Consignment"}
                        </div>
                        <div className="text-xs text-slate-400 font-sans">Fresh Live Trout Consignment</div>
                      </div>
                      <div className="text-right">
                        <div className="text-xl font-black font-mono text-cyan-300">
                          +{formatKg(stock.weight_kg)} <span className="text-xs font-normal text-cyan-400">Kg</span>
                        </div>
                        {isSuperAdmin && (
                          <div className="text-xs font-mono text-amber-300">
                            -₹{(stock.total_cost || Math.round(Number(stock.weight_kg || 0) * (stock.cost_per_kg || 435))).toLocaleString("en-IN")}
                            <span className="text-[10px] text-slate-400 ml-1">(@ ₹{stock.cost_per_kg || 435}/Kg)</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Tank Baseline Meter */}
                    {(stock.stock_before_kg !== undefined || stock.stock_after_kg !== undefined) && (
                      <div className="bg-slate-950/70 border border-cyan-500/20 rounded-xl p-2.5 flex items-center justify-between text-xs font-mono">
                        <div className="text-slate-400">
                          Tank Before: <span className="text-amber-300 font-bold">{stock.stock_before_kg ?? 0} Kg</span>
                        </div>
                        <span className="material-symbols-outlined text-cyan-400 text-sm">arrow_forward</span>
                        <div className="text-slate-400">
                          Tank After: <span className="text-emerald-300 font-bold">{stock.stock_after_kg ?? stock.weight_kg} Kg</span>
                        </div>
                      </div>
                    )}

                    {isSuperAdmin && stock.batch_notes && (
                      <div className="text-[11px] text-cyan-200/80 italic bg-black/40 rounded-lg p-2 border border-cyan-500/10 font-sans">
                        &ldquo;{stock.batch_notes}&rdquo;
                      </div>
                    )}
                  </div>

                  {/* Card Footer */}
                  <div className="pt-2.5 border-t border-cyan-500/20 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-cyan-300 font-bold">
                      <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                      Aquarium Replenished
                    </span>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setStockLogOpen(true);
                          setTimeout(() => {
                            document.getElementById("stock-procurement-ledger")?.scrollIntoView({ behavior: "smooth", block: "center" });
                          }, 120);
                        }}
                        className="text-cyan-400 hover:text-cyan-300 text-xs font-mono flex items-center gap-1 cursor-pointer"
                      >
                        <span>Ledger</span>
                        <span className="material-symbols-outlined text-xs">arrow_forward</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            }
            const e = item.entry;
            const sInfo = surplusInfoMap.get(e.id);
            const isGutted =
              (e.product_type || "").toLowerCase().includes("gutted") &&
              !(e.product_type || "").toLowerCase().includes("non");
            const w = Number(e.weight_kg) || 0;
            const rate = Number(e.rate_per_kg) || 0;
            const exp =
              e.expected_amount !== undefined && e.expected_amount !== null && Number(e.expected_amount) > 0
                ? Number(e.expected_amount)
                : e.custom_fields?.expected_amount !== undefined && Number(e.custom_fields.expected_amount) > 0
                ? Number(e.custom_fields.expected_amount)
                : Math.round(w * rate);
            const taken = Number(e.amount_paid) || 0;
            const isPendingBal =
              (e.custom_fields?.balance_status === "pending" && Number(e.custom_fields?.balance_amount) > 0) ||
              (e.payment_mode || "").toLowerCase().includes("credit") ||
              (e.payment_mode || "").toLowerCase().includes("khata");
            const isCreditSale =
              isPendingBal ||
              (Number(e.amount_paid) === 0 && e.custom_fields?.balance_status !== "waived_final");
            const loss =
              isCreditSale
                ? 0
                : e.discount_amount !== undefined && e.discount_amount !== null && Number(e.discount_amount) > 0
                ? Number(e.discount_amount)
                : e.custom_fields?.discount_amount !== undefined && Number(e.custom_fields.discount_amount) > 0
                ? Number(e.custom_fields.discount_amount)
                : isPendingBal
                ? 0
                : Math.max(0, exp - taken);
            const isSelfCleaned = Boolean(e.custom_fields?.self_cleaned || (e as any).self_cleaned);
            const isCash = (e.payment_mode || "").toLowerCase().trim() === "cash";

            return (
              <div
                key={e.id}
                className={`rounded-2xl border transition-all p-4 flex flex-col justify-between gap-3 shadow-lg ${
                  isCreditSale
                    ? "bg-purple-950/20 border-purple-500/40 hover:bg-purple-950/30 border-l-4 border-l-purple-400"
                    : isSelfCleaned
                    ? "bg-amber-950/20 border-amber-500/40 hover:bg-amber-950/30 border-l-4 border-l-amber-400"
                    : "bg-[#0a0a0a]/80 border-[#222222]/80 hover:border-[#333333] hover:bg-slate-850/80"
                }`}
              >
                {/* Card Top: Index, Date/Time & Actions */}
                <div className="flex items-center justify-between border-b border-[#222222]/60 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-400 font-mono text-[10px] font-bold">
                      #{(salesPage - 1) * 50 + index + 1}
                    </span>
                    <span className="text-slate-200 font-bold text-xs">
                      {formatIstDateDisplay(e.entry_date) || e.entry_date}
                    </span>
                    <span className="text-slate-500 text-[10.5px] font-mono">
                      {e.entry_time}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedHistoryEntry(e)}
                      className={`w-7 h-7 rounded-lg transition-all flex items-center justify-center cursor-pointer border ${
                        Array.isArray(e.custom_fields?.edit_history) && e.custom_fields.edit_history.length > 0
                          ? "bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30"
                          : "bg-slate-800 text-slate-400 hover:text-sky-300 border-[#333333] hover:border-sky-500/40"
                      }`}
                      title={
                        Array.isArray(e.custom_fields?.edit_history) && e.custom_fields.edit_history.length > 0
                          ? `Modified ${e.custom_fields.edit_history.length} time(s). Click to view audit trail.`
                          : "View provenance & history"
                      }
                    >
                      <span className="material-symbols-outlined text-[13px]">history</span>
                    </button>
                    {canEditEntry(e) ? (
                      <button
                        type="button"
                        onClick={() => openEditModal(e)}
                        className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-emerald-500/20 text-slate-400 hover:text-emerald-300 border border-[#333333] transition-all flex items-center justify-center cursor-pointer"
                        title="Edit"
                      >
                        <span className="material-symbols-outlined text-sm">edit</span>
                      </button>
                    ) : (
                      <span
                        className="w-7 h-7 rounded-lg bg-[#0a0a0a]/60 text-slate-600 border border-[#222222]/60 flex items-center justify-center cursor-not-allowed"
                        title="Locked: Past entries can only be edited by Super Admin"
                      >
                        <span className="material-symbols-outlined text-[13px]">lock</span>
                      </span>
                    )}
                    {deleteConfirmId === e.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeleteEntry(e.id)}
                          className="px-2 py-0.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold font-mono shadow-md cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(null)}
                          className="px-1.5 py-0.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 text-[10px] cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(e.id)}
                          className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-500 hover:text-rose-300 border border-[#333333] transition-all flex items-center justify-center cursor-pointer"
                          title="Delete"
                        >
                          <span className="material-symbols-outlined text-sm">delete</span>
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Card Center: Product Badge & Customer Destination */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    {isGutted && isSelfCleaned ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-amber-500/20 text-amber-200 border border-amber-500/40 inline-flex items-center gap-1">
                          🐟 Gutted
                          <span className="text-[8.5px] px-1 rounded bg-amber-500/30 text-amber-100 font-bold">Self Cleaned</span>
                        </span>
                        <span className="text-[9px] text-amber-400 font-sans">₹0 inc</span>
                      </div>
                    ) : isGutted ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 inline-flex items-center gap-1">
                          🐟 {e.product_type}
                        </span>
                        {getIncentiveRateForDate(e.entry_date, specialRules, e.logged_by) > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[9px] text-emerald-400 font-sans font-medium inline-flex items-center gap-0.5">
                            +₹{Math.round(w * getIncentiveRateForDate(e.entry_date, specialRules, e.logged_by))} worker inc
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 inline-flex items-center gap-1">
                        ✨ {e.product_type}
                      </span>
                    )}

                    {/* Distinct Credit / Khata Badge */}
                    {isCreditSale && (
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-purple-500/25 text-purple-200 border border-purple-500/50 inline-flex items-center gap-1 shadow-sm">
                        <span className="material-symbols-outlined text-[11px] text-purple-300">account_balance_wallet</span>
                        <span>Credit (Khata)</span>
                      </span>
                    )}

                    {/* Staff Badge */}
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800/90 border border-[#333333]/60 text-slate-300 text-[10px] font-sans font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                      {formatStaffDisplayName(e.logged_by)}
                    </span>
                  </div>

                  {/* Customer / Location / Notes */}
                  {e.notes && (
                    <div className="flex items-center gap-1.5 text-xs text-slate-300 font-sans font-medium bg-black/60 border border-[#222222]/80 px-2.5 py-1.5 rounded-xl">
                      <span className="material-symbols-outlined text-sm text-emerald-400 shrink-0">pin_drop</span>
                      <span className="truncate" title={e.notes}>{e.notes}</span>
                    </div>
                  )}

                  {/* Twin Metric Boxes: Weight & Amount Collected */}
                  <div className="grid grid-cols-2 gap-2 pt-1 font-mono">
                    <div className="bg-black/70 border border-[#222222]/80 rounded-xl p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Weight</span>
                        {isAdmin && sInfo?.isSurplus && (
                          <span
                            className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold font-mono inline-flex items-center gap-0.5"
                            title={sInfo.isPureSurplus ? "Procurement surplus stock (100% Pure Profit)" : `Partial surplus: ${formatKg(sInfo.surplusKg)} Kg pure profit`}
                          >
                            <span>🎁</span>
                            <span>{sInfo.isPureSurplus ? "Surplus" : `+${formatKg(sInfo.surplusKg)} Kg`}</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline gap-1 mt-0.5">
                        <span className="text-emerald-400 font-black text-lg tracking-tight">{formatKg(e.weight_kg)}</span>
                        <span className="text-slate-500 text-xs font-sans">Kg</span>
                      </div>
                      <span className="text-[10.5px] text-slate-400 block mt-0.5">@ ₹{e.rate_per_kg}/Kg</span>
                    </div>

                    <div className="bg-black/70 border border-[#222222]/80 rounded-xl p-2.5 text-right">
                      <span className="text-[10px] uppercase font-bold text-cyan-400 block">Collected</span>
                      {taken === 0 && isCreditSale ? (
                        <div className="flex flex-col items-end">
                          <span className="text-rose-400 font-black text-lg tracking-tight block mt-0.5">₹0</span>
                          <span className="text-purple-400 text-[9.5px] font-mono block">On Credit</span>
                        </div>
                      ) : (
                        <span className="text-cyan-300 font-black text-lg tracking-tight block mt-0.5">₹{taken.toLocaleString("en-IN")}</span>
                      )}
                      {Boolean(e.payment_mode?.toLowerCase().includes("split") || e.custom_fields?.is_split) && (
                        <span className="text-[9.5px] font-mono text-teal-300 font-bold block mt-0.5">
                          💵 Cash: ₹{Number(e.custom_fields?.cash_portion ?? Math.round(taken / 2)).toLocaleString("en-IN")} (Split)
                        </span>
                      )}
                      {Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery") && Number(e.custom_fields?.delivery_customer_share) > 0 && (
                        <span className="text-[9.5px] font-mono text-slate-400 block mt-0.5">
                          Fish: ₹{Math.max(0, taken - (Number(e.custom_fields?.delivery_customer_share) || 0)).toLocaleString("en-IN")} + <span className="text-emerald-300 font-bold">🚚 ₹{e.custom_fields?.delivery_customer_share}</span>
                        </span>
                      )}
                      <span className="text-[10.5px] text-slate-400 block mt-0.5">Exp: ₹{exp.toLocaleString("en-IN")}</span>
                    </div>
                  </div>

                  {/* Effective Rate Strip */}
                  {(() => {
                    const isDelivery = Boolean(e.custom_fields?.is_delivery || e.custom_fields?.order_channel === "delivery");
                    const custDelShare = isDelivery ? (Number(e.custom_fields?.delivery_customer_share) || 0) : 0;
                    const riderPayout = isDelivery ? (Number(e.custom_fields?.delivery_rider_payout) || Number(e.custom_fields?.delivery_cost_total) || 0) : 0;
                    const mobRateBreakdown = computeEntrySellRateBreakdown({
                      weightKg: w,
                      ratePerKg: rate,
                      amountPaid: taken,
                      isGutted,
                      isSelfCleaned,
                      isDelivery,
                      custDelShare,
                      riderPayout,
                      entryDate: e.entry_date,
                      loggedBy: e.logged_by,
                      incentiveWorker: e.custom_fields?.incentive_worker,
                      specialRules,
                      isCreditSale,
                      balanceAmount: Number(e.custom_fields?.balance_amount) || 0,
                    });
                    const effRate = mobRateBreakdown.finalSellRatePerKg;
                    const standardBenchmarkRate = isGutted ? (guttedPrice || DEFAULT_GUTTED_PRICE) : rate;
                    const rateDiff = standardBenchmarkRate - effRate;
                    const isLoss = !isCreditSale && rateDiff > 0.5;
                    const isGain = !isCreditSale && rateDiff < -0.5;
                    const extraVal = isDelivery
                    ? Math.max(0, taken - (exp + custDelShare))
                    : (Number(e.custom_fields?.extra_amount) || (!isCreditSale && taken > exp && exp > 0 ? taken - exp : 0));

                    return (
                      <>
                        <div className="flex flex-col gap-1 px-2.5 py-1.5 rounded-xl bg-black/80 border border-[#222222]/90 text-[10.5px] font-mono mt-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400 flex items-center gap-1">
                              <span className="material-symbols-outlined text-[12px] text-teal-400">price_change</span>
                              {mobRateBreakdown.workerIncentiveRatePerKg > 0 ? "Effective Rates:" : "Final Sell Rate:"}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {mobRateBreakdown.workerIncentiveRatePerKg > 0 ? (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-cyan-300 font-bold" title="Customer Rate (Excl Amin)">
                                    Cust: ₹{mobRateBreakdown.customerRatePerKg.toFixed(1)}/Kg
                                  </span>
                                  <span className="text-slate-600">|</span>
                                  <span
                                    className={`font-black ${
                                      isCreditSale ? "text-purple-300" : isLoss ? "text-amber-300" : isGain ? "text-cyan-300" : "text-emerald-400"
                                    }`}
                                    title="Net Farm Rate (After Amin)"
                                  >
                                    Net: ₹{effRate.toFixed(1)}/Kg
                                  </span>
                                </div>
                              ) : (
                                <span
                                  className={`font-black ${
                                    isCreditSale ? "text-purple-300" : isLoss ? "text-amber-300" : isGain ? "text-cyan-300" : "text-emerald-400"
                                  }`}
                                >
                                  ₹{effRate.toFixed(1)}/Kg
                                </span>
                              )}
                              {isCreditSale ? (
                              <span className="text-[9.5px] text-purple-400 font-medium">
                                (Credit)
                              </span>
                            ) : isLoss ? (
                              <span className="text-[9.5px] text-rose-400 font-medium">
                                (-₹{rateDiff.toFixed(1)}/Kg)
                              </span>
                            ) : isGain ? (
                              <span className="text-[9.5px] text-cyan-400 font-medium">
                                (+₹{Math.abs(rateDiff).toFixed(1)}/Kg)
                              </span>
                            ) : (
                              <span className="text-[9px] text-slate-500">
                                (Std)
                              </span>
                            )}
                          </div>
                          </div>
                          <div className="text-[9px] text-slate-400 flex items-center gap-1.5 flex-wrap border-t border-[#1e1e1e] pt-1">
                            <span>Base ₹{rate}/Kg</span>
                            {isDelivery && mobRateBreakdown.deliveryRiderPayout > 0 && (
                              <>
                                <span className="text-slate-600">→</span>
                                <span className={mobRateBreakdown.deliveryNetDelta < 0 ? "text-rose-300" : "text-emerald-300"}>
                                  Del {mobRateBreakdown.deliveryNetDelta < 0 ? "-" : "+"}₹{Math.abs(mobRateBreakdown.deliveryPerKgDelta).toFixed(1)}/Kg
                                </span>
                              </>
                            )}
                            {mobRateBreakdown.workerIncentiveRatePerKg > 0 && (
                              <>
                                <span className="text-slate-600">→</span>
                                <span className="text-amber-300">{e.entry_date >= TEAM_AB_CUTOFF_DATE ? "Hamid" : "Amin"} -₹{mobRateBreakdown.workerIncentiveRatePerKg}/Kg</span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Mobile Extra Amount Badge */}
                        {extraVal > 0 && (
                          <div className="flex items-center justify-between text-xs font-mono pt-1 text-amber-300">
                            <span className="text-[10px] text-amber-400 font-bold uppercase">Customer Paid Extra:</span>
                            <span className="font-bold bg-amber-500/20 px-2 py-0.5 rounded-lg border border-amber-500/40 text-[10px] inline-flex items-center gap-1">
                              <span>⭐</span>
                              <span>+₹{extraVal} Extra</span>
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                {/* Card Bottom: Payment & Status Badge */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#222222]/60 font-mono text-xs">
                  <div>
                    {isCreditSale && taken === 0 ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-purple-500/20 border border-purple-500/40 text-purple-200 text-[10px] font-bold font-sans">
                        📒 Credit (Khata)
                      </span>
                    ) : isCreditSale && taken > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-purple-500/20 border border-purple-500/40 text-purple-200 text-[10px] font-bold font-sans">
                        💵 ₹{taken} + 📒 Credit
                      </span>
                    ) : isCash ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-teal-500/15 border border-teal-500/30 text-teal-300 text-[10px] font-bold font-sans">
                        💵 Cash
                      </span>
                    ) : (e.payment_mode || "").toLowerCase().includes("split") || Boolean(e.custom_fields?.is_split) ? (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-200 text-[9.5px] font-bold font-mono">
                        💵 ₹{e.custom_fields?.cash_portion ?? Math.round(taken / 2)} + {(e.payment_mode?.includes("Cashfree") || e.custom_fields?.online_channel === "Cashfree" || e.payment_mode?.includes("Razorpay") || e.custom_fields?.online_channel === "Razorpay") ? "⚡ CF" : (e.payment_mode?.includes("JK") || e.custom_fields?.online_channel === "JK Bank") ? "🏛️ JK" : "🏦 HDFC"} ₹{e.custom_fields?.online_portion ?? (taken - Math.round(taken / 2))}
                      </span>
                    ) : (e.payment_mode || "").includes("HDFC") || e.custom_fields?.online_channel === "HDFC Bank" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 text-[10px] font-bold font-sans">
                        🏦 HDFC Bank
                      </span>
                    ) : (e.payment_mode || "").includes("JK Bank") || e.custom_fields?.online_channel === "JK Bank" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 text-[10px] font-bold font-sans">
                        🏛️ JK Bank
                      </span>
                    ) : (e.payment_mode || "").includes("Cashfree") || e.payment_mode === "Cashfree" || (e.payment_mode || "").includes("Razorpay Online") || e.payment_mode === "Razorpay" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-bold font-sans">
                        ⚡ Cashfree
                      </span>
                    ) : e.payment_mode === "Cash + Online QR" || (e.custom_fields?.settled_at && (e.payment_mode || "").toLowerCase().includes("qr")) ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold font-sans">
                        💵 Cash + ⚡ QR
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-bold font-sans">
                        ⚡ Online
                      </span>
                    )}
                  </div>

                  <div>
                    {Number(e.custom_fields?.balance_amount) > 0 && e.custom_fields?.balance_status === "pending" ? (
                      <button
                        type="button"
                        onClick={() => handleOpenBalanceModalForEntry(e, "settle")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-bold bg-gradient-to-r from-purple-500/30 to-indigo-500/30 text-purple-200 border border-purple-400/60 hover:from-purple-500/40 hover:to-indigo-500/40 transition-all cursor-pointer shadow-sm active:scale-95"
                      >
                        <span className="material-symbols-outlined text-[12px] text-amber-300">payments</span>
                        Settle: ₹{Number(e.custom_fields.balance_amount).toLocaleString("en-IN")}
                      </button>
                    ) : isCreditSale && (Number(e.custom_fields?.balance_amount) > 0 || taken === 0) && e.custom_fields?.balance_status !== "settled" ? (
                      <button
                        type="button"
                        onClick={() => handleOpenBalanceModalForEntry(e, "settle")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-bold bg-gradient-to-r from-purple-500/30 to-indigo-500/30 text-purple-200 border border-purple-400/60 hover:from-purple-500/40 hover:to-indigo-500/40 transition-all cursor-pointer shadow-sm active:scale-95"
                      >
                        <span className="material-symbols-outlined text-[12px] text-amber-300">payments</span>
                        Settle: ₹{Number(e.custom_fields?.balance_amount || exp).toLocaleString("en-IN")}
                      </button>
                    ) : e.custom_fields?.balance_status === "settled" || e.custom_fields?.settled_at || e.custom_fields?.is_full_payment ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
                        ✓ Full Paid
                      </span>
                    ) : e.custom_fields?.balance_status === "waived_final" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-medium text-slate-300 bg-slate-800/90 border border-[#333333]">
                        🤝 Waived (-₹{loss})
                      </span>
                    ) : e.custom_fields?.balance_status === "settled" || e.custom_fields?.settled_at || e.custom_fields?.is_full_payment ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
                        ✓ Full Paid
                      </span>
                    ) : loss > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        -₹{loss.toLocaleString("en-IN")}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20">
                        ✓ Exact
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Summary Footer */}
      {displayEntries.length > 0 && (() => {
        const isOnlineChannelFilter =
          filterPayment === "HDFC Bank" ||
          filterPayment === "JK Bank" ||
          filterPayment === "Cashfree" ||
          filterPayment === "Online Payment";
        const isPortionFilter = filterPayment === "Cash" || isOnlineChannelFilter;

        const totalVisKg = displayEntries.reduce((s, e) => s + (Number(e.weight_kg) || 0), 0);
        const totalVisExp = displayEntries.reduce((s, e) => {
          const w = Number(e.weight_kg) || 0;
          const r = Number(e.rate_per_kg) || 0;
          return s + (e.expected_amount !== undefined && e.expected_amount !== null ? Number(e.expected_amount) : Math.round(w * r));
        }, 0);
        const totalVisBillTaken = displayEntries.reduce((s, e) => s + (Number(e.amount_paid) || 0), 0);
        const totalVisTaken = displayEntries.reduce((s, e) => {
          if (filterPayment === "Cash") return s + getEntryPaymentBreakdown(e).cashPart;
          if (isOnlineChannelFilter) return s + getEntryPaymentBreakdown(e).onlinePart;
          return s + (Number(e.amount_paid) || 0);
        }, 0);
        const collectedLabel =
          filterPayment === "Cash"
            ? "Cash Collected"
            : isOnlineChannelFilter
            ? `${filterPayment} Collected`
            : "Collected";
        const totalVisCredit = displayEntries.reduce((s, e) => {
          const isPendingBal =
            (e.custom_fields?.balance_status === "pending" && Number(e.custom_fields?.balance_amount) > 0) ||
            (e.payment_mode || "").toLowerCase().includes("credit") ||
            (e.payment_mode || "").toLowerCase().includes("khata");
          const isCredit =
            isPendingBal ||
            (Number(e.amount_paid) === 0 && e.custom_fields?.balance_status !== "waived_final");
          if (isCredit) {
            const bal = Number(e.custom_fields?.balance_amount);
            const w = Number(e.weight_kg) || 0;
            const r = Number(e.rate_per_kg) || 0;
            const exp =
              e.expected_amount !== undefined && e.expected_amount !== null && Number(e.expected_amount) > 0
                ? Number(e.expected_amount)
                : e.custom_fields?.expected_amount !== undefined && Number(e.custom_fields.expected_amount) > 0
                ? Number(e.custom_fields.expected_amount)
                : Math.round(w * r);
            return s + (bal > 0 ? bal : Math.max(0, exp - (Number(e.amount_paid) || 0)));
          }
          return s;
        }, 0);
        const totalVisLoss = displayEntries.reduce((s, e) => {
          const w = Number(e.weight_kg) || 0;
          const r = Number(e.rate_per_kg) || 0;
          const ex =
            e.expected_amount !== undefined && e.expected_amount !== null && Number(e.expected_amount) > 0
              ? Number(e.expected_amount)
              : e.custom_fields?.expected_amount !== undefined && Number(e.custom_fields.expected_amount) > 0
              ? Number(e.custom_fields.expected_amount)
              : Math.round(w * r);
          const paid = Number(e.amount_paid) || 0;
          const isPendBal =
            (e.custom_fields?.balance_status === "pending" && Number(e.custom_fields?.balance_amount) > 0) ||
            (e.payment_mode || "").toLowerCase().includes("credit") ||
            (e.payment_mode || "").toLowerCase().includes("khata");
          const isCredit =
            isPendBal ||
            (paid === 0 && e.custom_fields?.balance_status !== "waived_final");
          const l = isCredit
            ? 0
            : e.discount_amount !== undefined && e.discount_amount !== null && Number(e.discount_amount) > 0
            ? Number(e.discount_amount)
            : e.custom_fields?.discount_amount !== undefined && Number(e.custom_fields.discount_amount) > 0
            ? Number(e.custom_fields.discount_amount)
            : isPendBal ? 0 : Math.max(0, ex - paid);
          return s + l;
        }, 0);

        return (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 rounded-2xl bg-black/90 border border-[#222222]/80 font-mono text-xs font-bold mt-2 shadow-lg">
            <span className="text-slate-500 uppercase tracking-wider text-[10px]">
              Visible Sales — {displayEntries.length} entries {matchingStockEntries.length > 0 && `(+${matchingStockEntries.length} stock intakes)`}
            </span>
            <div className="flex flex-wrap items-center gap-5 text-xs">
              <span className="text-slate-400">
                Weight: <span className="text-emerald-400 font-black">{formatKg(totalVisKg)} Kg</span>
              </span>
              <span className="text-slate-400">
                Expected: <span className="text-white">₹{totalVisExp.toLocaleString("en-IN")}</span>
              </span>
              <span className="text-slate-400">
                {collectedLabel}: <span className="text-cyan-300 font-black">₹{totalVisTaken.toLocaleString("en-IN")}</span>
                {isPortionFilter && totalVisBillTaken !== totalVisTaken && (
                  <span className="text-slate-500 font-normal ml-1.5">
                    (Bill Total: ₹{totalVisBillTaken.toLocaleString("en-IN")})
                  </span>
                )}
              </span>
              {totalVisCredit > 0 && (
                <span className="text-slate-400">
                  Credit (Khata): <span className="text-purple-300 font-black">₹{totalVisCredit.toLocaleString("en-IN")}</span>
                </span>
              )}
              <span className="text-slate-400">
                Loss:{" "}
                {totalVisLoss > 0 ? (
                  <span className="text-amber-300 font-black">-₹{totalVisLoss.toLocaleString("en-IN")}</span>
                ) : (
                  <span className="text-emerald-400">₹0 ✓</span>
                )}
              </span>
            </div>
          </div>
        );
      })()}
      <PaginationBar
        currentPage={salesPage}
        totalItems={unifiedTimelineEntries.length}
        pageSize={50}
        onPageChange={setSalesPage}
        itemLabel="timeline records"
        themeColor="cyan"
      />
      </SkeletonHandoff>
    </StackRecedeSurface>

      {/* ══════════════════════════════════════════════════════════
          MODAL 1: NEW / EDIT SALES LOG ENTRY
          ══════════════════════════════════════════════════════════ */}
      {newEntryModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewEntryModalOpen(false);
          }}
          className="ut-backdrop-fade fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 backdrop-blur-md"
        >
          <SharedModalSurface
            originKey="vending-log-sale-modal"
            className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden text-slate-200 shadow-2xl"
          >
            {/* Sticky Header */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-lg">point_of_sale</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-widest text-emerald-400 font-mono block">
                    {editingEntry ? "Edit Sale Record" : "Log New Counter Sale"}
                  </span>
                  <h3
                    className="text-base sm:text-lg font-black text-white leading-tight"
                    style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                  >
                    Urban Trout Vending Entry
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewEntryModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Close modal"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <form onSubmit={handleSubmitEntry} className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 overscroll-contain">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* LEFT COLUMN: Date/Time, Channel, Product, Weight, Customer & Staff */}
                  <div className="lg:col-span-6 space-y-3.5">

              {/* Row 1: Symmetrical Twin Cards (Date & Time) */}
              <div className="grid grid-cols-2 gap-3">
                {/* Date Card */}
                <div
                  onClick={() => {
                    if (isSuperAdmin || isAdmin) {
                      try {
                        dateInputRef.current?.showPicker();
                      } catch (_) {
                        dateInputRef.current?.focus();
                      }
                    }
                  }}
                  className={`relative group bg-black/80 border rounded-2xl p-2.5 sm:p-3 transition-all flex flex-col justify-between shadow-inner ${
                    isSuperAdmin || isAdmin
                      ? "border-[#222222] hover:border-emerald-500/60 cursor-pointer"
                      : "border-[#222222]/80 cursor-not-allowed opacity-90"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[13px] text-emerald-400">calendar_today</span>
                      Date
                    </span>
                    {isSuperAdmin || isAdmin ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFormDate(getIstYesterdayDate());
                          }}
                          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-full border transition-all cursor-pointer ${
                            formDate === getIstYesterdayDate()
                              ? "bg-amber-500/25 text-amber-200 border-amber-500/50"
                              : "bg-slate-800/90 hover:bg-slate-700 text-slate-400 hover:text-white border-[#333333]"
                          }`}
                          title={`Set to Yesterday (${formatIstDateDisplay(getIstYesterdayDate())})`}
                        >
                          Yesterday
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFormDate(getTodayDate());
                          }}
                          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-full border transition-all cursor-pointer ${
                            formDate === getTodayDate()
                              ? "bg-emerald-950/90 text-emerald-300 border border-emerald-500/50"
                              : "bg-slate-800/90 hover:bg-slate-700 text-slate-400 hover:text-white border-[#333333]"
                          }`}
                          title={`Set to Today (${formatIstDateDisplay(getTodayDate())})`}
                        >
                          Today
                        </button>
                      </div>
                    ) : (
                      <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-[#333333]">
                        🔒 Today Only
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm sm:text-base font-bold text-white tracking-wide">
                      {formatIstDateDisplay(formDate) || formDate}
                    </span>
                    <button
                      type="button"
                      disabled={!(isSuperAdmin || isAdmin)}
                      onClick={(e) => {
                        e.stopPropagation();
                        try {
                          dateInputRef.current?.showPicker();
                        } catch (_) {
                          dateInputRef.current?.focus();
                        }
                      }}
                      className={`p-1 rounded-lg transition-colors flex items-center justify-center ${
                        isSuperAdmin || isAdmin
                          ? "text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                          : "text-slate-600 cursor-not-allowed"
                      }`}
                      title={isSuperAdmin || isAdmin ? "Click to open calendar" : "Locked for sales staff"}
                    >
                      <span className="material-symbols-outlined text-base">
                        {isSuperAdmin || isAdmin ? "edit_calendar" : "lock"}
                      </span>
                    </button>
                  </div>
                  <input
                    ref={dateInputRef}
                    type="date"
                    value={formDate}
                    max={getTodayDate()}
                    onChange={(e) => {
                      if (!isSuperAdmin && !isAdmin && e.target.value !== getTodayDate()) {
                        alert("Sales staff can only log or edit entries for today.");
                        return;
                      }
                      if (e.target.value) setFormDate(e.target.value);
                    }}
                    disabled={!(isSuperAdmin || isAdmin)}
                    required
                    className={`absolute inset-0 opacity-0 w-full h-full ${
                      isSuperAdmin || isAdmin ? "cursor-pointer" : "cursor-not-allowed pointer-events-none"
                    }`}
                  />
                </div>

                {/* Time Card */}
                <TimePickerInput
                  label="Time"
                  value={formTime}
                  onChange={setFormTime}
                  accentColor="emerald"
                  required
                />
              </div>

              {/* Row 1.5: Order Channel (Counter Walk-In vs Home Delivery) */}
              <div className="p-3 bg-black/80 border border-[#222222] rounded-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm text-emerald-400">local_shipping</span>
                    Order Channel
                  </span>
                  <span className="text-[10px] font-mono font-bold text-slate-300">
                    {formOrderChannel === "delivery" ? "🚚 Home Delivery Dispatch" : "📍 Counter Walk-In (Vending Center)"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFormOrderChannel("counter");
                      const wNum = parseFloat(formWeight) || 0;
                      if (wNum > 0 && !formAmountOverridden) {
                        setFormAmount(Math.round(wNum * formRate).toString());
                      }
                    }}
                    className={`py-2 px-3 rounded-xl font-bold text-xs font-mono transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      formOrderChannel === "counter"
                        ? "bg-emerald-500/20 text-emerald-300 border-2 border-emerald-500 shadow-md shadow-emerald-950/40"
                        : "bg-[#0a0a0a] border border-[#333333] text-slate-400 hover:text-white"
                    }`}
                  >
                    <span>📍 Counter Walk-In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormOrderChannel("delivery");
                      const wNum = parseFloat(formWeight) || 0;
                      const custShare = parseFloat(formDeliveryCustomerShare) || 0;
                      if (wNum > 0 && !formAmountOverridden) {
                        setFormAmount((Math.round(wNum * formRate) + custShare).toString());
                      }
                    }}
                    className={`py-2 px-3 rounded-xl font-bold text-xs font-mono transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      formOrderChannel === "delivery"
                        ? "bg-blue-500/20 text-blue-300 border-2 border-blue-500 shadow-md shadow-blue-950/40"
                        : "bg-[#0a0a0a] border border-[#333333] text-slate-400 hover:text-white"
                    }`}
                  >
                    <span>🚚 Home Delivery</span>
                  </button>
                </div>
              </div>

              {/* Home Delivery Logistics & Cost Triad Card */}
              {formOrderChannel === "delivery" && (
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-blue-950/40 via-slate-950 to-slate-950 border border-blue-500/40 space-y-3 animate-fadeIn">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold font-mono text-blue-300 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-sm text-blue-400">moped</span>
                      Delivery Dispatch & Cost Breakdown
                    </span>
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-200 border border-blue-500/40">
                      Active Delivery
                    </span>
                  </div>

                  {/* Delivery Locality with Quick Presets */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                        Delivery Locality / Area
                      </label>
                      <span className="text-[9px] text-slate-500 font-mono">Select or type</span>
                    </div>
                    <input
                      type="text"
                      value={formDeliveryArea}
                      onChange={(e) => setFormDeliveryArea(e.target.value)}
                      placeholder="e.g. Malabagh, Lal Bazar, Soura, Rajbagh..."
                      className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-blue-400"
                    />
                    <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                      {["Malabagh", "Lal Bazar", "Soura", "Hazratbal", "Hawal", "Lal Chowk", "Rajbagh", "Sanat Nagar"].map((loc) => (
                        <button
                          key={loc}
                          type="button"
                          onClick={() => setFormDeliveryArea(loc)}
                          className={`px-2 py-0.5 rounded-md text-[9.5px] font-mono font-bold transition-all cursor-pointer ${
                            formDeliveryArea.toLowerCase() === loc.toLowerCase()
                              ? "bg-blue-500/30 border border-blue-400 text-blue-200"
                              : "bg-[#0a0a0a] border border-[#222222] text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          {loc}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Delivery Partner Selector: Rapido / Rider vs Worker A vs Worker B (₹9/Km) */}
                  <div className="space-y-2 p-3 rounded-xl bg-black/90 border border-purple-500/35">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] uppercase font-bold text-purple-300 font-mono flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[14px]">two_wheeler</span>
                        Who Did Delivery?
                      </label>
                      <span className="text-[9px] text-slate-400 font-mono">
                        Staff gets ₹{DEFAULT_DELIVERY_PER_KM_RATE}/Km mileage
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFormDeliveryPartnerType("rapido")}
                        className={`py-2 px-2 rounded-lg text-[11px] font-bold font-mono border transition-all cursor-pointer ${
                          formDeliveryPartnerType === "rapido"
                            ? "bg-amber-500/25 border-amber-400 text-amber-200"
                            : "bg-[#0a0a0a] border-[#262626] text-slate-400 hover:text-white"
                        }`}
                      >
                        🚕 Rapido / Rider
                      </button>
                      {activeWorkers
                        .filter((wk) => wk.active !== false || formDeliveryPartnerType === wk.id)
                        .map((wk) => (
                        <button
                          key={wk.id}
                          type="button"
                          onClick={() => {
                            setFormDeliveryPartnerType(wk.id);
                            const kmNum = parseFloat(formDeliveryDistanceKm);
                            if (!isNaN(kmNum) && kmNum > 0) {
                              const calc = Math.round(kmNum * (wk.per_km_delivery_rate ?? DEFAULT_DELIVERY_PER_KM_RATE));
                              setFormDeliveryCostTotal(String(calc));
                              setFormDeliveryRiderPayout(String(calc));
                            }
                          }}
                          className={`py-2 px-2 rounded-lg text-[11px] font-bold font-mono border transition-all cursor-pointer truncate ${
                            formDeliveryPartnerType === wk.id
                              ? "bg-purple-500/30 border-purple-400 text-purple-100"
                              : "bg-[#0a0a0a] border-[#262626] text-slate-400 hover:text-white"
                          }`}
                        >
                          🛵 {wk.name} (₹{wk.per_km_delivery_rate}/km)
                        </button>
                      ))}
                    </div>

                    {formDeliveryPartnerType !== "rapido" && (
                      <div className="pt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2 items-center animate-fadeIn">
                        <div>
                          <label className="text-[10px] uppercase font-bold text-cyan-300 font-mono block mb-1">
                            Google Maps Distance (Km) *
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              placeholder="e.g. 10"
                              value={formDeliveryDistanceKm}
                              onChange={(e) => {
                                const val = e.target.value;
                                setFormDeliveryDistanceKm(val);
                                const kmNum = parseFloat(val);
                                const wk = activeWorkers.find((x) => x.id === formDeliveryPartnerType);
                                const rate = wk?.per_km_delivery_rate ?? DEFAULT_DELIVERY_PER_KM_RATE;
                                if (!isNaN(kmNum) && kmNum >= 0) {
                                  const calc = Math.round(kmNum * rate);
                                  setFormDeliveryCostTotal(String(calc));
                                  setFormDeliveryRiderPayout(String(calc));
                                } else {
                                  setFormDeliveryCostTotal("");
                                  setFormDeliveryRiderPayout("");
                                }
                              }}
                              className="w-full bg-[#0a0a0a] border border-cyan-500/50 rounded-lg px-2.5 py-1.5 text-xs font-black font-mono text-cyan-200 focus:outline-none focus:border-cyan-400"
                            />
                            <span className="absolute right-2.5 top-1.5 text-[10px] font-mono text-slate-400">Km</span>
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-purple-950/35 border border-purple-500/30 text-[11px] font-mono">
                          <span className="text-[9.5px] text-purple-300 block uppercase font-bold">
                            Auto-Calculated Mileage Cost
                          </span>
                          <span className="text-sm font-black text-white">
                            {parseFloat(formDeliveryDistanceKm) > 0
                              ? `${parseFloat(formDeliveryDistanceKm)} Km × ₹${activeWorkers.find((x) => x.id === formDeliveryPartnerType)?.per_km_delivery_rate ?? DEFAULT_DELIVERY_PER_KM_RATE} = ₹${Math.round((parseFloat(formDeliveryDistanceKm) || 0) * (activeWorkers.find((x) => x.id === formDeliveryPartnerType)?.per_km_delivery_rate ?? DEFAULT_DELIVERY_PER_KM_RATE))}`
                              : "Enter Google Maps Km"}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Financial Triad & Dynamic Delivery Split */}
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {/* 1. Total Delivery Cost Incurred (Charged by Courier / Rider) */}
                      <div className="p-3 rounded-xl bg-black border border-amber-500/30 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] uppercase font-bold text-amber-400 font-mono flex items-center gap-1">
                            <span className="material-symbols-outlined text-[13px]">two_wheeler</span>
                            Total Rider Fare (₹)
                          </label>
                          <span className="text-[9px] text-slate-500 font-mono">Rapido / Auto</span>
                        </div>
                        <input
                          type="number"
                          min="0"
                          value={formDeliveryCostTotal}
                          placeholder="e.g. 100"
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFormDeliveryCostTotal(val);
                            setFormDeliveryRiderPayout(val);
                          }}
                          className="w-full bg-[#0a0a0a] border border-[#333333] rounded-lg px-2.5 py-1.5 text-xs font-black font-mono text-amber-300 focus:outline-none focus:border-amber-400"
                        />
                        {/* Quick fare chips */}
                        <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                          {["60", "80", "100", "120", "150", "180", "190"].map((fare) => (
                            <button
                              key={fare}
                              type="button"
                              onClick={() => {
                                setFormDeliveryCostTotal(fare);
                                setFormDeliveryRiderPayout(fare);
                              }}
                              className={`px-1.5 py-0.5 rounded text-[8.5px] font-mono font-bold transition-all cursor-pointer ${
                                formDeliveryCostTotal === fare
                                  ? "bg-amber-500/30 text-amber-200 border border-amber-400"
                                  : "bg-[#0a0a0a] text-slate-400 hover:text-white"
                              }`}
                            >
                              ₹{fare}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* 2. Customer's Delivery Share */}
                      <div className="p-3 rounded-xl bg-black border border-emerald-500/30 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] uppercase font-bold text-emerald-400 font-mono flex items-center gap-1">
                            <span className="material-symbols-outlined text-[13px]">person_check</span>
                            Customer Share (₹)
                          </label>
                          <span className="text-[9px] text-slate-500 font-mono">Charged to Customer</span>
                        </div>
                        <input
                          type="number"
                          min="0"
                          value={formDeliveryCustomerShare}
                          placeholder="0"
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFormDeliveryCustomerShare(val);
                            const wNum = parseFloat(formWeight) || 0;
                            const fishExpected = Math.round(wNum * formRate);
                            const cShare = parseFloat(val) || 0;
                            if (wNum > 0 && !formAmountOverridden) {
                              setFormAmount((fishExpected + cShare).toString());
                            }
                          }}
                          className="w-full bg-[#0a0a0a] border border-[#333333] rounded-lg px-2.5 py-1.5 text-xs font-black font-mono text-emerald-300 focus:outline-none focus:border-emerald-400"
                        />
                        {/* Quick fee presets based on delivery zones */}
                        <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                          {[
                            { label: "Free ₹0", v: "0" },
                            { label: "+₹69", v: "69" },
                            { label: "+₹79", v: "79" },
                            { label: "+₹89", v: "89" },
                            { label: "+₹119", v: "119" },
                            { label: "+₹139", v: "139" },
                            { label: "+₹159", v: "159" },
                            { label: "+₹169", v: "169" },
                            { label: "+₹189", v: "189" },
                            { label: "+₹209", v: "209" },
                            { label: "+₹229", v: "229" },
                          ].map((chip) => (
                            <button
                              key={chip.v}
                              type="button"
                              onClick={() => {
                                setFormDeliveryCustomerShare(chip.v);
                                const wNum = parseFloat(formWeight) || 0;
                                const fishExpected = Math.round(wNum * formRate);
                                const cShare = parseFloat(chip.v) || 0;
                                if (wNum > 0 && !formAmountOverridden) {
                                  setFormAmount((fishExpected + cShare).toString());
                                }
                              }}
                              className={`px-1.5 py-0.5 rounded text-[8.5px] font-mono font-bold transition-all cursor-pointer ${
                                formDeliveryCustomerShare === chip.v
                                  ? "bg-emerald-500/30 text-emerald-200 border border-emerald-400"
                                  : "bg-[#0a0a0a] text-slate-400 hover:text-white"
                              }`}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* DYNAMIC LIVE DELIVERY CONTRIBUTION & TROUT RATE CARD */}
                    {(() => {
                      const totCost = parseFloat(formDeliveryCostTotal) || 0;
                      const custShare = parseFloat(formDeliveryCustomerShare) || 0;
                      const farmCost = Math.max(0, totCost - custShare);
                      const custPct = totCost > 0 ? Math.round((custShare / totCost) * 100) : 0;
                      const farmPct = totCost > 0 ? Math.round((farmCost / totCost) * 100) : 0;

                      const wNum = parseFloat(formWeight) || 0;
                      const fishExpected = Math.round(wNum * formRate);
                      const totalBill = fishExpected + custShare;

                      return (
                        <div className="p-3 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900/95 to-blue-950/40 border-2 border-blue-500/40 space-y-2.5 font-mono shadow-lg">
                          <div className="flex items-center justify-between text-xs pb-2 border-b border-[#222222]">
                            <div className="flex items-center gap-1.5 font-bold text-cyan-300">
                              <span className="material-symbols-outlined text-sm text-cyan-400">payments</span>
                              <span>DYNAMIC DELIVERY CONTRIBUTION</span>
                            </div>
                            <div className="text-[11.5px] text-slate-300">
                              Total Ride Fare: <span className="text-white font-black text-sm">₹{totCost}</span>
                            </div>
                          </div>

                          {/* 2 Big Live Contribution Split Pills */}
                          <div className="grid grid-cols-2 gap-2">
                            <div className="p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40">
                              <div className="text-[10px] uppercase font-bold text-emerald-400 flex items-center justify-between">
                                <span>Customer Paid</span>
                                <span className="text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-300 font-bold font-mono">
                                  {totCost > 0 ? `${custPct}%` : "0%"}
                                </span>
                              </div>
                              <div className="text-xl font-black text-emerald-300 mt-1">₹{custShare}</div>
                              <div className="text-[9px] text-emerald-400/80 mt-0.5">
                                {totCost > 0 ? `${custPct}% of ride cost paid by customer` : "Included Delivery"}
                              </div>
                            </div>

                            <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/40">
                              <div className="text-[10px] uppercase font-bold text-rose-400 flex items-center justify-between">
                                <span>Farm Contribution</span>
                                <span className="text-[9px] px-1 rounded bg-rose-500/20 text-rose-300 font-bold font-mono">
                                  {totCost > 0 ? `${farmPct}%` : "0%"}
                                </span>
                              </div>
                              <div className="text-xl font-black text-rose-300 mt-1">
                                {farmCost > 0 ? `-₹${farmCost}` : "₹0"}
                              </div>
                              <div className="text-[9px] text-rose-400/80 mt-0.5">
                                {farmCost > 0 ? `${farmPct}% absorbed by farm subsidy` : "100% covered by customer"}
                              </div>
                            </div>
                          </div>

                          {/* Live Trout Buying Rate & Customer Bill Preview */}
                          {wNum > 0 && (
                            <div className="p-2.5 rounded-xl bg-black/90 border border-[#222222] space-y-1.5 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">Actual Trout Buying Rate:</span>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-white font-semibold font-mono text-xs tabular-nums">₹{formRate}/Kg</span>
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 font-bold">Pure Fish Price</span>
                                </div>
                              </div>
                              <div className="flex items-center justify-between pt-1.5 border-t border-[#222222]/80">
                                <span className="text-slate-400">Total Bill for Customer:</span>
                                <div className="text-right">
                                  <span className="text-white font-black text-base">₹{totalBill}</span>
                                  <span className="text-[9.5px] text-slate-400 block font-sans">
                                    (Fish: ₹{fishExpected} + Deliv: ₹{custShare})
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Optional: Final Rider Payout (defaults to total cost) */}
                    <div className="flex items-center justify-between p-2 rounded-xl bg-black border border-[#222222]/90 text-[10.5px] font-mono">
                      <span className="text-slate-400">Final Paid to Rider:</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500">₹</span>
                        <input
                          type="number"
                          min="0"
                          value={formDeliveryRiderPayout}
                          placeholder={formDeliveryCostTotal || "0"}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setFormDeliveryRiderPayout(e.target.value)}
                          className="w-20 bg-[#0a0a0a] border border-[#333333] rounded-lg px-2 py-0.5 text-xs font-black font-mono text-blue-300 focus:outline-none focus:border-blue-400 text-right"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Rider Name / Contact */}
                  <div>
                    <input
                      type="text"
                      value={formDeliveryRiderNotes}
                      onChange={(e) => setFormDeliveryRiderNotes(e.target.value)}
                      placeholder="Rider / Courier details (e.g. Farooq - Auto / Rapido - Ph: 98765...)"
                      className="w-full bg-black border border-[#222222] rounded-xl px-3 py-1.5 text-[11px] font-mono text-slate-300 focus:outline-none focus:border-blue-400"
                    />
                  </div>
                </div>
              )}

              {/* Row 2: Product Type Quick Selector */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                    Type of Trout <span className="text-emerald-400">*</span>
                  </label>
                  {pricingLoaded && (
                    <span className="text-[9px] font-mono text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded-full border border-emerald-500/30">
                      ✓ Supabase Inventory Rate
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleTypeSelect("Gutted")}
                    className={`py-2.5 px-3 rounded-xl font-bold text-xs transition-all cursor-pointer text-center ${
                      formType === "Gutted"
                        ? "bg-emerald-500/20 text-emerald-300 border-2 border-emerald-500 shadow-md shadow-emerald-950/40"
                        : "bg-black/80 text-slate-400 border border-[#333333] hover:text-white"
                    }`}
                  >
                    🐟 Gutted Trout
                    <span className="block text-[10px] font-mono opacity-90 mt-0.5 font-bold text-emerald-400">
                      ₹{guttedPrice} / Kg
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTypeSelect("Non Gutted")}
                    className={`py-2.5 px-3 rounded-xl font-bold text-xs transition-all cursor-pointer text-center ${
                      formType === "Non Gutted"
                        ? "bg-cyan-500/20 text-cyan-300 border-2 border-cyan-500 shadow-md shadow-cyan-950/40"
                        : "bg-black/80 text-slate-400 border border-[#333333] hover:text-white"
                    }`}
                  >
                    ✨ Non Gutted (Whole)
                    <span className="block text-[10px] font-mono opacity-90 mt-0.5 font-bold text-cyan-300">
                      ₹{nonGuttedPrice} / Kg
                    </span>
                  </button>
                </div>
              </div>

              {/* Row 3: Weight (Exact Precision Scale Input) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                    Exact Weight (Kg) <span className="text-emerald-400">*</span>
                  </label>
                  <span className="text-[10px] text-emerald-400 font-mono font-bold">
                    Zero Rounding (e.g. 2.155 stays 2.155)
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    step="any"
                    min="0.001"
                    value={formWeight}
                    onFocus={(e) => e.target.select()}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => {
                      setFormWeight(e.target.value);
                      setFormAmountOverridden(false);
                    }}
                    required
                    placeholder="e.g. 2.155"
                    className="w-full bg-black border-2 border-emerald-500/50 rounded-xl px-4 py-3 text-lg font-black text-white font-mono focus:outline-none focus:border-emerald-400"
                  />
                  <span className="absolute right-4 top-3 text-sm text-emerald-400 font-bold font-mono">
                    Kg
                  </span>
                </div>

                {/* Quick Add Buttons */}
                <div className="grid grid-cols-5 gap-1.5 mt-2">
                  {[0.5, 1.0, 1.5, 2.0, 3.0].map((inc) => (
                    <button
                      key={inc}
                      type="button"
                      onClick={() => {
                        const cur = parseFloat(formWeight) || 0;
                        setFormWeight((cur + inc).toFixed(3));
                        setFormAmountOverridden(false);
                      }}
                      className="py-1 px-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-mono font-bold transition-all cursor-pointer text-center border border-[#333333]"
                    >
                      +{inc} Kg
                    </button>
                  ))}
                </div>
              </div>


              {/* Dynamic Custom Columns Fields */}
              {customColumns.filter((c) => c.visible).length > 0 && (
                <div className="pt-2 border-t border-[#222222] space-y-2">
                  <span className="text-[10px] uppercase font-bold text-cyan-400 font-mono block">
                    Additional Custom Fields
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {customColumns
                      .filter((c) => c.visible)
                      .map((c) => (
                        <div key={c.id}>
                          <label className="block text-[10px] uppercase font-mono text-slate-400 mb-1">
                            {c.name}
                          </label>
                          {c.type === "select" && c.options ? (
                            <select
                              value={formCustomFields[c.id] || ""}
                              onChange={(e) =>
                                setFormCustomFields({ ...formCustomFields, [c.id]: e.target.value })
                              }
                              className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                            >
                              <option value="">Select...</option>
                              {c.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type={c.type === "number" ? "number" : "text"}
                              value={formCustomFields[c.id] || ""}
                              onChange={(e) =>
                                setFormCustomFields({ ...formCustomFields, [c.id]: e.target.value })
                              }
                              placeholder={`Enter ${c.name}`}
                              className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                            />
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* ── Customer Info & Quick Lookup ──────────────── */}
              <div ref={customerDropdownRef} className="pt-3 border-t border-[#222222]/80 space-y-2 relative">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-xs text-slate-400">person_search</span>
                    <span className="text-[10px] uppercase font-bold text-slate-400 font-mono tracking-wider">
                      Customer Info
                    </span>
                    <span className="text-[9px] font-mono text-slate-500">
                      (Type name or phone to search)
                    </span>
                  </div>
                  {selectedCustomer && (
                    <button
                      type="button"
                      onClick={handleClearCustomer}
                      className="text-[10px] font-mono text-rose-400 hover:text-rose-300 flex items-center gap-0.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-xs">close</span>
                      Clear
                    </button>
                  )}
                </div>

                {/* Two clean input fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 relative">
                  {/* Customer Name Input */}
                  <div>
                    <div className="relative">
                      <input
                        type="text"
                        value={formCustomerName}
                        onChange={(e) => handleCustomerSearchChange("name", e.target.value)}
                        placeholder="Customer Name (e.g. Ovais / Zubair)"
                        className="w-full bg-black border border-[#333333]/80 focus:border-cyan-400 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none transition-all placeholder:text-slate-600"
                      />
                      {isSearchingCustomer && (
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 material-symbols-outlined text-xs text-cyan-400 animate-spin">
                          sync
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Customer Phone Input */}
                  <div>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 font-mono select-none">
                        +91
                      </span>
                      <input
                        type="tel"
                        value={formCustomerPhone}
                        onChange={(e) => handleCustomerSearchChange("phone", e.target.value)}
                        placeholder="10-digit Phone"
                        maxLength={10}
                        className="w-full bg-black border border-[#333333]/80 focus:border-cyan-400 rounded-xl pl-9 pr-3 py-2 text-xs text-white font-mono focus:outline-none transition-all placeholder:text-slate-600"
                      />
                    </div>
                  </div>

                  {/* Floating Autocomplete Dropdown - Positioned strictly BELOW inputs */}
                  {customerDropdownOpen && (formCustomerName.trim() || formCustomerPhone.trim()) && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-[#0a0a0a] border border-cyan-500/40 rounded-xl shadow-2xl shadow-black/80 max-h-48 overflow-y-auto divide-y divide-[#222222]">
                      {isSearchingCustomer ? (
                        <div className="py-3 px-3 text-center text-[11px] text-slate-400 font-mono flex items-center justify-center gap-2">
                          <span className="material-symbols-outlined text-xs animate-spin text-cyan-400">sync</span>
                          Searching customer database...
                        </div>
                      ) : customerSearchResults.length > 0 ? (
                        customerSearchResults.slice(0, 5).map((cust) => {
                          const isVip = (cust.total_spent || 0) >= 2500 || (cust.total_orders || 0) >= 3;
                          return (
                            <div
                              key={cust.id || cust.phone}
                              onClick={() => handleSelectCustomer(cust)}
                              className="px-3 py-2 flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-800/90 transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs font-bold text-white font-mono truncate">
                                  {cust.name}
                                </span>
                                {isVip && (
                                  <span className="text-[8.5px] px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 font-mono font-bold">
                                    VIP
                                  </span>
                                )}
                                <span className="text-[10px] text-slate-400 font-mono">
                                  +91 {cust.phone}
                                </span>
                              </div>

                              <div className="text-right shrink-0 flex items-center gap-1.5 font-mono">
                                <span className="text-xs font-bold text-emerald-400">
                                  ₹{Number(cust.total_spent || 0).toLocaleString("en-IN")}
                                </span>
                                <span className="text-[9px] text-slate-400">
                                  ({cust.total_orders || 0} {cust.total_orders === 1 ? "order" : "orders"})
                                </span>
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="px-3 py-2.5 text-center text-[10.5px] text-slate-400 font-mono">
                          No customer found matching &quot;{formCustomerName || formCustomerPhone}&quot;. Auto-creates on save.
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Sleek 1-Line Status Strip When Customer is Selected */}
                {selectedCustomer ? (
                  <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-xs font-mono">
                    <div className="flex items-center gap-2 min-w-0 truncate">
                      <span className="material-symbols-outlined text-sm text-emerald-400 shrink-0">verified</span>
                      <span className="font-bold text-white truncate">{selectedCustomer.name}</span>
                      <span className="text-slate-400 text-[11px] shrink-0">+91 {selectedCustomer.phone}</span>
                      <span className="text-[10.5px] font-bold text-emerald-400 shrink-0">
                        · ₹{Number(selectedCustomer.total_spent || 0).toLocaleString("en-IN")} Lifetime ({selectedCustomer.total_orders || 0} {selectedCustomer.total_orders === 1 ? "visit" : "visits"})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearCustomer}
                      className="text-[10px] text-slate-400 hover:text-white px-1.5 py-0.5 rounded hover:bg-slate-800 ml-2 shrink-0 transition-colors"
                    >
                      Change
                    </button>
                  </div>
                ) : formCustomerName.trim() && formCustomerPhone.trim().length === 10 ? (
                  <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-cyan-950/30 border border-cyan-500/30 text-[11px] font-mono text-cyan-300">
                    <span className="flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-xs text-cyan-400">person_add</span>
                      New customer · Will automatically save to database
                    </span>
                    <span className="text-[9px] uppercase font-bold text-cyan-400 bg-cyan-900/40 px-1.5 py-0.5 rounded">
                      Auto-Enroll
                    </span>
                  </div>
                ) : null}
              </div>

              {/* Row 6: Notes & Staff */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] uppercase font-bold text-slate-400 font-mono mb-1">
                    Customer / Notes
                  </label>
                  <input
                    type="text"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="e.g. Suhail / 3 fish cleaned"
                    className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[10px] uppercase font-bold text-slate-400 font-mono">
                      Logged By
                    </label>
                    <span className="text-[9px] font-mono text-cyan-400">Staff Worker</span>
                  </div>
                  <input
                    type="text"
                    value={formLoggedBy}
                    onChange={(e) => setFormLoggedBy(e.target.value)}
                    placeholder="e.g. Tariq or Mohd. Amin"
                    className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-emerald-400 mb-1.5"
                  />
                  {/* Quick Staff Selection Chips */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {staffListNames.map((sName) => (
                      <button
                        key={sName}
                        type="button"
                        onClick={() => setFormLoggedBy(sName)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-mono transition-all cursor-pointer ${
                          formLoggedBy === sName
                            ? "bg-emerald-500 text-slate-950 font-bold shadow-sm"
                            : "bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white border border-[#333333]"
                        }`}
                      >
                        {sName === "Suhail" ? "👑 Suhail" : `👤 ${sName}`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>


                  </div>

                  {/* RIGHT COLUMN: Rate, Live Cost Waterfall, Khata Balance & Payment Mode */}
                  <div className="lg:col-span-6 space-y-3.5">
              {/* Expected vs Actual Price & Negotiation Loss Section */}
              {(() => {
                const defaultStandardRate = formType === "Gutted" ? (guttedPrice || DEFAULT_GUTTED_PRICE) : (nonGuttedPrice || DEFAULT_NON_GUTTED_PRICE);
                const wNum = parseFloat(formWeight) || 0;
                const isDel = formOrderChannel === "delivery";
                const custDelShare = isDel ? (parseFloat(formDeliveryCustomerShare) || 0) : 0;
                const riderCost = isDel ? (parseFloat(formDeliveryRiderPayout) || (parseFloat(formDeliveryCostTotal) || 0)) : 0;
                const fishExpectedTotal = Math.round(wNum * formRate);
                const fishStandardExpectedTotal = Math.round(wNum * defaultStandardRate);
                const expectedTotal = fishExpectedTotal + custDelShare;
                const standardExpectedTotal = fishStandardExpectedTotal + custDelShare;
                const actualPaid = parseFloat(formAmount) || 0;
                const modalIncentiveWorker = editingEntry
                  ? (editingEntry.custom_fields?.incentive_worker || null)
                  : (formDate >= TEAM_AB_CUTOFF_DATE ? "abdul_hamid" : null);
                const modalIsGutted = formType === "Gutted";
                const modalRateBreakdown = computeEntrySellRateBreakdown({
                  weightKg: wNum,
                  ratePerKg: formRate,
                  amountPaid: actualPaid,
                  isGutted: modalIsGutted,
                  isSelfCleaned: modalIsGutted ? formSelfCleaned : true,
                  isDelivery: isDel,
                  custDelShare,
                  riderPayout: riderCost,
                  entryDate: formDate,
                  loggedBy: formLoggedBy,
                  incentiveWorker: modalIncentiveWorker,
                  specialRules,
                  isCreditSale: formPayment === "Credit (Khata)" || (formBalanceAction === "balance" && Math.max(0, expectedTotal - actualPaid) > 0),
                  balanceAmount: formBalanceAction === "balance" ? Math.max(0, expectedTotal - actualPaid) : 0,
                });
                const currentModalIncRate = getIncentiveRateForDate(
                  formDate,
                  specialRules,
                  formLoggedBy,
                  abdulHamidConfig.gutting_rate_per_kg,
                  modalIncentiveWorker
                );
                const modalIncWorkerLabel = formDate >= TEAM_AB_CUTOFF_DATE ? abdulHamidConfig.name : "Mohd Amin";
                const netFishPaid = modalRateBreakdown.netRealizedTotal;
                const rateConcession = Math.max(0, fishStandardExpectedTotal - fishExpectedTotal);
                const customerRemainingDue = Math.max(0, expectedTotal - actualPaid);
                const isCreditPending = formPayment === "Credit (Khata)" || (formBalanceAction === "balance" && customerRemainingDue > 0);
                const waivedBillDiscount = !isCreditPending && customerRemainingDue > 0 ? customerRemainingDue : 0;
                const extraOverStandard = actualPaid > standardExpectedTotal ? actualPaid - standardExpectedTotal : 0;
                const totalNegotiationLoss = Math.max(0, rateConcession + waivedBillDiscount);
                const loss = wNum > 0 ? expectedTotal - actualPaid : 0;
                const benchmarkLoss = wNum > 0 ? standardExpectedTotal - actualPaid : 0;
                const effectiveRate = modalRateBreakdown.finalSellRatePerKg;
                const rateLossPerKg = defaultStandardRate - effectiveRate;
                const displayLoss = customerRemainingDue;
                const deliveryFarmSubsidy = isDel ? Math.max(0, riderCost - custDelShare) : 0;
                const deliveryGain = isDel ? Math.max(0, custDelShare - riderCost) : 0;
                const procCostOrder = Math.round(wNum * procurementAvgCost);
                const estOrderProfit = Math.round(netFishPaid - procCostOrder);
                const estOrderMarginPct = netFishPaid > 0 ? Math.round((estOrderProfit / netFishPaid) * 100) : 0;
                const activeDelWorkerObj = isDel && formDeliveryPartnerType !== "rapido"
                  ? activeWorkers.find((wk) => wk.id === formDeliveryPartnerType)
                  : null;
                const delKmVal = isDel && activeDelWorkerObj ? (parseFloat(formDeliveryDistanceKm) || 0) : 0;

                return (
                  <div className="space-y-3">
                    {/* Rate & Expected Price Info Box */}
                    <div className="p-3 rounded-2xl bg-black border border-[#222222] space-y-2 font-mono">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Standard Base Rate:</span>
                        <span className="text-white font-bold">₹{defaultStandardRate} / Kg</span>
                      </div>
                      {formRate !== defaultStandardRate && (
                        <div className="flex items-center justify-between text-xs border-t border-[#222222]/80 pt-1.5">
                          <span className="text-amber-400 font-bold">Negotiated Customer Rate:</span>
                          <span className="text-amber-300 font-black">₹{formRate} / Kg</span>
                        </div>
                      )}
                      {isDel && custDelShare > 0 && (
                        <div className="flex items-center justify-between text-xs border-t border-[#222222]/80 pt-1.5">
                          <span className="text-blue-400 font-bold flex items-center gap-1">
                            <span className="material-symbols-outlined text-[13px]">moped</span>
                            Customer Delivery Share:
                          </span>
                          <span className="text-blue-300 font-bold">+₹{custDelShare.toLocaleString("en-IN")}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-xs border-t border-[#222222]/80 pt-2">
                        <span className="text-slate-400">
                          {isDel ? "Total Expected Bill (Fish + Del):" : formRate !== defaultStandardRate ? "Agreed Customer Bill:" : "Expected Customer Total:"}
                        </span>
                        <span className="text-emerald-400 font-black text-sm">
                          ₹{expectedTotal.toLocaleString("en-IN")}
                        </span>
                      </div>
                      {wNum > 0 && (
                        <div className="text-[10px] text-slate-500">
                          {isDel && custDelShare > 0
                            ? `Fish: ${wNum} Kg × ₹${formRate}/Kg = ₹${fishExpectedTotal} + Delivery ₹${custDelShare} = Total ₹${expectedTotal}`
                            : formRate !== defaultStandardRate
                            ? `Agreed: ${wNum} Kg × ₹${formRate}/Kg = ₹${expectedTotal} (Std Rate ₹${defaultStandardRate} = ₹${standardExpectedTotal})`
                            : `Calculation: ${wNum} Kg × ₹${defaultStandardRate}/Kg = ₹${standardExpectedTotal}`}
                        </div>
                      )}
                    </div>

                    {/* Row 4: Rate & Actual Amount Taken */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                            Rate @/Kg (₹)
                          </label>
                          {formRate !== defaultStandardRate && (
                            <span className="text-[9px] text-amber-400 font-mono font-bold">
                              Negotiated
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          value={formRate}
                          onFocus={(e) => e.target.select()}
                          onWheel={(e) => e.currentTarget.blur()}
                          onChange={(e) => {
                            const val = e.target.value;
                            const newR = parseFloat(val) || 0;
                            setFormRate(newR);
                            setFormAmountOverridden(false);
                            if (wNum > 0 && val !== "") {
                              setFormAmount((Math.round(wNum * newR) + custDelShare).toString());
                            }
                          }}
                          required
                          className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-emerald-400"
                        />
                        {/* Quick Rate Negotiation Presets */}
                        <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                          {[
                            { label: `Std ₹${defaultStandardRate}`, r: defaultStandardRate },
                            { label: "₹570", r: 570 },
                            { label: "₹560", r: 560 },
                            { label: "₹550", r: 550 },
                          ].map((chip) => (
                            <button
                              key={chip.r}
                              type="button"
                              onClick={() => {
                                setFormRate(chip.r);
                                setFormAmountOverridden(false);
                                if (wNum > 0) {
                                  setFormAmount((Math.round(wNum * chip.r) + custDelShare).toString());
                                }
                              }}
                              className={`px-2 py-0.5 rounded-md text-[9.5px] font-mono font-bold transition-all cursor-pointer ${
                                formRate === chip.r
                                  ? "bg-emerald-500/30 border border-emerald-400 text-emerald-300 shadow-sm"
                                  : "bg-[#0a0a0a] border border-[#222222] text-slate-400 hover:text-slate-200 hover:border-[#333333]"
                              }`}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                            Amount Taken (₹) <span className="text-emerald-400">*</span>
                          </label>
                          {formAmountOverridden && (
                            <span className="text-[9px] text-amber-400 font-mono">Custom</span>
                          )}
                        </div>
                        <input
                          type="number"
                          value={formAmount}
                          onFocus={(e) => e.target.select()}
                          onWheel={(e) => e.currentTarget.blur()}
                          onChange={(e) => {
                            setFormAmount(e.target.value);
                            setFormAmountOverridden(true);
                          }}
                          required
                          placeholder={`Agreed: ₹${expectedTotal}`}
                          className="w-full bg-black border-2 border-cyan-500/50 rounded-xl px-3 py-2.5 text-base font-black text-cyan-300 font-mono focus:outline-none focus:border-cyan-400"
                        />
                        <span className="text-[9.5px] text-slate-500 font-mono mt-1 block">
                          Type amount paid by customer (0 for Credit)
                        </span>
                      </div>
                    </div>

                    {/* Crisp Cleaning & Gutting Incentive Toggle — right beside Rate & Live Effective Rate */}
                    {modalIsGutted && (
                      <div className="p-2.5 rounded-2xl bg-black/90 border border-[#242c3d] space-y-2 font-mono">
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="uppercase font-bold tracking-wider text-slate-400">
                            Cleaning &amp; Gutting Cut
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full font-bold ${
                              formSelfCleaned || currentModalIncRate === 0
                                ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                                : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                            }`}
                          >
                            {formSelfCleaned
                              ? "Self-Cleaned · ₹0/Kg"
                              : currentModalIncRate > 0
                              ? `${modalIncWorkerLabel} · -₹${currentModalIncRate}/Kg${wNum > 0 ? ` (-₹${Math.round(wNum * currentModalIncRate)})` : ""}`
                              : "₹0/Kg (No Incentive Date)"}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setFormSelfCleaned(false)}
                            className={`py-2 px-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              !formSelfCleaned
                                ? "bg-emerald-500/15 border-emerald-400 text-white shadow-sm shadow-emerald-950/50"
                                : "bg-[#0a0a0a] border-[#262626] text-slate-400 hover:text-white"
                            }`}
                          >
                            <div className="text-[11px] font-bold flex items-center gap-1.5">
                              <span>🐟</span>
                              <span>{modalIncWorkerLabel} Cleaned</span>
                            </div>
                            <div className="text-[9.5px] text-emerald-300/90 mt-0.5">
                              {currentModalIncRate > 0
                                ? `Deducts -₹${currentModalIncRate}/Kg incentive`
                                : "Worker cleaned"}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => setFormSelfCleaned(true)}
                            className={`py-2 px-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              formSelfCleaned
                                ? "bg-amber-500/20 border-amber-400 text-amber-100 shadow-sm shadow-amber-950/50"
                                : "bg-[#0a0a0a] border-[#262626] text-slate-400 hover:text-white"
                            }`}
                          >
                            <div className="text-[11px] font-bold flex items-center gap-1.5">
                              <span>🧑‍🍳</span>
                              <span>Self Cleaned</span>
                            </div>
                            <div className="text-[9.5px] text-amber-300/90 mt-0.5">
                              Owner cleaned · ₹0/Kg deduction
                            </div>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Real-time Delivery Logistics & Subsidy Breakdown (When Home Delivery is active) */}
                    {isDel && (
                      <div className="p-3 rounded-2xl bg-gradient-to-br from-blue-950/40 via-slate-950 to-slate-950 border border-blue-500/40 font-mono space-y-2 animate-fadeIn">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-blue-300 font-bold flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-sm text-blue-400">moped</span>
                            Real-Time Delivery Economics
                          </span>
                          <span className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                            deliveryFarmSubsidy > 0
                              ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                              : deliveryGain > 0
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                              : "bg-slate-800 text-slate-300 border border-[#333333]"
                          }`}>
                            {deliveryFarmSubsidy > 0 ? `Farm Subsidy Loss: -₹${deliveryFarmSubsidy}` : deliveryGain > 0 ? `Delivery Gain: +₹${deliveryGain}` : "Break-Even on Rider ✓"}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[10.5px] pt-1.5 border-t border-[#222222]/80">
                          <div className="p-1.5 rounded-lg bg-[#0a0a0a] border border-[#222222]">
                            <span className="text-[9px] text-slate-400 block">Cust Delivery</span>
                            <span className="text-emerald-300 font-black text-xs">+₹{custDelShare}</span>
                          </div>
                          <div className="p-1.5 rounded-lg bg-[#0a0a0a] border border-[#222222]">
                            <span className="text-[9px] text-slate-400 block">Rider Cost</span>
                            <span className="text-amber-300 font-black text-xs">-₹{riderCost}</span>
                          </div>
                          <div className="p-1.5 rounded-lg bg-[#0a0a0a] border border-[#222222]">
                            <span className="text-[9px] text-slate-400 block">Net Realized{modalRateBreakdown.workerIncentiveTotal > 0 ? " (-Inc)" : ""}</span>
                            <span className="text-cyan-300 font-black text-xs">₹{Math.round(netFishPaid)}</span>
                          </div>
                        </div>
                        <div className="text-[9.5px] text-slate-400 leading-normal">
                          {deliveryFarmSubsidy > 0 ? (
                            <span className="text-rose-300/90 font-medium">
                              ⚠️ Delivery subsidy -₹{deliveryFarmSubsidy}{modalRateBreakdown.workerIncentiveTotal > 0 ? ` & ${formDate >= TEAM_AB_CUTOFF_DATE ? abdulHamidConfig.name : "Mohd Amin"} incentive -₹${Math.round(modalRateBreakdown.workerIncentiveTotal)}` : ""}. Final sell rate drops to ₹{effectiveRate.toFixed(1)}/Kg.
                            </span>
                          ) : (
                            <span className="text-emerald-300/90 font-medium">
                              ✓ Customer delivery share covers rider fare{modalRateBreakdown.workerIncentiveTotal > 0 ? ` (Final rate ₹${effectiveRate.toFixed(1)}/Kg after ₹${Math.round(modalRateBreakdown.workerIncentiveTotal)} ${formDate >= TEAM_AB_CUTOFF_DATE ? abdulHamidConfig.name : "Mohd Amin"} inc)` : ". Full fish value realized"}.
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Genuine Extra Amount / Tip Highlight Card (ONLY when payment exceeds Total Expected Bill including delivery) */}
                    {wNum > 0 && actualPaid > standardExpectedTotal && (
                      <div className="p-3.5 rounded-2xl bg-gradient-to-r from-emerald-950/80 via-teal-950/60 to-amber-950/40 border-2 border-emerald-400 text-emerald-200 shadow-lg shadow-emerald-950/50 space-y-1 animate-fadeIn">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5 font-mono">
                            <span className="material-symbols-outlined text-base text-amber-300">stars</span>
                            ⭐ Genuine Tip / Extra Paid (+₹{(actualPaid - standardExpectedTotal).toLocaleString("en-IN")})
                          </span>
                          <span className="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-emerald-500/30 text-emerald-200 border border-emerald-400 font-mono">
                            +₹{((actualPaid - standardExpectedTotal) / (wNum || 1)).toFixed(1)}/Kg above Bill
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300 font-mono leading-relaxed">
                          Total Bill (Fish + Del): ₹{standardExpectedTotal.toLocaleString("en-IN")} → Customer Paid: <span className="text-white font-bold">₹{actualPaid.toLocaleString("en-IN")}</span>.
                          <strong className="text-emerald-300 ml-1.5">Tip / Extra Logged: +₹{(actualPaid - standardExpectedTotal).toLocaleString("en-IN")}</strong>
                        </p>
                      </div>
                    )}

                    {/* Dynamic All-Costs, Delivery Fees, Negotiations & Final Effective Rate Calculator */}
                    {wNum > 0 && (actualPaid > 0 || formAmount === "0") && (
                      <div
                        className={`p-3.5 rounded-2xl border font-mono space-y-3 shadow-lg transition-all ${
                          customerRemainingDue > 0 && isCreditPending
                            ? "bg-gradient-to-br from-purple-950/40 via-slate-950 to-slate-950 border-purple-500/40 text-purple-200"
                            : rateLossPerKg > 0.5
                            ? "bg-gradient-to-br from-amber-950/40 via-slate-950 to-slate-950 border-amber-500/40 text-amber-200"
                            : rateLossPerKg < -0.5
                            ? "bg-gradient-to-br from-cyan-950/40 via-slate-950 to-slate-950 border-cyan-500/40 text-cyan-200"
                            : "bg-gradient-to-br from-emerald-950/40 via-slate-950 to-slate-950 border-emerald-500/40 text-emerald-200"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 font-mono">
                            <span className="material-symbols-outlined text-sm text-teal-400">
                              {customerRemainingDue > 0 && isCreditPending ? "account_balance_wallet" : rateLossPerKg > 0.5 ? "trending_down" : rateLossPerKg < -0.5 ? "trending_up" : "verified"}
                            </span>
                            Dynamic Costs &amp; Final Effective Rate
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full font-mono ${
                              customerRemainingDue > 0 && isCreditPending
                                ? "bg-purple-500/20 text-purple-300 border border-purple-500/40"
                                : totalNegotiationLoss > 0 || deliveryFarmSubsidy > 0
                                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                                : rateLossPerKg < -0.5
                                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                                : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            }`}
                          >
                            {customerRemainingDue > 0 && isCreditPending
                              ? `Credit / Khata Due: ₹${customerRemainingDue.toLocaleString("en-IN")}`
                              : rateLossPerKg > 0.5
                              ? `Net Impact: -₹${Math.round(rateLossPerKg * wNum).toLocaleString("en-IN")}`
                              : rateLossPerKg < -0.5
                              ? `Net Premium: +₹${Math.round(Math.abs(rateLossPerKg) * wNum).toLocaleString("en-IN")}`
                              : "100% Standard Rate ✓"}
                          </span>
                        </div>

                        {/* Top Twin Metrics: Final Net Effective Rate/Kg vs All Costs & Net Realization */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="p-2.5 rounded-xl bg-black/90 border border-emerald-500/25 space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[9.5px] uppercase font-bold text-emerald-400 font-mono">
                                Final Effective Rate
                              </span>
                              {modalRateBreakdown.workerIncentiveRatePerKg > 0 && (
                                <span className="text-[8px] font-mono px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                  {formDate >= TEAM_AB_CUTOFF_DATE ? "Gutting" : "Hist."} -₹{modalRateBreakdown.workerIncentiveRatePerKg}/Kg
                                </span>
                              )}
                            </div>
                            <div className="flex items-baseline gap-1">
                              <RollingNumber
                                value={effectiveRate}
                                prefix="₹"
                                decimals={1}
                                flashOnChange
                                className={`text-2xl font-black tracking-tight ${
                                  rateLossPerKg > 0.5
                                    ? "text-amber-300"
                                    : rateLossPerKg < -0.5
                                    ? "text-cyan-300"
                                    : "text-emerald-400"
                                }`}
                              />
                              <span className="text-[10px] font-sans text-slate-400">/ Kg net farm</span>
                            </div>
                            <div className="text-[9.5px] font-mono leading-snug pt-0.5">
                              {rateLossPerKg > 0.5 ? (
                                <span className="text-rose-400 font-medium">
                                  -₹{rateLossPerKg.toFixed(1)}/Kg vs ₹{defaultStandardRate} std
                                </span>
                              ) : rateLossPerKg < -0.5 ? (
                                <span className="text-cyan-400 font-medium">
                                  +₹{Math.abs(rateLossPerKg).toFixed(1)}/Kg above ₹{defaultStandardRate} std
                                </span>
                              ) : (
                                <span className="text-emerald-400/80">
                                  Full ₹{defaultStandardRate}/Kg realized
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="p-2.5 rounded-xl bg-black/90 border border-[#222222] text-right space-y-1">
                            <span className="text-[9.5px] uppercase font-bold text-slate-400 block font-mono">
                              {isCreditPending && customerRemainingDue > 0 ? "Receivable After Costs" : "Net Fish Realization & Margin"}
                            </span>
                            <div className="flex items-baseline justify-end gap-2">
                              <RollingNumber
                                value={Math.round(netFishPaid)}
                                prefix="₹"
                                className="text-2xl font-black tracking-tight text-white"
                              />
                              {wNum > 0 && (
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                    estOrderProfit >= 0
                                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                      : "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                                  }`}
                                >
                                  {estOrderProfit >= 0 ? `+₹${estOrderProfit}` : `-₹${Math.abs(estOrderProfit)}`} ({estOrderMarginPct}%)
                                </span>
                              )}
                            </div>
                            <span className="text-[9.5px] text-slate-400 block">
                              Stock Cost (@ ₹{procurementAvgCost}/Kg): -₹{procCostOrder.toLocaleString("en-IN")}
                            </span>
                          </div>
                        </div>

                        {/* Complete Dynamic Cost Waterfall */}
                        <div className="p-2.5 rounded-xl bg-black/80 border border-[#222222] space-y-1 text-[10px] font-mono">
                          <div className="flex items-center justify-between text-slate-300">
                            <span>Standard Value ({wNum} Kg × ₹{defaultStandardRate}/Kg)</span>
                            <span className="font-bold text-white">₹{fishStandardExpectedTotal.toLocaleString("en-IN")}</span>
                          </div>

                          {rateConcession > 0 && (
                            <div className="flex items-center justify-between text-amber-300">
                              <span>Rate Negotiation ({formRate}/Kg vs {defaultStandardRate}/Kg)</span>
                              <span className="font-bold">
                                -₹{rateConcession.toLocaleString("en-IN")} (-₹{(defaultStandardRate - formRate).toFixed(1)}/Kg)
                              </span>
                            </div>
                          )}

                          {waivedBillDiscount > 0 && (
                            <div className="flex items-center justify-between text-rose-300">
                              <span>Bill Rounding / Extra Negotiation Concession</span>
                              <span className="font-bold">
                                -₹{waivedBillDiscount.toLocaleString("en-IN")} (-₹{(waivedBillDiscount / (wNum || 1)).toFixed(1)}/Kg)
                              </span>
                            </div>
                          )}

                          {extraOverStandard > 0 && (
                            <div className="flex items-center justify-between text-cyan-300">
                              <span>Extra Paid / Rate Premium</span>
                              <span className="font-bold">
                                +₹{extraOverStandard.toLocaleString("en-IN")} (+₹{(extraOverStandard / (wNum || 1)).toFixed(1)}/Kg)
                              </span>
                            </div>
                          )}

                          {isDel && (
                            <>
                              <div className="flex items-center justify-between text-emerald-300">
                                <span>Customer Delivery Fee Paid</span>
                                <span className="font-bold">+₹{custDelShare.toLocaleString("en-IN")}</span>
                              </div>
                              <div className="flex items-center justify-between text-amber-300">
                                <span>
                                  {activeDelWorkerObj
                                    ? `Delivery Cost (${activeDelWorkerObj.name} · ${delKmVal} Km × ₹${activeDelWorkerObj.per_km_delivery_rate}/Km)`
                                    : "Delivery Cost (Rapido / External Rider)"}
                                </span>
                                <span className="font-bold">-₹{riderCost.toLocaleString("en-IN")}</span>
                              </div>
                              <div
                                className={`flex items-center justify-between pt-1 border-t border-[#1e1e1e] ${
                                  deliveryFarmSubsidy > 0
                                    ? "text-rose-400"
                                    : deliveryGain > 0
                                    ? "text-emerald-400"
                                    : "text-slate-400"
                                }`}
                              >
                                <span>Net Delivery Impact on Farm</span>
                                <span className="font-bold">
                                  {modalRateBreakdown.deliveryNetDelta === 0
                                    ? "₹0 (Break-Even)"
                                    : `${modalRateBreakdown.deliveryNetDelta > 0 ? "+" : "-"}₹${Math.abs(modalRateBreakdown.deliveryNetDelta).toLocaleString("en-IN")} (${modalRateBreakdown.deliveryNetDelta > 0 ? "+" : "-"}₹${Math.abs(modalRateBreakdown.deliveryPerKgDelta).toFixed(1)}/Kg)`}
                                </span>
                              </div>
                            </>
                          )}

                          {modalRateBreakdown.workerIncentiveTotal > 0 && (
                            <div className="flex items-center justify-between text-amber-300">
                              <span>
                                {formDate >= TEAM_AB_CUTOFF_DATE ? `${abdulHamidConfig.name} Gutting Incentive` : "Historical Gutting Incentive"} (₹{modalRateBreakdown.workerIncentiveRatePerKg}/Kg)
                              </span>
                              <span className="font-bold">-₹{Math.round(modalRateBreakdown.workerIncentiveTotal)}</span>
                            </div>
                          )}

                          <div className="flex items-center justify-between pt-1.5 border-t border-[#2a2a2a] text-slate-200 font-bold">
                            <span>Bill: ₹{expectedTotal.toLocaleString("en-IN")} → Collected: ₹{actualPaid.toLocaleString("en-IN")}</span>
                            <span className="text-emerald-300">
                              Net ₹{effectiveRate.toFixed(1)}/Kg
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Balance vs Final Settlement Options (When customer paid less than expected) */}
                    {wNum > 0 && (actualPaid > 0 || formAmount === "0") && customerRemainingDue > 0 && (
                      <div className="p-3.5 rounded-2xl bg-black/90 border border-purple-500/40 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="material-symbols-outlined text-purple-400 text-base">account_balance_wallet</span>
                            <span className="text-xs font-bold text-slate-200 font-mono">
                              Remaining Difference: ₹{customerRemainingDue.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono">Treatment</span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          {/* Option 1: Final Settlement (Waived concession) */}
                          <button
                            type="button"
                            onClick={() => setFormBalanceAction("final_settlement")}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              formBalanceAction === "final_settlement"
                                ? "bg-slate-800/90 border-amber-400 text-amber-200 ring-1 ring-amber-400/50 shadow-md"
                                : "bg-[#0a0a0a]/60 border-[#222222] text-slate-400 hover:text-slate-300"
                            }`}
                          >
                            <div className="flex items-center gap-1.5 font-bold text-xs">
                              <span>🤝 Final Settlement</span>
                            </div>
                            <p className="text-[10px] opacity-75 mt-0.5 leading-snug">
                              Concede ₹{customerRemainingDue} as courtesy discount. No balance pending.
                            </p>
                          </button>

                          {/* Option 2: Keep Balance (Khata) */}
                          <button
                            type="button"
                            onClick={() => {
                              setFormBalanceAction("balance");
                              if (actualPaid === 0) setFormPayment("Credit (Khata)");
                            }}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              formBalanceAction === "balance"
                                ? "bg-purple-950/40 border-purple-400 text-purple-200 ring-1 ring-purple-400/50 shadow-md shadow-purple-950/30"
                                : "bg-[#0a0a0a]/60 border-[#222222] text-slate-400 hover:text-slate-300"
                            }`}
                          >
                            <div className="flex items-center gap-1.5 font-bold text-xs">
                              <span>📒 Keep Balance (Khata)</span>
                            </div>
                            <p className="text-[10px] opacity-75 mt-0.5 leading-snug">
                              Record ₹{customerRemainingDue} balance. Send QR & WhatsApp reminder later.
                            </p>
                          </button>
                        </div>

                        {/* Customer details when Balance is chosen */}
                        {formBalanceAction === "balance" && (
                          <div className="p-3 rounded-xl bg-[#0a0a0a]/90 border border-purple-500/30 space-y-2.5">
                            <div className="flex items-center justify-between text-[11px] text-purple-300 font-mono">
                              <span className="font-bold">Customer Contact for Balance Reminder</span>
                              <span className="text-[10px] text-purple-400/80">Phone required for WhatsApp/QR</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] uppercase font-mono text-slate-400 mb-1">
                                  Customer Phone (WhatsApp) <span className="text-purple-400">*</span>
                                </label>
                                <input
                                  type="tel"
                                  value={formCustomerPhone}
                                  onChange={(e) => setFormCustomerPhone(e.target.value)}
                                  placeholder="e.g. 9876543210"
                                  className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] uppercase font-mono text-slate-400 mb-1">
                                  Customer Name (Optional)
                                </label>
                                <input
                                  type="text"
                                  value={formCustomerName}
                                  onChange={(e) => setFormCustomerName(e.target.value)}
                                  placeholder="e.g. Dr. Farooq / Tariq Sb"
                                  className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                                />
                              </div>
                            </div>
                            <p className="text-[10px] text-purple-300/80 font-mono">
                              💡 This balance will appear on your Executive Dashboard Flashcard and Khata tab with one-click Cashfree Link & polite WhatsApp reminders.
                            </p>
                          </div>
                        )}

                        {/* Option 3: Remove / Clear Balance (Shown in edit mode or when balance was previously recorded) */}
                        {(editingEntry?.custom_fields?.balance_amount || formBalanceAction === "none") && (
                          <div className="flex items-center justify-between pt-1 border-t border-[#222222]/80">
                            <span className="text-[10px] text-slate-400 font-mono">Need to remove tracking?</span>
                            <button
                              type="button"
                              onClick={() => setFormBalanceAction("none")}
                              className={`text-[10px] font-mono px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                                formBalanceAction === "none"
                                  ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold"
                                  : "text-slate-400 hover:text-rose-400 hover:bg-slate-800"
                              }`}
                            >
                              ✕ Remove / Clear Balance Record
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Notice if editing an entry that had a balance but is now fully paid */}
                    {editingEntry?.custom_fields?.balance_amount && loss <= 0 && (
                      <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-xs font-mono flex items-center gap-2">
                        <span className="material-symbols-outlined text-sm">check_circle</span>
                        <span>Full amount paid! Previous balance record will be marked settled.</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Row 5: Mode of Payment */}
              <div className="space-y-2.5">
                <label className="block text-[10px] uppercase font-bold text-slate-400 font-mono">
                  Mode of Payment <span className="text-emerald-400">*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {[
                    { id: "Cash", label: "💵 Cash", sub: "Counter Drawer" },
                    { id: "HDFC Bank Online", label: "🏦 HDFC Bank", sub: "SmartHub / UPI" },
                    { id: "JK Bank Online", label: "🏛️ JK Bank", sub: "mPay / Transfer" },
                    { id: "Cashfree Online", label: "⚡ Cashfree", sub: "Link / QR" },
                    { id: "Split (Cash + Online)", label: "🔀 Split", sub: "Cash + Online" },
                    { id: "Credit (Khata)", label: "📒 Credit", sub: "Khata Ledger" },
                  ].map((m) => {
                    const isSel =
                      formPayment === m.id ||
                      (m.id === "HDFC Bank Online" && formPayment === "Online Payment");
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setFormPayment(m.id);
                          if (m.id === "Credit (Khata)") {
                            setFormBalanceAction("balance");
                            const currentW = parseFloat(formWeight) || 0;
                            if (formAmount === "" || formAmount === Math.round(currentW * formRate).toString()) {
                              setFormAmount("0");
                              setFormAmountOverridden(true);
                            }
                          } else if (m.id === "Split (Cash + Online)") {
                            const tot = parseFloat(formAmount) || 0;
                            if (tot > 0 && !formSplitCash && !formSplitOnline) {
                              const half = Math.round(tot / 2);
                              setFormSplitCash(half.toString());
                              setFormSplitOnline((tot - half).toString());
                            }
                          }
                        }}
                        className={`p-3 sm:p-3.5 rounded-2xl font-bold text-xs transition-all cursor-pointer text-center flex flex-col items-center justify-center min-h-[58px] ${
                          isSel
                            ? m.id === "Credit (Khata)"
                              ? "bg-purple-500/25 text-purple-200 border-2 border-purple-400 shadow-md shadow-purple-950/40 ring-1 ring-purple-400/40"
                              : m.id === "Split (Cash + Online)"
                              ? "bg-cyan-500/25 text-cyan-200 border-2 border-cyan-400 shadow-md shadow-cyan-950/40 ring-1 ring-cyan-400/40"
                              : m.id.includes("HDFC")
                              ? "bg-indigo-500/25 text-indigo-200 border-2 border-indigo-400 shadow-md shadow-indigo-950/40 ring-1 ring-indigo-400/40"
                              : m.id.includes("JK Bank")
                              ? "bg-blue-500/25 text-blue-200 border-2 border-blue-400 shadow-md shadow-blue-950/40 ring-1 ring-blue-400/40"
                              : m.id === "Cash"
                              ? "bg-teal-500/25 text-teal-200 border-2 border-teal-400 shadow-md shadow-teal-950/40 ring-1 ring-teal-400/40"
                              : "bg-emerald-500/20 text-emerald-300 border-2 border-emerald-500 shadow-md shadow-emerald-950/40 ring-1 ring-emerald-400/40"
                            : "bg-[#0c0c0c] text-slate-400 border border-[#2c2c2c] hover:border-zinc-500 hover:text-white"
                        }`}
                      >
                        <span className="block text-xs sm:text-sm leading-tight font-black">{m.label}</span>
                        <span className="text-[10px] opacity-80 font-mono block mt-0.5">{m.sub}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Split Payment Controls (Cash + Online) */}
                {formPayment === "Split (Cash + Online)" && (
                  <div className="p-3.5 rounded-2xl bg-black border-2 border-cyan-500/40 space-y-3 font-mono animate-fadeIn">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-base">🔀</span>
                        <span className="text-xs font-bold text-cyan-300">Split Payment Breakdown</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const tot = parseFloat(formAmount) || 0;
                          const half = Math.round(tot / 2);
                          setFormSplitCash(half.toString());
                          setFormSplitOnline((tot - half).toString());
                        }}
                        className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 text-[10.5px] font-bold transition-all cursor-pointer"
                      >
                        ⚖️ 50 / 50 Split (Half &amp; Half)
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                          💵 Cash Portion (Drawer)
                        </label>
                        <div className="relative">
                          <span className="absolute left-2.5 top-2.5 text-slate-500 text-xs font-bold">₹</span>
                          <input
                            type="number"
                            value={formSplitCash}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFormSplitCash(val);
                              const tot = parseFloat(formAmount) || 0;
                              if (tot > 0 && val !== "") {
                                const diff = Math.max(0, tot - (parseFloat(val) || 0));
                                setFormSplitOnline(diff.toString());
                              }
                            }}
                            placeholder="0"
                            className="w-full bg-[#0a0a0a] border border-[#333333] rounded-xl pl-6 pr-2 py-2 text-sm text-white font-mono font-bold focus:outline-none focus:border-cyan-400"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                          ⚡ Online Portion
                        </label>
                        <div className="relative">
                          <span className="absolute left-2.5 top-2.5 text-slate-500 text-xs font-bold">₹</span>
                          <input
                            type="number"
                            value={formSplitOnline}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFormSplitOnline(val);
                              const tot = parseFloat(formAmount) || 0;
                              if (tot > 0 && val !== "") {
                                const diff = Math.max(0, tot - (parseFloat(val) || 0));
                                setFormSplitCash(diff.toString());
                              }
                            }}
                            placeholder="0"
                            className="w-full bg-[#0a0a0a] border border-[#333333] rounded-xl pl-6 pr-2 py-2 text-sm text-white font-mono font-bold focus:outline-none focus:border-cyan-400"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Online Channel Selector for the online portion */}
                    <div>
                      <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                        Online Portion Channel:
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { id: "HDFC Bank", label: "🏦 HDFC Bank", sub: "SmartHub / UPI (Default)" },
                          { id: "JK Bank", label: "🏛️ JK Bank", sub: "mPay / Transfer" },
                          { id: "Cashfree", label: "⚡ Cashfree", sub: "Cashfree Link / QR" },
                        ].map((ch) => (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => setFormOnlineChannel(ch.id as "HDFC Bank" | "JK Bank" | "Cashfree")}
                            className={`py-2 px-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer text-left ${
                              formOnlineChannel === ch.id
                                ? "bg-indigo-500/25 text-indigo-200 border-2 border-indigo-400 shadow-sm"
                                : "bg-[#0a0a0a] text-slate-400 border border-[#333333] hover:text-white"
                            }`}
                          >
                            <span className="block leading-tight font-bold">{ch.label}</span>
                            <span className="text-[9.5px] opacity-70 font-mono block mt-0.5">{ch.sub}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Live Validation Pill */}
                    {(() => {
                      const cVal = parseFloat(formSplitCash) || 0;
                      const oVal = parseFloat(formSplitOnline) || 0;
                      const splitTot = cVal + oVal;
                      const billTot = parseFloat(formAmount) || 0;
                      const match = billTot > 0 && Math.abs(splitTot - billTot) < 0.01;

                      return (
                        <div
                          className={`p-2 rounded-xl text-xs flex items-center justify-between ${
                            match
                              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                              : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                          }`}
                        >
                          <span>
                            Total: 💵 ₹{cVal} + {formOnlineChannel === "Cashfree" ? "⚡ Cashfree" : formOnlineChannel === "JK Bank" ? "🏛️ JK Bank" : "🏦 HDFC Bank"} ₹{oVal} = <strong>₹{splitTot}</strong>
                          </span>
                          {match ? (
                            <span className="font-bold text-[10px] text-emerald-400">✓ Matches Total</span>
                          ) : (
                            <span className="font-bold text-[10px] text-amber-400">
                              {billTot > splitTot ? `₹${billTot - splitTot} remaining` : `₹${splitTot - billTot} over total`}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>


                  </div>
                </div>
              </div>

              {/* Sticky Action Footer */}
              <div className="shrink-0 px-5 sm:px-6 py-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setNewEntryModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <ProgressActionButton
                  type="submit"
                  phase={saving ? "loading" : "idle"}
                  loadingLabel="Saving Entry..."
                  successLabel="Entry Saved!"
                  disabled={saving}
                  className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-slate-950 font-black text-xs sm:text-sm uppercase tracking-wider transition-all shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-75"
                >
                  <span className="material-symbols-outlined text-base">check_circle</span>
                  <span>{editingEntry ? "Update Entry" : "Save Sales Entry (✓)"}</span>
                </ProgressActionButton>
              </div>
            </form>
          </SharedModalSurface>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          MODAL 2: DYNAMIC COLUMN BUILDER & MANAGER
          ══════════════════════════════════════════════════════════ */}
      {columnManagerOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setColumnManagerOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="bg-[#0a0a0a] border border-cyan-500/40 rounded-3xl p-5 sm:p-7 max-w-md w-full text-slate-200 shadow-2xl space-y-4 my-auto max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between border-b border-[#222222] pb-3">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-widest text-cyan-400 font-mono">
                  Table Customization
                </span>
                <h3
                  className="text-lg font-black text-white"
                  style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                >
                  Dynamic Columns Manager
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setColumnManagerOpen(false)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            {/* Standard Columns (Fixed) */}
            <div className="space-y-1.5">
              <span className="text-[10px] uppercase font-bold text-slate-400 font-mono block">
                Standard Fixed Columns:
              </span>
              <div className="flex flex-wrap gap-1 text-[11px] font-mono text-slate-400">
                <span className="px-2 py-0.5 rounded-md bg-black border border-[#222222]">Date</span>
                <span className="px-2 py-0.5 rounded-md bg-black border border-[#222222]">Time</span>
                <span className="px-2 py-0.5 rounded-md bg-black border border-[#222222]">Weight (Kg)</span>
                <span className="px-2 py-0.5 rounded-md bg-black border border-[#222222]">Type</span>
                <span className="px-2 py-0.5 rounded-md bg-black border border-[#222222]">Rate @/Kg</span>
                <span className="px-2 py-0.5 rounded-md bg-black border border-[#222222]">Amount Paid</span>
                <span className="px-2 py-0.5 rounded-md bg-black border border-[#222222]">Mode of Payment</span>
              </div>
            </div>

            {/* Custom User Columns List */}
            <div className="space-y-2 pt-2 border-t border-[#222222]">
              <span className="text-[10px] uppercase font-bold text-cyan-400 font-mono block">
                User-Defined Custom Columns:
              </span>

              {customColumns.length === 0 ? (
                <p className="text-xs text-slate-500 font-mono py-2">
                  No custom columns added yet. You can add columns like &quot;Customer Phone&quot;, &quot;Slip #&quot;, or &quot;Token&quot; below.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {customColumns.map((col) => (
                    <div
                      key={col.id}
                      className="p-2 rounded-xl bg-black border border-[#222222] flex items-center justify-between text-xs font-mono"
                    >
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleColVisibility(col.id)}
                          className={`p-1 rounded-md cursor-pointer transition-colors ${
                            col.visible ? "text-emerald-400 hover:text-emerald-300" : "text-slate-600 hover:text-slate-400"
                          }`}
                          title={col.visible ? "Visible in table (click to hide)" : "Hidden from table (click to show)"}
                        >
                          <span className="material-symbols-outlined text-base">
                            {col.visible ? "visibility" : "visibility_off"}
                          </span>
                        </button>
                        <div>
                          <strong className={col.visible ? "text-white" : "text-slate-500 line-through"}>
                            {col.name}
                          </strong>
                          <span className="text-[10px] text-slate-500 block">
                            Type: {col.type}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteColumn(col.id)}
                        className="p-1 rounded-lg text-slate-500 hover:text-red-400 cursor-pointer"
                        title="Delete Column"
                      >
                        <span className="material-symbols-outlined text-sm">delete</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Form: Add New Dynamic Column */}
            <form onSubmit={handleAddColumn} className="space-y-3 pt-3 border-t border-[#222222]">
              <span className="text-[10px] uppercase font-bold text-slate-300 font-mono block">
                Add New Dynamic Column
              </span>

              <div className="space-y-2">
                <input
                  type="text"
                  placeholder="Column Name (e.g. Token #, Phone, Batch)"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  required
                  className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                />

                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: "text", label: "Text" },
                    { id: "number", label: "Number" },
                    { id: "select", label: "Dropdown" },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setNewColType(t.id as any)}
                      className={`py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${
                        newColType === t.id
                          ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500"
                          : "bg-black text-slate-400 border border-[#222222] hover:text-white"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {newColType === "select" && (
                  <input
                    type="text"
                    placeholder="Options separated by comma (e.g. VIP, Regular, Staff)"
                    value={newColOptions}
                    onChange={(e) => setNewColOptions(e.target.value)}
                    required
                    className="w-full bg-black border border-[#333333] rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                  />
                )}
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase tracking-wider transition-all cursor-pointer shadow-md"
              >
                + Add Column to Table
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          MODAL 3: WORKER DELIVERY MILEAGE / ARCHIVED GUTTING PAYOUTS
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && payoutModalOpen && (() => {
        const isMileageMode = payoutModalCategory === "delivery_mileage";
        const activeMileageStat = workersDeliveryStats.find((s) => s.worker.id === mileagePayoutTarget) || workersDeliveryStats[0];
        const activeGuttingStats = payoutWorkerTarget === "abdul_hamid" ? abdulHamidIncentiveStats : incentiveStats;
        const activeGuttingName = payoutWorkerTarget === "abdul_hamid" ? abdulHamidConfig.name : (salaryConfig.worker_name || "Mohd Amin");
        const modalPayoutList = payouts.filter((p) =>
          isMileageMode
            ? p.category === "delivery_mileage" &&
              doesRecordBelongToWorker(
                { worker_id: p.worker_id, recipient_name: p.recipient_name },
                mileagePayoutTarget,
                activeMileageStat?.worker.name
              )
            : (!p.category || p.category === "gutting_incentive") &&
              (payoutWorkerTarget === "abdul_hamid"
                ? doesRecordBelongToWorker(
                    { worker_id: p.worker_id, recipient_name: p.recipient_name },
                    "abdul_hamid",
                    abdulHamidConfig.name
                  )
                : !doesRecordBelongToWorker(
                    { worker_id: p.worker_id, recipient_name: p.recipient_name },
                    "abdul_hamid",
                    abdulHamidConfig.name
                  ))
        );
        const autoFillDue = isMileageMode ? (activeMileageStat?.balanceDue || 0) : activeGuttingStats.balanceRemaining;

        return (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setPayoutModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="bg-[#0a0a0a] border border-purple-500/40 rounded-3xl p-5 sm:p-7 max-w-2xl w-full text-slate-200 shadow-2xl space-y-5 my-auto max-h-[90dvh] overflow-y-auto overscroll-contain font-mono">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-[#222222] pb-3.5">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="material-symbols-outlined text-purple-400 text-xl">
                    {isMileageMode ? "two_wheeler" : "volunteer_activism"}
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-white font-['Space_Grotesk']">
                    {isMileageMode
                      ? "Worker Delivery Mileage Payouts (Archive)"
                      : payoutWorkerTarget === "abdul_hamid"
                      ? `${activeGuttingName} — Gutted Incentive Payouts`
                      : `${activeGuttingName} Gutted Incentive (Archive)`}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-bold">
                    {isMileageMode
                      ? `₹${activeMileageStat?.worker.per_km_delivery_rate ?? DEFAULT_DELIVERY_PER_KM_RATE} / Km`
                      : payoutWorkerTarget === "abdul_hamid"
                      ? `₹${abdulHamidConfig.gutting_rate_per_kg}.00 / Kg (From Jan 1)`
                      : "₹5.00 / Kg (Till Dec 18)"}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  {isMileageMode
                    ? "Archived delivery mileage reimbursement ledger for Dec 19–31 team."
                    : payoutWorkerTarget === "abdul_hamid"
                    ? `Disburse gutting incentives (₹${abdulHamidConfig.gutting_rate_per_kg}/Kg) to ${activeGuttingName} from the counter drawer.`
                    : "Historical gutting incentive ledger preserved through Mohd Amin's cutoff date."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayoutModalOpen(false)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            {isMileageMode && (
              <div className="flex items-center gap-2">
                {activeWorkers.map((wk) => {
                  const isSel = mileagePayoutTarget === wk.id;
                  const stat = workersDeliveryStats.find((s) => s.worker.id === wk.id);
                  return (
                    <button
                      key={wk.id}
                      type="button"
                      onClick={() => {
                        setMileagePayoutTarget(wk.id);
                        setPayoutFormRecipient(wk.name);
                        setPayoutFormAmount(stat && stat.balanceDue > 0 ? String(stat.balanceDue) : "");
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-2 ${
                        isSel
                          ? "bg-purple-500/25 border-purple-400 text-purple-100"
                          : "bg-black border-[#2a2a2a] text-slate-400 hover:text-white"
                      }`}
                    >
                      <span>🛵 {wk.name}</span>
                      <span className={stat && stat.balanceDue > 0 ? "text-amber-300" : "text-emerald-400"}>
                        Due: ₹{(stat?.balanceDue || 0).toLocaleString("en-IN")}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Top Metric Summary Cards */}
            {isMileageMode && activeMileageStat ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-2xl bg-black border border-[#222222]">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Distance Driven</span>
                  <div className="mt-1 text-base sm:text-lg font-black text-white">
                    {activeMileageStat.allTimeKm.toFixed(1)} <span className="text-xs text-purple-400 font-normal">Km</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{activeMileageStat.allTimeTrips} trips all-time</div>
                </div>
                <div className="p-3 rounded-2xl bg-black border border-purple-500/20">
                  <span className="text-[10px] text-purple-300 uppercase tracking-wider block">Mileage Earned</span>
                  <div className="mt-1 text-base sm:text-lg font-black text-purple-300">
                    ₹{activeMileageStat.allTimeEarned.toLocaleString("en-IN")}
                  </div>
                  <span className="text-[10px] text-slate-500 block mt-0.5">Today: ₹{activeMileageStat.todayEarned}</span>
                </div>
                <div className="p-3 rounded-2xl bg-black border border-[#222222]">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block">Total Paid Out</span>
                  <div className="mt-1 text-base sm:text-lg font-black text-cyan-300">
                    ₹{activeMileageStat.allTimePaid.toLocaleString("en-IN")}
                  </div>
                  <span className="text-[10px] text-slate-500 block mt-0.5">{modalPayoutList.length} payouts</span>
                </div>
                <div className={`p-3 rounded-2xl border ${activeMileageStat.balanceDue > 0 ? "bg-amber-950/20 border-amber-500/40" : "bg-emerald-950/20 border-emerald-500/40"}`}>
                  <span className={`text-[10px] uppercase tracking-wider block ${activeMileageStat.balanceDue > 0 ? "text-amber-300 font-bold" : "text-emerald-300"}`}>
                    Balance Due
                  </span>
                  <div className={`mt-1 text-base sm:text-lg font-black ${activeMileageStat.balanceDue > 0 ? "text-amber-300" : "text-emerald-400"}`}>
                    ₹{activeMileageStat.balanceDue.toLocaleString("en-IN")}
                  </div>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    {activeMileageStat.balanceDue > 0 ? "Payable to worker" : "Settled ✓"}
                  </span>
                </div>
              </div>
            ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-2xl bg-black border border-[#222222]">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Worker Gutted (All-Time)
                </span>
                <div className="mt-1 text-base sm:text-lg font-black text-white">
                  {formatKg(activeGuttingStats.allTimeGuttedKg)}{" "}
                  <span className="text-xs text-purple-400 font-normal">Kg</span>
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5 space-y-0.5">
                  <div>Period: {formatKg(activeGuttingStats.periodGuttedKg)} Kg</div>
                  {activeGuttingStats.allTimeSelfCleanedKg > 0 && (
                    <div className="text-amber-400 font-mono">
                      Self: {formatKg(activeGuttingStats.allTimeSelfCleanedKg)} Kg (₹0)
                    </div>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-black border border-purple-500/20">
                <span className="text-[10px] text-purple-300 uppercase tracking-wider block">
                  Incentive Accrued
                </span>
                <div className="mt-1 text-base sm:text-lg font-black text-purple-300">
                  ₹{activeGuttingStats.allTimeEarned.toLocaleString("en-IN")}
                </div>
                <span className="text-[10px] text-slate-500 block mt-0.5">
                  Period: ₹{activeGuttingStats.periodEarned.toLocaleString("en-IN")}
                </span>
              </div>

              <div className="p-3 rounded-2xl bg-black border border-[#222222]">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Total Paid Out
                </span>
                <div className="mt-1 text-base sm:text-lg font-black text-cyan-300">
                  ₹{activeGuttingStats.totalPaid.toLocaleString("en-IN")}
                </div>
                <span className="text-[10px] text-slate-500 block mt-0.5">
                  {modalPayoutList.length} disbursements
                </span>
              </div>

              <div
                className={`p-3 rounded-2xl border ${
                  activeGuttingStats.balanceRemaining > 0
                    ? "bg-amber-950/20 border-amber-500/40"
                    : activeGuttingStats.surplusCredit > 0
                    ? "bg-cyan-950/20 border-cyan-500/40"
                    : "bg-emerald-950/20 border-emerald-500/40"
                }`}
              >
                <span
                  className={`text-[10px] uppercase tracking-wider block ${
                    activeGuttingStats.balanceRemaining > 0
                      ? "text-amber-300 font-bold"
                      : activeGuttingStats.surplusCredit > 0
                      ? "text-cyan-300 font-bold"
                      : "text-emerald-300"
                  }`}
                >
                  {activeGuttingStats.balanceRemaining === 0 && activeGuttingStats.surplusCredit > 0
                    ? "Advance Surplus Credit"
                    : "Balance to Pay"}
                </span>
                <div
                  className={`mt-1 text-base sm:text-lg font-black ${
                    activeGuttingStats.balanceRemaining > 0
                      ? "text-amber-300"
                      : activeGuttingStats.surplusCredit > 0
                      ? "text-cyan-300"
                      : "text-emerald-400"
                  }`}
                >
                  {activeGuttingStats.balanceRemaining === 0 && activeGuttingStats.surplusCredit > 0
                    ? `-₹${activeGuttingStats.surplusCredit.toLocaleString("en-IN")}`
                    : `₹${activeGuttingStats.balanceRemaining.toLocaleString("en-IN")}`}
                </div>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {activeGuttingStats.balanceRemaining > 0
                    ? "Pending staff due"
                    : activeGuttingStats.surplusCredit > 0
                    ? `Overpaid by ₹${activeGuttingStats.surplusCredit} — auto-deducts from future gutted entries`
                    : "All cleared ✓"}
                </span>
              </div>
            </div>
            )}

            {/* Form to Log New Payment */}
            <div className="p-4 rounded-2xl bg-black/90 border border-purple-500/30 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs uppercase tracking-wider font-bold text-purple-300 flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-sm">payments</span>
                  {isMileageMode
                    ? `Record Mileage Payout to ${activeMileageStat?.worker.name || "Worker"}`
                    : `Record Payout to ${activeGuttingName}`}
                </span>
                {autoFillDue > 0 && (
                  <button
                    type="button"
                    onClick={() => setPayoutFormAmount(String(autoFillDue))}
                    className="text-[10px] text-purple-300 hover:text-white underline cursor-pointer"
                  >
                    Auto-fill due: ₹{autoFillDue}
                  </button>
                )}
              </div>

              <form onSubmit={handleRecordPayout} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] uppercase text-slate-400 block mb-1">
                      Payout Amount (₹) *
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-2 text-purple-400 font-bold text-xs">₹</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="e.g. 500"
                        value={payoutFormAmount}
                        onChange={(e) => setPayoutFormAmount(e.target.value)}
                        required
                        className="w-full pl-7 pr-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-purple-400 font-bold"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase text-slate-400 block mb-1">
                      Payment Mode
                    </label>
                    <select
                      value={payoutFormMode}
                      onChange={(e) => setPayoutFormMode(e.target.value)}
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-purple-400"
                    >
                      <option value="Cash">Cash Drawer</option>
                      <option value="UPI">UPI / GPay / PhonePe</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase text-slate-400 block mb-1">
                      Recipient / Staff
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Counter Staff"
                      value={payoutFormRecipient}
                      onChange={(e) => setPayoutFormRecipient(e.target.value)}
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-purple-400"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] uppercase text-slate-400 block mb-1">
                      Payout Date
                    </label>
                    <input
                      type="date"
                      value={payoutFormDate}
                      onChange={(e) => setPayoutFormDate(e.target.value)}
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-purple-400"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="text-[10px] uppercase text-slate-400 block mb-1">
                      Notes / Reference (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Cleared for last week gutted sales"
                      value={payoutFormNotes}
                      onChange={(e) => setPayoutFormNotes(e.target.value)}
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-purple-400"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={savingPayout}
                    className={`px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-xs uppercase tracking-wider transition-all shadow-md flex items-center gap-2 ${
                      savingPayout ? "opacity-70 cursor-not-allowed pointer-events-none" : "cursor-pointer active:scale-95"
                    }`}
                  >
                    {savingPayout ? (
                      <>
                        <span className="w-4 h-4 border-2 border-white border-t-transparent animate-spin rounded-full inline-block shrink-0" />
                        <span className="animate-pulse">Recording Payout…</span>
                      </>
                    ) : (
                      <>
                        <span className="material-symbols-outlined text-sm">check_circle</span>
                        <span>Record Payment Disbursement</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>

            {/* Payouts Ledger Table */}
            <div className="space-y-2">
              <span className="text-xs uppercase tracking-wider font-bold text-slate-400 block">
                Disbursement History Ledger ({modalPayoutList.length})
              </span>

              {modalPayoutList.length === 0 ? (
                <div className="text-center py-6 border border-dashed border-[#222222] rounded-2xl text-xs text-slate-500">
                  <span className="material-symbols-outlined text-2xl text-slate-600 block mb-1">
                    receipt_long
                  </span>
                  No payments logged yet for this ledger.
                </div>
              ) : (
                <div className="border border-[#222222] rounded-2xl overflow-hidden max-h-56 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-black border-b border-[#222222] text-[10px] text-slate-400 uppercase">
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Recipient</th>
                        <th className="py-2.5 px-3">Mode</th>
                        <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                        <th className="py-2.5 px-3">Notes</th>
                        <th className="py-2.5 px-3 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#222222]/60 font-mono">
                      {modalPayoutList.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-800/40 transition-colors">
                          <td className="py-2 px-3 whitespace-nowrap text-slate-300">
                            {p.payout_date}{" "}
                            {p.payout_time && (
                              <span className="text-[10px] text-slate-500">({p.payout_time})</span>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-200">
                            {p.recipient_name}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 border border-[#333333]">
                              {p.payment_mode}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-black text-emerald-400 whitespace-nowrap">
                            ₹{Number(p.amount).toLocaleString("en-IN")}
                          </td>
                          <td className="py-2 px-3 text-slate-400 text-[11px] max-w-[150px] truncate" title={p.notes}>
                            {p.notes || "—"}
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            {deletePayoutConfirmId === p.id ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeletePayout(p.id)}
                                  className="px-1.5 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[9px] font-bold cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletePayoutConfirmId(null)}
                                  className="px-1.5 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-slate-300 text-[9px] cursor-pointer"
                                >
                                  ✕
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDeletePayoutConfirmId(p.id)}
                                className="p-1 rounded text-slate-500 hover:text-red-400 cursor-pointer"
                                title="Delete payout record"
                              >
                                <span className="material-symbols-outlined text-sm">delete</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* ══════════════════════════════════════════════════════════
          MODAL 3B: WORKER SALARY MANAGEMENT (MULTI-WORKER + ARCHIVE)
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && salaryModalOpen && (() => {
        const modalWorkerName = selectedSalaryWorkerProfile
          ? selectedSalaryWorkerProfile.name
          : (salaryConfig.worker_name || "Mohd Amin");
        const modalFullBase = selectedSalaryWorkerProfile
          ? selectedSalaryWorkerProfile.base_monthly_salary
          : (salaryConfig.base_monthly_salary || 10500);
        const modalWorkerPayments = salaryPayments.filter((p) =>
          doesRecordBelongToWorker(p, selectedSalaryWorkerId, modalWorkerName)
        );
        const modalWorkerAllTimePaid = modalWorkerPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);

        return (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setSalaryModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="bg-[#0a0a0a] border border-sky-500/40 rounded-3xl p-5 sm:p-7 max-w-2xl w-full text-slate-200 shadow-2xl space-y-5 my-auto max-h-[90dvh] overflow-y-auto overscroll-contain font-mono">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-[#222222] pb-3.5">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="material-symbols-outlined text-sky-400 text-xl">badge</span>
                  <h3 className="text-base sm:text-lg font-black text-white font-['Space_Grotesk']">
                    Vending Center Worker Salary Manager
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[10px] font-bold">
                    {modalWorkerName}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Manage monthly wages, pro-rata joining salary, and exact-day off-day deductions per worker.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSalaryModalOpen(false)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            {/* Worker Tabs */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setSelectedSalaryWorkerId("abdul_hamid");
                  setBaseSalaryInput(String(abdulHamidConfig.base_monthly_salary));
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  selectedSalaryWorkerId === "abdul_hamid"
                    ? "bg-purple-500/25 border-purple-400 text-purple-100"
                    : "bg-black border-[#2a2a2a] text-slate-400 hover:text-white"
                }`}
              >
                👤 {abdulHamidConfig.name} (Active)
              </button>
              {activeWorkers.map((wk) => (
                <button
                  key={wk.id}
                  type="button"
                  onClick={() => {
                    setSelectedSalaryWorkerId(wk.id);
                    setBaseSalaryInput(String(wk.base_monthly_salary));
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    selectedSalaryWorkerId === wk.id
                      ? "bg-sky-500/25 border-sky-400 text-sky-100"
                      : "bg-black border-[#2a2a2a] text-slate-400 hover:text-white"
                  }`}
                >
                  📦 {wk.name} (Dec Archive)
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setSelectedSalaryWorkerId("mohd_amin");
                  setBaseSalaryInput(String(salaryConfig.base_monthly_salary || 10500));
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  selectedSalaryWorkerId === "mohd_amin"
                    ? "bg-amber-500/20 border-amber-400 text-amber-200"
                    : "bg-black border-[#2a2a2a] text-slate-500 hover:text-slate-300"
                }`}
              >
                📦 Previous {salaryConfig.worker_name || "Mohd Amin"} (Archive)
              </button>
            </div>

            {/* Top Summary Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-3 rounded-2xl bg-black border border-[#222222]">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                    Effective Base ({selectedFormMonthLabel})
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingBaseSalary((p) => !p)}
                    className="text-[10px] text-sky-400 hover:underline cursor-pointer"
                  >
                    {editingBaseSalary ? "Close" : "Edit"}
                  </button>
                </div>
                <div className="mt-1 text-base sm:text-lg font-black text-white">
                  ₹{selectedFormEffectiveBase.toLocaleString("en-IN")}
                  <span className="text-[10px] text-sky-400 font-normal ml-1">/ ₹{modalFullBase.toLocaleString("en-IN")} mo</span>
                </div>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {selectedFormWorkerAttendance?.isJoinMonth
                    ? `Pro-rata ${selectedFormWorkerAttendance.activeDays}/${selectedFormWorkerAttendance.daysInMonth}d = ₹${selectedFormWorkerAttendance.proRatedBase}`
                    : selectedFormWorkerAttendance && selectedFormWorkerAttendance.excessOffDays > 0
                    ? `-${selectedFormWorkerAttendance.excessOffDays} excess day(s) (-₹${selectedFormWorkerAttendance.deductionAmount})`
                    : `Worker: ${modalWorkerName}`}
                </span>
              </div>

              <div className="p-3 rounded-2xl bg-black border border-[#222222]">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Paid for {selectedFormMonthLabel}
                </span>
                <div className="mt-1 text-base sm:text-lg font-black text-emerald-400">
                  ₹{selectedFormMonthPaid.toLocaleString("en-IN")}
                </div>
                <span className="text-[10px] text-slate-500 block mt-0.5">
                  All-time: ₹{modalWorkerAllTimePaid.toLocaleString("en-IN")}
                </span>
              </div>

              <div
                className={`p-3 rounded-2xl border ${
                  selectedFormMonthDue > 0
                    ? "bg-amber-950/20 border-amber-500/40"
                    : "bg-emerald-950/20 border-emerald-500/40"
                }`}
              >
                <span
                  className={`text-[10px] uppercase tracking-wider block ${
                    selectedFormMonthDue > 0 ? "text-amber-300 font-bold" : "text-emerald-300"
                  }`}
                >
                  Balance Due ({selectedFormMonthLabel})
                </span>
                <div
                  className={`mt-1 text-base sm:text-lg font-black ${
                    selectedFormMonthDue > 0 ? "text-amber-300" : "text-emerald-400"
                  }`}
                >
                  ₹{selectedFormMonthDue.toLocaleString("en-IN")}
                </div>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {selectedFormMonthDue > 0 ? "Pending disbursement" : "Month settled ✓"}
                </span>
              </div>
            </div>

            {/* Edit Base Salary Form (if active) */}
            {editingBaseSalary && (
              <form onSubmit={handleUpdateBaseSalary} className="p-3 rounded-2xl bg-black border border-sky-500/40 flex items-center gap-3">
                <div className="flex-1">
                  <label className="text-[10px] text-slate-400 uppercase block mb-1">
                    Set Monthly Base Wage for {modalWorkerName} (₹)
                  </label>
                  <input
                    type="number"
                    value={baseSalaryInput}
                    onChange={(e) => setBaseSalaryInput(e.target.value)}
                    className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-sky-400 font-bold"
                    placeholder="11500"
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 mt-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-all cursor-pointer shadow-md"
                >
                  Update Wage
                </button>
              </form>
            )}

            {/* Form to Log New Salary Payment */}
            <div className="p-4 rounded-2xl bg-black/90 border border-sky-500/30 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs uppercase tracking-wider font-bold text-sky-300 flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-sm">payments</span>
                  Record Salary Payment to {modalWorkerName}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSalaryFormAmount(String(selectedFormEffectiveBase))}
                    className="text-[10px] px-2 py-0.5 rounded-lg bg-sky-500/20 text-sky-200 border border-sky-500/30 hover:bg-sky-500/30 cursor-pointer font-mono"
                  >
                    Fill Effective Base (₹{selectedFormEffectiveBase})
                  </button>
                  {selectedFormMonthDue > 0 && (
                    <button
                      type="button"
                      onClick={() => setSalaryFormAmount(String(selectedFormMonthDue))}
                      className="text-[10px] px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-500/30 hover:bg-amber-500/30 cursor-pointer font-mono"
                    >
                      Fill Due (₹{selectedFormMonthDue})
                    </button>
                  )}
                </div>
              </div>

              <form onSubmit={handleAddSalaryPayment} className="space-y-3">
                {/* Row 1: Amount, Dropdown Month Selector, Payment Mode */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] uppercase font-bold text-slate-300 block mb-1">
                      Salary Amount (₹) *
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-2 text-sky-400 font-bold text-xs">₹</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="e.g. 10500"
                        value={salaryFormAmount}
                        onChange={(e) => setSalaryFormAmount(e.target.value)}
                        required
                        className="w-full pl-7 pr-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-sky-400 font-bold font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase font-bold text-emerald-300 block mb-1 flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <span className="material-symbols-outlined text-xs text-emerald-400">event_repeat</span>
                        Salary For Month (Account For) *
                      </span>
                    </label>
                    <select
                      value={formatMonthDisplay(salaryFormMonth)}
                      onChange={(e) => setSalaryFormMonth(e.target.value)}
                      required
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border-2 border-emerald-500/60 rounded-xl text-xs text-emerald-300 focus:outline-none focus:border-emerald-400 font-bold font-mono cursor-pointer shadow-md"
                    >
                      {availableSalaryMonths.map((m) => (
                        <option key={m.key} value={m.labelClean} className="bg-[#0a0a0a] text-white py-1">
                          {m.displayLabel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase font-bold text-slate-300 block mb-1">
                      Payment Mode
                    </label>
                    <select
                      value={salaryFormMode}
                      onChange={(e) => setSalaryFormMode(e.target.value)}
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-sky-400 font-mono cursor-pointer"
                    >
                      <option value="Cash">Cash Drawer</option>
                      <option value="UPI">UPI / GPay / PhonePe</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>

                {/* Row 2: Payment Date & Notes */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] uppercase font-bold text-slate-300 block mb-1">
                      Payment Date (When Paid) *
                    </label>
                    <input
                      type="date"
                      value={salaryFormDate}
                      onChange={(e) => setSalaryFormDate(e.target.value)}
                      required
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-sky-400 font-mono"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="text-[10px] uppercase font-bold text-slate-300 block mb-1">
                      Notes / Reference (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Paid on 1st Oct for September 2026 work"
                      value={salaryFormNotes}
                      onChange={(e) => setSalaryFormNotes(e.target.value)}
                      className="w-full px-3 py-1.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-sky-400"
                    />
                  </div>
                </div>

                {/* Accrual Guidance Notice */}
                <div className="flex items-start gap-2 p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-[10.5px] text-emerald-200">
                  <span className="material-symbols-outlined text-sm text-emerald-400 shrink-0 mt-0.5">verified</span>
                  <span>
                    <strong>Accrual Accounting:</strong> Even if paid on {salaryFormDate ? formatIstDateDisplay(salaryFormDate) : "the 1st of this month"}, selecting <strong>&quot;{formatMonthDisplay(salaryFormMonth)}&quot;</strong> from the dropdown ensures this salary is counted and deducted under <strong>{formatMonthDisplay(salaryFormMonth)}&apos;s Profit &amp; Loss data table</strong> (Final Profit after wages).
                  </span>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={savingSalary}
                    className={`px-4 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-blue-600 hover:from-sky-500 hover:to-blue-500 text-white font-bold text-xs uppercase tracking-wider transition-all shadow-md flex items-center gap-2 ${
                      savingSalary ? "opacity-70 cursor-not-allowed pointer-events-none" : "cursor-pointer active:scale-95"
                    }`}
                  >
                    {savingSalary ? (
                      <>
                        <span className="w-4 h-4 border-2 border-white border-t-transparent animate-spin rounded-full inline-block shrink-0" />
                        <span className="animate-pulse">Recording Salary…</span>
                      </>
                    ) : (
                      <>
                        <span className="material-symbols-outlined text-sm">check_circle</span>
                        <span>Record Salary Payment</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>

            {/* Salary History Ledger */}
            <div className="space-y-2">
              <span className="text-xs uppercase tracking-wider font-bold text-slate-400 block">
                {modalWorkerName} Salary Payment History ({modalWorkerPayments.length})
              </span>

              {modalWorkerPayments.length === 0 ? (
                <div className="text-center py-6 border border-dashed border-[#222222] rounded-2xl text-xs text-slate-500">
                  <span className="material-symbols-outlined text-2xl text-slate-600 block mb-1">
                    receipt_long
                  </span>
                  No salary payments logged yet for {modalWorkerName}.
                </div>
              ) : (
                <div className="border border-[#222222] rounded-2xl overflow-hidden max-h-56 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-black border-b border-[#222222] text-[10px] text-slate-400 uppercase">
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Month</th>
                        <th className="py-2.5 px-3">Mode</th>
                        <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                        <th className="py-2.5 px-3">Notes</th>
                        <th className="py-2.5 px-3 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#222222]/60 font-mono">
                      {modalWorkerPayments.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-800/40 transition-colors">
                          <td className="py-2 px-3 whitespace-nowrap text-slate-300">
                            {p.payment_date}{" "}
                            {p.payment_time && (
                              <span className="text-[10px] text-slate-500">({p.payment_time})</span>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-sky-300 font-bold">
                            {p.salary_month}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 border border-[#333333]">
                              {p.payment_mode}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-black text-emerald-400 whitespace-nowrap">
                            ₹{Number(p.amount).toLocaleString("en-IN")}
                          </td>
                          <td className="py-2 px-3 text-slate-400 text-[11px] max-w-[150px] truncate" title={p.notes}>
                            {p.notes || "—"}
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            {deleteSalaryConfirmId === p.id ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSalaryPayment(p.id)}
                                  className="px-1.5 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[9px] font-bold cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteSalaryConfirmId(null)}
                                  className="px-1.5 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-slate-300 text-[9px] cursor-pointer"
                                >
                                  ✕
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDeleteSalaryConfirmId(p.id)}
                                className="p-1 rounded text-slate-500 hover:text-red-400 cursor-pointer"
                                title="Delete salary payment record"
                              >
                                <span className="material-symbols-outlined text-sm">delete</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* ══════════════════════════════════════════════════════════
          MODAL 4B: WORKER OFF-DAYS & DEDUCTIONS SYSTEM
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && (
        <StaffLeaveModal
          isOpen={leaveModalOpen}
          onClose={() => setLeaveModalOpen(false)}
          abdulHamidProfile={abdulHamidConfig}
          workers={activeWorkers}
          initialWorkerId={leaveModalWorkerId}
          legacyWorkerName={salaryConfig.worker_name || "Mohd Amin"}
          legacyBaseMonthlySalary={salaryConfig.base_monthly_salary || 10500}
          deductions={deductions}
          activeMonthKey={salaryStats.activeMonthKey}
          activeMonthLabel={salaryStats.currentMonthLabel}
          onDeductionRecorded={() => {
            fetchSalaryPayments();
          }}
          onDeleteDeduction={handleDeleteDeduction}
        />
      )}

      {/* ══════════════════════════════════════════════════════════
          MONTH-WISE FINANCIAL PERFORMANCE & SUMMARY MODAL
          ══════════════════════════════════════════════════════════ */}
      {isAdmin && monthWiseModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setMonthWiseModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="w-full max-w-5xl bg-[#0a1322] border-2 border-emerald-500/40 rounded-3xl shadow-2xl shadow-emerald-950/40 overflow-hidden flex flex-col my-auto max-h-[90dvh] overscroll-contain">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-[#222222]/80 bg-black/60 flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <span className="material-symbols-outlined text-xl">calendar_month</span>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 font-mono">
                      Vending Center Analytics
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold font-mono">
                      Month-Wise Performance
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-black text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                    Month-Wise Sales &amp; Profit Ledger
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportMonthWiseCSV}
                  className="px-3 py-1.5 rounded-xl bg-[#0a0a0a] hover:bg-slate-800 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
                  title="Export month-by-month summary to CSV"
                >
                  <span className="material-symbols-outlined text-sm">download</span>
                  <span className="hidden sm:inline">Export CSV</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMonthWiseModalOpen(false)}
                  className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition-all cursor-pointer"
                  title="Close Modal"
                >
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              </div>
            </div>

            {/* Modal Body: Scrollable Table */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-4">
              {/* Instructions banner */}
              <div className="flex items-center justify-between p-3 rounded-2xl bg-[#0a0a0a]/80 border border-[#222222] text-xs font-mono text-slate-300">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-base text-emerald-400">info</span>
                  <span>
                    Click <strong>&quot;Select Month&quot;</strong> on any row to instantly filter the entire Vending Center dashboard, KPI cards, and sales ledger for that specific month.
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  {monthWiseData.length} {monthWiseData.length === 1 ? "Month Recorded" : "Months Recorded"}
                </div>
              </div>

              {/* Table */}
              <div className="border border-[#222222] rounded-2xl overflow-hidden bg-black/40 shadow-inner">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead>
                      <tr className="bg-black border-b border-[#222222] text-[10px] text-slate-400 uppercase tracking-wider">
                        <th className="py-2.5 px-3.5">Month</th>
                        <th className="py-2.5 px-3 text-right">Bills</th>
                        <th className="py-2.5 px-3 text-right">Sold Kg</th>
                        <th className="py-2.5 px-3 text-right">Sales Revenue</th>
                        <th className="py-2.5 px-3 text-right text-emerald-400 font-bold">Supplier Rebate</th>
                        <th className="py-2.5 px-3 text-right">Fish Gross Profit</th>
                        <th className="py-2.5 px-3 text-right">Expenses</th>
                        <th className="py-2.5 px-3 text-right">Worker Wages</th>
                        <th className="py-2.5 px-3 text-right text-rose-400">Mortality Loss</th>
                        <th className="py-2.5 px-3.5 text-right font-black text-emerald-400">Final Net Profit</th>
                        <th className="py-2.5 px-3 text-center">Margin</th>
                        <th className="py-2.5 px-3.5 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#222222]/60">
                      {monthWiseData.map((row) => {
                        const isCurrentActive = period === "month" && selectedMonth === row.monthKey;
                        return (
                          <tr
                            key={row.monthKey}
                            className={`hover:bg-[#0a0a0a]/60 transition-colors ${
                              isCurrentActive ? "bg-emerald-950/20 border-l-2 border-emerald-400" : ""
                            }`}
                          >
                            <td className="py-3 px-3.5 whitespace-nowrap">
                              <div className="font-bold text-white text-xs flex items-center gap-1.5">
                                <span>{row.monthLabel}</span>
                                {row.isCurrentMonth && (
                                  <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold border border-emerald-500/30">
                                    Current
                                  </span>
                                )}
                                {row.isPreviousMonth && (
                                  <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] font-bold border border-sky-500/30">
                                    Previous
                                  </span>
                                )}
                                {isCurrentActive && (
                                  <span className="px-1.5 py-0.2 rounded bg-teal-500/20 text-teal-200 text-[9px] font-bold border border-teal-500/30">
                                    Active View
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500">Key: {row.monthKey}</div>
                            </td>

                            <td className="py-3 px-3 text-right text-slate-300 whitespace-nowrap font-bold">
                              {row.billsCount}
                            </td>

                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              <div className="font-bold text-emerald-300">{formatKg(row.totalSoldKg)} Kg</div>
                              <div className="text-[10px] text-slate-500">
                                Gut: {formatKg(row.guttedKg)} • Non: {formatKg(row.nonGuttedKg)}
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right text-cyan-300 font-bold whitespace-nowrap">
                              ₹{row.revenue.toLocaleString("en-IN")}
                            </td>

                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              {row.supplierRebate > 0 ? (
                                <div className="flex flex-col items-end">
                                  <span className="font-black text-emerald-400 font-mono">
                                    +₹{row.supplierRebate.toLocaleString("en-IN")}
                                  </span>
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold flex items-center gap-0.5">
                                    <span className="material-symbols-outlined text-[10px]">verified</span>
                                    Khyber Slab 2
                                  </span>
                                </div>
                              ) : row.monthKey === "2026-10" ? (
                                <div className="flex flex-col items-end">
                                  <span className="text-slate-400 font-mono">₹0</span>
                                  <span className="text-[9px] text-amber-400 font-bold">110/300 Kg (190 Kg to next)</span>
                                </div>
                              ) : (
                                <span className="text-slate-600 font-mono">₹0</span>
                              )}
                            </td>

                            <td className="py-3 px-3 text-right text-teal-300 font-bold whitespace-nowrap">
                              ₹{row.fishGrossProfit.toLocaleString("en-IN")}
                            </td>

                            <td className="py-3 px-3 text-right text-rose-300 whitespace-nowrap">
                              {row.expenses > 0 ? `-₹${row.expenses.toLocaleString("en-IN")}` : "₹0"}
                            </td>

                            <td className="py-3 px-3 text-right text-sky-300 whitespace-nowrap">
                              {row.salaryPaid > 0 ? `-₹${row.salaryPaid.toLocaleString("en-IN")}` : "₹0"}
                            </td>

                            <td className="py-3 px-3 text-right text-rose-300 whitespace-nowrap">
                              {(row as any).mortalityCost > 0 ? (
                                <div className="flex flex-col items-end">
                                  <span className="font-bold">-₹{((row as any).mortalityCost).toLocaleString("en-IN")}</span>
                                  <span className="text-[10px] text-rose-400/80">({formatKg((row as any).mortalityKg || 0)} Kg)</span>
                                </div>
                              ) : (
                                <span className="text-slate-600">₹0</span>
                              )}
                            </td>

                            <td className="py-3 px-3.5 text-right whitespace-nowrap">
                              <div className="flex flex-col items-end">
                                <span
                                  className={`font-black text-sm ${
                                    row.finalNetProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                                  }`}
                                >
                                  {row.finalNetProfit >= 0 ? "₹" : "-₹"}
                                  {Math.abs(row.finalNetProfit).toLocaleString("en-IN")}
                                </span>
                                {row.supplierRebate > 0 && (
                                  <span className="text-[9px] text-emerald-400/90 font-mono">
                                    +₹{row.supplierRebate.toLocaleString("en-IN")} rebate included
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  Number(row.marginPercent) >= 20
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : Number(row.marginPercent) > 0
                                    ? "bg-amber-500/20 text-amber-300"
                                    : "bg-rose-500/20 text-rose-300"
                                }`}
                              >
                                {row.marginPercent}%
                              </span>
                            </td>

                            <td className="py-3 px-3.5 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedMonth(row.monthKey);
                                  setPeriod("month");
                                  setShowDailyHistogram(true);
                                  setMonthWiseModalOpen(false);
                                }}
                                className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95 flex items-center gap-1 mx-auto ${
                                  isCurrentActive
                                    ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                                    : "bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-300 border border-[#333333] hover:border-emerald-500"
                                }`}
                                title="Open Month & Daily Sales Histogram"
                              >
                                <span className="material-symbols-outlined text-xs">bar_chart</span>
                                <span>{isCurrentActive ? "Active" : "View Month"}</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between px-5 sm:px-6 py-3.5 border-t border-[#222222] bg-black/80 flex-shrink-0">
              <div className="text-[11px] font-mono text-slate-400">
                Data accounts on accrual basis. Salaries are matched to the month they were allocated for.
              </div>
              <button
                type="button"
                onClick={() => setMonthWiseModalOpen(false)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-all cursor-pointer font-mono active:scale-95"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          LOG STOCK MODAL — Add New Biomass Procurement Entry
          ══════════════════════════════════════════════════════════ */}
      {stockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-sm overflow-y-auto overscroll-contain">
          <div className="w-full max-w-md bg-[#0a1628] border border-blue-500/30 rounded-3xl shadow-2xl shadow-blue-950/40 my-auto max-h-[90dvh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#222222]/80 flex-shrink-0 bg-[#0a1628]">
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="material-symbols-outlined text-blue-400 text-base">inventory_2</span>
                  <span className="text-[10px] font-black uppercase tracking-widest text-blue-400 font-mono">
                    Biomass Procurement
                  </span>
                </div>
                <h3
                  className="text-base font-black text-white"
                  style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                >
                  Log Stock Intake
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setStockModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">close</span>
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleAddStockEntry} className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto overscroll-contain flex-1 min-h-0">
              {/* Date & Time */}
              <div className="grid grid-cols-2 gap-3">
                {/* Date Card */}
                <div className="relative group bg-[#0a0a0a] border border-[#333333]/80 hover:border-blue-500/50 rounded-2xl p-2.5 sm:p-3 transition-all cursor-pointer shadow-inner flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[13px] text-blue-400">calendar_today</span>
                      Date
                    </span>
                    {stockFormDate === getTodayDate() ? (
                      <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-blue-950/80 text-blue-400 border border-blue-500/30">
                        Today ✓
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setStockFormDate(getTodayDate());
                        }}
                        className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-[#333333] transition-all cursor-pointer"
                        title="Reset to today"
                      >
                        Today
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm sm:text-base font-bold text-white tracking-wide">
                      {formatIstDateDisplay(stockFormDate) || stockFormDate}
                    </span>
                    <span className="material-symbols-outlined text-base text-slate-500 group-hover:text-blue-400 transition-colors">
                      event
                    </span>
                  </div>
                  <input
                    type="date"
                    value={stockFormDate}
                    onChange={(e) => setStockFormDate(e.target.value)}
                    required
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </div>
                <div>
                  <TimePickerInput
                    label="Time"
                    value={stockFormTime}
                    onChange={setStockFormTime}
                    accentColor="blue"
                  />
                  <div className="flex items-center gap-1.5 mt-1">
                    <button
                      type="button"
                      onClick={() => setStockFormTime("10:00 am")}
                      className="text-[9.5px] px-1.5 py-0.5 rounded bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/20 font-mono transition-colors cursor-pointer"
                      title="Set to standard morning batch arrival (10:00 AM)"
                    >
                      🌅 Morning (10 AM)
                    </button>
                    <button
                      type="button"
                      onClick={() => setStockFormTime(getIstCurrentTime())}
                      className="text-[9.5px] px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700 font-mono transition-colors cursor-pointer"
                      title="Set to current clock time"
                    >
                      ⏱ Now
                    </button>
                  </div>
                </div>
              </div>

              {/* Supplier */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                  Supplier Name
                </label>
                <input
                  type="text"
                  value={stockFormSupplier}
                  onChange={(e) => setStockFormSupplier(e.target.value)}
                  className="w-full px-3 py-2.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-blue-400"
                  placeholder="Khyber Aquaculture"
                  required
                />
              </div>

              {/* Product Type — always Live Fish */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                  Stock Type
                </label>
                <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/30">
                  <span className="material-symbols-outlined text-blue-400 text-base">water</span>
                  <span className="text-sm font-bold text-blue-200">Live Fish</span>
                  <span className="ml-auto text-[10px] font-mono text-slate-400">Procured from supplier</span>
                </div>
              </div>

              {/* Present Aquarium Stock at Intake Section */}
              <div className="p-3.5 rounded-2xl bg-gradient-to-br from-cyan-950/40 via-slate-900 to-slate-900 border border-cyan-500/30 space-y-2.5 shadow-lg">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300 font-mono flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm text-cyan-400">water</span>
                    Stock Present in Aquarium at Intake
                  </span>
                  <span className="text-[9.5px] font-mono px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-500/30 flex items-center gap-1">
                    {stockAtTimeInfo?.loading ? (
                      <span className="animate-spin text-[10px]">⟳</span>
                    ) : (
                      <span>⚡ Dynamic Live Flow</span>
                    )}
                  </span>
                </div>

                {/* Delayed Logging Information Alert */}
                {stockAtTimeInfo && stockAtTimeInfo.salesAfterCount > 0 && !stockAtTimeInfo.loading && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 font-mono space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-amber-300">
                      <span className="material-symbols-outlined text-sm">schedule</span>
                      Delayed Batch Entry Auto-Reconciliation:
                    </div>
                    <p className="text-[10.5px] leading-relaxed text-amber-200/90 font-sans">
                      <strong>{stockAtTimeInfo.salesAfterCount} customer orders ({formatKg(stockAtTimeInfo.salesAfterKg)} Kg)</strong> were logged after {stockFormTime}. They will automatically draw from both the previous baseline and this batch pool—zero artificial surplus or double deductions!
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                        Present in Aquarium (Kg)
                      </label>
                      {stockAtTimeInfo && !stockAtTimeInfo.loading && (
                        <button
                          type="button"
                          onClick={() => setStockFormPresentStock(String(stockAtTimeInfo.stockAtTimeKg))}
                          className="text-[9.5px] text-cyan-400 hover:text-cyan-300 underline font-mono cursor-pointer"
                          title="Reset to dynamic stock calculated at selected intake time"
                        >
                          Auto: {formatKg(stockAtTimeInfo.stockAtTimeKg)} Kg
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      value={stockFormPresentStock}
                      onChange={(e) => setStockFormPresentStock(e.target.value)}
                      placeholder={stockAtTimeInfo ? String(stockAtTimeInfo.stockAtTimeKg) : "0"}
                      className="w-full px-3 py-2 bg-black border border-cyan-500/40 rounded-xl text-xs text-cyan-200 font-mono font-bold focus:outline-none focus:border-cyan-300"
                      required
                    />
                  </div>

                  <div className="flex flex-col justify-between p-2.5 rounded-xl bg-black/70 border border-[#222222] text-[11px] font-mono space-y-1">
                    <div className="flex items-center justify-between text-slate-400">
                      <span>+ New Intake:</span>
                      <span className="text-white font-bold">
                        {stockFormWeight && parseFloat(stockFormWeight) > 0 ? `${formatKg(parseFloat(stockFormWeight))} Kg` : "0.000 Kg"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-200 pt-1 border-t border-[#222222] font-bold">
                      <span className="text-emerald-400">= Total After:</span>
                      <span className="text-emerald-300 text-xs">
                        {formatKg(
                          (parseFloat(stockFormPresentStock) || 0) +
                          (parseFloat(stockFormWeight) || 0)
                        )} Kg
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Weight & Cost */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                    Weight (Kg)
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    value={stockFormWeight}
                    onChange={(e) => setStockFormWeight(e.target.value)}
                    className="w-full px-3 py-2.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-blue-400 font-mono"
                    placeholder="e.g. 50.000"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                    Cost / Kg (₹)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    value={stockFormCost}
                    onChange={(e) => setStockFormCost(e.target.value)}
                    className="w-full px-3 py-2.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-blue-400 font-mono"
                    placeholder="435"
                    required
                  />
                </div>
              </div>

              {/* Live Total Cost Preview */}
              {stockFormWeight && stockFormCost && parseFloat(stockFormWeight) > 0 && parseFloat(stockFormCost) > 0 && (
                <div className="flex items-center justify-between p-3 rounded-xl bg-violet-500/10 border border-violet-500/25">
                  <span className="text-xs font-mono text-slate-400">Total Procurement Cost</span>
                  <span className="text-sm font-black text-violet-300 font-mono">
                    ₹{Math.round(parseFloat(stockFormWeight) * parseFloat(stockFormCost)).toLocaleString("en-IN")}
                  </span>
                </div>
              )}

              {/* Notes */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                  Batch Notes (optional)
                </label>
                <textarea
                  value={stockFormNotes}
                  onChange={(e) => setStockFormNotes(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-blue-400 resize-none"
                  placeholder="e.g. Fresh batch, morning delivery..."
                />
              </div>
              </div>

              {/* Sticky Pinned Footer (Never overlaps Batch Notes) */}
              <div className="shrink-0 flex gap-2 px-4 sm:px-5 py-3 border-t border-blue-500/20 bg-[#0a1628]">
                <button
                  type="button"
                  onClick={() => setStockModalOpen(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingStock}
                  className={`flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2 ${
                    savingStock ? "opacity-70 cursor-not-allowed pointer-events-none" : "cursor-pointer active:scale-95"
                  }`}
                >
                  {savingStock ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white border-t-transparent animate-spin rounded-full inline-block shrink-0" />
                      <span className="animate-pulse">Logging Stock…</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-sm">add</span>
                      <span>Log Stock</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* ══════════════════════════════════════════════════════════
          LOG MORTALITY & SCRAP MODAL
          ══════════════════════════════════════════════════════════ */}
      {mortalityModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-sm overflow-y-auto overscroll-contain">
          <div className="w-full max-w-md bg-[#120b12] border border-rose-500/40 rounded-3xl shadow-2xl shadow-rose-950/40 my-auto max-h-[90dvh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-rose-500/20 flex-shrink-0 bg-[#120b12]">
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="material-symbols-outlined text-rose-400 text-base">emergency</span>
                  <span className="text-[10px] font-black uppercase tracking-widest text-rose-400 font-mono">
                    Aquarium Loss Log
                  </span>
                </div>
                <h3
                  className="text-base font-black text-white"
                  style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                >
                  Record Fish Mortality / Scrap
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMortalityModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">close</span>
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleAddMortalityEntry} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto overscroll-contain flex-1">
              {/* Date & Time */}
              <div className="grid grid-cols-2 gap-3">
                {/* Date Card */}
                <div className="relative group bg-[#0a0a0a] border border-[#333333]/80 hover:border-rose-500/50 rounded-2xl p-2.5 sm:p-3 transition-all cursor-pointer shadow-inner flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[13px] text-rose-400">calendar_today</span>
                      Date
                    </span>
                    {mortalityFormDate === getTodayDate() ? (
                      <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-rose-950/80 text-rose-400 border border-rose-500/30">
                        Today ✓
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMortalityFormDate(getTodayDate());
                        }}
                        className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-[#333333] transition-all cursor-pointer"
                        title="Reset to today"
                      >
                        Today
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm sm:text-base font-bold text-white tracking-wide">
                      {formatIstDateDisplay(mortalityFormDate) || mortalityFormDate}
                    </span>
                    <span className="material-symbols-outlined text-base text-slate-500 group-hover:text-rose-400 transition-colors">
                      event
                    </span>
                  </div>
                  <input
                    type="date"
                    value={mortalityFormDate}
                    onChange={(e) => setMortalityFormDate(e.target.value)}
                    required
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </div>
                <TimePickerInput
                  label="Time"
                  value={mortalityFormTime}
                  onChange={setMortalityFormTime}
                  accentColor="rose"
                />
              </div>

              {/* Weight & Fish Count */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                    Weight (Kg) *
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    value={mortalityFormWeight}
                    onChange={(e) => setMortalityFormWeight(e.target.value)}
                    className="w-full px-3 py-2.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-rose-400 font-mono font-bold"
                    placeholder="e.g. 1.250"
                    required
                    autoFocus
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                    Fish Count *
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={mortalityFormCount}
                    onChange={(e) => setMortalityFormCount(e.target.value)}
                    className="w-full px-3 py-2.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-rose-400 font-mono"
                    placeholder="e.g. 2"
                    required
                  />
                </div>
              </div>

              {/* Reason Dropdown */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                  Suspected Reason / Cause
                </label>
                <select
                  value={mortalityFormReason}
                  onChange={(e) => setMortalityFormReason(e.target.value)}
                  className="w-full px-3 py-2.5 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-rose-400 font-mono"
                >
                  <option value="Transport Stress">Transport Stress (Delivery shock)</option>
                  <option value="Water Temp Shock">Water Temp Shock (Chiller issue)</option>
                  <option value="Aeration / DO Drop">Aeration / Low Dissolved Oxygen</option>
                  <option value="Handling / Net Injury">Handling / Net or Scale Damage</option>
                  <option value="Natural Mortality">Natural Mortality / Weak fish</option>
                  <option value="Other">Other Wastage</option>
                </select>
              </div>

              {/* Financial Loss Preview */}
              {mortalityFormWeight && parseFloat(mortalityFormWeight) > 0 && (
                <div className="flex items-center justify-between p-3 rounded-xl bg-rose-500/10 border border-rose-500/30">
                  <span className="text-xs font-mono text-slate-400">Scrap Cost Loss (@ ₹{procurementAvgCost}/Kg)</span>
                  <span className="text-sm font-black text-rose-300 font-mono">
                    ₹{Math.round(parseFloat(mortalityFormWeight) * procurementAvgCost).toLocaleString("en-IN")}
                  </span>
                </div>
              )}

              {/* Logged By & Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                    Reported By
                  </label>
                  <input
                    type="text"
                    value={mortalityFormLoggedBy}
                    onChange={(e) => setMortalityFormLoggedBy(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-rose-400"
                    placeholder="e.g. Tariq or Mohd. Amin"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                    Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={mortalityFormNotes}
                    onChange={(e) => setMortalityFormNotes(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-rose-400"
                    placeholder="e.g. Found in morning opening..."
                  />
                </div>
              </div>

              {/* Submit (Sticky pinned for iPhone 14 / mobile touch) */}
              <div className="flex gap-2 pt-2.5 pb-1 border-t border-rose-500/20 bg-[#120b12] flex-shrink-0 sticky bottom-0">
                <button
                  type="button"
                  onClick={() => setMortalityModalOpen(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMortality}
                  className={`flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-red-500 hover:from-rose-500 hover:to-red-400 text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-500/20 flex items-center justify-center gap-2 ${
                    savingMortality ? "opacity-70 cursor-not-allowed pointer-events-none" : "cursor-pointer active:scale-95"
                  }`}
                >
                  {savingMortality ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white border-t-transparent animate-spin rounded-full inline-block shrink-0" />
                      <span className="animate-pulse">Recording Mortality…</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-sm">emergency</span>
                      <span>Record Mortality</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          EOD TELEGRAM REPORT PREVIEW & DISPATCH MODAL
          ══════════════════════════════════════════════════════════ */}
      {eodModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-sm overflow-y-auto overscroll-contain">
          <div className="w-full max-w-lg bg-[#0b1420] border border-sky-500/40 rounded-3xl shadow-2xl shadow-sky-950/50 overflow-hidden flex flex-col my-auto max-h-[90dvh] overscroll-contain">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-sky-500/20 bg-sky-950/20 flex-shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-sky-500/20 border border-sky-500/30 flex items-center justify-center">
                  <span className="material-symbols-outlined text-sky-400 text-base">send</span>
                </div>
                <div>
                  <h3
                    className="text-base font-black text-white"
                    style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                  >
                    End-of-Day Telegram Report
                  </h3>
                  <p className="text-[11px] text-sky-300 font-mono">
                    Live daily briefing for Urban Trout Management Group
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEodModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">close</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {eodSuccessNotice && (
                <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-xs font-bold font-mono flex items-center gap-2 animate-in fade-in">
                  <span className="material-symbols-outlined text-sm text-emerald-400">check_circle</span>
                  <span>{eodSuccessNotice}</span>
                </div>
              )}

              {/* Telegram Preview Box */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider font-bold">
                    Message Preview (Formatted HTML)
                  </span>
                  <span className="text-[10px] font-mono text-sky-400">Telegram Bot Channel</span>
                </div>
                <div
                  className="p-4 rounded-2xl bg-black/90 border border-[#222222] text-xs text-slate-200 font-mono whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto shadow-inner"
                  dangerouslySetInnerHTML={{
                    __html: eodPreviewHtml || "Generating report...",
                  }}
                />
              </div>

              {/* Optional Custom Closing Note */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                  Optional Counter Closing Note
                </label>
                <input
                  type="text"
                  value={eodCustomNote}
                  onChange={(e) => setEodCustomNote(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0a0a0a] border border-[#333333] rounded-xl text-xs text-white focus:outline-none focus:border-sky-400"
                  placeholder="e.g. Counter closed 8:30 PM. Cash drawer tallied with safe."
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-4 border-t border-[#222222]/80 bg-black flex items-center justify-between gap-3 flex-shrink-0">
              <button
                type="button"
                onClick={() => setEodModalOpen(false)}
                className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingEodReport}
                onClick={handleSendEodReport}
                className="py-2.5 px-5 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white text-xs font-black uppercase tracking-wider transition-all disabled:opacity-60 cursor-pointer flex items-center gap-2 shadow-lg shadow-sky-500/25 active:scale-95"
              >
                {sendingEodReport ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent animate-spin rounded-full" />
                ) : (
                  <span className="material-symbols-outlined text-sm">send</span>
                )}
                <span>{sendingEodReport ? "Sending to Telegram…" : "Send to Telegram Now"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          LOG / EDIT VENDING CENTER EXPENSE MODAL
          ══════════════════════════════════════════════════════════ */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-sm overflow-y-auto overscroll-contain">
          <div className="w-full max-w-md bg-[#0e1626] border border-rose-500/40 rounded-3xl shadow-2xl shadow-rose-950/40 overflow-hidden flex flex-col my-auto max-h-[90dvh] overscroll-contain">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-rose-500/20 bg-black/70">
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="material-symbols-outlined text-rose-400 text-base">receipt_long</span>
                  <span className="text-[10px] font-black uppercase tracking-widest text-rose-400 font-mono">
                    Center Overheads
                  </span>
                </div>
                <h3
                  className="text-base font-black text-white"
                  style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                >
                  {editingExpense ? "Edit Vending Expense" : "Log Vending Expense"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">close</span>
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveExpense} className="p-5 space-y-4 overflow-y-auto flex-1 font-sans">
              {/* Row 1: Date & Time */}
              <div className="grid grid-cols-2 gap-3">
                {/* Date Card */}
                <div className="relative group bg-[#0a0a0a] border border-[#333333]/80 hover:border-rose-500/50 rounded-2xl p-2.5 sm:p-3 transition-all cursor-pointer shadow-inner flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[13px] text-rose-400">calendar_today</span>
                      Date
                    </span>
                    <div className="flex items-center gap-1">
                      {expenseFormDate === getTodayDate() ? (
                        <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-950/80 text-rose-400 border border-rose-500/30">
                          Today ✓
                        </span>
                      ) : (
                        isAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpenseFormDate(getTodayDate());
                            }}
                            className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-[#333333] transition-all cursor-pointer"
                          >
                            Today
                          </button>
                        )
                      )}
                      {selectedMonth && selectedMonth !== getIstTodayDate().slice(0, 7) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            try {
                              const [y, m] = selectedMonth.split("-").map(Number);
                              const lastDay = new Date(y, m, 0).getDate();
                              setExpenseFormDate(`${selectedMonth}-${String(lastDay).padStart(2, "0")}`);
                            } catch (_) {}
                          }}
                          className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30 transition-all cursor-pointer"
                          title="Set to Active Filter Month"
                        >
                          {formatMonthDisplay(selectedMonth).slice(0, 3)}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm sm:text-base font-bold text-white tracking-wide">
                      {formatIstDateDisplay(expenseFormDate) || expenseFormDate}
                    </span>
                    <span className="material-symbols-outlined text-base text-slate-500 group-hover:text-rose-400 transition-colors">
                      {isAdmin ? "event" : "lock"}
                    </span>
                  </div>
                  <input
                    type="date"
                    value={expenseFormDate}
                    onChange={(e) => {
                      if (!isAdmin && e.target.value !== getTodayDate()) {
                        alert("Sales staff can only log or edit expenses for today.");
                        return;
                      }
                      setExpenseFormDate(e.target.value);
                    }}
                    disabled={!isAdmin}
                    required
                    className={`absolute inset-0 opacity-0 w-full h-full ${isAdmin ? "cursor-pointer" : "cursor-not-allowed"}`}
                  />
                </div>

                {/* Time Picker */}
                <TimePickerInput
                  label="Time"
                  value={expenseFormTime}
                  onChange={setExpenseFormTime}
                  accentColor="rose"
                />
              </div>

              {/* Category Picker */}
              <div className="space-y-1.5">
                <label className="text-[10px] uppercase font-bold text-slate-400 font-mono flex items-center justify-between">
                  <span>Category <span className="text-rose-400">*</span></span>
                  <span className="text-slate-500 text-[9.5px]">Select overhead type</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setExpenseFormCategory(cat)}
                      className={`px-2 py-1.5 rounded-xl text-[10px] font-mono font-bold text-center border transition-all cursor-pointer truncate ${
                        expenseFormCategory === cat
                          ? "bg-rose-500/25 border-rose-400 text-rose-200 shadow-sm"
                          : "bg-[#0a0a0a] border-[#222222] text-slate-400 hover:text-slate-200 hover:border-[#333333]"
                      }`}
                      title={cat}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Expense Title */}
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                  Expense Title / Item Description <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={expenseFormTitle}
                  onChange={(e) => setExpenseFormTitle(e.target.value)}
                  placeholder="e.g. 50 Polybag Rolls 1kg &amp; 2kg, Ice Blocks 25kg, Floor Cleaner"
                  className="w-full bg-black border border-[#333333]/80 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-rose-400 font-sans"
                />
              </div>

              {/* Amount & Payment Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Amount */}
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                    Amount (₹) <span className="text-rose-400">*</span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 text-rose-400 font-bold font-mono text-sm">₹</span>
                    <input
                      type="number"
                      step="any"
                      min="1"
                      required
                      value={expenseFormAmount}
                      onFocus={(e) => e.target.select()}
                      onWheel={(e) => e.currentTarget.blur()}
                      onChange={(e) => setExpenseFormAmount(e.target.value)}
                      placeholder="e.g. 250"
                      className="w-full bg-black border-2 border-rose-500/40 rounded-xl pl-7 pr-3 py-2 text-base font-black text-white font-mono focus:outline-none focus:border-rose-400"
                    />
                  </div>
                  {/* Quick Amount presets */}
                  <div className="flex items-center gap-1 mt-1 flex-wrap">
                    {[50, 100, 150, 200, 300, 500].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setExpenseFormAmount(amt.toString())}
                        className="px-1.5 py-0.5 rounded bg-[#0a0a0a] border border-[#222222] text-slate-400 hover:text-white hover:border-[#333333] text-[9.5px] font-mono cursor-pointer"
                      >
                        ₹{amt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Payment Mode */}
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                    Paid Via <span className="text-rose-400">*</span>
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    {["Cash", "Online / UPI", "Admin Fund"].map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setExpenseFormPaymentMode(mode)}
                        className={`py-2 px-2 rounded-xl text-[10.5px] font-mono font-bold border transition-all cursor-pointer text-center ${
                          expenseFormPaymentMode === mode
                            ? "bg-rose-500/25 border-rose-400 text-rose-200 shadow-sm"
                            : "bg-[#0a0a0a] border-[#222222] text-slate-400 hover:text-slate-200 hover:border-[#333333]"
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Optional Notes */}
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-slate-400 font-mono">
                  Notes / Vendor Details (Optional)
                </label>
                <input
                  type="text"
                  value={expenseFormNotes}
                  onChange={(e) => setExpenseFormNotes(e.target.value)}
                  placeholder="e.g. Purchased from local market, bill attached"
                  className="w-full bg-black border border-[#333333]/80 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-rose-400 font-sans"
                />
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#222222]/80">
                <button
                  type="button"
                  onClick={() => setExpenseModalOpen(false)}
                  className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingExpense}
                  className={`flex-1 py-2.5 px-5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-600/25 flex items-center justify-center gap-2 ${
                    savingExpense ? "opacity-70 cursor-not-allowed pointer-events-none" : "cursor-pointer active:scale-95"
                  }`}
                >
                  {savingExpense ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white border-t-transparent animate-spin rounded-full inline-block shrink-0" />
                      <span className="animate-pulse">Saving Expense…</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-sm">
                        {editingExpense ? "save" : "check"}
                      </span>
                      <span>{editingExpense ? "Update Expense" : "Save Expense"}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          BALANCE REMINDER & CASHFREE LINK MODAL
          ══════════════════════════════════════════════════════════ */}
      <BalanceReminderModal
        isOpen={balanceModalOpen}
        onClose={() => {
          setBalanceModalOpen(false);
          setSelectedBalanceRecord(null);
        }}
        record={selectedBalanceRecord}
        onBalanceUpdated={handleBalanceUpdated}
        initialTab={balanceModalTab}
      />

      {/* ══════════════════════════════════════════════════════════
          STAFF AUDIT TRAIL & LOG MODAL (MOHD AMIN / SALES STAFF)
          ══════════════════════════════════════════════════════════ */}
      <StaffAuditModal
        isOpen={staffAuditModalOpen}
        onClose={() => setStaffAuditModalOpen(false)}
        adminFetch={adminFetch}
      />

      {/* ══════════════════════════════════════════════════════════
          ROW-LEVEL SALES ENTRY PROVENANCE & HISTORY MODAL
          ══════════════════════════════════════════════════════════ */}
      <EntryHistoryModal
        entry={selectedHistoryEntry}
        onClose={() => setSelectedHistoryEntry(null)}
      />
    </>
  );
}