import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import type { FarmVisit, VisitStatus } from "@/lib/supabase";
import { requireAdminAuth } from "@/lib/adminAuth";
import { checkRateLimit } from "@/lib/rateLimit";

const RECAPTCHA_SECRET = process.env.RECAPTCHA_SECRET_KEY;

// ─── POST: Pre-Notify a Farm Visit ───
export async function POST(request: Request) {
  // Rate limit: max 15 visit booking requests per minute per IP
  const { limited } = checkRateLimit(request, 15, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many visit booking attempts. Please wait a minute before trying again." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const {
      visitor_name,
      phone,
      email,
      visit_date,
      time_slot,
      guest_count,
      visit_purpose,
      special_requests,
      token,
    } = body;

    // 1. Validate required fields (Email is optional for walk-ins / phone bookings)
    if (!visitor_name?.trim() || !phone?.trim() || !visit_date || !time_slot) {
      return NextResponse.json(
        { success: false, error: "Please provide your Full Name, Phone number, Date, and requested Time Slot." },
        { status: 400 }
      );
    }

    // Validate that visit_date is not a Friday (Farm Maintenance)
    const dateParts = String(visit_date).split("-").map(Number);
    if (dateParts.length >= 3) {
      const visitDay = new Date(dateParts[0], dateParts[1] - 1, dateParts[2]).getDay();
      if (visitDay === 5) {
        return NextResponse.json(
          {
            success: false,
            error: "Our farm is closed on Fridays for scheduled Farm Maintenance. Please select another date between Saturday and Thursday.",
          },
          { status: 400 }
        );
      }
    }

    // 2. Validate Google reCAPTCHA if token provided (fail closed on verification error)
    if (token && RECAPTCHA_SECRET) {
      try {
        const verifyRes = await fetch("https://www.google.com/recaptcha/api/siteverify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            secret: RECAPTCHA_SECRET,
            response: String(token),
          }).toString(),
        });
        const verifyData = await verifyRes.json();
        if (!verifyData.success || (verifyData.score !== undefined && verifyData.score < 0.3)) {
          return NextResponse.json(
            { success: false, error: "Security check failed. Please refresh and try again." },
            { status: 403 }
          );
        }
      } catch (recaptchaErr) {
        console.error("reCAPTCHA check error:", recaptchaErr);
        return NextResponse.json(
          { success: false, error: "Security verification failed. Please retry." },
          { status: 502 }
        );
      }
    }

    const cleanPhone = String(phone).replace(/\D/g, "").slice(-10);
    const fakeSeqs = ["1234567890", "0123456789", "9876543210", "0987654321", "9898989898", "9191919191", "9090909090", "9999900000"];
    if (
      !/^[6-9]\d{9}$/.test(cleanPhone) ||
      /^(\d)\1{9}$/.test(cleanPhone) ||
      fakeSeqs.includes(cleanPhone) ||
      new Set(cleanPhone.split("")).size < 4
    ) {
      return NextResponse.json(
        { success: false, error: "Please provide a valid 10-digit Indian mobile number." },
        { status: 400 }
      );
    }
    const guests = Math.max(1, parseInt(String(guest_count || 1), 10));
    const purpose = visit_purpose || "Live Trout Purchase / Viewing";
    const nowIso = new Date().toISOString();

    const newVisit: FarmVisit = {
      id: `visit_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      visitor_name: visitor_name.trim(),
      phone: cleanPhone,
      email: email?.trim() || null,
      visit_date,
      time_slot,
      guest_count: guests,
      visit_purpose: purpose,
      special_requests: special_requests?.trim() || null,
      status: "pending",
      admin_notes: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    let dbSaved = false;

    // 3. Try saving to public.farm_visits table
    try {
      const { error: insertErr } = await supabase.from("farm_visits").insert({
        id: newVisit.id,
        visitor_name: newVisit.visitor_name,
        phone: newVisit.phone,
        email: newVisit.email,
        visit_date: newVisit.visit_date,
        time_slot: newVisit.time_slot,
        guest_count: newVisit.guest_count,
        visit_purpose: newVisit.visit_purpose,
        special_requests: newVisit.special_requests,
        status: "pending",
        admin_notes: null,
        created_at: nowIso,
      });

      if (!insertErr) {
        dbSaved = true;
      } else {
        console.warn("Supabase farm_visits table insert notice:", insertErr.message);
      }
    } catch (dbErr) {
      console.warn("farm_visits table not reachable directly:", dbErr);
    }

    // 4. Fallback: Save to leads table with [FARM_VISIT] metadata tag if table not yet migrated
    if (!dbSaved) {
      try {
        const visitPayload = JSON.stringify({
          visit_id: newVisit.id,
          visitor_name: newVisit.visitor_name,
          date: newVisit.visit_date,
          slot: newVisit.time_slot,
          guests: newVisit.guest_count,
          purpose: newVisit.visit_purpose,
          requests: newVisit.special_requests,
          status: "pending",
        });

        await supabase.from("leads").insert({
          customer_name: newVisit.visitor_name,
          customer_phone: cleanPhone,
          customer_email: newVisit.email,
          customer_locality: "Srinagar (Farm Visit)",
          customer_address: `Farm Visit Request: ${newVisit.visit_date} @ ${newVisit.time_slot}`,
          customer_pincode: "190006",
          cart_items: [],
          estimated_total: 0,
          status: "abandoned",
          notes: `[FARM_VISIT] ${visitPayload}`,
          created_at: nowIso,
          updated_at: nowIso,
        });
      } catch (leadErr) {
        console.warn("Leads fallback notice:", leadErr);
      }
    }

    // 5. Insert customer record ONLY if not already present (never overwrite existing customer profile/timestamps unauthenticated)
    try {
      const { data: existingCustomer } = await supabase
        .from("customers")
        .select("phone")
        .eq("phone", cleanPhone)
        .maybeSingle();

      if (!existingCustomer) {
        await supabase.from("customers").insert({
          phone: cleanPhone,
          name: newVisit.visitor_name,
          locality: "Srinagar (Farm Visitor)",
          pincode: "190006",
          notes: `[Farm Visit Pre-Notified] Date: ${newVisit.visit_date} (${newVisit.time_slot}) | ${newVisit.guest_count} Guests | Purpose: ${newVisit.visit_purpose}`,
          last_order_at: nowIso,
        });
      }
    } catch (custErr) {
      console.warn("Customers insert notice:", custErr);
    }

    // 6. Instant Telegram Alert
    try {
      const { notifyFarmVisit } = await import("@/lib/telegram");
      await notifyFarmVisit(newVisit);
    } catch (tgErr) {
      console.warn("Telegram visit notification notice:", tgErr);
    }

    // 7. Resend Email Alert (only if email provided)
    if (newVisit.email && newVisit.email.includes("@")) {
      try {
        const { sendFarmVisitEmail } = await import("@/lib/email");
        await sendFarmVisitEmail(newVisit);
      } catch (emailErr) {
        console.warn("Email visit notification notice:", emailErr);
      }
    }

    return NextResponse.json({
      success: true,
      visit: newVisit,
      message: "Your farm visit pre-notification has been submitted! Our team will prepare for your arrival.",
    });

  } catch (error: any) {
    console.error("Farm Visits POST error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to submit farm visit request." },
      { status: 500 }
    );
  }
}

// ─── GET: Fetch Farm Visits (Admin) or Single Pass Verification ───
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const passId = searchParams.get("id");
    const statusFilter = searchParams.get("status");

    // If fetching a single pass by ID (e.g. for visitor QR verification), validate format & require exact match (never substring!)
    if (passId) {
      if (!/^[A-Za-z0-9_-]{4,80}$/.test(passId)) {
        return NextResponse.json({ success: false, error: "Invalid pass ID" }, { status: 400 });
      }

      // Try direct farm_visits table first
      try {
        const { data: directVisit } = await supabase
          .from("farm_visits")
          .select("id, visitor_name, phone, visit_date, time_slot, guest_count, visit_purpose, special_requests, status, created_at, updated_at")
          .eq("id", passId)
          .maybeSingle();

        if (directVisit) {
          const maskedPhone = directVisit.phone
            ? `******${String(directVisit.phone).replace(/\D/g, "").slice(-4)}`
            : null;
          return NextResponse.json({
            success: true,
            visit: { ...directVisit, phone: maskedPhone, email: null, admin_notes: null },
          });
        }
      } catch (_) {}

      // Fallback: search in leads table using exact JSON visit_id match
      try {
        const { data: leadsData } = await supabase
          .from("leads")
          .select("id, customer_name, customer_phone, notes, created_at, updated_at")
          .ilike("notes", "%[FARM_VISIT]%")
          .order("created_at", { ascending: false })
          .limit(200);

        if (leadsData) {
          for (const item of leadsData) {
            if (!item.notes) continue;
            try {
              const jsonStr = item.notes.replace("[FARM_VISIT]", "").trim();
              const parsed = JSON.parse(jsonStr);
              if (item.id === passId || parsed.visit_id === passId) {
                const maskedPhone = item.customer_phone
                  ? `******${String(item.customer_phone).replace(/\D/g, "").slice(-4)}`
                  : null;
                return NextResponse.json({
                  success: true,
                  visit: {
                    id: parsed.visit_id || item.id,
                    visitor_name: parsed.visitor_name || item.customer_name || "Visitor",
                    phone: maskedPhone,
                    email: null,
                    visit_date: parsed.date || item.created_at?.split("T")[0],
                    time_slot: parsed.slot || "Morning",
                    guest_count: parsed.guests || 1,
                    visit_purpose: parsed.purpose || "Live Trout Purchase / Viewing",
                    special_requests: parsed.requests || null,
                    status: (parsed.status as VisitStatus) || "pending",
                    admin_notes: null,
                    created_at: item.created_at,
                    updated_at: item.updated_at,
                  },
                });
              }
            } catch (_) {}
          }
        }
      } catch (_) {}

      return NextResponse.json({ success: false, error: "Visit pass not found" }, { status: 404 });
    }

    // Otherwise, fetching full list of all visits requires admin privileges
    const authError = await requireAdminAuth(request);
    if (authError) return authError;

    let visits: FarmVisit[] = [];

    // 1. Try querying farm_visits table
    try {
      let query = supabase.from("farm_visits").select("*").order("created_at", { ascending: false });
      if (statusFilter && statusFilter !== "all") {
        query = query.eq("status", statusFilter);
      }
      const { data, error } = await query;
      if (!error && Array.isArray(data) && data.length > 0) {
        visits = data as FarmVisit[];
      }
    } catch (tableErr) {
      console.warn("farm_visits table query fallback:", tableErr);
    }

    // 2. Fallback: Parse from leads table if farm_visits table is empty or uncreated
    if (visits.length === 0) {
      try {
        const { data: leadsData } = await supabase
          .from("leads")
          .select("*")
          .order("created_at", { ascending: false });

        if (leadsData) {
          const parsedVisits: FarmVisit[] = [];
          for (const item of leadsData) {
            if (item.notes && item.notes.includes("[FARM_VISIT]")) {
              try {
                const jsonStr = item.notes.replace("[FARM_VISIT]", "").trim();
                const parsed = JSON.parse(jsonStr);
                parsedVisits.push({
                  id: parsed.visit_id || item.id,
                  visitor_name: parsed.visitor_name || item.customer_name || "Visitor",
                  phone: item.customer_phone,
                  email: item.customer_email || null,
                  visit_date: parsed.date || item.created_at?.split("T")[0],
                  time_slot: parsed.slot || "Morning (10:00 AM - 12:00 PM)",
                  guest_count: parsed.guests || 1,
                  visit_purpose: parsed.purpose || "Live Trout Purchase / Viewing",
                  special_requests: parsed.requests || null,
                  status: (parsed.status as VisitStatus) || (item.status === "converted" ? "completed" : "pending"),
                  admin_notes: parsed.admin_notes || null,
                  created_at: item.created_at,
                  updated_at: item.updated_at,
                });
              } catch (_) {
                parsedVisits.push({
                  id: item.id,
                  visitor_name: item.customer_name || "Visitor",
                  phone: item.customer_phone,
                  email: item.customer_email || null,
                  visit_date: item.created_at?.split("T")[0],
                  time_slot: "Flexible",
                  guest_count: 1,
                  visit_purpose: "Farm Visit",
                  special_requests: item.notes,
                  status: "pending",
                  admin_notes: null,
                  created_at: item.created_at,
                  updated_at: item.updated_at,
                });
              }
            }
          }

          if (parsedVisits.length > 0) {
            visits = statusFilter && statusFilter !== "all"
              ? parsedVisits.filter(v => v.status === statusFilter)
              : parsedVisits;
          }
        }
      } catch (leadFallbackErr) {
        console.warn("Error parsing visits from leads:", leadFallbackErr);
      }
    }

    return NextResponse.json({
      success: true,
      visits,
      count: visits.length,
    });

  } catch (error: any) {
    console.error("Farm Visits GET error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to fetch farm visits." },
      { status: 500 }
    );
  }
}

// ─── PATCH: Update Visit Status & Admin Notes (Admin) ───
export async function PATCH(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const {
      id,
      status,
      admin_notes,
      visitor_name,
      email,
      phone,
      visit_date,
      time_slot,
      guest_count,
      visit_purpose,
    } = body;

    if (!id || !status) {
      return NextResponse.json(
        { success: false, error: "Missing visit ID or new status." },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    let updated = false;

    // 1. Try updating farm_visits table
    try {
      const updatePayload: any = { status, updated_at: nowIso };
      if (admin_notes !== undefined) updatePayload.admin_notes = admin_notes;

      const { error } = await supabase
        .from("farm_visits")
        .update(updatePayload)
        .eq("id", id);

      if (!error) updated = true;
    } catch (_) {}

    // 2. Fallback: Update leads record if matched
    if (!updated) {
      try {
        const { data: leads } = await supabase.from("leads").select("*").order("created_at", { ascending: false });
        if (leads) {
          for (const lead of leads) {
            if (lead.id === id || (lead.notes && lead.notes.includes(id))) {
              let updatedNotes = lead.notes;
              try {
                const jsonStr = lead.notes.replace("[FARM_VISIT]", "").trim();
                const parsed = JSON.parse(jsonStr);
                parsed.status = status;
                if (admin_notes !== undefined) parsed.admin_notes = admin_notes;
                updatedNotes = `[FARM_VISIT] ${JSON.stringify(parsed)}`;
              } catch (_) {}

              await supabase.from("leads").update({
                notes: updatedNotes,
                status: status === "completed" ? "converted" : "abandoned",
                updated_at: nowIso,
              }).eq("id", lead.id);

              updated = true;
              break;
            }
          }
        }
      } catch (leadUpdateErr) {
        console.warn("Lead fallback update notice:", leadUpdateErr);
      }
    }

    // 3. If Farm Manager is confirming the visit, trigger official Approval Email Pass to visitor
    if (status === "confirmed") {
      let visitObj: any = {
        id,
        visitor_name,
        email,
        phone,
        visit_date,
        time_slot,
        guest_count,
        visit_purpose,
        admin_notes,
      };

      // If email or other vital fields are missing from body, retrieve from database
      if (!visitObj.email || !visitObj.visitor_name) {
        // Try getting from farm_visits
        try {
          const { data } = await supabase.from("farm_visits").select("*").eq("id", id).maybeSingle();
          if (data) {
            visitObj = { ...data, ...visitObj };
          }
        } catch (_) {}

        // Fallback: search all leads
        if (!visitObj.email) {
          try {
            const { data: leads } = await supabase.from("leads").select("*").order("created_at", { ascending: false });
            if (leads) {
              for (const lead of leads) {
                if (lead.id === id || (lead.notes && lead.notes.includes(id))) {
                  try {
                    const jsonStr = lead.notes.replace("[FARM_VISIT]", "").trim();
                    const parsed = JSON.parse(jsonStr);
                    visitObj = {
                      id: parsed.visit_id || lead.id,
                      visitor_name: parsed.visitor_name || lead.customer_name,
                      phone: lead.customer_phone,
                      email: lead.customer_email,
                      visit_date: parsed.date,
                      time_slot: parsed.slot,
                      guest_count: parsed.guests || 1,
                      visit_purpose: parsed.purpose || "Live Trout Purchase / Viewing",
                      admin_notes: admin_notes || parsed.admin_notes || null,
                    };
                    break;
                  } catch (_) {}
                }
              }
            }
          } catch (_) {}
        }
      }

      console.log("Farm visit confirmed. Sending pass to:", visitObj?.email, "Visit ID:", visitObj?.id);

      if (visitObj && visitObj.email && visitObj.email.includes("@")) {
        try {
          const { sendFarmVisitApprovedEmail } = await import("@/lib/email");
          await sendFarmVisitApprovedEmail({
            id: visitObj.id || id,
            visitor_name: visitObj.visitor_name || "Valued Visitor",
            phone: visitObj.phone || "",
            email: visitObj.email,
            visit_date: visitObj.visit_date || new Date().toISOString().split("T")[0],
            time_slot: visitObj.time_slot || "Morning Batch (10:30 AM – 11:30 AM)",
            guest_count: visitObj.guest_count || 1,
            visit_purpose: visitObj.visit_purpose || "Live Trout Purchase / Viewing",
            admin_notes: admin_notes || visitObj.admin_notes || null,
          });
          console.log("Approval email pass sent successfully for visit:", visitObj.id);
        } catch (emailErr) {
          console.error("Error sending approval email pass:", emailErr);
        }
      } else {
        console.warn("Could not send approval email pass: No valid email found for visit", id);
      }
    }

    return NextResponse.json({
      success: true,
      message: `Visit status updated to ${status}. ${status === "confirmed" ? "Official Approval Email Pass sent to visitor." : ""}`,
    });

  } catch (error: any) {
    console.error("Farm Visits PATCH error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to update visit." },
      { status: 500 }
    );
  }
}

// ─── DELETE: Delete Farm Visit (Admin) ───
export async function DELETE(request: Request) {
  const authError = await requireAdminAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ success: false, error: "Missing visit ID" }, { status: 400 });
    }

    // Try deleting from farm_visits table
    await supabase.from("farm_visits").delete().eq("id", id);

    // Also remove from leads table fallback if matched
    try {
      const { data: leads } = await supabase.from("leads").select("id, notes");
      if (leads) {
        for (const l of leads) {
          if (l.id === id || (l.notes && l.notes.includes(id))) {
            await supabase.from("leads").delete().eq("id", l.id);
          }
        }
      }
    } catch (_) {}

    return NextResponse.json({ success: true, message: "Visit deleted successfully" });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error?.message || "Failed to delete visit" }, { status: 500 });
  }
}
