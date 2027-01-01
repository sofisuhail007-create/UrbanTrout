import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdminAuth } from "@/lib/adminAuth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export interface CustomerBalanceRecord {
  id: string;
  invoice_id: string;
  customer_name: string;
  customer_phone: string;
  total_amount: number;
  paid_amount: number;
  balance_amount: number;
  status: "pending" | "settled" | "waived_final";
  payment_method?: string;
  settlement_note?: string;
  items_summary?: string;
  payment_link_id?: string;
  payment_link_url?: string;
  qr_id?: string;
  razorpay_payment_link_id?: string;
  razorpay_payment_link_url?: string;
  razorpay_qr_id?: string;
  last_reminder_sent_at?: string;
  created_at?: string;
  updated_at?: string;
}

function isUUID(str?: string | null): boolean {
  if (!str || typeof str !== "string") return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
}

// Fallback helper to store/retrieve from app_settings if customer_balances table is not yet created
async function getFallbackBalances(): Promise<CustomerBalanceRecord[]> {
  try {
    const { data } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "customer_balances_data")
      .single();
    if (data?.value) {
      return JSON.parse(data.value);
    }
  } catch (_) {}
  return [];
}

async function saveFallbackBalances(records: CustomerBalanceRecord[]) {
  try {
    await supabase.from("app_settings").upsert(
      {
        key: "customer_balances_data",
        value: JSON.stringify(records.slice(0, 1000)),
        description: "Fallback JSON storage for customer balances and khata ledger",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
  } catch (err) {
    console.warn("Could not save to fallback customer_balances_data in app_settings:", err);
  }
}

// Helper to also sync invoice table if invoice_id is present
async function syncInvoiceRecord(invoiceId: string, balanceAmount: number, status: string, paidAmount: number) {
  try {
    const cleanDigits = String(invoiceId).replace(/\D/g, "") || String(invoiceId);
    const { data: row } = await supabase
      .from("invoices")
      .select("data")
      .or(`id.eq.${cleanDigits},id.eq.${invoiceId}`)
      .limit(1)
      .maybeSingle();

    if (row?.data) {
      const inv = typeof row.data === "object" ? row.data : JSON.parse(row.data || "{}");
      inv.paidAmount = paidAmount;
      inv.balanceAmount = balanceAmount;
      inv.balanceStatus = status;
      if (status === "settled" || status === "waived_final") {
        inv.paymentStatus = "PAID";
      } else if (status === "pending" && paidAmount > 0) {
        inv.paymentStatus = "PARTIALLY_PAID";
      }

      await supabase
        .from("invoices")
        .update({ data: inv })
        .or(`id.eq.${cleanDigits},id.eq.${invoiceId}`);
    }
  } catch (e) {
    console.warn("Could not sync invoice record with balance update:", e);
  }
}

function formatEntryDateTime(dateStr?: string, timeStr?: string, createdAt?: string): string {
  if (createdAt && !isNaN(new Date(createdAt).getTime())) {
    return createdAt;
  }
  if (!dateStr) return new Date().toISOString();

  if (timeStr) {
    const timeMatch = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
    if (timeMatch) {
      let hours = parseInt(timeMatch[1], 10);
      const minutes = parseInt(timeMatch[2], 10);
      const seconds = timeMatch[3] ? parseInt(timeMatch[3], 10) : 0;
      const meridiem = timeMatch[4]?.toLowerCase();
      if (meridiem === "pm" && hours < 12) hours += 12;
      if (meridiem === "am" && hours === 12) hours = 0;
      const hh = String(hours).padStart(2, "0");
      const mm = String(minutes).padStart(2, "0");
      const ss = String(seconds).padStart(2, "0");
      const iso = `${dateStr}T${hh}:${mm}:${ss}`;
      if (!isNaN(new Date(iso).getTime())) {
        return iso;
      }
    }
  }
  return `${dateStr}T12:00:00.000Z`;
}

/**
 * GET /api/customer-balance
 * Returns all balance records with KPI summaries (total pending amount, pending count, etc.)
 */
export async function GET(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const filterStatus = searchParams.get("status") || "all";
    const search = (searchParams.get("search") || "").trim().toLowerCase();

    let records: CustomerBalanceRecord[] = [];
    let usedFallback = false;

    // 1. Try primary database query on customer_balances
    const { data, error } = await supabase
      .from("customer_balances")
      .select("*")
      .order("created_at", { ascending: false });

    if (!error && Array.isArray(data)) {
      records = data.map((d) => ({
        ...d,
        total_amount: Number(d.total_amount || 0),
        paid_amount: Number(d.paid_amount || 0),
        balance_amount: Number(d.balance_amount || 0),
      }));
    } else {
      usedFallback = true;
      const cached = await getFallbackBalances();
      records = cached;
    }

    // 2. Always harvest live balances from vending_sales_log (Vending Center dispatches)
    const settledSalesLookup: Array<{ phone: string; amount: number; ts: number }> = [];
    try {
      const { data: vslRows } = await supabase
        .from("vending_sales_log")
        .select("*")
        .or("payment_mode.ilike.%credit%,payment_mode.ilike.%khata%,custom_fields->>balance_amount.not.is.null,custom_fields->>balance_ref_id.not.is.null")
        .order("entry_date", { ascending: false });

      // Also track recent settled VSL counter sales so stale/unupdated UT-REM invoices don't pollute Khata
      try {
        const { data: recentSettledVsl } = await supabase
          .from("vending_sales_log")
          .select("amount_paid, created_at, entry_date, custom_fields")
          .gt("amount_paid", 0)
          .order("created_at", { ascending: false })
          .limit(200);
        if (Array.isArray(recentSettledVsl)) {
          for (const sv of recentSettledVsl) {
            const scf = sv.custom_fields || {};
            const sBal = Number(scf.balance_amount ?? 0);
            const sPhone = String(scf.customer_phone || "").replace(/\D/g, "").slice(-10);
            const sPaid = Number(sv.amount_paid || 0);
            const sTs = sv.created_at ? new Date(sv.created_at).getTime() : 0;
            if (sBal <= 0 && sPhone.length >= 10 && sPaid > 0 && sTs > 0) {
              settledSalesLookup.push({ phone: sPhone, amount: sPaid, ts: sTs });
            }
          }
        }
      } catch (_) {}

      if (Array.isArray(vslRows)) {
        vslRows.forEach((r) => {
          const cf = r.custom_fields || {};
          const mode = (r.payment_mode || "").toLowerCase();
          const isCredit = mode.includes("credit") || mode.includes("khata") || Boolean(cf.balance_ref_id);
          const bal = Number(cf.balance_amount || 0);
          const paid = Number(r.amount_paid || 0);
          const w = Number(r.weight_kg) || 0;
          const rate = Number(r.rate_per_kg) || 0;
          const exp = Number(cf.expected_amount) || Number(r.expected_amount) || Math.round(w * rate);
          const refId = cf.balance_ref_id || `VL-${(r.entry_date || "").replace(/\D/g, "")}-${r.id.slice(-4)}`;

          // Exclude anonymous counter sales with ₹5 roundoffs that were never on Khata
          const isCounterOnly = (!cf.customer_name || cf.customer_name === "Counter" || cf.customer_name === "Counter Customer") && !isCredit && !cf.balance_ref_id;
          if (isCounterOnly) return;

          // Resolve status
          let status: "pending" | "settled" | "waived_final" = "pending";
          if (cf.balance_status === "waived_final" || cf.is_waived) {
            status = "waived_final";
          } else if (bal <= 0 && (cf.settled_at || isCredit || cf.is_full_payment || cf.balance_status === "settled" || cf.balance_status === "none")) {
            status = "settled";
          } else if (bal > 0) {
            status = "pending";
          } else {
            status = (cf.balance_status as any) || "settled";
          }

          const existingIdx = records.findIndex((b) => b.invoice_id === refId || b.id === r.id);
          if (existingIdx >= 0) {
            // Merge & enrich with live VSL entry (VSL has the ground-truth paid_amount and settlement)
            const ex = records[existingIdx];
            const resolvedPaid = Math.max(ex.paid_amount, paid);
            const resolvedBal = bal <= 0 || resolvedPaid >= exp ? 0 : bal;
            const resolvedStatus = resolvedBal <= 0 ? (ex.status === "waived_final" ? "waived_final" : "settled") : "pending";

            records[existingIdx] = {
              ...ex,
              paid_amount: resolvedPaid,
              total_amount: ex.total_amount || exp,
              balance_amount: resolvedBal,
              status: resolvedStatus,
              payment_method: r.payment_mode || ex.payment_method,
              customer_name: ex.customer_name && ex.customer_name !== "Counter Customer" ? ex.customer_name : (cf.customer_name || "Counter Customer"),
              customer_phone: ex.customer_phone && ex.customer_phone !== "N/A" ? ex.customer_phone : (cf.customer_phone || "N/A"),
              settlement_note: ex.settlement_note || (r.notes ? `Vending: ${r.notes}` : `Vending Center Sale: ${w} Kg ${r.product_type}`),
            };
          } else if (bal > 0 || isCredit || status === "settled" || status === "waived_final") {
            records.push({
              id: r.id,
              invoice_id: refId,
              customer_name: cf.customer_name || "Counter Customer",
              customer_phone: cf.customer_phone || "N/A",
              total_amount: exp,
              paid_amount: paid,
              balance_amount: bal,
              status: status,
              payment_method: r.payment_mode || "Cash",
              settlement_note: r.notes ? `Vending: ${r.notes}` : `Vending Center Sale: ${w} Kg ${r.product_type}`,
              items_summary: `${w} Kg ${r.product_type} Trout (Vending Center)`,
              payment_link_id: cf.payment_link_id || cf.razorpay_payment_link_id || undefined,
              payment_link_url: cf.payment_link_url || cf.razorpay_payment_link_url || undefined,
              razorpay_payment_link_id: cf.payment_link_id || cf.razorpay_payment_link_id || undefined,
              razorpay_payment_link_url: cf.payment_link_url || cf.razorpay_payment_link_url || undefined,
              last_reminder_sent_at: cf.last_reminder_sent_at || undefined,
              created_at: formatEntryDateTime(r.entry_date, r.entry_time, r.created_at),
              updated_at: r.updated_at || r.created_at || new Date().toISOString(),
            });
          }
        });
      }
    } catch (e) {
      console.warn("Could not harvest balances from vending_sales_log:", e);
    }

    // 3. Also harvest any balances from invoices table
    try {
      const { data: invRows } = await supabase
        .from("invoices")
        .select("id, data, created_at")
        .order("created_at", { ascending: false })
        .limit(100);

      if (Array.isArray(invRows)) {
        invRows.forEach((r) => {
          const d = typeof r.data === "object" ? r.data : JSON.parse(r.data || "{}");
          const bal = Number(d.balanceAmount || 0);
          const invNum = String(d.num || r.id || "");
          const existing = records.find((b) => b.invoice_id === invNum || b.id === r.id);

          const pStatus = String(d.paymentStatus || d.status || "").toUpperCase();
          const isPaid = pStatus === "PAID" || pStatus === "CONFIRMED";
          const isExplicitlyExpired = Boolean(d.isExpired);
          const invTs = Number(d.ts || (r.created_at ? new Date(r.created_at).getTime() : 0));
          const isRemoteExpired48h =
            invNum.startsWith("UT-REM-") &&
            invTs > 0 &&
            Date.now() - invTs > 48 * 60 * 60 * 1000 &&
            d.balanceStatus !== "pending";

          const invPhone = String(d.phone || d.customerPhone || "").replace(/\D/g, "").slice(-10);
          const invTot = Number(d.tot || d.grandTotal || bal || 0);
          const isSettledElsewhere =
            invPhone.length >= 10 &&
            invTot > 0 &&
            settledSalesLookup.some(
              (s) =>
                s.phone === invPhone &&
                Math.abs(s.amount - invTot) <= 2 &&
                s.ts >= invTs - 12 * 60 * 60 * 1000 &&
                s.ts <= invTs + 72 * 60 * 60 * 1000
            );

          const resolvedBal = isPaid || isExplicitlyExpired || isRemoteExpired48h || isSettledElsewhere ? 0 : bal;

          // Only harvest if there is an ACTUAL pending balance AND invoice is NOT already paid or dismissed
          if (
            resolvedBal > 0 &&
            !isPaid &&
            d.balanceStatus !== "settled" &&
            d.balanceStatus !== "waived_final" &&
            d.balanceStatus !== "dismissed_khata" &&
            !existing
          ) {
            records.push({
              id: r.id,
              invoice_id: invNum,
              customer_name: d.name || "Customer",
              customer_phone: d.phone || "N/A",
              total_amount: Number(d.tot || 0),
              paid_amount: Number(d.paidAmount || 0),
              balance_amount: bal,
              status: (d.balanceStatus as any) || "pending",
              payment_method: d.paymentMethod || "Cash",
              items_summary: Array.isArray(d.items) ? d.items.map((i: any) => i.n || i.name).join(", ") : undefined,
              payment_link_id: d.payment_link_id || d.razorpay_payment_link_id || undefined,
              payment_link_url: d.payment_link_url || d.razorpay_payment_link_url || undefined,
              razorpay_payment_link_id: d.payment_link_id || d.razorpay_payment_link_id || undefined,
              razorpay_payment_link_url: d.payment_link_url || d.razorpay_payment_link_url || undefined,
              last_reminder_sent_at: d.last_reminder_sent_at || undefined,
              created_at: r.created_at,
              updated_at: r.created_at,
            });
          }
        });
      }
    } catch (_) {}

    // Deduplicate records by invoice_id to guarantee strictly 1 entry per bill/order
    const deduplicatedMap = new Map<string, CustomerBalanceRecord>();
    for (const rec of records) {
      const key = (rec.invoice_id || rec.id || "").trim();
      if (!key) continue;

      if (!deduplicatedMap.has(key)) {
        deduplicatedMap.set(key, rec);
      } else {
        const existing = deduplicatedMap.get(key)!;
        // Prefer record with active payment link or higher/more recent updated_at timestamp
        const preferRec =
          (!existing.razorpay_payment_link_id && !!rec.razorpay_payment_link_id) ||
          (new Date(rec.updated_at || rec.created_at || 0).getTime() >
            new Date(existing.updated_at || existing.created_at || 0).getTime());

        if (preferRec) {
          deduplicatedMap.set(key, {
            ...existing,
            ...rec,
            razorpay_payment_link_id: rec.razorpay_payment_link_id || existing.razorpay_payment_link_id,
            razorpay_payment_link_url: rec.razorpay_payment_link_url || existing.razorpay_payment_link_url,
            razorpay_qr_id: rec.razorpay_qr_id || existing.razorpay_qr_id,
            last_reminder_sent_at: rec.last_reminder_sent_at || existing.last_reminder_sent_at,
          });
        } else {
          deduplicatedMap.set(key, {
            ...rec,
            ...existing,
            razorpay_payment_link_id: existing.razorpay_payment_link_id || rec.razorpay_payment_link_id,
            razorpay_payment_link_url: existing.razorpay_payment_link_url || rec.razorpay_payment_link_url,
            razorpay_qr_id: existing.razorpay_qr_id || rec.razorpay_qr_id,
            last_reminder_sent_at: existing.last_reminder_sent_at || rec.last_reminder_sent_at,
          });
        }
      }
    }
    records = Array.from(deduplicatedMap.values());

    // Apply status filter
    let filtered = records;
    if (filterStatus === "pending") {
      filtered = filtered.filter((r) => r.status === "pending" && r.balance_amount > 0);
    } else if (filterStatus === "settled") {
      filtered = filtered.filter((r) => r.status === "settled" || r.status === "waived_final" || r.balance_amount <= 0);
    }

    // Apply search filter
    if (search) {
      filtered = filtered.filter((r) => {
        const name = (r.customer_name || "").toLowerCase();
        const phone = (r.customer_phone || "").replace(/\D/g, "");
        const inv = (r.invoice_id || "").toLowerCase();
        return name.includes(search) || phone.includes(search) || inv.includes(search);
      });
    }

    // Calculate executive KPIs
    const matchesSearch = (r: CustomerBalanceRecord) => {
      if (!search) return true;
      const name = (r.customer_name || "").toLowerCase();
      const phone = (r.customer_phone || "").replace(/\D/g, "");
      const inv = (r.invoice_id || "").toLowerCase();
      return name.includes(search) || phone.includes(search) || inv.includes(search);
    };

    const searchScopedRecords = search ? records.filter(matchesSearch) : records;
    const pendingRecords = records.filter((r) => r.status === "pending" && r.balance_amount > 0);
    const totalPendingAmount = pendingRecords.reduce((sum, r) => sum + r.balance_amount, 0);
    const pendingCustomersCount = new Set(pendingRecords.map((r) => (r.customer_phone || "").replace(/\D/g, ""))).size;
    const settledCount = records.filter((r) => r.status === "settled" || r.status === "waived_final" || r.balance_amount <= 0).length;

    const matchingPendingCount = searchScopedRecords.filter((r) => r.status === "pending" && r.balance_amount > 0).length;
    const matchingSettledCount = searchScopedRecords.filter((r) => r.status === "settled" || r.status === "waived_final" || r.balance_amount <= 0).length;

    return NextResponse.json({
      success: true,
      records: filtered,
      summary: {
        totalPendingAmount,
        pendingRecordsCount: search ? matchingPendingCount : pendingRecords.length,
        pendingCustomersCount,
        settledCount: search ? matchingSettledCount : settledCount,
        totalRecordsCount: search ? searchScopedRecords.length : records.length,
        globalPendingCount: pendingRecords.length,
        globalSettledCount: settledCount,
        globalTotalCount: records.length,
        matchingPendingCount,
        matchingSettledCount,
        matchingTotalCount: searchScopedRecords.length,
      },
      fallbackMode: usedFallback,
    });
  } catch (err: any) {
    console.error("GET /api/customer-balance error:", err);
    return NextResponse.json({ success: false, error: err?.message || "Failed to fetch balances" }, { status: 500 });
  }
}

/**
 * POST /api/customer-balance
 * Creates or upserts a customer balance record (called from POS counter when billing).
 */
export async function POST(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const {
      invoiceId,
      customerName,
      customerPhone,
      totalAmount,
      paidAmount,
      balanceAmount,
      status, // 'pending' | 'settled' | 'waived_final'
      paymentMethod,
      settlementNote,
      itemsSummary,
      paymentLinkId,
      paymentLinkUrl,
      qrId,
      razorpayPaymentLinkUrl,
      razorpayQrId,
    } = body;

    if (!customerPhone && !customerName) {
      return NextResponse.json({ success: false, error: "Missing customer details" }, { status: 400 });
    }

    const cleanPhone = String(customerPhone || "").replace(/\D/g, "").slice(-10);
    const total = Number(totalAmount || 0);
    const paid = Number(paidAmount || 0);
    const balance = Number(balanceAmount !== undefined ? balanceAmount : Math.max(0, total - paid));
    const recordStatus = status || (balance <= 0 ? "settled" : "pending");
    const invId = String(invoiceId || `UT-BAL-${Date.now().toString().slice(-6)}`);

    const newRecord: CustomerBalanceRecord = {
      id: invId,
      invoice_id: invId,
      customer_name: (customerName || "Customer").trim(),
      customer_phone: cleanPhone || "N/A",
      total_amount: total,
      paid_amount: paid,
      balance_amount: balance,
      status: recordStatus,
      payment_method: paymentMethod || "Cash",
      settlement_note: settlementNote || (recordStatus === "waived_final" ? "Agreed final payment waiver" : ""),
      items_summary: itemsSummary || "Fresh Rainbow Trout",
      razorpay_payment_link_url: razorpayPaymentLinkUrl || undefined,
      razorpay_qr_id: razorpayQrId || undefined,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // 1. Try to save or update in customer_balances table
    let savedInTable = false;
    try {
      const { data: rows } = await supabase
        .from("customer_balances")
        .select("id")
        .eq("invoice_id", newRecord.invoice_id)
        .limit(1);
      const existingRow = rows?.[0];

      if (existingRow?.id) {
        const { error: updateErr } = await supabase
          .from("customer_balances")
          .update({
            customer_name: newRecord.customer_name,
            customer_phone: newRecord.customer_phone,
            total_amount: newRecord.total_amount,
            paid_amount: newRecord.paid_amount,
            balance_amount: newRecord.balance_amount,
            status: newRecord.status,
            payment_method: newRecord.payment_method,
            settlement_note: newRecord.settlement_note,
            items_summary: newRecord.items_summary,
            razorpay_payment_link_url: newRecord.razorpay_payment_link_url,
            razorpay_qr_id: newRecord.razorpay_qr_id,
            updated_at: newRecord.updated_at,
          })
          .eq("id", existingRow.id);
        if (!updateErr) savedInTable = true;
      } else {
        const { error: insertErr } = await supabase.from("customer_balances").insert({
          invoice_id: newRecord.invoice_id,
          customer_name: newRecord.customer_name,
          customer_phone: newRecord.customer_phone,
          total_amount: newRecord.total_amount,
          paid_amount: newRecord.paid_amount,
          balance_amount: newRecord.balance_amount,
          status: newRecord.status,
          payment_method: newRecord.payment_method,
          settlement_note: newRecord.settlement_note,
          items_summary: newRecord.items_summary,
          razorpay_payment_link_url: newRecord.razorpay_payment_link_url,
          razorpay_qr_id: newRecord.razorpay_qr_id,
          updated_at: newRecord.updated_at,
        });
        if (!insertErr) savedInTable = true;
      }
    } catch (_) {}

    // 2. Also always sync fallback cache in app_settings
    const cached = await getFallbackBalances();
    const existingIdx = cached.findIndex((r) => r.invoice_id === newRecord.invoice_id || r.id === newRecord.id);
    if (existingIdx >= 0) {
      cached[existingIdx] = { ...cached[existingIdx], ...newRecord };
    } else {
      cached.unshift(newRecord);
    }
    await saveFallbackBalances(cached);

    // 3. Sync invoices table
    await syncInvoiceRecord(newRecord.invoice_id, newRecord.balance_amount, newRecord.status, newRecord.paid_amount);

    // 4. Also sync vending_sales_log table if this is a vending log balance
    try {
      let vslQuery = supabase.from("vending_sales_log").select("id, custom_fields");
      if (isUUID(newRecord.invoice_id)) {
        vslQuery = vslQuery.or(`id.eq.${newRecord.invoice_id},custom_fields->>balance_ref_id.eq.${newRecord.invoice_id}`);
      } else {
        vslQuery = vslQuery.eq("custom_fields->>balance_ref_id", newRecord.invoice_id);
      }
      const { data: vslMatch } = await vslQuery.maybeSingle();

      if (vslMatch) {
        const cf = vslMatch.custom_fields || {};
        cf.balance_amount = newRecord.balance_amount;
        cf.balance_status = newRecord.status;
        cf.customer_name = newRecord.customer_name;
        cf.customer_phone = newRecord.customer_phone;
        await supabase
          .from("vending_sales_log")
          .update({ custom_fields: cf })
          .eq("id", vslMatch.id);
      }
    } catch (_) {}

    return NextResponse.json({ success: true, record: newRecord, savedInTable });
  } catch (err: any) {
    console.error("POST /api/customer-balance error:", err);
    return NextResponse.json({ success: false, error: err?.message || "Failed to save balance" }, { status: 500 });
  }
}

/**
 * PATCH /api/customer-balance
 * Handles repayments, marking settled as final waiver, or updating reminder timestamps.
 */
export async function PATCH(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const {
      id,
      invoiceId,
      action,
      amountReceived,
      paymentMethod,
      settlementNote,
      paymentLinkId,
      paymentLinkUrl,
      qrId,
      razorpayPaymentLinkId,
      razorpayPaymentLinkUrl,
      razorpayQrId,
    } = body;

    const lookupId = id || invoiceId;
    if (!lookupId) return NextResponse.json({ success: false, error: "Missing record id" }, { status: 400 });

    const cached = await getFallbackBalances();
    const recordIndex = cached.findIndex((r) => r.id === lookupId || r.invoice_id === lookupId);
    let current: CustomerBalanceRecord | null = recordIndex >= 0 ? cached[recordIndex] : null;

    if (!current) {
      try {
        let dbQuery = supabase.from("customer_balances").select("*");
        if (isUUID(lookupId)) {
          dbQuery = dbQuery.or(`id.eq.${lookupId},invoice_id.eq.${lookupId}`);
        } else {
          dbQuery = dbQuery.eq("invoice_id", lookupId);
        }
        const { data: dbRecord } = await dbQuery.maybeSingle();

        if (dbRecord) {
          current = {
            ...dbRecord,
            total_amount: Number(dbRecord.total_amount || 0),
            paid_amount: Number(dbRecord.paid_amount || 0),
            balance_amount: Number(dbRecord.balance_amount || 0),
          };
        }
      } catch (_) {}
    }

    // Check vending_sales_log if not found yet
    if (!current) {
      try {
        let vslQuery = supabase.from("vending_sales_log").select("*");
        if (isUUID(lookupId)) {
          vslQuery = vslQuery.or(`id.eq.${lookupId},custom_fields->>balance_ref_id.eq.${lookupId}`);
        } else {
          vslQuery = vslQuery.eq("custom_fields->>balance_ref_id", lookupId);
        }
        const { data: vslMatch } = await vslQuery.maybeSingle();

        if (vslMatch) {
          const cf = vslMatch.custom_fields || {};
          const w = Number(vslMatch.weight_kg) || 0;
          const rate = Number(vslMatch.rate_per_kg) || 0;
          const exp = Number(cf.expected_amount) || Math.round(w * rate);
          const paid = Number(vslMatch.amount_paid) || 0;
          const bal = Number(cf.balance_amount || 0);

          current = {
            id: vslMatch.id,
            invoice_id: cf.balance_ref_id || lookupId,
            customer_name: cf.customer_name || "Counter Customer",
            customer_phone: cf.customer_phone || "N/A",
            total_amount: exp,
            paid_amount: paid,
            balance_amount: bal,
            status: cf.balance_status || "pending",
            payment_method: vslMatch.payment_mode || "Cash",
            razorpay_payment_link_id: cf.razorpay_payment_link_id || cf.payment_link_id,
            razorpay_payment_link_url: cf.razorpay_payment_link_url || cf.payment_link_url,
            last_reminder_sent_at: cf.last_reminder_sent_at,
            created_at: vslMatch.created_at || new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
        }
      } catch (_) {}
    }

    // Check invoices table if not found yet (for invoice-sourced Khata rows like UT-REM-*)
    if (!current) {
      try {
        const cleanDigits = String(lookupId).replace(/\D/g, "");
        const { data: invRows } = await supabase
          .from("invoices")
          .select("id, data, created_at")
          .or(cleanDigits ? `id.eq.${cleanDigits},id.eq.${lookupId}` : `id.eq.${lookupId}`)
          .limit(3);
        const matchedInv = invRows?.[0];
        if (matchedInv) {
          const d = typeof matchedInv.data === "object" ? matchedInv.data : JSON.parse(matchedInv.data || "{}");
          current = {
            id: matchedInv.id,
            invoice_id: d.num || matchedInv.id,
            customer_name: d.name || d.customerName || "Customer",
            customer_phone: d.phone || d.customerPhone || "N/A",
            total_amount: Number(d.tot || d.grandTotal || 0),
            paid_amount: Number(d.paidAmount || 0),
            balance_amount: Number(d.balanceAmount || 0),
            status: (d.balanceStatus as any) || "pending",
            payment_method: d.paymentMethod || "Cashfree Link",
            razorpay_payment_link_id: d.paymentLinkId || d.payment_link_id,
            razorpay_payment_link_url: d.paymentLinkUrl || d.payment_link_url,
            last_reminder_sent_at: d.last_reminder_sent_at,
            created_at: matchedInv.created_at || new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
        }
      } catch (_) {}
    }

    if (!current) {
      return NextResponse.json({ success: false, error: "Balance record not found" }, { status: 404 });
    }

    // Handle different actions
    if (action === "RECORD_PAYMENT") {
      const payment = Number(amountReceived || 0);
      const isFinal = Boolean(body.isFinalSettlement);
      const concession = Number(body.concessionAmount || 0);

      if (payment > 0 || isFinal) {
        current.paid_amount = Number((current.paid_amount + payment).toFixed(2));
        if (isFinal || concession > 0) {
          current.balance_amount = 0;
          current.status = "settled";
          current.settlement_note = settlementNote || `Final settlement: Received ₹${payment}, waived ₹${concession} courtesy concession`;
        } else {
          current.balance_amount = Number(Math.max(0, current.balance_amount - payment).toFixed(2));
          current.status = current.balance_amount <= 0 ? "settled" : "pending";
          if (settlementNote) {
            current.settlement_note = current.settlement_note
              ? `${current.settlement_note} | Repayment ₹${payment}: ${settlementNote}`
              : `Repayment ₹${payment}: ${settlementNote}`;
          }
        }
        current.payment_method = paymentMethod || current.payment_method || "Cashfree Link (Verified)";
      }
    } else if (action === "SETTLE_FINAL_WAIVER") {
      current.status = "waived_final";
      current.balance_amount = 0;
      current.settlement_note = settlementNote || "Agreed final payment discount waiver";
    } else if (action === "UPDATE_REMINDER" || action === "REMINDER_SENT") {
      current.last_reminder_sent_at = new Date().toISOString();
      const nextUrl = paymentLinkUrl || razorpayPaymentLinkUrl;
      const nextId = paymentLinkId || razorpayPaymentLinkId;
      const nextQr = qrId || razorpayQrId;
      if (nextUrl) {
        current.payment_link_url = nextUrl;
        current.razorpay_payment_link_url = nextUrl;
      }
      if (nextId) {
        current.payment_link_id = nextId;
        current.razorpay_payment_link_id = nextId;
      }
      if (nextQr) {
        current.qr_id = nextQr;
        current.razorpay_qr_id = nextQr;
      }
    } else if (action === "UPDATE_LINKS") {
      const nextUrl = paymentLinkUrl || razorpayPaymentLinkUrl;
      const nextId = paymentLinkId || razorpayPaymentLinkId;
      const nextQr = qrId || razorpayQrId;
      if (nextUrl) {
        current.payment_link_url = nextUrl;
        current.razorpay_payment_link_url = nextUrl;
      }
      if (nextId) {
        current.payment_link_id = nextId;
        current.razorpay_payment_link_id = nextId;
      }
      if (nextQr) {
        current.qr_id = nextQr;
        current.razorpay_qr_id = nextQr;
      }
    } else if (action === "CANCEL_LINK") {
      current.payment_link_url = undefined;
      current.payment_link_id = undefined;
      current.razorpay_payment_link_url = undefined;
      current.razorpay_payment_link_id = undefined;
    }

    current.updated_at = new Date().toISOString();

    // 1. Update in customer_balances table (deduplicated by invoice_id)
    try {
      let cbQuery = supabase.from("customer_balances").select("id");
      if (isUUID(lookupId)) {
        cbQuery = cbQuery.or(`id.eq.${lookupId},invoice_id.eq.${current.invoice_id}`);
      } else {
        cbQuery = cbQuery.eq("invoice_id", current.invoice_id);
      }
      const { data: rows } = await cbQuery.limit(1);
      const existingRow = rows?.[0];

      if (existingRow?.id) {
        await supabase
          .from("customer_balances")
          .update({
            customer_name: current.customer_name,
            customer_phone: current.customer_phone,
            total_amount: current.total_amount,
            paid_amount: current.paid_amount,
            balance_amount: current.balance_amount,
            status: current.status,
            payment_method: current.payment_method,
            settlement_note: current.settlement_note,
            razorpay_payment_link_id: current.razorpay_payment_link_id || null,
            razorpay_payment_link_url: current.razorpay_payment_link_url || null,
            razorpay_qr_id: current.razorpay_qr_id || null,
            last_reminder_sent_at: current.last_reminder_sent_at,
            updated_at: current.updated_at,
          })
          .eq("invoice_id", current.invoice_id);
      } else {
        await supabase.from("customer_balances").insert({
          invoice_id: current.invoice_id,
          customer_name: current.customer_name,
          customer_phone: current.customer_phone,
          total_amount: current.total_amount,
          paid_amount: current.paid_amount,
          balance_amount: current.balance_amount,
          status: current.status,
          payment_method: current.payment_method,
          settlement_note: current.settlement_note,
          razorpay_payment_link_id: current.razorpay_payment_link_id || null,
          razorpay_payment_link_url: current.razorpay_payment_link_url || null,
          razorpay_qr_id: current.razorpay_qr_id || null,
          last_reminder_sent_at: current.last_reminder_sent_at,
          updated_at: current.updated_at,
        });
      }
    } catch (_) {}

    // 2. Update in fallback cache
    if (recordIndex >= 0) {
      cached[recordIndex] = current;
    } else {
      cached.unshift(current);
    }
    await saveFallbackBalances(cached);

    // 3. Sync invoices table
    await syncInvoiceRecord(current.invoice_id, current.balance_amount, current.status, current.paid_amount);

    // 4. Also sync vending_sales_log table if this is a vending log balance
    try {
      let vslMatchQuery = supabase
        .from("vending_sales_log")
        .select("id, custom_fields, notes, payment_mode, amount_paid, expected_amount, weight_kg, rate_per_kg");
      if (isUUID(lookupId)) {
        vslMatchQuery = vslMatchQuery.or(`id.eq.${lookupId},custom_fields->>balance_ref_id.eq.${lookupId},custom_fields->>balance_ref_id.eq.${current.invoice_id}`);
      } else {
        vslMatchQuery = vslMatchQuery.or(`custom_fields->>balance_ref_id.eq.${lookupId},custom_fields->>balance_ref_id.eq.${current.invoice_id}`);
      }
      const { data: vslMatch } = await vslMatchQuery.maybeSingle();

      if (vslMatch) {
        const cf = vslMatch.custom_fields || {};
        const nowIso = new Date().toISOString();
        const nowFormatted = new Date().toLocaleString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
          timeZone: "Asia/Kolkata",
        });

        cf.balance_amount = current.balance_amount;
        cf.balance_status = current.status;
        if (current.payment_link_id || current.razorpay_payment_link_id) {
          cf.payment_link_id = current.payment_link_id || current.razorpay_payment_link_id;
          cf.razorpay_payment_link_id = cf.payment_link_id;
        }
        if (current.payment_link_url || current.razorpay_payment_link_url) {
          cf.payment_link_url = current.payment_link_url || current.razorpay_payment_link_url;
          cf.razorpay_payment_link_url = cf.payment_link_url;
        }
        if (current.last_reminder_sent_at) cf.last_reminder_sent_at = current.last_reminder_sent_at;
        if (action === "CANCEL_LINK") {
          delete cf.payment_link_id;
          delete cf.payment_link_url;
          delete cf.razorpay_payment_link_id;
          delete cf.razorpay_payment_link_url;
        }

        // Structured payment history array in custom_fields
        if (!Array.isArray(cf.payment_history)) {
          cf.payment_history = [];
        }
        const isFinal = Boolean(body.isFinalSettlement);
        const concession = Number(body.concessionAmount || 0);

        if (action === "RECORD_PAYMENT") {
          cf.payment_history.push({
            amount: Number(amountReceived || current.paid_amount),
            concession: concession > 0 ? concession : undefined,
            is_final_settlement: isFinal,
            method: current.payment_method || "Cashfree QR (Verified)",
            timestamp: nowIso,
            note: settlementNote || (isFinal ? `Final settlement: Received ₹${amountReceived}, waived ₹${concession} concession` : "Balance payment cleared"),
          });
        }

        // Check if fully settled
        const isSettled = current.status === "settled" || current.balance_amount <= 0 || isFinal;
        if (isSettled) {
          cf.settled_at = nowIso;
          cf.is_full_payment = true;
          cf.balance_amount = 0;
          cf.balance_status = "settled";
          cf.settled_payment_method = current.payment_method || "Cash at Counter";
          if (concession > 0) {
            cf.concession_amount = Number(cf.concession_amount || 0) + concession;
          }
        } else if (current.status === "waived_final") {
          cf.settled_at = nowIso;
          cf.is_waived = true;
          cf.balance_amount = 0;
          cf.balance_status = "waived_final";
        }

        // Amount paid should be the full updated paid_amount (e.g. 500 + 179 = 679)
        const updatedAmountPaid = Number(current.paid_amount || vslMatch.amount_paid);
        const expAmt = Number(cf.expected_amount) || Number(vslMatch.expected_amount) || (Number(vslMatch.weight_kg) * Number(vslMatch.rate_per_kg));
        const updatedDiscount = Math.max(0, expAmt - updatedAmountPaid);

        // Payment mode update (e.g. Cash, JK Bank Online, Cashfree Online, Split)
        let updatedMode = vslMatch.payment_mode || "Cash";
        const wasCredit = updatedMode.toLowerCase().includes("credit") || updatedMode.toLowerCase().includes("khata");
        const hadCash = updatedMode.toLowerCase().includes("cash") && !wasCredit;
        const methodStr = (current.payment_method || "").toLowerCase();
        const isOnlinePay = methodStr.includes("qr") || methodStr.includes("online") || methodStr.includes("cashfree") || methodStr.includes("razorpay") || methodStr.includes("jk bank") || methodStr.includes("mpay");
        const isCashPay = methodStr.includes("cash") && !methodStr.includes("cashfree");

        if (isSettled) {
          if (wasCredit) {
            // Customer settled their Khata in full!
            if (isCashPay) {
              updatedMode = "Cash";
            } else if (current.payment_method?.includes("JK Bank")) {
              updatedMode = "JK Bank Online";
            } else if (current.payment_method?.includes("Cashfree") || current.payment_method?.includes("Razorpay")) {
              updatedMode = "Cashfree Online";
            } else if (isOnlinePay) {
              updatedMode = current.payment_method || "Online Payment";
            } else {
              updatedMode = current.payment_method || "Cash";
            }
          } else if (hadCash && isOnlinePay) {
            updatedMode = (current.payment_method?.includes("Cashfree") || current.payment_method?.includes("Razorpay"))
              ? "Split (Cash + Cashfree)"
              : "Split (Cash + JK Bank)";
            cf.is_split = true;
            const existingCash = Number(vslMatch.amount_paid || 0);
            cf.cash_portion = existingCash > 0 ? existingCash : Math.round(updatedAmountPaid / 2);
            cf.online_portion = Math.max(0, updatedAmountPaid - cf.cash_portion);
          } else if (current.payment_method) {
            updatedMode = current.payment_method;
          }
        }

        // Timestamped audit note
        let updatedNotes = vslMatch.notes || "";
        if (action === "RECORD_PAYMENT" && (Number(amountReceived || 0) > 0 || isFinal)) {
          const noteText = isFinal && concession > 0
            ? `[FINAL SETTLEMENT ✓: ₹${amountReceived} paid via ${current.payment_method || "Cash"} on ${nowFormatted} (₹${concession} conceded as round-off discount)]`
            : isSettled
            ? `[FULL PAYMENT ✓: ₹${amountReceived} paid via ${current.payment_method || "QR"} on ${nowFormatted}]`
            : `[PARTIAL PAYMENT: ₹${amountReceived} paid via ${current.payment_method || "QR"} on ${nowFormatted} - Remaining: ₹${current.balance_amount}]`;
          updatedNotes = updatedNotes ? `${updatedNotes} | ${noteText}` : noteText;
        } else if (action === "SETTLE_FINAL_WAIVER") {
          const noteText = `[WAIVED AS FINAL SETTLEMENT on ${nowFormatted}: ${settlementNote || "Concession agreed"}]`;
          updatedNotes = updatedNotes ? `${updatedNotes} | ${noteText}` : noteText;
        }

        await supabase
          .from("vending_sales_log")
          .update({
            amount_paid: updatedAmountPaid,
            discount_amount: updatedDiscount,
            payment_mode: updatedMode,
            notes: updatedNotes,
            custom_fields: cf,
            updated_at: nowIso,
          })
          .eq("id", vslMatch.id);

        // Also update fallback cache vending_log_data in app_settings
        try {
          const { data: setRow } = await supabase
            .from("app_settings")
            .select("value")
            .eq("key", "vending_log_data")
            .single();

          if (setRow?.value) {
            const list = JSON.parse(setRow.value);
            const idx = list.findIndex(
              (x: any) =>
                x.id === vslMatch.id ||
                x.custom_fields?.balance_ref_id === lookupId ||
                x.custom_fields?.balance_ref_id === current.invoice_id
            );
            if (idx >= 0) {
              list[idx].amount_paid = updatedAmountPaid;
              list[idx].discount_amount = updatedDiscount;
              list[idx].payment_mode = updatedMode;
              list[idx].notes = updatedNotes;
              list[idx].custom_fields = cf;
              list[idx].updated_at = nowIso;
              await supabase.from("app_settings").upsert(
                {
                  key: "vending_log_data",
                  value: JSON.stringify(list.slice(0, 1000)),
                  updated_at: nowIso,
                },
                { onConflict: "key" }
              );
            }
          }
        } catch (_) {}
      }
    } catch (e) {
      console.warn("Could not sync vending_sales_log balance update:", e);
    }

    return NextResponse.json({ success: true, record: current });
  } catch (err: any) {
    console.error("PATCH /api/customer-balance error:", err);
    return NextResponse.json({ success: false, error: err?.message || "Failed to update balance" }, { status: 500 });
  }
}

