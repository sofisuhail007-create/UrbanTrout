import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdminAuth, requireSuperAdminAuth } from "@/lib/adminAuth";
import { recordAuditLog, resolveActorFromRequest } from "@/lib/auditLog";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export interface CustomColumnDef {
  id: string;
  name: string;
  type: "text" | "number" | "select";
  options?: string[];
  visible: boolean;
}

export interface VendingSalesEntry {
  id: string;
  entry_date: string; // YYYY-MM-DD
  entry_time: string; // e.g. "11:30 AM"
  weight_kg: number;
  product_type: string; // "Gutted" | "Non Gutted" | string
  rate_per_kg: number;
  expected_amount?: number;
  amount_paid: number;
  discount_amount?: number;
  payment_mode: string; // "Cash" | "Online Payment" | string
  custom_fields?: Record<string, any>;
  logged_by?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
  self_cleaned?: boolean;
}

export function normalizeStaffName(name?: string | null): string {
  if (!name) return "Mohd Amin";
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower === "worksuhail007" ||
    lower === "work.suhail007" ||
    lower === "work.suhail007@gmail.com" ||
    lower === "worksuhail007@gmail.com" ||
    lower === "amin"
  ) {
    return "Mohd Amin";
  }
  if (
    lower === "sofisuhail007" ||
    lower === "sofisuhail007@gmail.com" ||
    lower === "suhail (primary owner)" ||
    lower === "suhail"
  ) {
    return "Suhail";
  }
  return trimmed;
}

// Fallback helper to store/retrieve from app_settings if table not created yet
let fallbackCache: { data: VendingSalesEntry[]; timestamp: number } | null = null;
const CACHE_TTL_MS = 60 * 1000; // 60s in-memory cache to eliminate heavy 270KB DB round-trips

async function getFallbackEntries(): Promise<VendingSalesEntry[]> {
  const now = Date.now();
  if (fallbackCache && (now - fallbackCache.timestamp) < CACHE_TTL_MS) {
    return fallbackCache.data;
  }
  try {
    const { data } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "vending_log_data")
      .single();
    if (data?.value) {
      const parsed = JSON.parse(data.value);
      fallbackCache = { data: parsed, timestamp: now };
      return parsed;
    }
  } catch (_) {}
  return fallbackCache ? fallbackCache.data : [];
}

