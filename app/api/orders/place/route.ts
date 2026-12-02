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

    const cleanPhone = String(orderData.customer_phone).replace(/\D/g, "").slice(-10);
    const customerEmail = orderData.customer_email ? String(orderData.customer_email).trim() : "";
    let finalAddress = String(orderData.customer_address || "").trim();
    if (customerEmail && !finalAddress.toLowerCase().includes(customerEmail.toLowerCase())) {
      finalAddress += ` (Email: ${customerEmail})`;
    }

    const isScheduled = Boolean(orderData.is_scheduled);
    const scheduledDate = orderData.scheduled_date ? String(orderData.scheduled_date).trim() : "";
    const scheduledSlot = orderData.scheduled_slot ? String(orderData.scheduled_slot).trim() : "";
    if (isScheduled && scheduledSlot && !finalAddress.includes("[SCHEDULED DELIVERY:")) {
      finalAddress += `\n📅 [SCHEDULED DELIVERY: ${scheduledDate || "Next Day"} | Slot: ${scheduledSlot}]`;
    }

    const itemsSummaryStr = Array.isArray(orderData.items)
      ? orderData.items.map((i: any) => `${i.quantity} ${i.unit || "Kg"} ${i.name}`).join(", ")
      : "Fresh Rainbow Trout";

    const sendWebsiteTelegramSummary = async (orderNumberVal: string | number) => {
      await notifyCashfreePayment({
        paymentId: verifiedPaymentId,
        orderId: String(orderNumberVal || cfOrderId),
        orderRef: cfOrderId,
        amount: Number(orderData.total) || 0,
        subtotal: Number(orderData.subtotal) || 0,
        deliveryFee: Number(orderData.delivery_fee) || 0,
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

    // 4. Prevent Replay Attacks: Check if this payment ID was already used (e.g. Cashfree webhook beat client redirect)
    const { data: existingOrder } = await supabaseServer
      .from("orders")
      .select("id, order_number")
      .like("customer_address", `%${verifiedPaymentId}%`)
      .maybeSingle();

    if (existingOrder) {
      console.warn("[orders/place] Duplicate order placement attempt for payment ID:", verifiedPaymentId);
      // Guarantee Telegram summary arrived (atomic tg_lock dedup skips immediately if webhook already succeeded)
      await sendWebsiteTelegramSummary(existingOrder.order_number || cfOrderId);
      return NextResponse.json({
        success: true,
        order: existingOrder,
        payment_id: verifiedPaymentId,
        message: "Order was already confirmed.",
      });
    }

    const orderPayload = {
      customer_name: String(orderData.customer_name || "Valued Customer").trim(),
      customer_phone: cleanPhone,
      customer_address: finalAddress,
      customer_locality: String(orderData.customer_locality || "").trim(),
      customer_pincode: String(orderData.customer_pincode || "").trim(),
      items: orderData.items,
      subtotal: Number(orderData.subtotal) || 0,
      delivery_fee: Number(orderData.delivery_fee) || 0,
      total: Number(orderData.total) || 0,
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
