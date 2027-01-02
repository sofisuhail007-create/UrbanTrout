import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import { requireSuperAdminAuth } from "@/lib/adminAuth";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";

async function getTelegramChatId(): Promise<string> {
  try {
    const { data } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "telegram_chat_id")
      .maybeSingle();
    if (data?.value) return String(data.value);
  } catch (_) {}
  return process.env.TELEGRAM_CHAT_ID || "";
}

async function sendTelegramDocument(chatId: string, filename: string, content: string, caption: string) {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`;
  const formData = new FormData();
  formData.append("chat_id", chatId);
  formData.append("caption", caption);
  formData.append("parse_mode", "HTML");
  const blob = new Blob([content], { type: "application/json" });
  formData.append("document", blob, filename);
  const res = await fetch(url, { method: "POST", body: formData });
  return res.json();
}

async function sendTelegramText(chatId: string, text: string) {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  return res.json();
}

function timingSafeMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Shared backup execution handler.
 * Runs on BOTH GET and POST requests.
 * Requires Vercel Cron Authorization (`Bearer <CRON_SECRET>`) or Super Admin authentication.
 */
async function executeBackup(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET || process.env.ADMIN_API_SECRET;
  const authHeader = req.headers.get("authorization") || "";
  const tokenHeader = req.headers.get("x-admin-token") || "";

  let isAuthorized =
    timingSafeMatch(authHeader, cronSecret ? `Bearer ${cronSecret}` : null) ||
    timingSafeMatch(tokenHeader, cronSecret);

  if (!isAuthorized) {
    const adminError = await requireSuperAdminAuth(req);
    if (!adminError) {
      isAuthorized = true;
    }
  }

  if (!isAuthorized) {
    return NextResponse.json(
      {
        success: false,
        error: "Unauthorized",
      },
      { status: 401 }
    );
  }

  if (!BOT_TOKEN) {
    return NextResponse.json(
      { success: false, error: "TELEGRAM_BOT_TOKEN is not configured on the server." },
      { status: 500 }
    );
  }

  const nowIST = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date());

  const dateLabel = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  try {
    const chatId = await getTelegramChatId();

    // Query real Supabase tables & settings (paginated past 1,000-row cap for vending_sales_log)
    const [
      vendingEntries,
      { data: customerBalances },
      { data: inventoryEntries },
      { data: settingsRows },
      { data: fallbackRow },
    ] = await Promise.all([
      (async () => {
        const rows: any[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase
            .from("vending_sales_log")
            .select("*")
            .order("entry_date", { ascending: false })
            .order("created_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, from + 999);
          if (error) break;
          if (Array.isArray(data) && data.length > 0) rows.push(...data);
          if (!data || data.length < 1000) break;
        }
        return rows;
      })(),
      supabase.from("customer_balances").select("*").order("created_at", { ascending: false }),
      supabase.from("inventory").select("*"),
      supabase.from("app_settings").select("*"),
      supabase.from("app_settings").select("value").eq("key", "vending_log_data").maybeSingle(),
    ]);

    // Merge primary vending log table with fallback storage if any
    const fallbackEntries = fallbackRow?.value ? JSON.parse(fallbackRow.value) : [];
    const allVendingMap = new Map<string, any>();
    for (const e of fallbackEntries) {
      if (e?.id) allVendingMap.set(e.id, e);
    }
    for (const e of vendingEntries || []) {
      if (e?.id) allVendingMap.set(e.id, e);
    }
    const allVending = Array.from(allVendingMap.values());

    // Assemble unified Customer Balances (merging customer_balances table, fallback, and vending sales custom_fields)
    const balancesMap = new Map<string, any>();
    for (const b of customerBalances || []) {
      const key = b?.invoice_id || b?.id;
      if (key) balancesMap.set(key, b);
    }

    // Also harvest any balances directly recorded in vending_sales_log
    for (const v of allVending) {
      const cf = v?.custom_fields;
      if (cf && (cf.balance_amount !== undefined || cf.balance_status)) {
        const bal = Number(cf.balance_amount || 0);
        const status = cf.balance_status || (bal > 0 ? "pending" : "settled");
        const refId = cf.balance_ref_id || `VL-${(v.entry_date || "").replace(/\D/g, "")}-${(v.id || "").slice(-4)}`;
        if (!balancesMap.has(refId) && (bal > 0 || status === "waived_final" || status === "settled")) {
          const w = Number(v.weight_kg || 0);
          const rate = Number(v.rate_per_kg || 0);
          const exp = Number(cf.expected_amount) || Math.round(w * rate);
          balancesMap.set(refId, {
            id: v.id,
            invoice_id: refId,
            customer_name: cf.customer_name || "Counter Customer",
            customer_phone: cf.customer_phone || "N/A",
            total_amount: exp,
            paid_amount: Number(v.amount_paid || 0),
            balance_amount: bal,
            status,
            payment_method: v.payment_mode || "Cash",
            settlement_note: v.notes ? `Vending: ${v.notes}` : undefined,
            created_at: v.created_at || new Date().toISOString(),
          });
        }
      }
    }
    const allBalances = Array.from(balancesMap.values());

    const pendingBalances = allBalances.filter(
      (b) => b.status === "pending" && Number(b.balance_amount || 0) > 0
    );
    const pendingCount = pendingBalances.length;
    const totalPendingAmt = pendingBalances.reduce(
      (sum, b) => sum + Number(b.balance_amount || 0),
      0
    );
    const settledCount = allBalances.filter(
      (b) => b.status === "settled" || b.status === "waived_final" || Number(b.balance_amount || 0) <= 0
    ).length;

    // Filter out sensitive secrets, owner-only ledgers, ephemereal checkout contexts, and push keys before Telegram upload
    const isExcludedBackupSetting = (key: string): boolean => {
      const k = String(key || "").toLowerCase();
      return (
        k === "google_places_api_key" ||
        k === "push_subscriptions_data" ||
        k === "admin_whitelist" ||
        k === "staff_permissions" ||
        k === "telegram_chat_id" ||
        k.startsWith("owner_") ||
        k.startsWith("worker_salary_") ||
        k.startsWith("cf_order_ctx_") ||
        k.startsWith("cf_short_") ||
        k.startsWith("pay_lock_") ||
        k.startsWith("tg_lock_") ||
        k.startsWith("order_pool_lock_") ||
        k === "remote_invoices_cache" ||
        k === "whatsapp_dispatch_queue"
      );
    };

    const safeSettingsRows = (settingsRows || []).filter((r: any) => r?.key && !isExcludedBackupSetting(r.key));

    const backupPayload = {
      backup_metadata: {
        generated_at_ist: nowIST,
        date: dateLabel,
        source: "Urban Trout Admin — Automated Nightly Backup",
        version: "2.3",
        record_counts: {
          vending_log: allVending.length,
          customer_balances_total: allBalances.length,
          customer_balances_pending: pendingCount,
          customer_balances_outstanding_rs: totalPendingAmt,
          customer_balances_settled: settledCount,
          inventory: (inventoryEntries || []).length,
          app_settings: safeSettingsRows.length,
        },
        restore_instructions:
          "To restore database: Recreate Supabase tables and import the JSON objects into vending_sales_log, customer_balances, inventory, and safe app_settings respectively.",
      },
      vending_sales_log: allVending,
      customer_balances: allBalances,
      inventory: inventoryEntries || [],
      app_settings: safeSettingsRows,
    };

    const jsonString = JSON.stringify(backupPayload, null, 2);
    const filename = `urban_trout_backup_${dateLabel}.json`;
    const { record_counts } = backupPayload.backup_metadata;

    const khataSummary =
      pendingCount > 0
        ? `<b>${pendingCount} pending</b> (₹${totalPendingAmt.toLocaleString("en-IN")} due)${
            settledCount > 0 ? ` • ${settledCount} settled` : ""
          }`
        : `<b>0 pending</b> (All clear ✓)${settledCount > 0 ? ` • ${settledCount} settled` : ""}`;

    const caption =
      `🔒 <b>URBAN TROUT — NIGHTLY DATA BACKUP</b>\n` +
      `📅 <b>Date:</b> ${nowIST} (IST)\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `📊 <b>Vending Sales Log:</b> ${record_counts.vending_log} entries\n` +
      `📒 <b>Customer Khata:</b> ${khataSummary}\n` +
      `🐟 <b>Inventory Items:</b> ${record_counts.inventory} items\n` +
      `⚙️ <b>Configurations & Ledger:</b> ${record_counts.app_settings} settings\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `🛡️ <i>Download this JSON file and keep it safe.\n` +
      `To restore database, send this file to your developer with the prompt:</i>\n\n` +
      `<code>Restore the Urban Trout database from this JSON backup file. Import all entries into Supabase exactly as-is.</code>`;

    const docResult = await sendTelegramDocument(chatId, filename, jsonString, caption);

    if (!docResult?.ok) {
      console.error("[backup] Telegram sendDocument failed:", docResult);
      await sendTelegramText(
        chatId,
        `🔒 <b>URBAN TROUT NIGHTLY BACKUP — ${nowIST}</b>\n` +
          `⚠️ JSON document attachment failed (${docResult?.description || "error"})\n` +
          `Records: ${record_counts.vending_log} vending | ${pendingCount} pending khata (₹${totalPendingAmt}) | ${record_counts.inventory} inv | ${record_counts.app_settings} settings`
      );
      return NextResponse.json(
        { success: false, error: docResult?.description, counts: record_counts },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Backup document sent to Telegram at ${nowIST} IST`,
      filename,
      counts: record_counts,
      telegramMessageId: docResult?.result?.message_id,
    });
  } catch (err: any) {
    console.error("[backup] Execution error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * GET /api/vending-log/backup
 * Vercel Cron sends GET requests!
 */
export async function GET(req: NextRequest) {
  return executeBackup(req);
}

/**
 * POST /api/vending-log/backup
 * Supports manual webhook / admin triggers.
 */
export async function POST(req: NextRequest) {
  return executeBackup(req);
}

