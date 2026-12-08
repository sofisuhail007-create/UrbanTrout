import { NextRequest, NextResponse } from "next/server";
import { savePushSubscription, removePushSubscription } from "@/lib/pushNotifications";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

function isValidPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 512) return false;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) ||
      host.includes(":")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  // 30 subscribe requests per minute per IP
  const { limited } = checkRateLimit(req, 30, 60 * 1000);
  if (limited) {
    return NextResponse.json({ success: false, error: "Too many requests." }, { status: 429 });
  }

  try {
    const body = await req.json();
    const { subscription, phone, email, userId } = body;

    if (
      !subscription ||
      !isValidPushEndpoint(subscription.endpoint) ||
      typeof subscription.keys?.p256dh !== "string" ||
      subscription.keys.p256dh.length > 256 ||
      typeof subscription.keys?.auth !== "string" ||
      subscription.keys.auth.length > 128
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid push subscription object." },
        { status: 400 }
      );
    }

    const userAgent = req.headers.get("user-agent") || null;

    const result = await savePushSubscription(subscription, {
      phone: phone || null,
      email: email || null,
      userId: userId || null,
      userAgent,
    });

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: "Push notification subscription saved." });
  } catch (err: any) {
    console.error("[api/push/subscribe] Error:", err);
    return NextResponse.json(
      { success: false, error: err.message || "Failed to save subscription." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const { limited } = checkRateLimit(req, 30, 60 * 1000);
  if (limited) {
    return NextResponse.json({ success: false, error: "Too many requests." }, { status: 429 });
  }

  try {
    const body = await req.json();
    const { endpoint } = body;

    if (!isValidPushEndpoint(endpoint)) {
      return NextResponse.json({ success: false, error: "Missing or invalid endpoint." }, { status: 400 });
    }

    await removePushSubscription(endpoint);
    return NextResponse.json({ success: true, message: "Push notification subscription removed." });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Failed to remove subscription." },
      { status: 500 }
    );
  }
}
