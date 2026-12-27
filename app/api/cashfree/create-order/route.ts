import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/lib/rateLimit";
import { getBusinessHoursInfo, StoreSettingsOverrides } from "@/lib/businessHours";
import { getLiveAquariumStock } from "@/lib/aquariumStock";
import { evaluateDeliveryZone } from "@/lib/deliveryZones";
import { getEffectivePerimeterKm, isAdvanceSchedulingBlocked } from "@/lib/weatherPolicy";
import { getEffectiveServerWeatherPolicy } from "@/lib/weatherServer";
import { cashfreeFetch, getCashfreeMode, normalizeIndianPhone } from "@/lib/cashfree";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

const DEFAULT_PRICES: Record<string, number> = {
  "gutted-trout": 580,
  "whole-trout": 540,
};

/**
 * Cashfree PG /orders strictly rejects order_tags values that are empty, >100 chars,
 * contain non-ASCII chars (e.g. en-dash, emojis, ₹), HTML brackets, URLs, or `&`.
 */
function sanitizeOrderTagValue(value: unknown, fallback = "na", maxLen = 80): string {
  const cleaned = String(value ?? "")
    .replace(/&/g, "and")
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen)
    .trim();
  return cleaned || fallback;
}

export async function POST(request: Request) {
  const { limited } = checkRateLimit(request, 15, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { error: "Too many payment attempts. Please wait a minute and try again." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const {
      items,
      localityInput = "",
      coords = null,
      deliveryMode = "delivery",
      isScheduledOrder = false,
      scheduledDate = "",
      scheduledSlot = "",
      customerPhone = "",
      customerName = "",
      customerEmail = "",
      notes = {},
    } = body;

    // 1. Verify store operational status
    const { data: settingsRows } = await supabase
      .from("app_settings")
      .select("key, value")
      .in("key", [
        "store_manually_closed",
        "farm_maintenance_active",
        "allow_friday_orders",
        "force_store_open",
        "out_of_stock_manual",
        "weather_delivery_policy",
      ]);

    const settingsMap: Record<string, string> = {};
    (settingsRows || []).forEach((r) => {
      if (r.key) settingsMap[r.key] = r.value;
    });

    const overrides: StoreSettingsOverrides = {
      storeManuallyClosed: settingsMap.store_manually_closed === "true",
      farmMaintenanceActive: settingsMap.farm_maintenance_active === "true",
      allowFridayOrders: true,
      forceStoreOpen: settingsMap.force_store_open === "true",
    };

    const hours = getBusinessHoursInfo(new Date(), overrides);
    if (!hours.isOpen) {
      const canScheduleNow =
        isScheduledOrder &&
        !overrides.storeManuallyClosed &&
        !overrides.farmMaintenanceActive &&
        Boolean(String(scheduledDate || "").trim()) &&
        Boolean(String(scheduledSlot || "").trim());

      if (!canScheduleNow) {
        const msg =
          hours.closedReason === "farm_maintenance" || hours.closedReason === "manual"
            ? "Our farm is temporarily closed for maintenance. Please check back when we reopen."
            : `Deliveries operate 9:00 AM – 8:00 PM IST daily. Please select a valid scheduled date & slot (opens ${hours.nextOpenLabel || "at 9:00 AM"}).`;
        return NextResponse.json({ error: msg }, { status: 400 });
      }
    }

    if (settingsMap.out_of_stock_manual === "true") {
      return NextResponse.json(
        { error: "Live harvest stock is currently sold out. Please check back shortly." },
        { status: 400 }
      );
    }

    // 2. Validate cart items & compute authoritative server prices
    if (!Array.isArray(items) || items.length === 0 || items.length > 25) {
      return NextResponse.json({ error: "Invalid cart size." }, { status: 400 });
    }

    const { data: invRows } = await supabase
      .from("inventory")
      .select("product_id, product_name, price_per_kg, available");

    const priceMap = new Map<string, number>();
    const availMap = new Map<string, boolean>();
    (invRows || []).forEach((r: any) => {
      if (r.product_id) {
        priceMap.set(r.product_id, Number(r.price_per_kg) || DEFAULT_PRICES[r.product_id] || 580);
        availMap.set(r.product_id, r.available !== false);
      }
    });

    // Consolidate duplicate product IDs and sum in exact integer paise before rounding once
    const consolidated = new Map<string, { id: string; name: string; unit: string; quantity: number; unitPrice: number }>();
    for (const item of items) {
      const id = String(item.id || "").trim();
      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty < 0.25 || qty > 100) {
        return NextResponse.json({ error: `Invalid item quantity for ${id || "item"} (minimum 0.25 kg)` }, { status: 400 });
      }
      if (availMap.has(id) && !availMap.get(id)) {
        return NextResponse.json({ error: `${item.name || id} is currently unavailable.` }, { status: 400 });
      }

      const unitPrice = priceMap.get(id) ?? DEFAULT_PRICES[id];
      if (unitPrice === undefined) {
        return NextResponse.json({ error: `Invalid or unknown product ID: ${id}` }, { status: 400 });
      }
      const prev = consolidated.get(id);
      if (prev) {
        prev.quantity = Math.round((prev.quantity + qty) * 1000) / 1000;
      } else {
        consolidated.set(id, {
          id,
          name: String(item.name || id).slice(0, 80),
          unit: String(item.unit || "Kg").slice(0, 16),
          quantity: Math.round(qty * 1000) / 1000,
          unitPrice,
        });
      }
    }

    let serverSubtotalPaise = 0;
    let totalWeightKg = 0;
    const itemSummaries: string[] = [];
    const normalizedItems = Array.from(consolidated.values());

    for (const item of normalizedItems) {
      serverSubtotalPaise += Math.round(item.unitPrice * 100 * item.quantity);
      totalWeightKg += item.quantity;
      itemSummaries.push(`${item.quantity} kg ${item.name}`);
    }
    const serverSubtotal = Math.round(serverSubtotalPaise / 100);

    // 3. Verify live aquarium stock sufficiency
    const liveStock = await getLiveAquariumStock(supabase);
    if (liveStock.totalProcuredKg > 0 && liveStock.remainingKg < totalWeightKg) {
      return NextResponse.json(
        {
          error: `Only ${Math.max(0, liveStock.remainingKg).toFixed(1)} kg live catch available in tanks right now.`,
        },
        { status: 400 }
      );
    }

    // 4. Compute server-verified delivery fee and lock coordinates/locality to evaluated values
    let deliveryFee = 0;
    let resolvedLocality = String(localityInput || notes.locality || "").slice(0, 100);
    let resolvedDistanceKm: number | null = null;
    let verifiedLat: number | null = null;
    let verifiedLng: number | null = null;
    const hasCoordsInput =
      coords &&
      Number.isFinite(Number(coords.lat)) &&
      Number.isFinite(Number(coords.lng)) &&
      Number(coords.lat) !== 0 &&
      Number(coords.lng) !== 0;

    if (deliveryMode !== "pickup") {
      if (totalWeightKg < 1.95) {
        return NextResponse.json(
          { error: "Express delivery requires a minimum order of 2 kg across all Srinagar zones. Please add at least 2 kg or select Malabagh Farm Pickup." },
          { status: 400 }
        );
      }
      if (!hasCoordsInput && !String(localityInput || "").trim()) {
        return NextResponse.json(
          { error: "Please verify your Srinagar delivery location or GPS pin before checkout." },
          { status: 400 }
        );
      }

      if (hasCoordsInput) {
        const latNum = Number(coords.lat);
        const lngNum = Number(coords.lng);
        if (latNum < 32 || latNum > 36 || lngNum < 73 || lngNum > 77) {
          return NextResponse.json(
            { error: "Selected GPS coordinates are outside Kashmir. Please select Malabagh Farm Pickup." },
            { status: 400 }
          );
        }
        verifiedLat = latNum;
        verifiedLng = lngNum;
      }

      const weatherPolicy = await getEffectiveServerWeatherPolicy({
        rawPolicyValue: settingsMap.weather_delivery_policy,
      });
      const isScheduledAdvance = Boolean(!hours.isOpen || isScheduledOrder);
      const perimeter = getEffectivePerimeterKm(weatherPolicy, new Date(), {
        isScheduledAdvance,
        storeIsOpen: hours.isOpen,
      });

      if (perimeter.deliveriesPaused) {
        const isSnowHalt = perimeter.reason === "snow_halt";
        const pauseDetail = weatherPolicy.pauseReason?.trim();
        const pauseErr = isSnowHalt
          ? `Due to ${pauseDetail ? pauseDetail.toLowerCase() : "heavy snowfall across Srinagar"}, all express deliveries and tomorrow/advance scheduled orders are temporarily paused for safety. Please check back once weather clears, or visit our Malabagh Farm for walk-in pickup.`
          : `Express deliveries and tomorrow/advance scheduled orders across Srinagar are temporarily paused today${pauseDetail ? ` (${pauseDetail})` : ""}. Please check back later or visit our Malabagh Farm for walk-in pickup.`;
        return NextResponse.json({ error: pauseErr }, { status: 400 });
      }
      if (isScheduledAdvance && isAdvanceSchedulingBlocked(weatherPolicy)) {
        const wNoun = weatherPolicy.condition === "snow" ? "snowfall" : "rain";
        return NextResponse.json(
          {
            error: `Due to active ${wNoun} in Srinagar, advance scheduled deliveries for tomorrow or upcoming dates are paused. During open hours (9 AM – 8 PM), same-day express delivery runs within 0–${perimeter.maxRadiusKm} km or you can visit our Malabagh Farm for walk-in pickup.`,
          },
          { status: 400 }
        );
      }

      const zone = evaluateDeliveryZone({
        localityInput: String(localityInput || ""),
        coords: verifiedLat !== null && verifiedLng !== null ? { lat: verifiedLat, lng: verifiedLng } : null,
        weightKg: totalWeightKg,
        maxRadiusKm: perimeter.maxRadiusKm,
        cutoffReason: perimeter.reason,
      });

      if (!zone.isDeliverable) {
        const isSnowHalt = perimeter.deliveriesPaused && perimeter.reason === "snow_halt";
        const isOpsHalt = perimeter.deliveriesPaused && perimeter.reason === "ops_halt";
        const pauseDetail = weatherPolicy.pauseReason?.trim();
        const errorMsg = isSnowHalt
          ? `Due to ${pauseDetail ? pauseDetail.toLowerCase() : "heavy snowfall across Srinagar"}, all express deliveries are temporarily paused for rider safety. Please check back once roads clear, or select Malabagh Farm Pickup.`
          : isOpsHalt
          ? `Express deliveries across Srinagar are temporarily paused today${pauseDetail ? ` (${pauseDetail})` : ""}. Please check back later or select Malabagh Farm Pickup.`
          : zone.eveningCutoffHoldActive
          ? `After 5:00 PM IST, same-day express delivery is limited to 0–${perimeter.maxRadiusKm} km (${zone.distanceKm.toFixed(
              1
            )} km). Please select Malabagh Farm Pickup until 8:00 PM or order tomorrow morning from 9:00 AM.`
          : zone.weatherHoldActive
          ? `Due to active ${
              weatherPolicy.condition === "snow" ? "snowfall" : "rain"
            } in Srinagar, express delivery is temporarily paused beyond ${
              perimeter.maxRadiusKm
            } km (${zone.distanceKm.toFixed(
              1
            )} km). Please check back once weather clears, or select Malabagh Farm Pickup.`
          : `Selected address is outside our ${perimeter.maxRadiusKm} km express delivery perimeter. Please select Malabagh Farm Pickup.`;
        return NextResponse.json({ error: errorMsg }, { status: 400 });
      }
      deliveryFee = zone.deliveryFee;
      if (zone.localityDisplayName) resolvedLocality = zone.localityDisplayName;
      if (zone.distanceKm != null) resolvedDistanceKm = zone.distanceKm;
    }

    const finalAmountRupees = Math.round((serverSubtotal + deliveryFee) * 100) / 100;
    if (finalAmountRupees < 1) {
      return NextResponse.json({ error: "Order total must be at least ₹1" }, { status: 400 });
    }

    const reqOrigin = new URL(request.url).origin;
    const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(reqOrigin);
    const canonicalSiteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");
    const origin = canonicalSiteUrl || (isLocalOrigin ? reqOrigin : "https://urbantrout.in");

    const orderId = `UT_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;
    const cleanPhone = normalizeIndianPhone(customerPhone || notes.customer_phone);
    const cleanName = String(customerName || notes.customer_name || "Valued Customer").trim().slice(0, 40) || "Valued Customer";
    const cleanEmail = String(customerEmail || notes.customer_email || "").trim().slice(0, 60);

    const validatedMapsUrl =
      deliveryMode === "pickup"
        ? null
        : verifiedLat !== null && verifiedLng !== null
        ? `https://www.google.com/maps/dir/?api=1&destination=${verifiedLat},${verifiedLng}`
        : null;

    // 5. Persist authoritative checkout context (fail closed so orders/place never accepts unverified payloads)
    const { error: ctxErr } = await supabase.from("app_settings").upsert(
      {
        key: `cf_order_ctx_${orderId}`,
        value: JSON.stringify({
          order_id: orderId,
          customer_name: cleanName,
          customer_phone: cleanPhone,
          customer_email: cleanEmail || null,
          locality: deliveryMode === "pickup" ? "Malabagh Farm Pickup" : resolvedLocality,
          address: String(notes.address || "").slice(0, 400),
          pincode: String(notes.pincode || "").slice(0, 12),
          latitude: deliveryMode === "pickup" ? null : verifiedLat,
          longitude: deliveryMode === "pickup" ? null : verifiedLng,
          distance_km: deliveryMode === "pickup" ? 0 : resolvedDistanceKm,
          google_maps_url: validatedMapsUrl,
          pin_source: deliveryMode === "pickup" ? null : (notes.pin_source || null),
          gps_accuracy_m: deliveryMode === "pickup" ? null : (notes.gps_accuracy_m ?? null),
          delivery_zone: deliveryMode === "pickup" ? "farm_pickup" : "express_delivery",
          delivery_fee: deliveryFee,
          subtotal: serverSubtotal,
          total: finalAmountRupees,
          items: normalizedItems.map((i) => ({
            id: i.id,
            name: i.name,
            quantity: i.quantity,
            unit: i.unit,
            price: i.unitPrice,
          })),
          is_scheduled: Boolean(isScheduledOrder),
          scheduled_date: isScheduledOrder ? String(scheduledDate || "").slice(0, 30) : "",
          scheduled_slot: isScheduledOrder ? String(scheduledSlot || "").slice(0, 30) : "",
          created_at: new Date().toISOString(),
        }),
        description: "Pending Cashfree Checkout Context",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
    if (ctxErr) {
      console.error("[create-order] Failed to persist checkout context:", ctxErr.message);
      return NextResponse.json({ error: "Could not initialize checkout session. Please retry." }, { status: 500 });
    }

    // 6. Create Cashfree PG Order
    const cfPayload = {
      order_id: orderId,
      order_amount: finalAmountRupees,
      order_currency: "INR",
      customer_details: {
        customer_id: `cust_${cleanPhone}`,
        customer_name: cleanName,
        customer_email: cleanEmail || "orders@urbantrout.in",
        customer_phone: cleanPhone,
      },
      order_meta: {
        return_url: `${origin}/checkout?cf_order_id={order_id}`,
        notify_url: `${origin}/api/cashfree/webhook`,
        payment_methods: "upi",
      },
      order_note: sanitizeOrderTagValue(`Urban Trout: ${itemSummaries.join(", ")}`, "Urban Trout Express Order", 180),
      order_tags: {
        channel: "WEBSITE_CHECKOUT",
        customer_phone: sanitizeOrderTagValue(cleanPhone, "9999999999", 20),
        customer_name: sanitizeOrderTagValue(cleanName, "Valued Customer", 40),
        is_scheduled: isScheduledOrder ? "true" : "false",
        scheduled_slot: isScheduledOrder ? sanitizeOrderTagValue(scheduledSlot, "scheduled", 40) : "express",
        items_summary: sanitizeOrderTagValue(itemSummaries.join(", "), "Fresh Rainbow Trout", 80),
      },
    };

    const cfRes = await cashfreeFetch("/orders", { method: "POST", body: cfPayload });
    if (!cfRes.ok || !cfRes.data?.payment_session_id) {
      console.error("Cashfree create-order error:", cfRes.status, cfRes.data);
      return NextResponse.json(
        { error: cfRes.data?.message || "Failed to initialize Cashfree payment session" },
        { status: cfRes.status >= 400 ? cfRes.status : 500 }
      );
    }

    return NextResponse.json({
      success: true,
      order_id: cfRes.data.order_id,
      cf_order_id: cfRes.data.cf_order_id,
      payment_session_id: cfRes.data.payment_session_id,
      amount: Math.round(finalAmountRupees * 100),
      order_amount: finalAmountRupees,
      currency: "INR",
      mode: getCashfreeMode(),
    });
  } catch (err: any) {
    console.error("Cashfree create-order exception:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to create Cashfree order" },
      { status: 500 }
    );
  }
}
