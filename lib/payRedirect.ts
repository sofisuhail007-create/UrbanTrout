import crypto from "crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const SHORT_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const SHORT_PREFIX = "cf_short_";

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function randomShortCode(length = 5): string {
  const bytes = crypto.randomBytes(length);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += SHORT_ALPHABET[bytes[i] % SHORT_ALPHABET.length];
  }
  return code;
}

/**
 * Maps a long Cashfree link slug (e.g. "Fbchrjiqd9i0_AAAAAAAVSuc") to a short
 * 5-char code in `app_settings` and returns `https://urbantrout.in/p/<code>`.
 * Falls back cleanly to the unshortened slug URL if Supabase is unavailable.
 */
export async function createShortCashfreeUrl(
  cfSlug: string,
  baseOrigin = "https://urbantrout.in"
): Promise<string> {
  const cleanSlug = String(cfSlug || "").trim();
  const base = baseOrigin.replace(/\/+$/, "");
  if (!cleanSlug) return `${base}/shop`;

  try {
    const supabase = getAdminSupabase();
    if (supabase) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const code = randomShortCode(5);
        const { error } = await supabase.from("app_settings").insert({
          key: `${SHORT_PREFIX}${code}`,
          value: cleanSlug,
          description: "Short Cashfree Payment Link Redirect",
          updated_at: new Date().toISOString(),
        });
        if (!error) {
          return `${base}/p/${code}`;
        }
      }
    }
  } catch (err) {
    console.warn("[createShortCashfreeUrl] Fallback to full slug:", err);
  }

  return `${base}/p/${cleanSlug}`;
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildInvalidPaymentLinkResponse(slug: string, requestUrl: string): NextResponse {
  const safeSlug = escapeHtml(slug);
  const waMsg = encodeURIComponent(
    `Hi Urban Trout! My payment link (/p/${slug}) seems invalid or expired. Please send a fresh payment link.`
  );
  const shopUrl = new URL("/shop", requestUrl).toString();
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <title>Payment Link Expired | Urban Trout</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #020617; color: #f8fafc; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .card { width: 100%; max-width: 420px; background: #0f172a; border: 1px solid #1e293b; border-radius: 24px; padding: 28px 24px; text-align: center; box-shadow: 0 24px 48px rgba(0,0,0,0.45); }
    .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.35); color: #fbbf24; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 14px; }
    h1 { font-size: 20px; font-weight: 800; margin: 0 0 10px; color: #ffffff; }
    p { font-size: 14px; line-height: 1.55; color: #94a3b8; margin: 0 0 18px; }
    .ref { display: inline-block; font-family: ui-monospace, monospace; font-size: 12px; color: #cbd5e1; background: #020617; border: 1px solid #1e293b; padding: 5px 10px; border-radius: 8px; margin-bottom: 20px; }
    .btn { display: block; width: 100%; box-sizing: border-box; padding: 13px 16px; border-radius: 14px; font-weight: 800; font-size: 14px; text-decoration: none; margin-top: 10px; }
    .btn-wa { background: #10b981; color: #022c22; }
    .btn-shop { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">Payment Link Unavailable</div>
    <h1>Link Invalid or Expired</h1>
    <p>This payment link is either invalid, expired, or was replaced with a newer link. Please request a fresh link on WhatsApp — never pay an unverified amount.</p>
    <div class="ref">Ref: ${safeSlug}</div>
    <a class="btn btn-wa" href="https://wa.me/918491006127?text=${waMsg}">💬 Request Fresh Payment Link</a>
    <a class="btn btn-shop" href="${escapeHtml(shopUrl)}">🐟 Browse Urban Trout Shop</a>
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}

/**
 * Shared resolver for both `/p/[slug]` and legacy `/pay/[slug]` redirect routes.
 */
export async function resolvePaySlugRedirect(
  requestUrl: string,
  rawSlug: string
): Promise<NextResponse> {
  const cleanSlug = (rawSlug || "").trim();

  if (!cleanSlug) {
    return NextResponse.redirect(new URL("/shop", requestUrl), 307);
  }

  // 1. Short-code lookup in Supabase `app_settings` (e.g. `k7m4p` -> `cf_short_k7m4p`)
  if (/^[a-zA-Z0-9]{4,10}$/.test(cleanSlug) && !cleanSlug.toUpperCase().startsWith("UT-")) {
    try {
      const supabase = getAdminSupabase();
      if (supabase) {
        const { data } = await supabase
          .from("app_settings")
          .select("value")
          .eq("key", `${SHORT_PREFIX}${cleanSlug}`)
          .maybeSingle();

        const targetSlug = typeof data?.value === "string" ? data.value.trim() : "";
        if (targetSlug) {
          return NextResponse.redirect(`https://payments.cashfree.com/links/${targetSlug}`, 307);
        }
      }
    } catch (err) {
      console.warn("[resolvePaySlugRedirect] Short code lookup warning:", err);
    }
  }

  // 2. Direct Cashfree Link Slug (e.g. Fbchrjiqd9i0_AAAAAAAVSuc)
  const isCashfreeSlug = /^[a-zA-Z0-9_\-]{16,}$/.test(cleanSlug);
  if (isCashfreeSlug && !cleanSlug.toUpperCase().startsWith("UT-")) {
    return NextResponse.redirect(`https://payments.cashfree.com/links/${cleanSlug}`, 307);
  }

  // 3. Order Reference Slug (e.g. UT-CF-VERIFY-1, UT-WA-12345, UUID, or numeric order_number)
  const isNumericOrd = /^\d{4,8}$/.test(cleanSlug);
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanSlug);
  const isUtRef = cleanSlug.toUpperCase().startsWith("UT-");

  if (isUtRef || isNumericOrd || isUuid) {
    try {
      const supabase = getAdminSupabase();
      if (supabase) {
        let query = supabase
          .from("orders")
          .select("id, order_number, total, notes, delivery_notes");

        if (isNumericOrd) {
          query = query.eq("order_number", parseInt(cleanSlug, 10));
        } else if (isUuid) {
          query = query.eq("id", cleanSlug);
        } else {
          const safeUt = cleanSlug.replace(/[^a-zA-Z0-9_-]/g, "");
          query = query.or(`notes.ilike.%${safeUt}%,delivery_notes.ilike.%${safeUt}%`);
        }

        const { data: order } = await query.limit(1).maybeSingle();

        if (order) {
          const notesStr = `${order.notes || ""} ${order.delivery_notes || ""}`;
          const cfMatch = notesStr.match(/https:\/\/payments\.cashfree\.com\/links\/([a-zA-Z0-9_\-]+)/i);
          if (cfMatch) {
            return NextResponse.redirect(cfMatch[0], 307);
          }

          const orderTotal = Math.round(Number(order.total) || 0);
          if (orderTotal > 0) {
            const ordRef = encodeURIComponent(String(order.order_number || cleanSlug));
            return NextResponse.redirect(
              new URL(`/qr?am=${orderTotal}&ord=${ordRef}&locked=1`, requestUrl),
              307
            );
          }
        }
      }
    } catch (err) {
      console.warn("[resolvePaySlugRedirect] Order lookup notice:", err);
    }

    // Never redirect an unverified/missing order slug to the editable ₹1,160 Rider QR screen.
    return buildInvalidPaymentLinkResponse(cleanSlug, requestUrl);
  }

  // 4. Legacy Cashfree link ID
  if (cleanSlug.startsWith("link_") || cleanSlug.startsWith("cf_")) {
    return NextResponse.redirect(`https://payments.cashfree.com/links/${cleanSlug}`, 307);
  }

  // Never dump unknown `/p/...` slugs onto the Rider POS `/qr` default ₹1,160 screen.
  return buildInvalidPaymentLinkResponse(cleanSlug, requestUrl);
}