async function saveFallbackEntries(entries: VendingSalesEntry[]) {
  try {
    fallbackCache = { data: entries, timestamp: Date.now() };
    await supabase.from("app_settings").upsert(
      {
        key: "vending_log_data",
        value: JSON.stringify(entries.slice(0, 1000)), // retain up to 1000 recent entries
        description: "Fallback JSON storage for vending center sales logs",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
  } catch (err) {
    console.warn("Could not save to fallback app_settings:", err);
  }
}

async function getCustomColumns(): Promise<CustomColumnDef[]> {
  try {
    const { data } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "vending_custom_columns")
      .single();
    if (data?.value) {
      return JSON.parse(data.value);
    }
  } catch (_) {}
  return [];
}

async function saveCustomColumns(cols: CustomColumnDef[]) {
  try {
    await supabase.from("app_settings").upsert(
      {
        key: "vending_custom_columns",
        value: JSON.stringify(cols),
        description: "Schema configuration for dynamic custom columns in Vending Center Logger",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
  } catch (err) {
    console.warn("Could not save custom columns:", err);
  }
}

// Helper to get current Indian Standard Time (Asia/Kolkata) date string "YYYY-MM-DD"
export function getIstTodayDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function getIstTimeString(): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date());
}

export function parseTimeToMinutes(timeStr?: string | null): number {
  if (!timeStr) return 0;
  const str = timeStr.trim().toLowerCase();
  const match = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return 0;

  let hours = parseInt(match[1], 10);
  const minutes = Math.min(59, Math.max(0, parseInt(match[2], 10)));
  const meridiem = match[4]?.toLowerCase();

  if (meridiem === "pm" && hours < 12) {
    hours += 12;
  } else if (meridiem === "am" && hours === 12) {
    hours = 0;
  }
  return hours * 60 + minutes;
}

// Compute Day, Week, Month KPI summaries
function computeKpis(entries: VendingSalesEntry[]) {
  const todayStr = getIstTodayDate();
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const istNow = new Date(ty, tm - 1, td);

  // Current Week (Monday to Sunday)
  const currentDay = istNow.getDay(); // 0 is Sun
  const diffToMonday = (currentDay === 0 ? -6 : 1) - currentDay;
  const monday = new Date(istNow);
  monday.setDate(istNow.getDate() + diffToMonday);
  monday.setHours(0, 0, 0, 0);

  // Current Month (1st to now)
  const firstOfMonth = new Date(ty, tm - 1, 1);

  const kpis = {
    today: {
      kg: 0,
      revenue: 0,
      expectedRevenue: 0,
      totalLoss: 0,
      count: 0,
      guttedKg: 0,
      nonGuttedKg: 0,
      onlineRevenue: 0,
      onlineCount: 0,
      cashRevenue: 0,
      cashCount: 0,
    },
    week: {
      kg: 0,
      revenue: 0,
      expectedRevenue: 0,
      totalLoss: 0,
      count: 0,
      guttedKg: 0,
      nonGuttedKg: 0,
      onlineRevenue: 0,
      onlineCount: 0,
      cashRevenue: 0,
      cashCount: 0,
    },
    month: {
      kg: 0,
      revenue: 0,
      expectedRevenue: 0,
      totalLoss: 0,
      count: 0,
      guttedKg: 0,
      nonGuttedKg: 0,
      onlineRevenue: 0,
      onlineCount: 0,
      cashRevenue: 0,
      cashCount: 0,
    },
    allTime: {
      kg: 0,
      revenue: 0,
      expectedRevenue: 0,
      totalLoss: 0,
      count: 0,
      onlineRevenue: 0,
      onlineCount: 0,
      cashRevenue: 0,
      cashCount: 0,
    },
    byPaymentMode: {} as Record<string, { kg: number; revenue: number; count: number }>,
  };

  entries.forEach((e) => {
    const weight = Number(e.weight_kg) || 0;
    const amount = Number(e.amount_paid) || 0;
    const rate = Number(e.rate_per_kg) || 0;
    const expected = e.expected_amount !== undefined ? Number(e.expected_amount) : Math.round(weight * rate);
    const loss = Math.max(0, expected - amount);
    const modeStr = (e.payment_mode || "").toLowerCase().trim();
    const isSplit = modeStr.includes("split") || Boolean(e.custom_fields?.is_split);
    let cashAmt = 0;
    let onlineAmt = 0;
    let hasCash = false;
    let hasOnline = false;

    if (isSplit && amount > 0) {
      let cPart = Number(e.custom_fields?.cash_portion);
      if (isNaN(cPart) || cPart <= 0) {
        const cashMatch = (e.notes || "").match(/cash[:\s]+[₹Rs.]*(\d+)/i);
        cPart = cashMatch ? Number(cashMatch[1]) : Math.round(amount / 2);
      }
      cashAmt = Math.min(amount, Math.max(0, cPart));
      onlineAmt = Math.max(0, amount - cashAmt);
      hasCash = cashAmt > 0;
      hasOnline = onlineAmt > 0;
    } else if (modeStr.includes("cash")) {
      cashAmt = amount;
      onlineAmt = 0;
      hasCash = true;
      hasOnline = false;
    } else {
      cashAmt = 0;
      onlineAmt = amount;
      hasCash = false;
      hasOnline = true;
    }

    const eDate = new Date(e.entry_date);
    const isGutted = (e.product_type || "").toLowerCase().includes("gutted") && !(e.product_type || "").toLowerCase().includes("non");

    // All-time
    kpis.allTime.kg = Math.round((kpis.allTime.kg + weight) * 1000) / 1000;
    kpis.allTime.revenue += amount;
    kpis.allTime.expectedRevenue += expected;
    kpis.allTime.totalLoss += loss;
    kpis.allTime.count += 1;
    kpis.allTime.cashRevenue += cashAmt;
    kpis.allTime.onlineRevenue += onlineAmt;
    if (hasCash) kpis.allTime.cashCount += 1;
    if (hasOnline) kpis.allTime.onlineCount += 1;

    // Today
    if (e.entry_date === todayStr) {
      kpis.today.kg = Math.round((kpis.today.kg + weight) * 1000) / 1000;
      kpis.today.revenue += amount;
      kpis.today.expectedRevenue += expected;
      kpis.today.totalLoss += loss;
      kpis.today.count += 1;
      if (isGutted) kpis.today.guttedKg = Math.round((kpis.today.guttedKg + weight) * 1000) / 1000;
      else kpis.today.nonGuttedKg = Math.round((kpis.today.nonGuttedKg + weight) * 1000) / 1000;

      kpis.today.cashRevenue += cashAmt;
      kpis.today.onlineRevenue += onlineAmt;
      if (hasCash) kpis.today.cashCount += 1;
      if (hasOnline) kpis.today.onlineCount += 1;
    }

    // Week
    if (eDate >= monday) {
      kpis.week.kg = Math.round((kpis.week.kg + weight) * 1000) / 1000;
      kpis.week.revenue += amount;
      kpis.week.expectedRevenue += expected;
      kpis.week.totalLoss += loss;
      kpis.week.count += 1;
      if (isGutted) kpis.week.guttedKg = Math.round((kpis.week.guttedKg + weight) * 1000) / 1000;
      else kpis.week.nonGuttedKg = Math.round((kpis.week.nonGuttedKg + weight) * 1000) / 1000;

      kpis.week.cashRevenue += cashAmt;
      kpis.week.onlineRevenue += onlineAmt;
      if (hasCash) kpis.week.cashCount += 1;
      if (hasOnline) kpis.week.onlineCount += 1;
    }

    // Month
    if (eDate >= firstOfMonth) {
      kpis.month.kg = Math.round((kpis.month.kg + weight) * 1000) / 1000;
      kpis.month.revenue += amount;
      kpis.month.expectedRevenue += expected;
      kpis.month.totalLoss += loss;
      kpis.month.count += 1;
      if (isGutted) kpis.month.guttedKg = Math.round((kpis.month.guttedKg + weight) * 1000) / 1000;
      else kpis.month.nonGuttedKg = Math.round((kpis.month.nonGuttedKg + weight) * 1000) / 1000;

      kpis.month.cashRevenue += cashAmt;
      kpis.month.onlineRevenue += onlineAmt;
      if (hasCash) kpis.month.cashCount += 1;
      if (hasOnline) kpis.month.onlineCount += 1;
    }

    // Payment Mode
    const mode = e.payment_mode || "Other";
    if (!kpis.byPaymentMode[mode]) {
      kpis.byPaymentMode[mode] = { kg: 0, revenue: 0, count: 0 };
    }
    kpis.byPaymentMode[mode].kg = Math.round((kpis.byPaymentMode[mode].kg + weight) * 1000) / 1000;
    kpis.byPaymentMode[mode].revenue += amount;
    kpis.byPaymentMode[mode].count += 1;
  });

  return kpis;
}

// ─── GET: Fetch entries, KPIs, and custom column definitions ─────────────────
export async function GET(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");

    // Parallelize paginated primary table query, fallback entries, and custom columns
    const [tableRes, fallbackEntries, customColumns] = await Promise.all([
      (async () => {
        try {
          const allRows: VendingSalesEntry[] = [];
          const PAGE_SIZE = 1000;
          for (let from = 0; ; from += PAGE_SIZE) {
            let pageQuery = supabase
              .from("vending_sales_log")
              .select("*")
              .order("entry_date", { ascending: false })
              .order("created_at", { ascending: false })
              .order("id", { ascending: true })
              .range(from, from + PAGE_SIZE - 1);
            if (startDate) pageQuery = pageQuery.gte("entry_date", startDate);
            if (endDate) pageQuery = pageQuery.lte("entry_date", endDate);
            const { data, error } = await pageQuery;
            if (error) throw error;
            if (Array.isArray(data) && data.length > 0) {
              allRows.push(...(data as VendingSalesEntry[]));
            }
            if (!data || data.length < PAGE_SIZE) break;
          }
          return { data: allRows, error: null };
        } catch (err: any) {
          return { data: null, error: err };
        }
      })(),
      getFallbackEntries(),
      getCustomColumns(),
    ]);

    let isTableAvailable = true;
    let tableEntries: VendingSalesEntry[] = [];

    if (tableRes.error || !tableRes.data) {
      isTableAvailable = false;
      tableEntries = [];
    } else {
      tableEntries = tableRes.data;
    }

    // DUAL-LAYER MERGE: Combine both sources by ID so zero entries are ever lost or hidden!
    const map = new Map<string, VendingSalesEntry>();

    // 1. Seed with fallback entries
    for (const e of fallbackEntries) {
      if (!e?.id) continue;
      const exp =
        e.expected_amount !== undefined && e.expected_amount !== null && Number(e.expected_amount) > 0
          ? Number(e.expected_amount)
          : e.custom_fields?.expected_amount !== undefined && Number(e.custom_fields.expected_amount) > 0
          ? Number(e.custom_fields.expected_amount)
          : Math.round(Number(e.weight_kg) * Number(e.rate_per_kg));

      const isPending =
        e.custom_fields?.balance_status === "pending" &&
        Number(e.custom_fields?.balance_amount) > 0;

      const disc =
        e.discount_amount !== undefined && e.discount_amount !== null && Number(e.discount_amount) > 0
          ? Number(e.discount_amount)
          : e.custom_fields?.discount_amount !== undefined && Number(e.custom_fields.discount_amount) > 0
          ? Number(e.custom_fields.discount_amount)
          : isPending
          ? 0
          : Math.max(0, exp - Number(e.amount_paid));

      map.set(e.id, {
        ...e,
        expected_amount: exp,
        discount_amount: disc,
      });
    }

    // 2. Merge table entries (table data takes priority, resolving expected & discount amounts)
    for (const e of tableEntries) {
      if (!e?.id) continue;
      const existing = map.get(e.id);

      const exp =
        e.expected_amount !== undefined && e.expected_amount !== null && Number(e.expected_amount) > 0
          ? Number(e.expected_amount)
          : e.custom_fields?.expected_amount !== undefined && Number(e.custom_fields.expected_amount) > 0
          ? Number(e.custom_fields.expected_amount)
          : existing?.expected_amount !== undefined && Number(existing.expected_amount) > 0
          ? Number(existing.expected_amount)
          : Math.round(Number(e.weight_kg) * Number(e.rate_per_kg));

      const isPending =
        e.custom_fields?.balance_status === "pending" &&
        Number(e.custom_fields?.balance_amount) > 0;

      const disc =
        e.discount_amount !== undefined && e.discount_amount !== null && Number(e.discount_amount) > 0
          ? Number(e.discount_amount)
          : e.custom_fields?.discount_amount !== undefined && Number(e.custom_fields.discount_amount) > 0
          ? Number(e.custom_fields.discount_amount)
          : existing?.discount_amount !== undefined && Number(existing.discount_amount) > 0
          ? Number(existing.discount_amount)
          : isPending
          ? 0
          : Math.max(0, exp - Number(e.amount_paid));

      map.set(e.id, {
        ...existing,
        ...e,
        expected_amount: exp,
        discount_amount: disc,
      });
    }

    let entries = Array.from(map.values()).map((e) => ({
      ...e,
      logged_by: normalizeStaffName(e.logged_by),
    }));

    if (startDate) entries = entries.filter((e) => e.entry_date >= startDate);
    if (endDate) entries = entries.filter((e) => e.entry_date <= endDate);

    // Sort descending by date, then entry_time (minutes) descending, then created_at descending
    entries.sort((a, b) => {
      const d = (b.entry_date || "").localeCompare(a.entry_date || "");
      if (d !== 0) return d;
      const timeDiff = parseTimeToMinutes(b.entry_time) - parseTimeToMinutes(a.entry_time);
      if (timeDiff !== 0) return timeDiff;
      return (b.created_at || "").localeCompare(a.created_at || "");
    });

    const kpis = computeKpis(entries);
    const serverDate = getIstTodayDate();
    const serverTime = getIstTimeString();
    const serverDateFormatted = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date());

    return NextResponse.json(
      {
        success: true,
        serverDate,
        serverTime,
        serverDateFormatted,
        timeZone: "Asia/Kolkata",
        entries,
        kpis,
        customColumns,
        isTableAvailable,
      },
      {
        headers: {
          "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
        },
      }
    );
  } catch (err: any) {
    console.error("Vending Log GET Error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ─── POST: Add New Sales Log Entry ───────────────────────────────────────────
export async function POST(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const {
      entry_date,
      entry_time,
      weight_kg,
      product_type,
      rate_per_kg,
      amount_paid,
      payment_mode,
      custom_fields,
      logged_by,
      notes,
    } = body;

    if (
      weight_kg === undefined || weight_kg === null || weight_kg === "" || isNaN(parseFloat(weight_kg)) || parseFloat(weight_kg) <= 0 ||
      amount_paid === undefined || amount_paid === null || amount_paid === "" || isNaN(parseFloat(amount_paid)) || parseFloat(amount_paid) < 0
    ) {
      return NextResponse.json(
        { success: false, error: "Valid Weight and non-negative Amount Paid are required." },
        { status: 400 }
      );
    }

    const isSuperAdmin = (await requireSuperAdminAuth(request)) === null;
    const todayIst = getIstTodayDate();
    if (!isSuperAdmin && entry_date && String(entry_date).trim() !== todayIst) {
      return NextResponse.json(
        {
          success: false,
          error: "Access denied: Sales staff can only add entries for today. Contact Super Admin for past dates.",
        },
        { status: 403 }
      );
    }

    const parsedWeight = parseFloat(weight_kg);
    const parsedRate = parseFloat(rate_per_kg) || 580;
    const parsedPaid = parseFloat(amount_paid);
    const calculatedExpected = Math.round(parsedWeight * parsedRate);
    const expected =
      isSuperAdmin && body.expected_amount !== undefined && body.expected_amount !== null
        ? parseFloat(body.expected_amount)
        : calculatedExpected;
    const isCreditSale =
      (payment_mode || "").toLowerCase().includes("credit") ||
      (payment_mode || "").toLowerCase().includes("khata") ||
      (custom_fields?.balance_status === "pending" && Number(custom_fields?.balance_amount) > 0) ||
      (Number(custom_fields?.balance_amount) > 0);
    const discount = isCreditSale
      ? 0
      : isSuperAdmin && body.discount_amount !== undefined && body.discount_amount !== null
      ? parseFloat(body.discount_amount)
      : Math.max(0, expected - parsedPaid);
    const effectiveEntryDate = isSuperAdmin && entry_date ? String(entry_date).trim() : todayIst;
    const isDeliv = Boolean(custom_fields?.is_delivery || custom_fields?.order_channel === "delivery" || body.order_channel === "delivery");
    const riderCost = isDeliv ? (Number(custom_fields?.delivery_rider_payout) || Number(custom_fields?.delivery_cost_total) || 0) : 0;
    const isGuttedEntry = (product_type || "Gutted").toLowerCase().includes("gutted") && !(product_type || "").toLowerCase().includes("non");
    const isSelfEntry = Boolean(body.self_cleaned ?? custom_fields?.self_cleaned);
    const explicitLoggedBy = typeof logged_by === "string" && logged_by.trim() ? logged_by.trim() : "";
    const resolvedLoggedByPre = explicitLoggedBy
      ? normalizeStaffName(explicitLoggedBy)
      : "";
    const reqIncWorker = String(custom_fields?.incentive_worker || "").trim().toLowerCase();
    const isAbdulEntryServer =
      effectiveEntryDate >= "2027-01-01" ||
      (effectiveEntryDate === "2026-12-31" &&
        (reqIncWorker === "abdul_hamid" ||
          resolvedLoggedByPre.toLowerCase() === "abdul hamid" ||
          resolvedLoggedByPre.toLowerCase() === "hamid"));
    const guttingIncRate = isGuttedEntry && !isSelfEntry && isAbdulEntryServer ? 5 : 0;
    const guttingIncCost = parsedWeight * guttingIncRate;
    const netFishForRate = Math.max(0, parsedPaid - (isDeliv ? riderCost : 0) - guttingIncCost);
    const effectiveRate = parsedWeight > 0 ? (netFishForRate > 0 || guttingIncCost > 0 ? Math.round((netFishForRate / parsedWeight) * 10) / 10 : parsedRate) : parsedRate;

    const actor = await resolveActorFromRequest(request, logged_by);
    const resolvedLoggedBy = explicitLoggedBy
      ? normalizeStaffName(explicitLoggedBy)
      : actor.actor_email !== "unknown"
      ? (effectiveEntryDate >= "2027-01-01" && actor.actor_email.toLowerCase().includes("work.suhail007")
          ? "Abdul Hamid"
          : normalizeStaffName(actor.actor_name))
      : effectiveEntryDate >= "2027-01-01"
      ? "Abdul Hamid"
      : normalizeStaffName(logged_by);

    const now = new Date();
    const entry: VendingSalesEntry = {
      id: crypto.randomUUID(),
      entry_date: effectiveEntryDate,
      entry_time: entry_time || getIstTimeString(),
      weight_kg: parsedWeight,
      product_type: product_type || "Gutted",
      rate_per_kg: parsedRate,
      expected_amount: expected,
      amount_paid: parsedPaid,
      discount_amount: discount,
      payment_mode: payment_mode || "Cash",
      custom_fields: {
        ...(custom_fields || {}),
        expected_amount: expected,
        discount_amount: discount,
        effective_rate: effectiveRate,
        self_cleaned: Boolean(body.self_cleaned ?? custom_fields?.self_cleaned),
      },
      logged_by: resolvedLoggedBy,
      notes: notes || "",
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    };

    // Try Supabase table insert
    let savedInTable = false;
    try {
      const { data, error } = await supabase
        .from("vending_sales_log")
        .insert([entry])
        .select()
        .single();
      if (!error && data) {
        savedInTable = true;
      } else if (error) {
        // If columns expected_amount, discount_amount, or self_cleaned are not in the table schema cache,
        // retry by removing them from top-level insert (they are already stored in custom_fields JSONB)
        const sanitized = { ...entry };
        delete (sanitized as any).expected_amount;
        delete (sanitized as any).discount_amount;
        delete (sanitized as any).self_cleaned;
        const retryRes = await supabase.from("vending_sales_log").insert([sanitized]).select().single();
        if (!retryRes.error && retryRes.data) {
          savedInTable = true;
        }
      }
    } catch (_) {}

    // ALWAYS write to fallback storage as well (dual-layer redundancy)
    try {
      const fallbackList = await getFallbackEntries();
      const existingIdx = fallbackList.findIndex((f) => f.id === entry.id);
      if (existingIdx >= 0) {
        fallbackList[existingIdx] = entry;
      } else {
        fallbackList.unshift(entry);
      }
      await saveFallbackEntries(fallbackList);
    } catch (_) {}

    // Check if live stock has dipped below threshold and trigger Telegram alert
    try {
      const { checkAndTriggerLowStockAlert } = await import("@/lib/aquariumStock");
      checkAndTriggerLowStockAlert(`Counter Sale (${parsedWeight} Kg ${product_type || "Trout"})`).catch(console.error);
    } catch (_) {}

    // Audit Log: Record new sales entry creation
    try {
      const actor = await resolveActorFromRequest(request, logged_by);
      await recordAuditLog({
        action: "CREATE_ENTRY",
        entity_type: "vending_sale",
        entity_id: entry.id,
        actor_name: actor.actor_name,
        actor_email: actor.actor_email,
        actor_role: actor.actor_role,
        summary: `Added new sale: ${parsedWeight} Kg ${product_type || "Gutted"} Trout | Rate ₹${parsedRate}/Kg | Paid ₹${parsedPaid} (${payment_mode || "Cash"}) [Staff: ${entry.logged_by}]`,
        new_snapshot: entry,
      });
    } catch (_) {}

    return NextResponse.json({ success: true, entry });
  } catch (err: any) {
    console.error("Vending Log POST Error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ─── PUT: Update an existing Sales Log Entry ─────────────────────────────────
export async function PUT(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const id = body.id;
    const rawUpdates = body.updates;

    if (!id || !rawUpdates || typeof rawUpdates !== "object") {
      return NextResponse.json({ success: false, error: "Missing id or updates" }, { status: 400 });
    }

    const ALLOWED_SALE_FIELDS = new Set([
      "entry_date",
      "entry_time",
      "weight_kg",
      "product_type",
      "rate_per_kg",
      "amount_paid",
      "payment_mode",
      "notes",
      "self_cleaned",
      "custom_fields",
      "expected_amount",
      "discount_amount",
    ]);
    const updates: Record<string, any> = {};
    for (const k of Object.keys(rawUpdates)) {
      if (ALLOWED_SALE_FIELDS.has(k) && rawUpdates[k] !== undefined) {
        updates[k] = rawUpdates[k];
      }
    }

    // ── Staff past-entry edit restriction ──────────────────────────────────
    // Staff can ONLY edit entries created today. Only super admin can edit past entries.
    const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
    let isRootOwner = false;
    let isStaffAdmin = false;
    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
      const bearerToken = authHeader.substring(7).trim();
      try {
        const { data: { user } } = await supabase.auth.getUser(bearerToken);
        if (user?.email) {
          const userEmail = user.email.toLowerCase().trim();
          isRootOwner = ROOT_OWNER_EMAILS.includes(userEmail);
          if (!isRootOwner) {
            const { data: staffRow } = await supabase
              .from("app_settings")
              .select("value")
              .eq("key", "staff_permissions")
              .maybeSingle();
            if (staffRow?.value) {
              const staffList = JSON.parse(staffRow.value);
              const member = Array.isArray(staffList)
                ? staffList.find((s: any) => s.email?.toLowerCase().trim() === userEmail)
                : null;
              if (member) {
                const r = (member.role || "").toLowerCase().trim();
                isStaffAdmin = r === "super_admin" || r === "admin";
              }
            }
          }
        }
      } catch (_) {}
    }

    // Fetch existing entry for diff and permission checks
    let existingRow: any = null;
    try {
      const { data: dbRow } = await supabase
        .from("vending_sales_log")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (dbRow) existingRow = dbRow;
    } catch (_) {}

    if (!existingRow) {
      const fallbackList = await getFallbackEntries();
      existingRow = fallbackList.find((e) => e.id === id) || null;
    }

    const canBypassDateLock = isRootOwner || isStaffAdmin || (await requireSuperAdminAuth(request)) === null;
    if (!canBypassDateLock) {
      const istToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      const existingDate = existingRow?.entry_date || null;

      if (!existingDate || existingDate !== istToday) {
        return NextResponse.json(
          {
            success: false,
            error: "Access denied: Sales staff can only edit today's entries. Contact Super Admin to modify past logs.",
          },
          { status: 403 }
        );
      }

      if (updates.entry_date !== undefined && updates.entry_date !== istToday) {
        return NextResponse.json(
          {
            success: false,
            error: "Access denied: Staff cannot change or clear entry date.",
          },
          { status: 403 }
        );
      }

      // Prevent non-super-admin callers from overriding expected/discount or protected custom_fields
      delete updates.expected_amount;
      delete updates.discount_amount;
      if (updates.custom_fields && typeof updates.custom_fields === "object") {
        const PROTECTED_CF_KEYS = [
          "expected_amount",
          "discount_amount",
          "effective_rate",
          "is_surplus",
          "balance_status",
          "balance_amount",
          "balance_ref_id",
          "cashfree_payment_id",
          "order_id",
          "order_number",
          "source",
          "edit_history",
        ];
        const safeCf = { ...updates.custom_fields };
        for (const pk of PROTECTED_CF_KEYS) {
          delete safeCf[pk];
        }
        updates.custom_fields = safeCf;
      }
    }

    if (updates.weight_kg !== undefined) {
      const parsedW = parseFloat(updates.weight_kg);
      if (!Number.isFinite(parsedW) || parsedW <= 0) {
        return NextResponse.json({ success: false, error: "Weight must be greater than 0." }, { status: 400 });
      }
      updates.weight_kg = parsedW;
    }
    if (updates.rate_per_kg !== undefined) {
      const parsedR = parseFloat(updates.rate_per_kg);
      if (!Number.isFinite(parsedR) || parsedR <= 0) {
        return NextResponse.json({ success: false, error: "Rate per kg must be greater than 0." }, { status: 400 });
      }
      updates.rate_per_kg = parsedR;
    }
    if (updates.amount_paid !== undefined) {
      const parsedP = parseFloat(updates.amount_paid);
      if (!Number.isFinite(parsedP) || parsedP < 0) {
        return NextResponse.json({ success: false, error: "Amount paid must be non-negative." }, { status: 400 });
      }
      updates.amount_paid = parsedP;
    }

    if (updates.weight_kg !== undefined || updates.rate_per_kg !== undefined || updates.amount_paid !== undefined) {
      const w = updates.weight_kg !== undefined ? Number(updates.weight_kg) : Number(existingRow?.weight_kg || 0);
      const r = updates.rate_per_kg !== undefined ? Number(updates.rate_per_kg) : Number(existingRow?.rate_per_kg || 580);
      const paid = updates.amount_paid !== undefined ? Number(updates.amount_paid) : Number(existingRow?.amount_paid || 0);
      updates.expected_amount =
        canBypassDateLock && updates.expected_amount !== undefined
          ? parseFloat(updates.expected_amount)
          : Math.round(w * r);
      updates.discount_amount =
        canBypassDateLock && updates.discount_amount !== undefined
          ? parseFloat(updates.discount_amount)
          : Math.max(0, updates.expected_amount - paid);
      updates.custom_fields = {
        ...(updates.custom_fields || {}),
        expected_amount: updates.expected_amount,
        discount_amount: updates.discount_amount,
        ...(w > 0 && paid > 0 ? { effective_rate: Math.round((paid / w) * 10) / 10 } : {}),
      };
    }

    updates.updated_at = new Date().toISOString();

    // Compute detailed audit diff
    const changes: Record<string, { from: any; to: any }> = {};
    const diffSummaries: string[] = [];

    if (updates.weight_kg !== undefined && existingRow && Number(updates.weight_kg) !== Number(existingRow.weight_kg)) {
      changes.weight_kg = { from: Number(existingRow.weight_kg), to: Number(updates.weight_kg) };
      diffSummaries.push(`Weight: ${existingRow.weight_kg} Kg → ${updates.weight_kg} Kg`);
    }
    if (updates.amount_paid !== undefined && existingRow && Number(updates.amount_paid) !== Number(existingRow.amount_paid)) {
      changes.amount_paid = { from: Number(existingRow.amount_paid), to: Number(updates.amount_paid) };
      diffSummaries.push(`Paid: ₹${existingRow.amount_paid} → ₹${updates.amount_paid}`);
    }
    if (updates.rate_per_kg !== undefined && existingRow && Number(updates.rate_per_kg) !== Number(existingRow.rate_per_kg)) {
      changes.rate_per_kg = { from: Number(existingRow.rate_per_kg), to: Number(updates.rate_per_kg) };
      diffSummaries.push(`Rate: ₹${existingRow.rate_per_kg} → ₹${updates.rate_per_kg}`);
    }
    if (updates.expected_amount !== undefined && existingRow && Number(updates.expected_amount) !== Number(existingRow.expected_amount)) {
      changes.expected_amount = { from: Number(existingRow.expected_amount), to: Number(updates.expected_amount) };
      diffSummaries.push(`Expected: ₹${existingRow.expected_amount} → ₹${updates.expected_amount}`);
    }
    if (updates.discount_amount !== undefined && existingRow && Number(updates.discount_amount) !== Number(existingRow.discount_amount)) {
      changes.discount_amount = { from: Number(existingRow.discount_amount), to: Number(updates.discount_amount) };
      diffSummaries.push(`Discount: ₹${existingRow.discount_amount} → ₹${updates.discount_amount}`);
    }
    if (updates.product_type && existingRow && updates.product_type !== existingRow.product_type) {
      changes.product_type = { from: existingRow.product_type, to: updates.product_type };
      diffSummaries.push(`Product: ${existingRow.product_type} → ${updates.product_type}`);
    }
    if (updates.payment_mode && existingRow && updates.payment_mode !== existingRow.payment_mode) {
      changes.payment_mode = { from: existingRow.payment_mode, to: updates.payment_mode };
      diffSummaries.push(`Mode: ${existingRow.payment_mode} → ${updates.payment_mode}`);
    }
    if (updates.notes !== undefined && existingRow && (updates.notes || "").trim() !== (existingRow.notes || "").trim()) {
      changes.notes = { from: existingRow.notes || "", to: updates.notes || "" };
      diffSummaries.push(`Notes updated`);
    }

    const actor = await resolveActorFromRequest(request, updates.logged_by);

    // Embed edit history directly onto the entry's custom_fields
    const nowIstTime = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date()).toLowerCase();

    const nowIstDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    const editHistoryItem = {
      timestamp: new Date().toISOString(),
      ist_date: nowIstDate,
      ist_time: nowIstTime,
      actor_name: actor.actor_name,
      actor_email: actor.actor_email,
      actor_role: actor.actor_role,
      summary: diffSummaries.length > 0 ? diffSummaries.join(", ") : "Updated entry details",
      changes,
    };

    const existingHistory = Array.isArray(existingRow?.custom_fields?.edit_history)
      ? existingRow.custom_fields.edit_history
      : [];

    const mergedCustomFields: Record<string, any> = {
      ...(existingRow?.custom_fields || {}),
      ...(updates.custom_fields || {}),
      edit_history: [editHistoryItem, ...existingHistory].slice(0, 50),
    };

    // Strip null markers and stale payment-channel/split metadata when payment_mode changes
    for (const key of Object.keys(mergedCustomFields)) {
      if (mergedCustomFields[key] === null) {
        delete mergedCustomFields[key];
      }
    }
    const mergedPaymentMode = String(updates.payment_mode ?? existingRow?.payment_mode ?? "")
      .toLowerCase()
      .trim();
    if (!mergedPaymentMode.includes("split")) {
      delete mergedCustomFields.is_split;
      delete mergedCustomFields.cash_portion;
      delete mergedCustomFields.online_portion;
    }
    if (
      mergedPaymentMode === "cash" ||
      mergedPaymentMode.includes("credit") ||
      mergedPaymentMode.includes("khata")
    ) {
      delete mergedCustomFields.online_channel;
    }

    updates.custom_fields = mergedCustomFields;

    // Try Supabase table update
    try {
      const { error } = await supabase
        .from("vending_sales_log")
        .update(updates)
        .eq("id", id);
      if (error) {
        // If column error, sanitize by moving to custom_fields and retry
        const sanitizedUpdates = { ...updates };
        if (sanitizedUpdates.expected_amount !== undefined || sanitizedUpdates.discount_amount !== undefined || sanitizedUpdates.self_cleaned !== undefined) {
          sanitizedUpdates.custom_fields = {
            ...(sanitizedUpdates.custom_fields || {}),
            ...(sanitizedUpdates.expected_amount !== undefined ? { expected_amount: sanitizedUpdates.expected_amount } : {}),
            ...(sanitizedUpdates.discount_amount !== undefined ? { discount_amount: sanitizedUpdates.discount_amount } : {}),
            ...(sanitizedUpdates.self_cleaned !== undefined ? { self_cleaned: sanitizedUpdates.self_cleaned } : {}),
          };
          delete sanitizedUpdates.expected_amount;
          delete sanitizedUpdates.discount_amount;
          delete sanitizedUpdates.self_cleaned;
        }
        await supabase.from("vending_sales_log").update(sanitizedUpdates).eq("id", id);
      }
    } catch (_) {}

    // Fallback sync
    try {
      const fallbackList = await getFallbackEntries();
      const idx = fallbackList.findIndex((e) => e.id === id);
      if (idx !== -1) {
        fallbackList[idx] = { ...fallbackList[idx], ...updates };
        await saveFallbackEntries(fallbackList);
      }
    } catch (_) {}

    // Record to global Audit Log
    try {
      await recordAuditLog({
        action: "UPDATE_ENTRY",
        entity_type: "vending_sale",
        entity_id: id,
        actor_name: actor.actor_name,
        actor_email: actor.actor_email,
        actor_role: actor.actor_role,
        summary: `Modified sale: ${diffSummaries.join(", ") || "Updated entry details"}`,
        changes,
        previous_snapshot: existingRow,
        new_snapshot: { ...existingRow, ...updates },
      });
    } catch (_) {}

    return NextResponse.json({ success: true, id });
  } catch (err: any) {
    console.error("Vending Log PUT Error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ─── DELETE: Delete a Sales Log Entry ───────────────────────────────────────
const ROOT_OWNER_EMAILS = ["sofisuhail007@gmail.com", "info.urbantrout@gmail.com"];

export async function DELETE(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  // ── can_delete Permission Check ──────────────────────────────────────────
  // After confirming the user is on the whitelist, verify they have can_delete=true.
  // Root owners always bypass. All other staff must have can_delete explicitly set.
  let isRootOrSuperAdmin = false;
  try {
    const isSuper = (await requireSuperAdminAuth(request)) === null;
    if (isSuper) isRootOrSuperAdmin = true;
    const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
      const bearerToken = authHeader.substring(7).trim();
      const { data: { user }, error: userErr } = await supabase.auth.getUser(bearerToken);
      if (userErr || !user?.email) {
        return NextResponse.json(
          { success: false, error: "Unauthorized: Invalid session for delete operation." },
          { status: 403 }
        );
      }
      const userEmail = user.email.toLowerCase().trim();
      if (ROOT_OWNER_EMAILS.includes(userEmail)) {
        isRootOrSuperAdmin = true;
      } else {
        // Fetch staff_permissions and check can_delete
        const { data: staffRow } = await supabase
          .from("app_settings")
          .select("value")
          .eq("key", "staff_permissions")
          .maybeSingle();

        if (staffRow?.value) {
          const staffList = JSON.parse(staffRow.value);
          const member = Array.isArray(staffList)
            ? staffList.find((s: any) => s.email?.toLowerCase().trim() === userEmail)
            : null;
          if (!member || member.permissions?.can_delete !== true) {
            return NextResponse.json(
              { success: false, error: "Access denied: You do not have delete permission. Please ask the admin to enable it." },
              { status: 403 }
            );
          }
          const r = String(member.role || "").toLowerCase().trim();
          if (r === "super_admin" || r === "admin") isRootOrSuperAdmin = true;
        } else {
          return NextResponse.json(
            { success: false, error: "Access denied: Staff delete permissions not configured." },
            { status: 403 }
          );
        }
      }
    }
  } catch (permErr) {
    console.warn("[vending-log DELETE] Permission check error:", permErr);
    // Fail-safe: deny if permission check itself fails for non-root
    return NextResponse.json(
      { success: false, error: "Permission verification failed. Delete not allowed." },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });
    }

    // Fetch existing entry for audit preservation & date lock
    let existingRow: any = null;
    try {
      const { data: dbRow } = await supabase
        .from("vending_sales_log")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (dbRow) existingRow = dbRow;
    } catch (_) {}

    if (!existingRow) {
      const fallbackList = await getFallbackEntries();
      existingRow = fallbackList.find((e) => e.id === id) || null;
    }

    if (!isRootOrSuperAdmin) {
      const istToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      if (!existingRow?.entry_date || existingRow.entry_date !== istToday) {
        return NextResponse.json(
          { success: false, error: "Access denied: Staff can only delete today's entries." },
          { status: 403 }
        );
      }
    }

    try {
      await supabase.from("vending_sales_log").delete().eq("id", id);
    } catch (_) {}

    try {
      const fallbackList = await getFallbackEntries();
      const filtered = fallbackList.filter((e) => e.id !== id);
      if (filtered.length !== fallbackList.length) {
        await saveFallbackEntries(filtered);
      }
    } catch (_) {}

    // Audit Log: Record deletion with full snapshot preserved
    try {
      const actor = await resolveActorFromRequest(request);
      await recordAuditLog({
        action: "DELETE_ENTRY",
        entity_type: "vending_sale",
        entity_id: id,
        actor_name: actor.actor_name,
        actor_email: actor.actor_email,
        actor_role: actor.actor_role,
        summary: `Deleted sale #${id.slice(0, 8)}: ${existingRow?.weight_kg || 0} Kg ${existingRow?.product_type || "Trout"} (Paid: ₹${existingRow?.amount_paid || 0}, ${existingRow?.payment_mode || "N/A"}) [Staff: ${existingRow?.logged_by || "N/A"}, Notes: ${existingRow?.notes || "None"}]`,
        previous_snapshot: existingRow,
      });
    } catch (_) {}

    return NextResponse.json({ success: true, id });
  } catch (err: any) {
    console.error("Vending Log DELETE Error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ─── PATCH: Manage Custom Columns ───────────────────────────────────────────
export async function PATCH(request: Request) {
  const authError = await requireSuperAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const { customColumns } = body;

    if (!Array.isArray(customColumns) || customColumns.length > 50) {
      return NextResponse.json({ success: false, error: "customColumns must be a valid array (max 50)" }, { status: 400 });
    }

    await saveCustomColumns(customColumns);
    return NextResponse.json({ success: true, customColumns });
  } catch (err: any) {
    console.error("Vending Log PATCH Error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
