import { NextResponse } from "next/server";
import { notifyNewOrder, notifyAbandonedLead, notifyBioAlarm, notifyCashfreePayment, notifyPosInvoice } from "@/lib/telegram";
import { sendOrderConfirmationEmail } from "@/lib/email";
import { checkRateLimit } from "@/lib/rateLimit";
import { requireAdminAuth } from "@/lib/adminAuth";

// In-memory cooldown cache: prevent sending duplicate Telegram alerts for same phone within 15 mins
const lastAbandonedLeadSent = new Map<string, number>();

export async function POST(request: Request) {
  // Rate limit: max 30 notifications per minute per IP
  const { limited } = checkRateLimit(request, 30, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many notification requests. Please throttle." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const { type, data } = body;

    // Require admin authentication for all transactional emails, payment alerts, POS invoices, alarms, and stock triggers
    if (type !== "abandoned_lead") {
      const authError = await requireAdminAuth(request);
      if (authError) return authError;
    }

    if (type === "new_order") {
      // 1. Send Telegram Alert
      await notifyNewOrder(data);
      // 2. Send Resend Email Confirmation (to customer & admin)
      await sendOrderConfirmationEmail(data);
    } else if (type === "cashfree_payment" || type === "razorpay_payment") {
      await notifyCashfreePayment(data);
    } else if (type === "pos_invoice") {
      await notifyPosInvoice(data);
    } else if (type === "abandoned_lead") {
      const cleanPhone = String(data?.phone || "").replace(/\D/g, "").slice(-10);
      const now = Date.now();
      const lastSent = lastAbandonedLeadSent.get(cleanPhone) || 0;

      // Enforce 15-minute cooldown per customer phone number
      if (cleanPhone && now - lastSent < 15 * 60 * 1000) {
        return NextResponse.json({ success: true, skipped: "cooldown_active" });
      }

      if (cleanPhone) {
        lastAbandonedLeadSent.set(cleanPhone, now);
      }

      await notifyAbandonedLead(data);
    } else if (type === "bio_alarm") {
      await notifyBioAlarm(data);
    } else if (type === "low_stock_alert" || type === "low_stock_test") {
      const { checkAndTriggerLowStockAlert } = await import("@/lib/aquariumStock");
      const isTest = type === "low_stock_test" || Boolean(data?.isTest);
      const res = await checkAndTriggerLowStockAlert(
        data?.triggerSource || (isTest ? "Manual Test from Admin Settings" : "System Check"),
        isTest
      );
      return NextResponse.json({ success: true, result: res });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Notification API error:", error);
    return NextResponse.json({ success: false, error: "Failed to send notification" }, { status: 500 });
  }
}
