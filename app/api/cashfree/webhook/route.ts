import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyCashfreePayment } from "@/lib/telegram";
import { sendPaymentLinkConfirmationEmail } from "@/lib/email";
import { enqueueWhatsAppDispatch } from "@/lib/whatsappDispatch";
import { autoSettleKhataPayment } from "@/lib/khataAutoSettle";
import {
  getCashfreeCredentials,
  resolveCashfreeLinkPayment,
  verifyCashfreeWebhookSignature,
} from "@/lib/cashfree";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const processedPaymentsInMemory = new Map<string, number>();

async function acquirePaymentLock(paymentId: string): Promise<boolean> {
  const cleanId = (paymentId || "").trim();
  if (!cleanId) return false;

  const now = Date.now();
  const memTs = processedPaymentsInMemory.get(cleanId);
  if (memTs && now - memTs < 2 * 60 * 60 * 1000) return false;

  try {
    const dbKey = `pay_lock_${cleanId}`;
    const { data: existing } = await supabase
      .from("app_settings")
      .select("key, updated_at")
      .eq("key", dbKey)
      .maybeSingle();

    if (existing) {
      const ts = existing.updated_at ? new Date(existing.updated_at).getTime() : 0;
      if (now - ts < 2 * 60 * 60 * 1000) {
        processedPaymentsInMemory.set(cleanId, now);
        return false;
      }
    }

    const { error } = await supabase.from("app_settings").insert({
      key: dbKey,
      value: JSON.stringify({ ts: now, paymentId: cleanId, gateway: "cashfree" }),
      description: "Atomic Cashfree Webhook Idempotency Lock",
      updated_at: new Date().toISOString(),
    });

    if (error) {
      if (error.code === "23505" || error.message?.toLowerCase().includes("duplicate")) {
        processedPaymentsInMemory.set(cleanId, now);
      }
      console.error("[Cashfree Webhook] Payment lock insert failed:", error.message);
      return false;
    }

    processedPaymentsInMemory.set(cleanId, now);
    return true;
  } catch {
    return false;
  }
}

