const fs = require("fs");
const path = require("path");
const https = require("https");
const dotenv = require("dotenv");

// Load environment variables
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;

// Owner/test identities excluded from real customer order & revenue reporting
const OWNER_AND_TEST_PHONES = new Set(["7006604148"]);

/** Return current IST calendar date string (YYYY-MM-DD). */
function getISTDate(date = new Date()) {
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istDate = new Date(date.getTime() + istOffset);
  return istDate.toISOString().split("T")[0];
}

/** Shared HTTPS GET helper for Supabase REST JSON queries. */
function fetchSupabaseJson(endpointPath, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return resolve([]);
    const req = https.get(SUPABASE_URL + endpointPath, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`
      }
    }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          resolve(Array.isArray(parsed) ? parsed : []);
        } catch (_) {
          resolve([]);
        }
      });
    });
    req.on("error", () => resolve([]));
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve([]);
    });
  });
}

/** Fetch Supabase Farm POS entries (vending_sales_log) for a given IST date. */
function fetchSupabaseSales(dateStr) {
  return fetchSupabaseJson(`/rest/v1/vending_sales_log?entry_date=eq.${dateStr}&order=created_at.asc`);
}

/** Fetch Supabase online/website orders created within the IST calendar day window. */
function fetchSupabaseOrders(dateStr) {
  const startUtc = new Date(`${dateStr}T00:00:00+05:30`).toISOString();
  const endUtc = new Date(`${dateStr}T23:59:59.999+05:30`).toISOString();
  return fetchSupabaseJson(`/rest/v1/orders?created_at=gte.${encodeURIComponent(startUtc)}&created_at=lte.${encodeURIComponent(endUtc)}&order=created_at.asc`);
}

/** Fetch Live Aquarium Stock Summary from API. */
function fetchLiveAquariumStock() {
  return new Promise((resolve) => {
    const req = https.get("https://urbantrout.in/api/aquarium-stock", { timeout: 6000 }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          resolve(parsed?.liveSummary || { remainingKg: 0, isOutOfStock: false });
        } catch (_) {
          resolve({ remainingKg: 0, isOutOfStock: false });
        }
      });
    });
    req.on("error", () => resolve({ remainingKg: 0, isOutOfStock: false }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ remainingKg: 0, isOutOfStock: false });
    });
  });
}

// Send single chunk to Telegram
function sendSingleTelegramMessage(htmlText) {
  return new Promise((resolve, reject) => {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
      return reject(new Error("Telegram Bot Token or Chat ID missing."));
    }
    const payload = JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: htmlText,
      parse_mode: "HTML",
      disable_web_page_preview: true
    });

    const options = {
      hostname: "api.telegram.org",
      port: 443,
      path: `/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(body);
          if (parsed.ok) {
            resolve(parsed);
          } else {
            reject(new Error(`Telegram API Error: ${parsed.description || body}`));
          }
        } catch (e) {
          reject(new Error(`Failed to parse Telegram response: ${e.message}`));
        }
      });
    });

    req.on("error", (e) => reject(e));
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error("Telegram API request timed out"));
    });
    req.write(payload);
    req.end();
  });
}

// Send message to Telegram with automatic safe chunking (<3900 chars)
async function sendTelegramMessage(htmlText) {
  if (htmlText.length <= 3900) {
    return sendSingleTelegramMessage(htmlText);
  }

  const chunks = [];
  let remaining = htmlText;

  while (remaining.length > 0) {
    if (remaining.length <= 3900) {
      chunks.push(remaining);
      break;
    }
    let splitIdx = remaining.lastIndexOf("\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n", 3900);
    if (splitIdx === -1 || splitIdx < 1500) {
      splitIdx = remaining.lastIndexOf("\n\n", 3900);
    }
    if (splitIdx === -1 || splitIdx < 1500) {
      splitIdx = remaining.lastIndexOf("\n", 3900);
    }
    if (splitIdx === -1) {
      splitIdx = 3900;
    }
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }

  let lastRes = null;
  for (let i = 0; i < chunks.length; i++) {
    lastRes = await sendSingleTelegramMessage(chunks[i]);
    if (i < chunks.length - 1) {
      await new Promise(r => setTimeout(r, 600));
    }
  }
  return lastRes;
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function parseOrderAmount(amt) {
  if (typeof amt === "number" && Number.isFinite(amt)) return amt;
  if (typeof amt === "string") {
    const match = amt.match(/₹?\s*([\d,]+)/);
    if (match) return parseInt(match[1].replace(/,/g, ""), 10) || 0;
  }
  return 0;
}

function parseOrderKg(items) {
  if (!items) return 0;
  if (Array.isArray(items)) {
    return items.reduce((sum, item) => {
      if (!item || typeof item !== "object") return sum;
      const w = Number(item.actualWeight ?? item.orderedWeightKg ?? item.weightKg ?? item.quantity ?? 0);
      return sum + (Number.isFinite(w) ? w : 0);
    }, 0);
  }
  const kgMatch = String(items).match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kgs)\b/i);
  return kgMatch ? parseFloat(kgMatch[1]) : 0;
}

