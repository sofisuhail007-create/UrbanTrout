import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import fs from "fs";
import path from "path";
import { requireAdminAuth, requireSuperAdminAuth } from "@/lib/adminAuth";
import { invalidateShopCache } from "@/lib/shopCache";
import { DEFAULT_WEATHER_POLICY } from "@/lib/weatherPolicy";
import { invalidateWeatherPolicyCache } from "@/lib/weatherServer";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

const DEFAULT_SETTINGS: Record<string, string> = {
  delivery_radius_km: "8",
  farm_latitude: "34.144709",
  farm_longitude: "74.824525",
  farm_address_label: "Urban Trout Aquaculture Farm (Malabagh, Srinagar)",
  delivery_fee_outside_5km: "40",
  allow_outside_radius_delivery: "false",
  max_dispatch_mins: "60",
  upi_id: "Vyapar.178760132267@hdfcbank",
  payment_channels: JSON.stringify([
    {
      id: "hdfc_counter_upi",
      name: "HDFC Bank (SmartHub Vyapar)",
      type: "upi_qr",
      vpa: "Vyapar.178760132267@hdfcbank",
      accountName: "Urban Trout Aquaculture",
      description: "Counter POS & Invoice locked QR for direct HDFC collections (Vyapar.178760132267@hdfcbank) (Default)",
      enabled: true,
      isDefault: true,
    },
    {
      id: "cashfree_dynamic",
      name: "Cashfree Dynamic Payment Link & QR",
      type: "cashfree",
      description: "Auto-generated single-use payment links and checkout QR with real-time payment auto-capture",
      enabled: true,
      isDefault: false,
    },
    {
      id: "jk_bank_mpay",
      name: "J&K Bank Soundbox & mPay",
      type: "bank_transfer",
      accountNumber: "0724010100000499",
      ifsc: "JAKA0MALBAG",
      vpa: "JKBMERC00828895@jkb",
      accountName: "Urban Trout Aquaculture",
      branch: "Malabagh, Srinagar",
      description: "Counter Soundbox (TERM00828895) & direct mPay transfers",
      enabled: true,
      isDefault: false,
    },
  ]),
  jk_bank_account_number: "0724010100000499",
  jk_bank_ifsc: "JAKA0MALBAG",
  jk_bank_account_name: "Urban Trout Aquaculture",
  jk_bank_branch: "Malabagh, Srinagar",
  primary_phone: "+918491006127",
  alternate_phone: "+917006604148",
  email: "info.urbantrout@gmail.com",
  google_review_url: "https://g.page/r/CTVKEpV62HMmECE/review",
  google_maps_url: "https://maps.app.goo.gl/4N8A8ywhJpys9EaDA",
  google_reviews_count: "22",
  google_rating: "5.0",
  google_place_id: "ChIJO-ZGTo2F4TgRNUoSlXrYcyY",
  store_manually_closed: "false",
  farm_maintenance_active: "false",
  allow_friday_orders: "true",
  force_store_open: "false",
  weather_delivery_policy: JSON.stringify(DEFAULT_WEATHER_POLICY),
};

const CACHE_FILE = path.join(process.cwd(), ".app_settings_cache.json");

function readLocalCache(): Record<string, string> {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const content = fs.readFileSync(CACHE_FILE, "utf-8");
      return { ...DEFAULT_SETTINGS, ...JSON.parse(content) };
    }
  } catch (e) {
    // fallback
  }
  return { ...DEFAULT_SETTINGS };
}

function writeLocalCache(settings: Record<string, string>) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(settings, null, 2), "utf-8");
  } catch (e) {
    // ignore
  }
}

const PUBLIC_ALLOWED_SETTING_KEYS = new Set([
  "delivery_radius_km",
  "farm_latitude",
  "farm_longitude",
  "farm_address_label",
  "delivery_fee_outside_5km",
  "allow_outside_radius_delivery",
  "max_dispatch_mins",
  "upi_id",
  "primary_phone",
  "alternate_phone",
  "email",
  "google_review_url",
  "google_maps_url",
  "google_reviews_count",
  "google_rating",
  "google_place_id",
  "store_manually_closed",
  "farm_maintenance_active",
  "allow_friday_orders",
  "force_store_open",
  "out_of_stock_manual",
  "weather_delivery_policy",
]);

function isPublicSettingKey(key: string): boolean {
  return PUBLIC_ALLOWED_SETTING_KEYS.has(key) || key.startsWith("product_meta_");
}

function isSuperAdminOnlySettingKey(key: string): boolean {
  const k = key.toLowerCase();
  return (
    k === "admin_whitelist" ||
    k === "staff_permissions" ||
    k === "telegram_chat_id" ||
    k === "upi_id" ||
    k === "payment_channels" ||
    k === "google_places_api_key" ||
    k.startsWith("jk_bank_") ||
    k.startsWith("worker_salary_") ||
    k.startsWith("owner_") ||
    k.startsWith("vending_") ||
    k.startsWith("aquarium_") ||
    k.startsWith("customer_balances_") ||
    k.startsWith("cf_order_ctx_") ||
    k.startsWith("cf_short_") ||
    k.startsWith("pay_lock_") ||
    k.startsWith("tg_lock_") ||
    k.startsWith("order_pool_lock_") ||
    k === "remote_invoices_cache" ||
    k === "staff_audit_trail_logs" ||
    k === "staff_incentive_payouts" ||
    k === "khyber_rebate_credits" ||
    k === "push_subscriptions_data" ||
    k === "whatsapp_dispatch_queue"
  );
}