async function autoPoolOrderToSupabase(params: {
  orderRef: string;
  paymentId: string;
  amount: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  locality?: string;
  address?: string;
  pincode?: string;
  latitude?: number | null;
  longitude?: number | null;
  distanceKm?: number | null;
  googleMapsUrl?: string | null;
  pinSource?: string | null;
  accuracyMeters?: number | null;
  deliveryZone?: string;
  deliveryFee?: number;
  items?: Array<{ id?: string; name: string; quantity: number; unit?: string; price: number }>;
  itemsSummary?: string;
  isScheduled?: boolean;
  scheduledDate?: string | null;
  scheduledSlot?: string | null;
  channel?: string;
}) {
  try {
    const cleanPhone = String(params.customerPhone || "").replace(/\D/g, "").slice(-10);
    if (!cleanPhone && !params.paymentId) return null;

    // Prevent race duplicate rows between WhatsApp agent & Cashfree webhook via atomic pool lock
    const poolLockKey = params.paymentId || params.orderRef;
    if (poolLockKey) {
      try {
        const { error: poolLockErr } = await supabase.from("app_settings").insert({
          key: `order_pool_lock_${poolLockKey}`,
          value: JSON.stringify({ ts: Date.now(), source: "cashfree_webhook" }),
          description: "Atomic Order Pool Lock",
          updated_at: new Date().toISOString(),
        });
        if (poolLockErr && (poolLockErr.code === "23505" || poolLockErr.message?.toLowerCase().includes("duplicate"))) {
          await new Promise((r) => setTimeout(r, 450));
        }
      } catch (_) {}
    }

    const safePayId = String(params.paymentId || "").replace(/[^A-Za-z0-9_-]/g, "");
    const safeOrderRef = String(params.orderRef || "").replace(/[^A-Za-z0-9_-]/g, "");
    const matchFilters: string[] = [];
    if (safePayId) matchFilters.push(`customer_address.ilike.%${safePayId}%`);
    if (safeOrderRef) matchFilters.push(`customer_address.ilike.%${safeOrderRef}%`);
    if (matchFilters.length > 0) {
      const { data: existingByPay } = await supabase
        .from("orders")
        .select("id, order_number")
        .or(matchFilters.join(","))
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingByPay) {
        return { order: existingByPay, finalizeSideEffects: async () => {} };
      }
    }

    let items = params.items;
    if (!Array.isArray(items) || items.length === 0) {
      const desc = params.itemsSummary || "Cleaned & Gutted Trout";
      const weightMatch = desc.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?)/i);
      const isWhole = /\b(?:whole|sabut)\b/i.test(desc);
      const weightKg = weightMatch ? parseFloat(weightMatch[1]) : Math.max(1, Math.round((params.amount || 580) / 580));
      const rate = isWhole ? 540 : 580;
      items = [
        {
          id: isWhole ? "whole-trout" : "gutted-trout",
          name: isWhole ? "Whole Fresh Trout" : "Cleaned & Gutted Trout",
          quantity: weightKg,
          unit: "Kg",
          price: rate,
        },
      ];
    }

    const deliveryFee = Number(params.deliveryFee || 0);
    const subtotal = Math.max(0, Number(params.amount || 0) - deliveryFee);

    let addressParts: string[] = [];
    if (params.address) addressParts.push(params.address);
    else if (params.locality) addressParts.push(params.locality);
    else addressParts.push("Srinagar");

    addressParts.push(`(Ref: #${params.orderRef}, Cashfree: ${params.paymentId})`);
    if (params.isScheduled && params.scheduledSlot) {
      addressParts.push(`[SCHEDULED DELIVERY: ${params.scheduledDate || "Advance"} | Slot: ${params.scheduledSlot}]`);
    }
    const isVerifiedPin =
      !params.pinSource ||
      params.pinSource === "manual_pin" ||
      (params.pinSource === "gps" && (!params.accuracyMeters || params.accuracyMeters <= 150));
    const gpsLabel = isVerifiedPin ? "Exact GPS" : "Area Estimate Pin (Not Exact GPS)";
    if (params.googleMapsUrl) {
      addressParts.push(`${gpsLabel}: ${params.googleMapsUrl}`);
    } else if (params.latitude && params.longitude) {
      addressParts.push(`${gpsLabel}: https://www.google.com/maps/dir/?api=1&destination=${params.latitude},${params.longitude}`);
    }

    const { data: insertedOrder, error } = await supabase
      .from("orders")
      .insert({
        customer_name: params.customerName || "Valued Customer",
        customer_phone: cleanPhone || "9999999999",
        customer_address: addressParts.join(" | "),
        customer_locality: params.locality || "Srinagar",
        customer_pincode: params.pincode || "",
        items,
        subtotal,
        delivery_fee: deliveryFee,
        total: Number(params.amount || 0),
        delivery_zone: params.deliveryZone || "express_delivery",
        status: "confirmed",
      })
      .select("*")
      .single();

    if (error || !insertedOrder) {
      console.warn("[Cashfree Webhook] autoPoolOrderToSupabase insert error:", error?.message);
      return null;
    }

    // Run lead/customer updates cleanly after Telegram alert (Vending Log stays strictly manual)
    const finalizeSideEffects = async () => {

      if (cleanPhone.length === 10) {
        await Promise.allSettled([
          supabase
            .from("leads")
            .update({
              status: "converted",
              notes: `Converted to Order #${insertedOrder.order_number || params.orderRef}. Cashfree: ${params.paymentId}`,
              updated_at: new Date().toISOString(),
            })
            .eq("customer_phone", cleanPhone),
          supabase.from("customers").upsert(
            {
              phone: cleanPhone,
              name: params.customerName || "Valued Customer",
              locality: params.locality || "Srinagar",
              pincode: params.pincode || "",
              notes: `Order #${insertedOrder.order_number || params.orderRef}`,
              last_order_at: new Date().toISOString(),
            },
            { onConflict: "phone" }
          ),
        ]);
      }
    };

    return { order: insertedOrder, finalizeSideEffects };
  } catch (err) {
    console.warn("[Cashfree Webhook] autoPoolOrderToSupabase exception:", err);
    return null;
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, gateway: "cashfree", status: "webhook_ready" });
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    if (!rawBody || rawBody.trim() === "{}") {
      return NextResponse.json({ ok: true, ping: true });
    }

    let event = JSON.parse(rawBody);
    const eventType = String(event.type || "").toUpperCase();
    let data = event.data || {};

    // No-op HTTP 200 for Cashfree dashboard connectivity / "Test & Add" pings (never mutates DB or alerts)
    const isSyntheticTestPing =
      eventType === "WEBHOOK_TEST" ||
      eventType === "TEST" ||
      (data?.link_id === "payment_ps11" && Number(data?.cf_link_id) === 1576977);

    if (isSyntheticTestPing) {
      return NextResponse.json({ ok: true, test: true });
    }

    const signature = request.headers.get("x-webhook-signature");
    const timestamp = request.headers.get("x-webhook-timestamp");
    const { webhookSecret } = getCashfreeCredentials();

    if (!webhookSecret) {
      console.error("[Cashfree Webhook] Missing CASHFREE_WEBHOOK_SECRET / CASHFREE_SECRET_KEY");
      return NextResponse.json({ error: "Webhook verification not configured" }, { status: 500 });
    }

    const hmacValid = Boolean(
      signature && timestamp && verifyCashfreeWebhookSignature(rawBody, signature, timestamp)
    );

    if (!hmacValid) {
      // Only allow v1 Payment Link webhook fallback when authoritative link & real payment are rebuilt from Cashfree REST API
      let serverVerified = false;
      try {
        if (eventType === "PAYMENT_LINK_EVENT" && data?.link_id) {
          const linkId = String(data.link_id).trim();
          const resolved = await resolveCashfreeLinkPayment(linkId);
          if (resolved.isPaid && resolved.paidAmount > 0 && resolved.payment) {
            serverVerified = true;
            // Discard untrusted body completely and rebuild exclusively from Cashfree's REST API response
            data = {
              link_id: linkId,
              link_status: resolved.linkData?.link_status || "PAID",
              link_amount_paid: resolved.paidAmount,
              link_notes: resolved.linkData?.link_notes || {},
              customer_details: resolved.linkData?.customer_details || {},
              order: {
                order_id: resolved.payment.order_id || resolved.linkData?.link_notes?.order_ref || linkId,
                order_amount: resolved.paidAmount,
                transaction_id: resolved.payment.id,
                order_note: resolved.linkData?.link_purpose || undefined,
              },
              payment: {
                cf_payment_id: resolved.payment.id,
                payment_amount: resolved.payment.amount || resolved.paidAmount,
                payment_group: resolved.payment.method || "upi",
                payment_method: resolved.payment.vpa ? { upi: { upi_id: resolved.payment.vpa } } : undefined,
              },
              charges_details: {},
            };
          }
        }
      } catch (_) {
        serverVerified = false;
      }

      if (!serverVerified) {
        console.error("[Cashfree Webhook] Invalid signature and authoritative link verification failed!");
        return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
      }
    } else if (eventType === "PAYMENT_LINK_EVENT" && data?.link_id && !data?.payment?.cf_payment_id) {
      // Canonicalize signed PAYMENT_LINK_EVENT payments to the real cf_payment_id so signed & fallback locks match
      try {
        const resolved = await resolveCashfreeLinkPayment(String(data.link_id));
        if (resolved.payment?.id) {
          data.payment = { ...(data.payment || {}), cf_payment_id: resolved.payment.id };
          if (!data.order?.order_id && resolved.payment.order_id) {
            data.order = { ...(data.order || {}), order_id: resolved.payment.order_id };
          }
        }
      } catch (_) {}
    }

    if (eventType === "PAYMENT_FAILED_WEBHOOK" || eventType === "PAYMENT_USER_DROPPED_WEBHOOK") {
      console.warn(`[Cashfree Webhook] ${eventType} for order ${data.order?.order_id}`);
      return NextResponse.json({ received: true });
    }

    // Handle both Order PG Payment Success & Payment Link Paid events
    const isOrderSuccess = eventType === "PAYMENT_SUCCESS_WEBHOOK" || (data.payment?.payment_status === "SUCCESS");
    const isLinkPaid =
      eventType === "PAYMENT_LINK_EVENT" &&
      String(data.link_status || "").toUpperCase() === "PAID" &&
      Number(data.link_amount_paid || data.order?.order_amount || 0) > 0;

    if (!isOrderSuccess && !isLinkPaid) {
      return NextResponse.json({ received: true, ignored: eventType });
    }

    const cfOrderId = String(
      data.order?.order_id || data.order_id || data.link_id || ""
    ).trim();
    const cfPaymentId = String(
      data.payment?.cf_payment_id ||
        data.order?.transaction_id ||
        (cfOrderId ? `cf_${cfOrderId}` : `cf_${Date.now()}`)
    ).trim();
    const paymentLinkId = data.link_id ? String(data.link_id) : null;

    const locked = await acquirePaymentLock(cfPaymentId);
    if (!locked) {
      return NextResponse.json({ received: true, duplicate: true });
    }

    // Load saved Checkout context if this order originated from website checkout
    let savedCtx: any = null;
    if (cfOrderId) {
      try {
        const { data: ctxRow } = await supabase
          .from("app_settings")
          .select("value")
          .eq("key", `cf_order_ctx_${cfOrderId}`)
          .maybeSingle();
        if (ctxRow?.value) {
          savedCtx = JSON.parse(ctxRow.value);
        }
      } catch (_) {}
    }

    const linkNotes = data.link_notes || data.order?.order_tags || {};
    const orderRef = String(
      linkNotes.order_ref || savedCtx?.order_id || cfOrderId || cfPaymentId
    );
    const invoiceId = linkNotes.invoice_id ? String(linkNotes.invoice_id) : null;

    const customerPhone = String(
      linkNotes.customer_phone ||
        savedCtx?.customer_phone ||
        data.customer_details?.customer_phone ||
        data.payment?.payment_method?.upi?.customer_phone ||
        ""
    )
      .replace(/\D/g, "")
      .slice(-10);

    const customerName = String(
      savedCtx?.customer_name ||
        linkNotes.customer_name ||
        data.customer_details?.customer_name ||
        "Customer"
    ).trim();

    const customerEmail =
      savedCtx?.customer_email || data.customer_details?.customer_email || null;

    const amount = Number(
      data.payment?.payment_amount ||
        data.link_amount_paid ||
        data.order?.order_amount ||
        savedCtx?.total ||
        0
    );
    const currency = String(
      data.payment?.payment_currency ||
        data.link_currency ||
        data.order?.order_currency ||
        "INR"
    ).toUpperCase();

    if (savedCtx) {
      const expectedTotal = Number(savedCtx.total || 0);
      if (!Number.isFinite(amount) || amount <= 0 || amount + 1 < expectedTotal || currency !== "INR") {
        console.warn(`[Cashfree Webhook] Amount/currency mismatch for ${cfOrderId}: paid=${amount} ${currency}, expected=${expectedTotal} INR`);
        return NextResponse.json({ status: "ignored_amount_mismatch" });
      }
    }

    const methodGroup = String(
      data.payment?.payment_group || (data.payment?.payment_method?.upi ? "upi" : "online")
    ).toLowerCase();
    const vpa = data.payment?.payment_method?.upi?.upi_id || null;
    const bankCode = data.payment?.payment_method?.netbanking?.netbanking_bank_code || null;
    const walletName = data.payment?.payment_method?.wallet?.provider || null;
    const cardDetails = data.payment?.payment_method?.card
      ? {
          network: data.payment.payment_method.card.card_network,
          type: data.payment.payment_method.card.card_type,
          last4: String(data.payment.payment_method.card.card_number || "").slice(-4),
          issuer: data.payment.payment_method.card.card_bank_name,
        }
      : null;

    const feeCharge =
      typeof data.charges_details?.service_charge === "number"
        ? data.charges_details.service_charge
        : null;
    const feeTax =
      typeof data.charges_details?.service_tax === "number"
        ? data.charges_details.service_tax
        : null;

    const itemsSummary =
      savedCtx?.items?.map((i: any) => `${i.quantity} ${i.unit || "Kg"} ${i.name}`).join(", ") ||
      linkNotes.items_summary ||
      data.link_purpose ||
      data.order?.order_note ||
      "Fresh Rainbow Trout";

    const channel =
      linkNotes.channel ||
      (savedCtx ? "WEBSITE_CHECKOUT" : isLinkPaid ? "WHATSAPP_AI_AGENT" : "CASHFREE_PG");

    // 1. Auto-settle Khata ledger if applicable
    const khataRes = await autoSettleKhataPayment({
      paymentId: cfPaymentId,
      paymentLinkId,
      orderRef,
      amount,
      customerPhone,
      customerName,
      notes: linkNotes,
      method: "Cashfree Link (Verified)",
    });

    // 2. Mark invoice row PAID if invoiceId matches
    const lookupInvId = invoiceId || khataRes.invoiceId || orderRef;
    if (lookupInvId) {
      try {
        const safeInvLookup = String(lookupInvId).replace(/[^A-Za-z0-9_-]/g, "");
        const cleanDigits = safeInvLookup.replace(/\D/g, "");
        const { data: invRow } = safeInvLookup
          ? await supabase
              .from("invoices")
              .select("id, data")
              .or(cleanDigits ? `id.eq.${safeInvLookup},id.eq.${cleanDigits}` : `id.eq.${safeInvLookup}`)
              .maybeSingle()
          : { data: null };

        if (invRow?.data) {
          const d = typeof invRow.data === "object" ? invRow.data : JSON.parse(invRow.data || "{}");
          const appliedIds: string[] = Array.isArray(d.appliedPaymentIds) ? d.appliedPaymentIds : [];
          if (d.paymentId === cfPaymentId || appliedIds.includes(cfPaymentId)) {
            console.log(`[Cashfree Webhook] Invoice ${invRow.id} already credited for ${cfPaymentId}, skipping.`);
          } else {
            d.paymentStatus = "PAID";
            d.status = "confirmed";
            d.paymentId = cfPaymentId;
            d.appliedPaymentIds = [...appliedIds, cfPaymentId];
            d.paymentMethod = `Cashfree (${methodGroup.toUpperCase()})`;
            d.paidAmount = Number(d.paidAmount || 0) + amount;
            d.balanceAmount = Math.max(0, Number(d.tot || d.grandTotal || amount) - d.paidAmount);
            d.balanceStatus = d.balanceAmount <= 0 ? "settled" : "pending";
            await supabase.from("invoices").update({ data: d }).eq("id", invRow.id);
          }
        }
      } catch (_) {}
    }

    // 3. Auto-pool retail Website / WhatsApp / QR orders into `orders` fast first, deferring slow stock sync
    let pooledResult: { order: any; finalizeSideEffects: () => Promise<void> } | null = null;
    const isKhataPayment = khataRes.settled || /^(?:BAL|KHATA|LEDGER)-/i.test(orderRef);
    const isCounterQr = channel === "COUNTER_POS_QR" || channel === "APPLE_SHORTCUT_QUICK_QR";

    if (!isKhataPayment && !isCounterQr) {
      pooledResult = await autoPoolOrderToSupabase({
        orderRef,
        paymentId: cfPaymentId,
        amount,
        customerName,
        customerPhone,
        customerEmail,
        locality: savedCtx?.locality || linkNotes.locality,
        address: savedCtx?.address,
        pincode: savedCtx?.pincode,
        latitude: savedCtx?.latitude || (linkNotes.latitude ? Number(linkNotes.latitude) : undefined),
        longitude: savedCtx?.longitude || (linkNotes.longitude ? Number(linkNotes.longitude) : undefined),
        distanceKm: savedCtx?.distance_km || (linkNotes.distance_km ? Number(linkNotes.distance_km) : undefined),
        googleMapsUrl: savedCtx?.google_maps_url || linkNotes.google_maps_url,
        pinSource: savedCtx?.pin_source || null,
        accuracyMeters: savedCtx?.gps_accuracy_m ? Number(savedCtx.gps_accuracy_m) : null,
        deliveryZone: savedCtx?.delivery_zone,
        deliveryFee: savedCtx?.delivery_fee,
        items: savedCtx?.items,
        itemsSummary,
        isScheduled: savedCtx?.is_scheduled,
        scheduledDate: savedCtx?.scheduled_date,
        scheduledSlot: savedCtx?.scheduled_slot,
        channel,
      });
    }

    const pooledOrder = pooledResult?.order || null;
    const displayOrderRef = pooledOrder?.order_number ? String(pooledOrder.order_number) : orderRef;

    // 4. Send Telegram notification IMMEDIATELY (before heavy stock/email side-effects) with unified atomic dedup
    await notifyCashfreePayment({
      paymentId: cfPaymentId,
      orderId: displayOrderRef,
      orderRef,
      paymentLinkId,
      amount,
      subtotal: savedCtx?.subtotal ?? null,
      deliveryFee: savedCtx?.delivery_fee ?? null,
      status: "captured",
      method: methodGroup,
      vpa,
      bank: bankCode,
      wallet: walletName,
      card: cardDetails,
      fee: feeCharge,
      tax: feeTax,
      customerName,
      customerPhone,
      customerEmail,
      locality: savedCtx?.locality || linkNotes.locality || null,
      address: savedCtx?.address || null,
      pincode: savedCtx?.pincode || null,
      deliveryZone: savedCtx?.delivery_zone || null,
      description: itemsSummary,
      channel,
      googleMapsUrl: savedCtx?.google_maps_url || linkNotes.google_maps_url || null,
      latitude: savedCtx?.latitude || linkNotes.latitude || null,
      longitude: savedCtx?.longitude || linkNotes.longitude || null,
      distanceKm: savedCtx?.distance_km || linkNotes.distance_km || null,
      pinSource: savedCtx?.pin_source || null,
      accuracyMeters: savedCtx?.gps_accuracy_m ? Number(savedCtx.gps_accuracy_m) : null,
      isScheduled: Boolean(savedCtx?.is_scheduled),
      scheduledDate: savedCtx?.scheduled_date || null,
      scheduledSlot: savedCtx?.scheduled_slot || null,
    });

    // 5. Run deferred Vending Sales Log / Live Stock deduction, Email, and WhatsApp Queue in parallel
    const backgroundTasks: Promise<any>[] = [];
    if (pooledResult?.finalizeSideEffects) {
      backgroundTasks.push(pooledResult.finalizeSideEffects().catch(() => {}));
    }
    backgroundTasks.push(
      sendPaymentLinkConfirmationEmail({
        orderRef: displayOrderRef,
        customerName,
        customerPhone,
        customerEmail,
        amount,
        paymentId: cfPaymentId,
        paymentLinkId: paymentLinkId || undefined,
        paymentMethod: `Cashfree (${methodGroup.toUpperCase()})`,
        itemsSummary,
      }).catch(() => {})
    );

    if (!isKhataPayment && !isCounterQr && customerPhone.length === 10) {
      const slotNote = savedCtx?.is_scheduled && savedCtx?.scheduled_slot
        ? `Scheduled Slot: *${savedCtx.scheduled_date || "Advance"} (${savedCtx.scheduled_slot})*`
        : "Express delivery within *90–120 minutes* to your shared GPS location";
      const parsedQtyMatch = String(itemsSummary || "").match(/(\d+(?:\.\d+)?)\s*kg/i);
      const webWeightKg = parsedQtyMatch ? parseFloat(parsedQtyMatch[1]) : null;
      const isWholeWeb = /\bwhole\b/i.test(itemsSummary || "");
      const webDeliveryFee = Number(savedCtx?.delivery_fee || 0);
      const webWholeFishAmt = webWeightKg ? Math.round(webWeightKg * 540) : null;
      const webCleanAmt = !isWholeWeb && webWeightKg ? Math.round(webWeightKg * 40) : null;
      const webPriceLines = webWeightKg
        ? `\n• *Whole Fish Rate (₹540/kg):* ₹${webWholeFishAmt!.toLocaleString("en-IN")}` +
          (!isWholeWeb ? `\n• *Cleaning & Chef-Cut Charges (₹40/kg):* ₹${webCleanAmt!.toLocaleString("en-IN")}` : "")
        : `\n• *Whole Fish Rate:* ₹540/kg${!isWholeWeb ? `\n• *Cleaning & Chef-Cut Charges:* ₹40/kg (₹580/kg)` : ""}`;
      const webDeliveryLine = `\n• *Delivery (${savedCtx?.locality || "Srinagar"}):* ${
        webDeliveryFee > 0 ? `₹${webDeliveryFee.toLocaleString("en-IN")} (Express, 0% Ice)` : "FREE (Express, 0% Ice)"
      }`;
      const netMn = webWeightKg ? Number((webWeightKg * 0.8).toFixed(2)) : null;
      const netMx = webWeightKg ? Number((webWeightKg * 0.85).toFixed(2)) : null;
      const netSpan = netMn && netMx ? `yielding ~${netMn}–${netMx} kg net pan-ready steaks` : `(~800–850g net pan-ready steaks per kg live)`;
      const webDisclaimer = !isWholeWeb
        ? `\n\n⚖️ _Disclaimer (Live Weight & Visceral Loss): Trout is weighed live before cleaning (₹540/kg whole fish + ₹40/kg cleaning & cut). Gutting, descaling & gill removal removes ~15–20% natural visceral weight, ${netSpan} • Packed fresh in food-grade bio-polythene (0% ice)._`
        : `\n\n📦 _Whole live-harvest trout weighed at ₹540/kg • Packed fresh in food-grade biodegradable polythene (0% ice)._`;

      const waMsg =
        `✅ *Order Confirmed & Paid!* 🐟\n\nThank you! Your payment of *₹${amount.toLocaleString("en-IN")}* via Cashfree has been verified.\n\n` +
        `🧾 *ORDER SUMMARY (#${displayOrderRef})*\n` +
        `• *Items:* ${itemsSummary}${webPriceLines}${webDeliveryLine}\n` +
        `• *Total Paid:* *₹${amount.toLocaleString("en-IN")}*\n` +
        `• *Status:* Fresh live harvest initiated (${slotNote})\n` +
        `• *Txn ID:* ${cfPaymentId}${webDisclaimer}\n\nThank you for choosing Urban Trout Aquaculture!`;

      backgroundTasks.push(
        enqueueWhatsAppDispatch({
          orderRef: displayOrderRef,
          phone: customerPhone,
          customerName,
          status: "payment_confirmed",
          messageText: waMsg,
          paymentId: cfPaymentId,
        }).catch(() => {})
      );
    }

    await Promise.allSettled(backgroundTasks);

    return NextResponse.json({
      received: true,
      processed: true,
      orderRef: displayOrderRef,
      paymentId: cfPaymentId,
      khataSettled: khataRes.settled,
    });
  } catch (err: any) {
    console.error("[Cashfree Webhook] Processing error:", err);
    return NextResponse.json(
      { error: err?.message || "Cashfree webhook handler error" },
      { status: 500 }
    );
  }
}