function toIstDateSafe(val) {
  if (!val) return null;
  const d = new Date(val);
  if (isNaN(d.getTime())) return null;
  return getISTDate(d);
}

function normalizePhone10(val) {
  const digits = String(val || "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) return digits;
  if (digits.length >= 11 && /^91[6-9]\d{9}$/.test(digits.slice(-12))) return digits.slice(-10);
  return digits.length >= 10 && /^[6-9]/.test(digits.slice(-10)) ? digits.slice(-10) : "";
}

function normalizeCustomerNameForMatch(name) {
  const base = String(name || "")
    .split(/\s+-\s+/)[0]
    .replace(/^(?:mr|mrs|ms|dr|adv|er|shri|sri)\.?\s+/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (base.length < 5 || /^(?:customer|srinagar|unknown|suhail|admin|test)$/.test(base)) return "";
  return base;
}

function extractOrderRefsFromText(text) {
  const refs = new Set();
  const str = String(text || "");
  for (const m of str.matchAll(/#?(UT-(?:WA|PAY|CF)-[A-Z0-9-]+|CFPay_[A-Za-z0-9_]+)/gi)) {
    refs.add(m[1].toUpperCase());
  }
  for (const m of str.matchAll(/Cashfree:\s*(\d{6,})/gi)) {
    refs.add(`CF:${m[1]}`);
  }
  return [...refs];
}

function isOwnerOrTestOrder({ id = "", phone10 = "", name = "", orderRef = "", amount = 0, isTest = false } = {}) {
  const idStr = String(id || "");
  const refStr = String(orderRef || "").toUpperCase();
  const cleanName = String(name || "").trim().toLowerCase();
  if (isTest || idStr.startsWith("test_") || idStr.includes("174637916885151")) return true;
  if (refStr.startsWith("UT-CF-VERIFY")) return true;
  if (/^(?:9900\d{6}|99060000\d{2})$/.test(phone10)) return true;
  if (OWNER_AND_TEST_PHONES.has(phone10) || idStr === "7006604148" || idStr.startsWith("917006604148")) {
    // Owner phone orders are test links unless explicitly named for another person with real value
    if (!cleanName || /^(?:suhail|customer|test|owner|admin)$/.test(cleanName) || amount <= 50 || refStr.startsWith("UT-")) {
      return true;
    }
  }
  return false;
}

/**
 * Splits a Supabase vending_sales_log entry accurately into Cash, Online Bank channel,
 * Split portions, and Credit/Khata dues matching the admin POS dashboard KPI rules.
 */
function splitVendingEntryPayment(entry) {
  const paid = Number(entry?.amount_paid || 0) || 0;
  const exp = Number(entry?.expected_amount || entry?.custom_fields?.expected_amount || 0) || 0;
  const cf = entry?.custom_fields || {};
  const bal = Number(cf.balance_amount || 0) || 0;
  const modeRaw = String(entry?.payment_mode || "Cash").trim();
  const modeStr = modeRaw.toLowerCase();
  const onlineChanRaw = String(cf.online_channel || "").toLowerCase();

  const isPendingBal = cf.balance_status === "pending" || bal > 0;
  const isCredit = modeStr.includes("credit") || modeStr.includes("khata") || isPendingBal;
  const isSplit = modeStr.includes("split") || Boolean(cf.is_split);

  const resolveChannel = () => {
    if (onlineChanRaw.includes("jk") || modeStr.includes("jk") || modeStr.includes("mpay")) return "jkBank";
    if (onlineChanRaw.includes("cashfree") || modeStr.includes("cashfree") || onlineChanRaw.includes("razorpay") || modeStr.includes("razorpay")) return "cashfree";
    return "hdfc";
  };

  let cashAmt = 0;
  let onlineAmt = 0;
  let onlineChannel = null;
  let creditDueAmt = isCredit ? (bal > 0 ? bal : (paid === 0 ? exp : Math.max(0, exp - paid))) : 0;

  if (isSplit && paid > 0) {
    let cashPart = Number(cf.cash_portion);
    if (isNaN(cashPart) || cashPart <= 0) {
      const cashMatch = String(entry?.notes || "").match(/cash[:\s]+[₹Rs.\s]*(\d+)/i);
      cashPart = cashMatch ? Number(cashMatch[1]) : Math.round(paid / 2);
    }
    cashAmt = Math.min(paid, Math.max(0, cashPart));
    onlineAmt = Number(cf.online_portion);
    if (isNaN(onlineAmt) || onlineAmt < 0) onlineAmt = Math.max(0, paid - cashAmt);
    onlineChannel = resolveChannel();
  } else if (modeStr === "cash" && paid > 0) {
    cashAmt = paid;
  } else if (paid > 0 && !isCredit) {
    onlineAmt = paid;
    onlineChannel = resolveChannel();
  }

  let shortMode = modeRaw;
  if (/^hdfc\s*bank\s*online$/i.test(modeRaw)) shortMode = "HDFC";
  else if (/^cashfree\s*online$/i.test(modeRaw)) shortMode = "Cashfree";
  else if (/^jk\s*bank\s*online$/i.test(modeRaw)) shortMode = "J&K Bank";
  else if (/^razorpay\s*online$/i.test(modeRaw)) shortMode = "Razorpay";

  return {
    paid,
    cashAmt,
    onlineAmt,
    onlineChannel,
    creditDueAmt,
    isCredit,
    isSplit,
    shortMode
  };
}

/**
 * Pure reconciliation engine: treats Supabase vending_sales_log as authoritative weighed POS ledger,
 * separates Counter vs POS Express Deliveries, removes owner/test entries, and deduplicates
 * WhatsApp/Website orders so paid orders are never counted twice.
 */
function reconcileDailyBriefingData({
  dateStr,
  storeSales = [],
  onlineOrdersDb = [],
  customerOrders = {},
  chatMetadata = {}
}) {
  const posCounterSales = [];
  const posDeliverySales = [];
  const posMatchedPhones = new Set();
  const posMatchedRefs = new Set();
  const posMatchedNames = new Set();

  let posKg = 0;
  let posRevenue = 0;
  let posCounterKg = 0;
  let posCounterRevenue = 0;
  let posDeliveryKg = 0;
  let posDeliveryRevenue = 0;
  let posDeliveryRiderPayout = 0;

  let posCash = 0;
  let posCashCount = 0;
  let posOnline = 0;
  let posOnlineCount = 0;
  let posHdfc = 0;
  let posCashfree = 0;
  let posJkBank = 0;
  let posCreditDue = 0;
  let posCreditCount = 0;

  for (const s of Array.isArray(storeSales) ? storeSales : []) {
    if (!s || typeof s !== "object") continue;
    const cf = s.custom_fields || {};
    const kg = Number(s.weight_kg || 0) || 0;
    const paid = Number(s.amount_paid || 0) || 0;
    const isDelivery = Boolean(cf.is_delivery || String(cf.order_channel || "").toLowerCase() === "delivery");
    const paySplit = splitVendingEntryPayment(s);

    posKg = Math.round((posKg + kg) * 1000) / 1000;
    posRevenue += paid;

    if (paySplit.cashAmt > 0) {
      posCash += paySplit.cashAmt;
      posCashCount += 1;
    }
    if (paySplit.onlineAmt > 0) {
      posOnline += paySplit.onlineAmt;
      posOnlineCount += 1;
      if (paySplit.onlineChannel === "hdfc") posHdfc += paySplit.onlineAmt;
      else if (paySplit.onlineChannel === "cashfree") posCashfree += paySplit.onlineAmt;
      else if (paySplit.onlineChannel === "jkBank") posJkBank += paySplit.onlineAmt;
    }
    if (paySplit.creditDueAmt > 0) {
      posCreditDue += paySplit.creditDueAmt;
      posCreditCount += 1;
    }

    const rowPhone = normalizePhone10(cf.customer_phone);
    if (rowPhone) posMatchedPhones.add(rowPhone);
    for (const m of String(s.notes || "").matchAll(/\b(?:91)?([6-9]\d{9})\b/g)) {
      posMatchedPhones.add(m[1]);
    }
    for (const ref of extractOrderRefsFromText(s.notes)) {
      posMatchedRefs.add(ref);
    }
    const normCustName = normalizeCustomerNameForMatch(cf.customer_name);
    if (normCustName) posMatchedNames.add(normCustName);

    const record = {
      time: s.entry_time || "",
      kg,
      productType: s.product_type || "Gutted",
      amount: paid,
      shortMode: paySplit.shortMode,
      isSplit: paySplit.isSplit,
      cashAmt: paySplit.cashAmt,
      onlineAmt: paySplit.onlineAmt,
      creditDueAmt: paySplit.creditDueAmt,
      customerName: cf.customer_name ? String(cf.customer_name).trim() : "",
      area: cf.delivery_area ? String(cf.delivery_area).trim() : "",
      phone: rowPhone,
      notes: s.notes ? String(s.notes).trim() : ""
    };

    if (isDelivery) {
      posDeliverySales.push(record);
      posDeliveryKg = Math.round((posDeliveryKg + kg) * 1000) / 1000;
      posDeliveryRevenue += paid;
      posDeliveryRiderPayout += Number(cf.delivery_rider_payout || cf.delivery_cost_total || 0) || 0;
    } else {
      posCounterSales.push(record);
      posCounterKg = Math.round((posCounterKg + kg) * 1000) / 1000;
      posCounterRevenue += paid;
    }
  }

  // Merge WhatsApp customer_orders.json + Supabase orders for online/advance tracking,
  // strictly excluding owner/test entries & deduplicating against POS vending_sales_log.
  const unloggedPaidOnlineOrders = [];
  const pendingPaymentLinks = [];
  const seenOnlineKeys = new Set();
  let unloggedOnlineRevenue = 0;
  let unloggedOnlineKg = 0;
  let pendingRevenue = 0;

  const isAlreadyInPos = ({ phone10, refs = [], normName = "", dbStatus = "" }) => {
    if (String(dbStatus || "").toLowerCase() === "delivered") return true;
    if (phone10 && posMatchedPhones.has(phone10)) return true;
    if (normName && posMatchedNames.has(normName)) return true;
    for (const r of refs) {
      if (posMatchedRefs.has(r)) return true;
    }
    return false;
  };

  const considerOnlineOrder = ({
    source,
    id,
    orderRef = "",
    name = "Customer",
    phone = "",
    items = "",
    kg = 0,
    amount = 0,
    area = "Express Delivery",
    status = "",
    scheduledSlot = "",
    paidAt = null,
    createdAt = null,
    updatedAt = null,
    isTest = false,
    extraRefsText = ""
  }) => {
    const phone10 = normalizePhone10(phone || id);
    if (isOwnerOrTestOrder({ id, phone10, name, orderRef, amount, isTest })) return;
    if (/(?:cancel|refund|failed|expired)/i.test(String(status || ""))) return;

    const isPaid = source === "supabase_orders"
      ? /^(?:delivered|processing|confirmed|out_for_delivery|paid)$/i.test(String(status || "").trim())
      : Boolean((status && /(?:paid|confirmed|harvest|dispatched|out\s*for\s*delivery|delivered)/i.test(status) && !/unpaid|awaiting|pending/i.test(status)) || paidAt);

    const paidIst = toIstDateSafe(paidAt);
    const createdIst = toIstDateSafe(createdAt);
    const updatedIst = toIstDateSafe(updatedAt);
    const earnedToday = isPaid
      ? (paidIst ? paidIst === dateStr : (createdIst === dateStr || (!createdIst && updatedIst === dateStr)))
      : (createdIst === dateStr);
    if (!earnedToday) return;

    const refs = [...new Set([
      ...(orderRef ? [String(orderRef).toUpperCase()] : []),
      ...extractOrderRefsFromText(extraRefsText)
    ])];
    const normName = normalizeCustomerNameForMatch(name);
    const candidateKeys = [
      ...refs,
      phone10 ? `${phone10}_${amount}_${dateStr}` : "",
      normName ? `${normName}_${amount}_${dateStr}` : ""
    ].filter(Boolean);
    if (candidateKeys.length === 0) candidateKeys.push(`${id}_${amount}_${dateStr}`);
    if (candidateKeys.some((k) => seenOnlineKeys.has(k))) return;
    candidateKeys.forEach((k) => seenOnlineKeys.add(k));

    if (isPaid) {
      if (isAlreadyInPos({ phone10, refs, normName, dbStatus: source === "supabase_orders" ? status : "" })) {
        return; // Already weighed and accounted for in Supabase POS vending_sales_log
      }
      const isPaymentOnly = kg === 0 && /payment\s*only/i.test(String(items || ""));
      unloggedPaidOnlineOrders.push({
        source,
        orderRef: refs[0] || orderRef || "",
        name: name || "Customer",
        phone: phone10 || phone || id,
        kg,
        amount,
        area: area || "Express Delivery",
        scheduledSlot: scheduledSlot || "",
        status,
        isPaymentOnly
      });
      unloggedOnlineRevenue += amount;
      unloggedOnlineKg = Math.round((unloggedOnlineKg + kg) * 1000) / 1000;
    } else if (createdIst === dateStr && amount > 0) {
      pendingPaymentLinks.push({
        orderRef: refs[0] || orderRef || "",
        name: name || "Customer",
        phone: phone10 || phone || id,
        kg,
        amount,
        area: area || "Srinagar"
      });
      pendingRevenue += amount;
    }
  };

  // Prioritize Supabase orders first (authoritative Cashfree/website state)
  for (const dbOrd of Array.isArray(onlineOrdersDb) ? onlineOrdersDb : []) {
    if (!dbOrd || typeof dbOrd !== "object") continue;
    const addr = String(dbOrd.customer_address || "");
    const slotMatch = addr.match(/Slot:\s*([^|]+)/i);
    considerOnlineOrder({
      source: "supabase_orders",
      id: dbOrd.id,
      orderRef: `WEB-${dbOrd.order_number || dbOrd.id}`,
      name: dbOrd.customer_name || "Customer",
      phone: dbOrd.customer_phone || "",
      items: dbOrd.items,
      kg: parseOrderKg(dbOrd.items),
      amount: parseOrderAmount(dbOrd.total),
      area: dbOrd.customer_locality || "Express Delivery",
      status: dbOrd.status,
      scheduledSlot: slotMatch ? slotMatch[1].trim() : "",
      paidAt: dbOrd.created_at,
      createdAt: dbOrd.created_at,
      extraRefsText: addr
    });
  }

  for (const [id, o] of Object.entries(customerOrders || {})) {
    if (!o || typeof o !== "object") continue;
    const pushWa = (entry) => {
      if (!entry || typeof entry !== "object") return;
      considerOnlineOrder({
        source: "customer_orders",
        id,
        orderRef: entry.orderRef || "",
        name: entry.name || "Customer",
        phone: entry.phone || id,
        items: entry.items || "",
        kg: parseOrderKg(entry.items),
        amount: parseOrderAmount(entry.amount),
        area: entry.deliveryArea || (entry.distanceKm ? `~${entry.distanceKm} km` : "Express Delivery"),
        status: entry.status,
        scheduledSlot: entry.scheduledSlot || "",
        paidAt: entry.paidAt,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        isTest: entry.isTest,
        extraRefsText: `${entry.orderRef || ""} ${entry.amount || ""}`
      });
    };
    pushWa(o);
    if (Array.isArray(o.pastOrders)) {
      for (const po of o.pastOrders) pushWa(po);
    }
  }

  // Filter WhatsApp inquiries & locality footprint (IST date & phone-deduped)
  const uniqueChats = new Map();
  for (const [jid, m] of Object.entries(chatMetadata || {})) {
    if (!m || typeof m !== "object") continue;
    if (/^(?:7006604148|174637916885151)/.test(jid) || String(m.phone || "").endsWith("7006604148") || jid.startsWith("test_")) continue;
    const t = m.lastUserMsgTime || m.lastBotMsgTime || m.lastHumanMsgTime;
    if (toIstDateSafe(t) !== dateStr) continue;

    const raw10 = normalizePhone10(m.phone) || (String(jid).includes("@lid") ? "" : normalizePhone10(jid));
    const dedupKey = raw10 || jid;
    const prev = uniqueChats.get(dedupKey);
    uniqueChats.set(dedupKey, {
      localityName: m.localityName || prev?.localityName || null
    });
  }

  const totalActiveChats = uniqueChats.size;
  const localityFrequency = {};
  for (const c of uniqueChats.values()) {
    if (c.localityName && !/^(?:srinagar|kashmir|area pending)$/i.test(c.localityName.trim())) {
      localityFrequency[c.localityName] = (localityFrequency[c.localityName] || 0) + 1;
    }
  }
  const topLocalities = Object.entries(localityFrequency)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([loc, count]) => `${escapeHtml(loc)} (${count})`)
    .join(", ") || "General Srinagar Inquiries";

  const totalReceivedToday = posRevenue + unloggedOnlineRevenue;

  return {
    dateStr,
    posCounterSales,
    posDeliverySales,
    unloggedPaidOnlineOrders,
    pendingPaymentLinks,
    posKg,
    posRevenue,
    posCounterKg,
    posCounterRevenue,
    posDeliveryKg,
    posDeliveryRevenue,
    posDeliveryRiderPayout,
    posCash,
    posCashCount,
    posOnline,
    posOnlineCount,
    posHdfc,
    posCashfree,
    posJkBank,
    posCreditDue,
    posCreditCount,
    unloggedOnlineRevenue,
    unloggedOnlineKg,
    pendingRevenue,
    totalReceivedToday,
    totalActiveChats,
    topLocalities
  };
}

/** Round kg cleanly to 2 decimals without IEEE half-up truncation artifacts. */
function fmtKg(val) {
  return (Math.round(((Number(val) || 0) + Number.EPSILON) * 100) / 100).toFixed(2);
}

/** Format verified reconciled daily report into Telegram HTML & WhatsApp plain text. */
function formatBriefingMessages(rec, liveStock) {
  const formattedDate = new Date(`${rec.dateStr}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric"
  });

  const stockKnown = liveStock && liveStock.remainingKg !== undefined && liveStock.remainingKg !== null && !isNaN(Number(liveStock.remainingKg));
  const liveStockKg = stockKnown ? Number(liveStock.remainingKg) : 0;
  const isOutOfStock = Boolean(liveStock?.isOutOfStock || (stockKnown && liveStockKg <= 0));
  const totalPosBills = rec.posCounterSales.length + rec.posDeliverySales.length;

  let msg = `🐟 <b>URBAN TROUT AQUACULTURE</b>\n`;
  msg += `📊 <b>DAILY ORDER &amp; SALES SUMMARY — ${formattedDate.toUpperCase()} (8:00 PM)</b>\n`;
  msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  msg += `🐠 <b>LIVE AQUARIUM STOCK</b>\n`;
  msg += stockKnown
    ? `• <b>Biomass in Tanks:</b> <b>${fmtKg(liveStockKg)} Kg</b> ${isOutOfStock ? "(🔴 OUT OF STOCK)" : "(🟢 Active Stock)"}\n\n`
    : `• <b>Biomass in Tanks:</b> <i>Unavailable (API timeout)</i>\n\n`;

  msg += `📦 <b>VOLUME SOLD TODAY (POS WEIGHED)</b>\n`;
  msg += `• <b>Total Weighed Fish:</b> <b>${fmtKg(rec.posKg)} Kg</b> (${totalPosBills} ${totalPosBills === 1 ? "bill" : "bills"})\n`;
  msg += `  - 🏪 <b>Farm Counter:</b> ${fmtKg(rec.posCounterKg)} Kg (${rec.posCounterSales.length} ${rec.posCounterSales.length === 1 ? "sale" : "sales"} • ₹${rec.posCounterRevenue.toLocaleString("en-IN")})\n`;
  msg += `  - 🛵 <b>Express Deliveries:</b> ${fmtKg(rec.posDeliveryKg)} Kg (${rec.posDeliverySales.length} ${rec.posDeliverySales.length === 1 ? "order" : "orders"} • ₹${rec.posDeliveryRevenue.toLocaleString("en-IN")})\n\n`;

  msg += `💰 <b>REVENUE COLLECTED TODAY</b>\n`;
  msg += `• <b>POS Confirmed Total:</b> <b>₹${rec.posRevenue.toLocaleString("en-IN")}</b>\n`;
  if (rec.posCash > 0 || totalPosBills === 0) {
    msg += `  - 💵 <b>Cash in Drawer:</b> ₹${rec.posCash.toLocaleString("en-IN")}\n`;
  }
  if (rec.posHdfc > 0) msg += `  - 📱 <b>HDFC Bank UPI:</b> ₹${rec.posHdfc.toLocaleString("en-IN")}\n`;
  if (rec.posCashfree > 0) msg += `  - ⚡ <b>Cashfree Online:</b> ₹${rec.posCashfree.toLocaleString("en-IN")}\n`;
  if (rec.posJkBank > 0) msg += `  - 🏦 <b>J&amp;K Bank / mPay:</b> ₹${rec.posJkBank.toLocaleString("en-IN")}\n`;
  if (rec.posCreditDue > 0) {
    msg += `  - 📒 <b>Credit / Khata Due:</b> ₹${rec.posCreditDue.toLocaleString("en-IN")} (${rec.posCreditCount} bills)\n`;
  }
  if (rec.unloggedPaidOnlineOrders.length > 0) {
    msg += `• <b>Paid Online (Advance / Not Yet Weighed):</b> <b>₹${rec.unloggedOnlineRevenue.toLocaleString("en-IN")}</b> (${rec.unloggedPaidOnlineOrders.length} ${rec.unloggedPaidOnlineOrders.length === 1 ? "order" : "orders"} • ${fmtKg(rec.unloggedOnlineKg)} Kg)\n`;
    msg += `• <b>Total Cash + Online Received Today:</b> <b>₹${rec.totalReceivedToday.toLocaleString("en-IN")}</b>\n`;
  }
  msg += `\n`;

  if (rec.posDeliverySales.length > 0) {
    msg += `🛵 <b>EXPRESS DELIVERIES LOG (${rec.posDeliverySales.length})</b>\n`;
    rec.posDeliverySales.forEach((d, idx) => {
      const who = escapeHtml(d.customerName || d.area || "Customer");
      const areaNote = d.area && !d.customerName.toLowerCase().includes(d.area.toLowerCase()) ? ` (${escapeHtml(d.area)})` : "";
      msg += `${idx + 1}. <b>${who}</b>${areaNote} — ${fmtKg(d.kg)} Kg • <b>₹${d.amount.toLocaleString("en-IN")}</b> [${escapeHtml(d.shortMode)}]\n`;
    });
    if (rec.posDeliveryRiderPayout > 0) {
      msg += `• <i>Rider Delivery Payouts: ₹${rec.posDeliveryRiderPayout.toLocaleString("en-IN")}</i>\n`;
    }
    msg += `\n`;
  }

  if (rec.unloggedPaidOnlineOrders.length > 0) {
    msg += `⏳ <b>PAID ONLINE — AWAITING DISPATCH / POS (${rec.unloggedPaidOnlineOrders.length})</b>\n`;
    rec.unloggedPaidOnlineOrders.forEach((u, idx) => {
      const slotNote = u.scheduledSlot ? ` • ${escapeHtml(u.scheduledSlot)}` : "";
      const qtyTxt = u.isPaymentOnly ? "Payment Only" : `${fmtKg(u.kg)} Kg`;
      msg += `${idx + 1}. <b>${escapeHtml(u.name)}</b> (${escapeHtml(u.area)}) — ${qtyTxt} • <b>₹${u.amount.toLocaleString("en-IN")}</b>${slotNote}\n`;
    });
    msg += `\n`;
  }

  if (rec.posCounterSales.length > 0) {
    msg += `🏪 <b>COUNTER BILLS (${rec.posCounterSales.length} • ${fmtKg(rec.posCounterKg)} Kg • ₹${rec.posCounterRevenue.toLocaleString("en-IN")})</b>\n`;
    const maxList = 15;
    rec.posCounterSales.slice(0, maxList).forEach((c, idx) => {
      const custNote = c.customerName ? ` (${escapeHtml(c.customerName)})` : (c.notes ? ` (${escapeHtml(c.notes.slice(0, 28))})` : "");
      const payDesc = c.isSplit
        ? `Split 💵₹${c.cashAmt}+📱₹${c.onlineAmt}`
        : escapeHtml(c.shortMode);
      const timeTag = c.time ? `${escapeHtml(c.time)} — ` : "";
      msg += `${idx + 1}. ${timeTag}${fmtKg(c.kg)} Kg ${escapeHtml(c.productType)}${custNote} • <b>₹${c.amount.toLocaleString("en-IN")}</b> [${payDesc}]\n`;
    });
    if (rec.posCounterSales.length > maxList) {
      msg += `<i>...plus ${rec.posCounterSales.length - maxList} more counter bills</i>\n`;
    }
    msg += `\n`;
  }

  msg += `💬 <b>WHATSAPP LEADS</b>\n`;
  if (rec.pendingPaymentLinks.length > 0) {
    msg += `• <b>Unpaid Payment Links Today:</b> ${rec.pendingPaymentLinks.length} links (₹${rec.pendingRevenue.toLocaleString("en-IN")})\n`;
  }
  msg += `• <b>Active Chats Today:</b> ${rec.totalActiveChats} customer chats\n`;
  msg += `• <b>Top Areas:</b> ${rec.topLocalities}\n\n`;

  msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
  msg += `🌙 <i>Evening Service Closed (8:00 PM)</i>\n`;
  msg += `⚡ <i>Next Morning Live Harvest resumes tomorrow at 8:00 AM</i>`;

  const waText = msg
    .replace(/<b>(.*?)<\/b>/g, "*$1*")
    .replace(/<i>(.*?)<\/i>/g, "_$1_")
    .replace(/&amp;/g, "&")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<");

  return { telegramHtml: msg, whatsAppText: waText };
}

/** Generates the Executive Briefing Data for a given IST date. */
async function generateExecutiveBriefing(targetDateStr = null) {
  const dateStr = targetDateStr || getISTDate();

  const [liveStock, storeSales, onlineOrdersDb] = await Promise.all([
    fetchLiveAquariumStock(),
    fetchSupabaseSales(dateStr),
    fetchSupabaseOrders(dateStr)
  ]);

  const ordersPath = path.join(__dirname, "customer_orders.json");
  let customerOrders = {};
  if (fs.existsSync(ordersPath)) {
    try {
      customerOrders = JSON.parse(fs.readFileSync(ordersPath, "utf8"));
    } catch (_) {}
  }

  const metaPath = path.join(__dirname, "chat_metadata.json");
  let chatMetadata = {};
  if (fs.existsSync(metaPath)) {
    try {
      chatMetadata = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch (_) {}
  }

  const rec = reconcileDailyBriefingData({
    dateStr,
    storeSales,
    onlineOrdersDb,
    customerOrders,
    chatMetadata
  });

  const { telegramHtml, whatsAppText } = formatBriefingMessages(rec, liveStock);

  return {
    dateStr,
    telegramHtml,
    whatsAppText,
    metrics: {
      totalCombinedRevenue: rec.posRevenue,
      totalReceivedToday: rec.totalReceivedToday,
      totalCombinedKg: rec.posKg,
      onlineRevenue: rec.posDeliveryRevenue + rec.unloggedOnlineRevenue,
      onlineOrdersCount: rec.posDeliverySales.length + rec.unloggedPaidOnlineOrders.length,
      posDeliveryRevenue: rec.posDeliveryRevenue,
      posDeliveryOrdersCount: rec.posDeliverySales.length,
      unloggedOnlineRevenue: rec.unloggedOnlineRevenue,
      unloggedOnlineOrdersCount: rec.unloggedPaidOnlineOrders.length,
      storeRevenue: rec.posCounterRevenue,
      storeOrdersCount: rec.posCounterSales.length,
      posCash: rec.posCash,
      posOnline: rec.posOnline,
      totalActiveChats: rec.totalActiveChats
    }
  };
}

/** Dispatches the briefing to Telegram. */
async function sendNightlyBriefing(targetDateStr = null, { skipMarkSent = false } = {}) {
  const briefing = await generateExecutiveBriefing(targetDateStr);
  console.log(`[Nightly Briefing] Dispatching for date ${briefing.dateStr} to Telegram...`);
  const res = await sendTelegramMessage(briefing.telegramHtml);
  console.log(`[Nightly Briefing] ✅ Successfully delivered to Telegram:`, res.result?.message_id);

  // Record last sent date only on scheduled 8 PM runs so #report on-demand never cancels tonight's briefing
  if (!skipMarkSent) {
    const statePath = path.join(__dirname, "last_nightly_report.json");
    fs.writeFileSync(statePath, JSON.stringify({
      lastSentDate: briefing.dateStr,
      sentAt: new Date().toISOString(),
      telegramMessageId: res.result?.message_id,
      metrics: briefing.metrics
    }, null, 2));
  }

  return briefing;
}

module.exports = {
  getISTDate,
  generateExecutiveBriefing,
  sendNightlyBriefing,
  sendTelegramMessage,
  parseOrderAmount,
  parseOrderKg,
  splitVendingEntryPayment,
  reconcileDailyBriefingData,
  formatBriefingMessages
};

if (require.main === module) {
  const cliDate = process.argv[2] && /^\d{4}-\d{2}-\d{2}$/.test(process.argv[2]) ? process.argv[2] : null;
  sendNightlyBriefing(cliDate).then(() => {
    console.log("Nightly Briefing Completed.");
  }).catch((err) => {
    console.error("Nightly Briefing Error:", err);
    process.exit(1);
  });
}