export async function GET(request: Request) {
  try {
    const authError = await requireAdminAuth(request);
    const isAdmin = authError === null;

    if (!isAdmin) {
      // 🔒 Public storefront caller: strictly return non-sensitive public config allowlist only
      const publicMap: Record<string, string> = {};
      for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (isPublicSettingKey(k)) {
          publicMap[k] = DEFAULT_SETTINGS[k];
        }
      }

      try {
        const { data, error } = await supabase
          .from("app_settings")
          .select("key, value")
          .or("key.like.product_meta_%,key.in.(delivery_radius_km,farm_latitude,farm_longitude,farm_address_label,delivery_fee_outside_5km,allow_outside_radius_delivery,max_dispatch_mins,upi_id,primary_phone,alternate_phone,email,google_review_url,google_maps_url,google_reviews_count,google_rating,google_place_id,store_manually_closed,farm_maintenance_active,allow_friday_orders,force_store_open,out_of_stock_manual,weather_delivery_policy)");
        if (!error && Array.isArray(data)) {
          data.forEach((row: { key: string; value: string }) => {
            if (row.key && row.value !== undefined && isPublicSettingKey(row.key)) {
              publicMap[row.key] = row.value;
            }
          });
        }
      } catch (_) {}

      const rows = Object.entries(publicMap).map(([key, value]) => ({ key, value }));
      return NextResponse.json({
        success: true,
        settings: rows,
        settingsMap: publicMap,
      });
    }

    const superAdminError = await requireSuperAdminAuth(request);
    const isSuperAdmin = superAdminError === null;

    let settingsMap: Record<string, string> = readLocalCache();

    // Try reading from Supabase app_settings table
    try {
      const { data, error } = await supabase.from("app_settings").select("*");
      if (!error && data && data.length > 0) {
        data.forEach((row: { key: string; value: string }) => {
          if (row.key && row.value !== undefined) {
            settingsMap[row.key] = row.value;
          }
        });
        writeLocalCache(settingsMap);
      }
    } catch (_) {
      // Supabase table not created yet, use local cache
    }

    if (!isSuperAdmin) {
      // Strip all super-admin settings & internal tokens from counter staff response
      for (const key of Object.keys(settingsMap)) {
        if (key !== "upi_id" && isSuperAdminOnlySettingKey(key)) {
          delete settingsMap[key];
        }
      }
      delete settingsMap.google_places_api_key;
      delete settingsMap.owner_personal_wallet_ledger;
      delete settingsMap.owner_wallet_budget_config;
      delete settingsMap.push_subscriptions_data;
    }

    if (!settingsMap.upi_id) {
      settingsMap.upi_id = "Vyapar.178760132267@hdfcbank";
    }

    if (settingsMap.payment_channels) {
      try {
        let channels = JSON.parse(settingsMap.payment_channels);
        if (Array.isArray(channels)) {
          channels = channels.filter((c: any) => c.id !== "suhail_personal_upi" && c.id !== "hdfc_business_upi");
          settingsMap.payment_channels = JSON.stringify(channels);
        }
      } catch (_) {}
    }

    const rows = Object.entries(settingsMap).map(([key, value]) => ({
      key,
      value,
    }));

    return NextResponse.json({
      success: true,
      settings: rows,
      settingsMap,
    });
  } catch (err: any) {
    const publicFallback: Record<string, string> = {};
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      if (isPublicSettingKey(k)) publicFallback[k] = DEFAULT_SETTINGS[k];
    }
    return NextResponse.json(
      { success: false, error: err.message, settingsMap: publicFallback },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  // Storefront settings, delivery thresholds, and internal config require Super Admin
  const authError = await requireSuperAdminAuth(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    let updates: Array<{ key: string; value: string; description?: string }> = [];

    if (Array.isArray(body)) {
      updates = body;
    } else if (body.updates && Array.isArray(body.updates)) {
      updates = body.updates;
    } else if (typeof body === "object") {
      updates = Object.entries(body).map(([key, value]) => ({
        key,
        value: String(value),
      }));
    }

    const currentCache = readLocalCache();
    updates.forEach((item) => {
      if (item.key && item.value !== undefined) {
        currentCache[item.key] = String(item.value);
      }
    });
    writeLocalCache(currentCache);

    // Try saving to Supabase
    let supabaseSaved = false;
    try {
      for (const item of updates) {
        const { error } = await supabase.from("app_settings").upsert(
          {
            key: item.key,
            value: String(item.value),
            description: item.description || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "key" }
        );
        if (!error) supabaseSaved = true;
      }
    } catch (_) {
      // ignore if table doesn't exist
    }

    // Revalidate public pages so dynamic reviews and store settings take effect immediately
    try {
      if (updates.some((u) => u.key === "weather_delivery_policy")) {
        invalidateWeatherPolicyCache();
      }
      invalidateShopCache();
      revalidatePath("/");
      revalidatePath("/shop");
      revalidatePath("/shop/gutted-trout");
      revalidatePath("/shop/whole-trout");
      revalidatePath("/our-farm");
      revalidatePath("/contact");
      revalidatePath("/checkout");
      revalidatePath("/delivery-calculator");
    } catch (_) {}

    return NextResponse.json({
      success: true,
      supabaseSaved,
      settingsMap: currentCache,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}
