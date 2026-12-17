import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabaseServer = createClient(supabaseUrl, supabaseKey);

export async function GET(req: NextRequest) {
  // 1. Rate limiting: 30 requests per minute per IP
  const { limited } = checkRateLimit(req, 30, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many requests. Please slow down." },
      { status: 429 }
    );
  }

  try {
    // 2. Require authenticated Supabase session (never expose order history/addresses/GPS solely by unauthenticated ?phone=)
    let authUserEmail: string | null = null;
    let authUserId: string | null = null;
    let authUserPhone: string | null = null;

    const authHeader = req.headers.get("authorization") || req.headers.get("Authorization");
    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
      const token = authHeader.substring(7).trim();
      try {
        const { data: { user }, error: authErr } = await supabaseServer.auth.getUser(token);
        if (!authErr && user) {
          authUserId = user.id;
          const isEmailVerified = Boolean(user.email_confirmed_at || user.app_metadata?.provider === "google");
          authUserEmail = (isEmailVerified && user.email) ? user.email.toLowerCase().trim() : null;
          // NEVER trust mutable user_metadata.phone — only OTP-verified user.phone is authoritative
          const rawVerifiedPhone = user.phone && user.phone_confirmed_at ? user.phone : "";
          const digits = String(rawVerifiedPhone).replace(/\D/g, "").slice(-10);
          authUserPhone = digits.length === 10 ? digits : null;
        }
      } catch (_) {}
    }

    if (!authUserEmail && !authUserId) {
      return NextResponse.json(
        { success: false, error: "Please sign in to view your order history." },
        { status: 401 }
      );
    }

    // 3. Build query bound strictly to the authenticated user's verified email/phone (never trust arbitrary ?phone= params)
    let query = supabaseServer
      .from("orders")
      .select("id, order_number, customer_name, customer_phone, customer_address, customer_locality, customer_pincode, items, subtotal, delivery_fee, total, delivery_zone, status, created_at")
      .order("created_at", { ascending: false })
      .limit(50);

    const safeEmail = authUserEmail ? authUserEmail.replace(/[,()%_*\\]/g, "") : null;
    const emailPattern = safeEmail ? `%(Email: ${safeEmail})%` : null;

    if (emailPattern && authUserPhone) {
      query = query.or(
        `customer_phone.eq.${authUserPhone},customer_address.ilike.${emailPattern}`
      );
    } else if (emailPattern) {
      query = query.ilike("customer_address", emailPattern);
    } else if (authUserPhone) {
      query = query.eq("customer_phone", authUserPhone);
    } else {
      return NextResponse.json({ success: true, orders: [] });
    }

    const { data: orders, error: dbError } = await query;

    if (dbError) {
      console.error("[api/customer/orders] Database error:", dbError);
      return NextResponse.json(
        { success: false, error: "Could not retrieve order history." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      orders: orders || [],
    });
  } catch (err: any) {
    console.error("[api/customer/orders] Internal error:", err);
    return NextResponse.json(
      { success: false, error: err.message || "Failed to fetch orders." },
      { status: 500 }
    );
  }
}
