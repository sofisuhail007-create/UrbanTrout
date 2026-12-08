import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/lib/rateLimit";
import { getCashfreeOrder, getCashfreeOrderPayments } from "@/lib/cashfree";
import { notifyCashfreePayment } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabaseServer = createClient(supabaseUrl, supabaseKey);

export async function POST(req: NextRequest) {
  // 1. Rate Limiting: 10 order placement calls per minute per IP
  const { limited } = checkRateLimit(req, 10, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many order submissions. Please wait a moment." },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const {
      cashfree_order_id,
      cashfree_payment_id,
      order_id,
      orderData,
    } = body;

    const cfOrderId = String(cashfree_order_id || order_id || "").trim();

    // 2. Validate Payment Information
    if (!cfOrderId) {
      return NextResponse.json(
        { success: false, error: "Missing required Cashfree order confirmation ID." },
        { status: 400 }
      );
    }

    if (!orderData || !orderData.customer_phone || !orderData.items) {
      return NextResponse.json(
        { success: false, error: "Missing required order information." },
        { status: 400 }
      );
    }

    // 3. Server-to-Server Cashfree Payment Verification (never trust client-side state alone)
    const [orderRes, paymentsRes] = await Promise.all([
      getCashfreeOrder(cfOrderId),
      getCashfreeOrderPayments(cfOrderId),
    ]);

    if (!orderRes.ok) {
      return NextResponse.json(
        { success: false, error: orderRes.data?.message || "Unable to verify order with Cashfree." },
        { status: 400 }
      );
    }

    const orderStatus = String(orderRes.data?.order_status || "").toUpperCase();
    const paymentsList = Array.isArray(paymentsRes.data) ? paymentsRes.data : [];
    const successPayment = paymentsList.find(
      (p) => String(p.payment_status || "").toUpperCase() === "SUCCESS"
    );

    if (orderStatus !== "PAID" && !successPayment) {
      console.error("[orders/place] Cashfree payment not settled!", { cfOrderId, orderStatus });
      return NextResponse.json(
        { success: false, error: "Cashfree payment verification failed or pending. Order not placed." },
        { status: 400 }
      );
    }

    const verifiedPaymentId = String(
      successPayment?.cf_payment_id || cashfree_payment_id || cfOrderId
    ).trim();

    const paidAmountRupees = Number(
      successPayment?.payment_amount || orderRes.data?.order_amount || 0
    );

    // Load authoritative server-side checkout context persisted by /api/cashfree/create-order
    let savedCtx: any = null;
    try {
      const { data: ctxRow } = await supabaseServer
        .from("app_settings")
        .select("value")
        .eq("key", `cf_order_ctx_${cfOrderId}`)
        .maybeSingle();
      if (ctxRow?.value) savedCtx = JSON.parse(ctxRow.value);
    } catch (_) {}

    const authoritativeTotal = Number(savedCtx?.total ?? orderRes.data?.order_amount ?? 0);
    const clientTotal = Number(orderData.total || 0);
    if (!Number.isFinite(paidAmountRupees) || paidAmountRupees <= 0 || paidAmountRupees + 1 < Math.max(authoritativeTotal, clientTotal)) {
      console.error("[orders/place] Paid amount mismatch!", { cfOrderId, paidAmountRupees, authoritativeTotal, clientTotal });
      return NextResponse.json(
        { success: false, error: "Payment amount verification mismatch." },
        { status: 400 }
      );
    }

    const cleanPhone = String(orderData.customer_phone).replace(/\D/g, "").slice(-10);
    const customerEmail = orderData.customer_email ? String(orderData.customer_email).trim() : "";
    let finalAddress = String(orderData.customer_address || "").trim();
    if (verifiedPaymentId && !finalAddress.includes(verifiedPaymentId)) {
      finalAddress += ` | (Ref: #${cfOrderId}, Cashfree: ${verifiedPaymentId})`;
    }
    if (customerEmail && !finalAddress.toLowerCase().includes(customerEmail.toLowerCase())) {
      finalAddress += ` (Email: ${customerEmail})`;
    }

    const isScheduled = Boolean(savedCtx?.is_scheduled ?? orderData.is_scheduled);
    const scheduledDate = String(savedCtx?.scheduled_date || orderData.scheduled_date || "").trim();
    const scheduledSlot = String(savedCtx?.scheduled_slot || orderData.scheduled_slot || "").trim();
    if (isScheduled && scheduledSlot && !finalAddress.includes("[SCHEDULED DELIVERY:")) {
      finalAddress += `\n📅 [SCHEDULED DELIVERY: ${scheduledDate || "Next Day"} | Slot: ${scheduledSlot}]`;
    }

    const authoritativeItems = Array.isArray(savedCtx?.items) && savedCtx.items.length > 0 ? savedCtx.items : orderData.items;
    const authoritativeSubtotal = Number(savedCtx?.subtotal ?? orderData.subtotal ?? 0);
    const authoritativeDeliveryFee = Number(savedCtx?.delivery_fee ?? orderData.delivery_fee ?? 0);

    const itemsSummaryStr = Array.isArray(authoritativeItems)
      ? authoritativeItems.map((i: any) => `${i.quantity} ${i.unit || "Kg"} ${i.name}`).join(", ")
      : "Fresh Rainbow Trout";

    const sendWebsiteTelegramSummary = async (orderNumberVal: string | number) => {
      await notifyCashfreePayment({
        paymentId: verifiedPaymentId,
        orderId: String(orderNumberVal || cfOrderId),
        orderRef: cfOrderId,
        amount: authoritativeTotal || paidAmountRupees,
        subtotal: authoritativeSubtotal,
        deliveryFee: authoritativeDeliveryFee,
        status: "captured",
        method: successPayment?.payment_group || "upi",
        vpa: successPayment?.payment_method?.upi?.upi_id || null,
        customerName: String(orderData.customer_name || "Valued Customer").trim(),
        customerPhone: cleanPhone,
        customerEmail: customerEmail || null,
        locality: String(orderData.customer_locality || "").trim(),
        address: finalAddress,
        pincode: String(orderData.customer_pincode || "").trim(),
        deliveryZone: orderData.delivery_zone || "express_delivery",
        description: itemsSummaryStr,
        channel: "WEBSITE_CHECKOUT",
        googleMapsUrl: orderData.google_maps_url || null,
        latitude: orderData.latitude ?? null,
        longitude: orderData.longitude ?? null,
        distanceKm: orderData.distance_km ?? null,
        pinSource: orderData.pin_source || null,
        accuracyMeters: orderData.gps_accuracy_m ? Number(orderData.gps_accuracy_m) : null,
        isScheduled,
        scheduledDate,
        scheduledSlot,
      }).catch(() => {});
    };

    // 4. Prevent Replay Attacks: Check both paymentId and cfOrderId in orders, plus atomic order_pool_lock
    const safePayId = verifiedPaymentId.replace(/[,()]/g, "");
    const safeCfOrderId = cfOrderId.replace(/[,()]/g, "");
    const { data: existingOrder } = await supabaseServer
      .from("orders")
      .select("id, order_number")
      .or(`customer_address.ilike.%${safePayId}%,customer_address.ilike.%${safeCfOrderId}%`)
      .limit(1)
      .maybeSingle();

    if (existingOrder) {
      console.warn("[orders/place] Duplicate order placement attempt for payment ID:", verifiedPaymentId);
      await sendWebsiteTelegramSummary(existingOrder.order_number || cfOrderId);
      return NextResponse.json({
        success: true,
        order: existingOrder,
        payment_id: verifiedPaymentId,
        message: "Order was already confirmed.",
      });
    }

    // Acquire atomic lock shared with webhook to stop concurrent double inserts
    try {
      const { error: lockErr } = await supabaseServer.from("app_settings").insert({
        key: `order_pool_lock_${safePayId}`,
        value: JSON.stringify({ ts: Date.now(), source: "orders_place", cfOrderId }),
        description: "Atomic Order Pool Lock",
        updated_at: new Date().toISOString(),
      });
      if (lockErr && (lockErr.code === "23505" || lockErr.message?.toLowerCase().includes("duplicate"))) {
        const { data: raceOrder } = await supabaseServer
          .from("orders")
          .select("id, order_number")
          .or(`customer_address.ilike.%${safePayId}%,customer_address.ilike.%${safeCfOrderId}%`)
          .limit(1)
          .maybeSingle();
        if (raceOrder) {
          return NextResponse.json({
            success: true,
            order: raceOrder,
            payment_id: verifiedPaymentId,
            message: "Order was already confirmed.",
          });
        }
      }
    } catch (_) {}

    const orderPayload = {
      customer_name: String(orderData.customer_name || "Valued Customer").trim(),
      customer_phone: cleanPhone,
      customer_address: finalAddress,
      customer_locality: String(orderData.customer_locality || "").trim(),
      customer_pincode: String(orderData.customer_pincode || "").trim(),
      items: authoritativeItems,
      subtotal: authoritativeSubtotal,
      delivery_fee: authoritativeDeliveryFee,
      total: authoritativeTotal || paidAmountRupees,
      delivery_zone: orderData.delivery_zone || "express_delivery",
      status: "confirmed",
    };

    // 6. Insert order using server-side service role client (bypasses RLS safely)
    const { data: insertedOrder, error: insertErr } = await supabaseServer
      .from("orders")
      .insert(orderPayload)
      .select("*")
      .single();

    if (insertErr || !insertedOrder) {
      console.error("[orders/place] Database insert failed:", insertErr);
      return NextResponse.json(
        { success: false, error: "Database error while confirming order." },
        { status: 500 }
      );
    }

    // 6b. Automatically log confirmed order to Vending Sales Log & deduct Live Aquarium Stock
    try {
      const { logOrderToVendingSales } = await import("@/lib/aquariumStock");
      await logOrderToVendingSales(
        {
          id: insertedOrder.id,
          order_number: insertedOrder.order_number,
          customer_name: orderPayload.customer_name,
          customer_phone: cleanPhone,
          items: orderPayload.items,
          total: orderPayload.total,
          subtotal: orderPayload.subtotal,
          is_scheduled: isScheduled,
          scheduled_date: scheduledDate,
          scheduled_slot: scheduledSlot,
        },
        verifiedPaymentId,
        supabaseServer
      );
    } catch (vendErr) {
      console.error("[orders/place] Error logging to vending sales log:", vendErr);
    }

    // 7. Update Lead status to converted
    try {
      await supabaseServer
        .from("leads")
        .update({
          status: "converted",
          notes: `Converted to Order #${insertedOrder.order_number || ""}. Payment via Cashfree (${verifiedPaymentId})${isScheduled ? ` [Scheduled: ${scheduledDate} ${scheduledSlot}]` : ""}`,
          updated_at: new Date().toISOString(),
        })
        .eq("customer_phone", cleanPhone);
    } catch (err) {
      console.warn("[orders/place] Failed to mark lead as converted:", err);
    }

    // 8. Upsert customer record
    try {
      await supabaseServer.from("customers").upsert(
        {
          phone: cleanPhone,
          name: orderPayload.customer_name,
          locality: orderPayload.customer_locality,
          pincode: orderPayload.customer_pincode,
          notes: `Order #${insertedOrder.order_number || ""}${isScheduled ? ` (Scheduled: ${scheduledDate})` : ""}`,
          total_orders: 1,
          last_order_at: new Date().toISOString(),
        },
        { onConflict: "phone" }
      );
    } catch (err) {
      console.warn("[orders/place] Failed to upsert customer:", err);
    }

    // 9. Guarantee single Website Order Summary reaches Telegram via atomic dedup (deduplicated against Cashfree webhook)
    await sendWebsiteTelegramSummary(insertedOrder.order_number || cfOrderId);

    return NextResponse.json({
      success: true,
      order: insertedOrder,
    });
  } catch (err: any) {
    console.error("[orders/place] Unexpected error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Internal server error" },
      { status: 500 }
    );
  }
}
