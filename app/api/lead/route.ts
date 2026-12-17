import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdminAuth, requireSuperAdminAuth } from "@/lib/adminAuth";
import { checkRateLimit } from "@/lib/rateLimit";

// Use service role key if configured in Vercel to bypass RLS, or fallback to anon key
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(request: Request) {
  // Rate limit: max 20 lead creation requests per minute per IP
  const { limited } = checkRateLimit(request, 20, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many requests. Please wait a moment." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const { lead } = body;

    if (!lead || !lead.customer_phone) {
      return NextResponse.json({ success: false, error: "Missing phone" }, { status: 400 });
    }

    const cleanPhone = String(lead.customer_phone).replace(/\D/g, "").slice(-10);
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      return NextResponse.json({ success: false, error: "Valid 10-digit Indian phone required" }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    const payload = {
      customer_name: String(lead.customer_name || "Interested Customer").trim().slice(0, 80) || "Interested Customer",
      customer_phone: cleanPhone,
      customer_email: lead.customer_email ? String(lead.customer_email).trim().slice(0, 100) : null,
      customer_locality: lead.customer_locality ? String(lead.customer_locality).trim().slice(0, 100) : null,
      customer_address: lead.customer_address ? String(lead.customer_address).trim().slice(0, 300) : null,
      customer_pincode: lead.customer_pincode ? String(lead.customer_pincode).trim().slice(0, 12) : null,
      cart_items: Array.isArray(lead.cart_items) ? lead.cart_items.slice(0, 25) : [],
      estimated_total: Math.max(0, Number(lead.estimated_total) || 0),
      status: "abandoned",
      notes: String(lead.notes || `Abandoned checkout (₹${Number(lead.estimated_total) || 0})`).slice(0, 500),
      updated_at: nowIso,
    };

    // Only update recent abandoned leads (< 2 hours) for the same phone; never delete or overwrite confirmed/paid leads
    const twoHoursAgoIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const { data: recentAbandoned } = await supabase
      .from("leads")
      .select("id")
      .eq("customer_phone", cleanPhone)
      .eq("status", "abandoned")
      .gte("created_at", twoHoursAgoIso)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let primaryLeadId: string | undefined;

    if (recentAbandoned?.id) {
      primaryLeadId = recentAbandoned.id;
      await supabase.from("leads").update(payload).eq("id", primaryLeadId);
    } else {
      const { data, error } = await supabase.from("leads").insert([payload]).select("id").single();
      if (error) {
        console.error("API Lead Insert Error:", error.message);
      }
      primaryLeadId = data?.id;
    }

    // Insert into customers ONLY if phone does not already exist (never overwrite existing CRM records)
    try {
      const { data: existingCust } = await supabase
        .from("customers")
        .select("phone")
        .eq("phone", cleanPhone)
        .maybeSingle();
      if (!existingCust) {
        await supabase.from("customers").insert({
          phone: cleanPhone,
          name: payload.customer_name,
          locality: payload.customer_locality || "Srinagar",
          pincode: payload.customer_pincode || "190006",
          notes: payload.notes,
          last_order_at: nowIso,
        });
      }
    } catch (_) {}

    return NextResponse.json({ success: true, leadId: primaryLeadId });
  } catch (err: any) {
    console.error("Lead API error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const authError = await requireSuperAdminAuth(request);
  if (authError) return authError;

  try {
    const { data: rawLeads, error } = await supabase
      .from("leads")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("API Lead GET error:", error.message);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    // Deduplicate in memory by clean customer_phone so only the latest record per customer is returned
    const seenPhones = new Set<string>();
    const deduplicated: any[] = [];

    for (const lead of rawLeads || []) {
      const cleanPhone = (lead.customer_phone || "").replace(/\D/g, "").slice(-10);
      const key = cleanPhone || lead.id;
      if (!seenPhones.has(key)) {
        seenPhones.add(key);
        deduplicated.push({
          ...lead,
          customer_phone: cleanPhone || lead.customer_phone,
        });
      }
    }

    return NextResponse.json({ success: true, leads: deduplicated });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const authError = await requireSuperAdminAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const phone = searchParams.get("phone");

    if (!id && !phone) {
      return NextResponse.json({ success: false, error: "Missing id or phone" }, { status: 400 });
    }

    if (phone) {
      const clean = phone.replace(/\D/g, "").slice(-10);
      // Delete all matching records in leads by phone
      const { error: delLeadErr } = await supabase.from("leads").delete().eq("customer_phone", clean);
      if (delLeadErr) console.error("Error deleting lead by phone:", delLeadErr.message);

      // Also delete from customers
      try {
        await supabase.from("customers").delete().eq("phone", clean);
      } catch (_) {}
    }

    if (id) {
      const { error: delIdErr } = await supabase.from("leads").delete().eq("id", id);
      if (delIdErr) console.error("Error deleting lead by ID:", delIdErr.message);
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("API Lead DELETE error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const authError = await requireSuperAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const { id, phone, status, notes } = body;

    if (!id && !phone) {
      return NextResponse.json({ success: false, error: "Missing lead id or phone" }, { status: 400 });
    }

    const updatePayload: any = {
      updated_at: new Date().toISOString(),
    };
    if (status !== undefined) updatePayload.status = status;
    if (notes !== undefined) updatePayload.notes = notes;

    let query = supabase.from("leads").update(updatePayload);

    if (id) {
      query = query.eq("id", id);
    } else if (phone) {
      const clean = String(phone).replace(/\D/g, "").slice(-10);
      query = query.eq("customer_phone", clean);
    }

    const { error } = await query;
    if (error) throw error;

    // If phone is provided or available, also update any duplicate rows with that same phone
    if (phone) {
      const clean = String(phone).replace(/\D/g, "").slice(-10);
      await supabase.from("leads").update(updatePayload).eq("customer_phone", clean);
      try {
        await supabase
          .from("customers")
          .update({ notes: `Lead Status: ${status || "updated"}`, last_order_at: new Date().toISOString() })
          .eq("phone", clean);
      } catch (_) {}
    }

    return NextResponse.json({ success: true, updated: updatePayload });
  } catch (err: any) {
    console.error("API Lead PATCH error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