/**
 * DELETE /api/customer-balance
 * Removes a balance record
 */
export async function DELETE(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });

    const cleanDigits = String(id).replace(/\D/g, "");

    // 1. Delete from customer_balances table
    try {
      if (isUUID(id)) {
        await supabase
          .from("customer_balances")
          .delete()
          .or(`id.eq.${id},invoice_id.eq.${id}`);
      } else {
        await supabase
          .from("customer_balances")
          .delete()
          .or(`invoice_id.eq.${id},invoice_id.eq.UT-INV-${cleanDigits}`);
      }
    } catch (_) {}

    // 2. Clear balance metadata from invoices table so it is dismissed from Khata, BUT PRESERVE THE INVOICE RECORD ITSELF!
    try {
      const { data: invRows } = await supabase
        .from("invoices")
        .select("id, data")
        .or(cleanDigits ? `id.eq.${cleanDigits},id.eq.${id}` : `id.eq.${id}`)
        .limit(5);

      if (invRows && invRows.length > 0) {
        for (const row of invRows) {
          const invData = typeof row.data === "object" ? row.data : JSON.parse(row.data || "{}");
          invData.balanceAmount = 0;
          invData.balanceStatus = "dismissed_khata";
          await supabase
            .from("invoices")
            .update({ data: invData })
            .eq("id", row.id);
        }
      }
    } catch (invErr) {
      console.warn("Could not clear balance in invoices table:", invErr);
    }

    // 3. Delete from app_settings fallback
    const cached = await getFallbackBalances();
    const filtered = cached.filter((r) => {
      const rDigits = String(r.invoice_id || r.id).replace(/\D/g, "");
      return r.id !== id && r.invoice_id !== id && (cleanDigits ? rDigits !== cleanDigits : true);
    });
    await saveFallbackBalances(filtered);

    // 4. Also sync delete/clear in vending_sales_log
    try {
      let vslDelQuery = supabase.from("vending_sales_log").select("id, custom_fields");
      if (isUUID(id)) {
        vslDelQuery = vslDelQuery.or(`id.eq.${id},custom_fields->>balance_ref_id.eq.${id}`);
      } else {
        vslDelQuery = vslDelQuery.eq("custom_fields->>balance_ref_id", id);
      }
      const { data: vslMatch } = await vslDelQuery.maybeSingle();

      if (vslMatch) {
        const cf = vslMatch.custom_fields || {};
        cf.balance_amount = 0;
        cf.balance_status = "none";
        await supabase
          .from("vending_sales_log")
          .update({ custom_fields: cf })
          .eq("id", vslMatch.id);
      }
    } catch (_) {}

    return NextResponse.json({ success: true, message: "Record deleted" });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Failed to delete" }, { status: 500 });
  }
}
