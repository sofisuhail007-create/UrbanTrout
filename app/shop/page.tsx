import type { Metadata } from "next";
import Link from "next/link";
import BreadcrumbJsonLd from "@/components/BreadcrumbJsonLd";
import { products } from "@/lib/data";
import ProductCard from "@/components/ProductCard";
import StoreClosedBanner from "@/components/StoreClosedBanner";
import ScheduledCatalog from "@/components/ScheduledCatalog";
import WeatherEffectOverlay from "@/components/WeatherEffectOverlay";
import { supabase } from "@/lib/supabase";
import { getBusinessHoursInfo } from "@/lib/businessHours";
import { getCachedShopCatalogData } from "@/lib/shopCache";
import { isAdvanceSchedulingBlocked } from "@/lib/weatherPolicy";
import { getEffectiveServerWeatherPolicy } from "@/lib/weatherServer";

export const metadata: Metadata = {
  title: "Shop Fresh Rainbow Trout Online in Srinagar",
  description:
    "Order live-harvested Cleaned & Gutted Rainbow Trout (₹580/kg) online in Srinagar. 0% ice, biodegradable packaging, delivered fresh within 2 hours.",
  alternates: {
    canonical: "https://urbantrout.in/shop",
  },
  openGraph: {
    title: "Shop Fresh Rainbow Trout Online in Srinagar | Urban Trout",
    description:
      "Buy fresh Cleaned & Gutted Rainbow Trout from our Malabagh farm at ₹580/kg. Express delivery within 16km farm perimeter.",
    url: "https://urbantrout.in/shop",
    siteName: "Urban Trout",
    images: [
      {
        url: "https://urbantrout.in/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Shop Fresh Rainbow Trout Srinagar",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
};

// Always evaluate live IST business hours, Supabase store overrides, and live aquarium stock per request
export const dynamic = "force-dynamic";
export const revalidate = 0;

const C = {
  bg: "#031018", bgLow: "#06151e", bgHigh: "#10212c", bgHighest: "#152834",
  primary: "#72ddfd", primaryCont: "#3aadcc", onPrimCont: "#002730",
  onSurface: "#dfedf9", onSurfVar: "#9fadb8", outline: "#6a7782", outlineVar: "#3d4a53",
};

// Metadata lookup for known products
const PRODUCT_META: Record<string, { img: string; label: string; desc: string }> = {
  "gutted-trout": {
    img: "/images/gutted-trout-v2.webp",
    label: "CLEANED & CHEF-CUT",
    desc: "Expertly descaled, gutted, and pre-cut into pan-ready chef steaks by default. Harvested live to order and packed in 100% food-grade biodegradable polythene (0% ice).",
  },
};

export default async function ShopPage() {
  const [{ settingsRows, invData, metaRows, liveStock: liveStockRes }, weatherPolicy] = await Promise.all([
    getCachedShopCatalogData(),
    getEffectiveServerWeatherPolicy(),
  ]);

  const overrides: Record<string, boolean> = {};
  let primaryPhone = "+918491006127";
  settingsRows?.forEach((r) => {
    if (r.key === "primary_phone" && r.value) {
      primaryPhone = r.value;
    } else {
      overrides[r.key] = r.value === "true";
    }
  });

  const effectiveHoursInfo = getBusinessHoursInfo(new Date(), {
    storeManuallyClosed: overrides.store_manually_closed,
    farmMaintenanceActive: overrides.farm_maintenance_active,
    allowFridayOrders: overrides.allow_friday_orders,
    forceStoreOpen: overrides.force_store_open,
  });
  const isManuallyClosedFlag = Boolean(overrides.store_manually_closed);

  // ── Aquarium remaining live stock (shared pool for both products) ──
  const aquariumStockKg: number | undefined = liveStockRes ? liveStockRes.remainingKg : undefined;

  const metaMap: Record<string, any> = {};
  (metaRows || []).forEach((r) => {
    try {
      metaMap[r.key.replace("product_meta_", "")] = JSON.parse(r.value);
    } catch (e) {}
  });

  const filteredDbProducts = (invData || []).filter((item) => item.product_id !== "whole-trout");

  const productList =
    filteredDbProducts.length > 0
      ? filteredDbProducts.map((item) => {
          const hardcoded = PRODUCT_META[item.product_id];
          const savedMeta = metaMap[item.product_id] || {};
          const price = Number(item.price_per_kg);
          const originalPrice = item.original_price_per_kg
            ? Number(item.original_price_per_kg)
            : savedMeta.original_price_per_kg
            ? Number(savedMeta.original_price_per_kg)
            : item.product_id === "gutted-trout"
            ? 650
            : item.product_id === "whole-trout"
            ? 600
            : Math.round(price * 1.2);
          const minQuantity = item.min_order_kg
            ? Number(item.min_order_kg)
            : savedMeta.min_order_kg
            ? Number(savedMeta.min_order_kg)
            : 2;

          return {
            id: item.product_id,
            name: item.product_name,
            price,
            originalPrice,
            unit: "Kg",
            label: (item as any).label || savedMeta.label || hardcoded?.label || "FRESH TROUT",
            desc:
              (item as any).description ||
              savedMeta.description ||
              hardcoded?.desc ||
              "Fresh premium farm trout harvested to order.",
            img:
              (item as any).image_url ||
              savedMeta.image_url ||
              hardcoded?.img ||
              "/images/gutted_trout_premium.png",
            minQuantity,
            // Both products share the same aquarium pool
            stockKg: aquariumStockKg,
            isOpen: effectiveHoursInfo.isOpen,
          };
        })
      : products.map((p) => ({
          ...p,
          stockKg: aquariumStockKg,
          isOpen: effectiveHoursInfo.isOpen,
        }));

  // ── If store is closed, render the closed banner (+ scheduled catalog ONLY if deliveries are not halted) ──
  if (!effectiveHoursInfo.isOpen) {
    return (
      <div style={{ background: C.bg, minHeight: "100vh" }}>
        <WeatherEffectOverlay
          active={Boolean(weatherPolicy.isBadWeather)}
          condition={weatherPolicy.condition}
        />
        <BreadcrumbJsonLd
          items={[
            { name: "Home", item: "https://urbantrout.in" },
            { name: "Shop", item: "https://urbantrout.in/shop" },
          ]}
        />
        <StoreClosedBanner
          nextOpenISO={effectiveHoursInfo.nextOpenISO}
          nextOpenLabel={effectiveHoursInfo.nextOpenLabel}
          primaryPhone={primaryPhone}
          isFridayMaintenance={effectiveHoursInfo.isFridayMaintenance}
          closedReason={effectiveHoursInfo.closedReason}
          weatherPolicy={weatherPolicy}
        />
        {!isAdvanceSchedulingBlocked(weatherPolicy) && (
          <ScheduledCatalog
            productList={productList}
            nextOpenLabel={effectiveHoursInfo.nextOpenLabel}
            pageTitle="Fresh Rainbow Trout Shop in Srinagar — Schedule Order"
          />
        )}
      </div>
    );
  }

  return (
    <div style={{ background: C.bg, minHeight: "100vh" }}>
      <WeatherEffectOverlay
        active={Boolean(weatherPolicy.isBadWeather)}
        condition={weatherPolicy.condition}
      />
      <BreadcrumbJsonLd
        items={[
          { name: "Home", item: "https://urbantrout.in" },
          { name: "Shop", item: "https://urbantrout.in/shop" },
        ]}
      />
      {/* ── Header ── */}
      <section style={{ padding: "9rem 1.5rem 4rem", maxWidth: "1280px", margin: "0 auto" }}>
        {weatherPolicy.deliveriesPaused && (
          <div
            style={{
              marginBottom: "2rem",
              padding: "1.25rem 1.5rem",
              borderRadius: "18px",
              background:
                weatherPolicy.mode === "snow_halt"
                  ? "linear-gradient(135deg, rgba(239,68,68,0.16) 0%, rgba(14,165,233,0.12) 50%, rgba(16,33,44,0.95) 100%)"
                  : "linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(16,33,44,0.95) 100%)",
              border:
                weatherPolicy.mode === "snow_halt"
                  ? "1.5px solid rgba(248,113,113,0.45)"
                  : "1.5px solid rgba(251,191,36,0.45)",
              color: "#e2e8f0",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: "12px" }}>
              <span style={{ fontSize: "1.6rem", lineHeight: 1 }}>
                {weatherPolicy.mode === "snow_halt" ? "❄️" : "⏸️"}
              </span>
              <div>
                <div
                  style={{
                    fontFamily: '"Space Grotesk", sans-serif',
                    fontSize: "1rem",
                    fontWeight: 800,
                    color: "#ffffff",
                    marginBottom: "4px",
                  }}
                >
                  {weatherPolicy.mode === "snow_halt"
                    ? "Heavy Snowfall Across Srinagar — All Deliveries & Advance Scheduling Paused"
                    : "Express Deliveries & Advance Scheduling Temporarily Paused Today"}
                </div>
                <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.86rem", color: "#cbd5e1", margin: 0, lineHeight: 1.6 }}>
                  {weatherPolicy.mode === "snow_halt"
                    ? `Due to ${weatherPolicy.pauseReason ? weatherPolicy.pauseReason.toLowerCase() : "heavy snowfall and slippery roads across Srinagar"}, all express deliveries and tomorrow/advance orders are paused for safety.`
                    : `Weather is clear, but all express deliveries and advance orders are temporarily paused today (${weatherPolicy.pauseReason || "temporary rider dispatch unavailability"}).`}{" "}
                  <strong style={{ color: "#6ee7b7" }}>Walk-in pickup at our Malabagh Live Vending Center remains OPEN (9 AM – 8 PM Daily, ₹0 delivery fee).</strong>
                </p>
              </div>
            </div>
          </div>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: "2rem", marginBottom: "3.5rem" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "1.25rem" }}>
              <div style={{ width: "32px", height: "1px", background: "rgba(114,221,253,0.5)" }} />
              <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.25em", textTransform: "uppercase", color: C.primary }}>Fresh from Srinagar</span>
            </div>
            <h1 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2.5rem, 6vw, 4.5rem)", fontWeight: 800, letterSpacing: "-0.04em", lineHeight: 0.92, color: C.onSurface, margin: 0 }}>
              The Purest <span style={{ background: "linear-gradient(135deg, #72ddfd, #c4ebff)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Rainbow Trout</span> Available.
            </h1>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem", alignItems: "flex-end" }}>
            <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar, maxWidth: "380px", lineHeight: 1.75, fontSize: "1rem", margin: 0 }}>
              Sustainably farmed in the icy currents of the Himalayas. Delivered within 2 hours of harvest.
            </p>
            {/* Fresh Delivery & Business hours indicators */}
            <div className="flex flex-wrap items-center gap-2">
              <div style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "0.5rem 0.9rem",
                background: weatherPolicy.deliveriesPaused
                  ? "rgba(244,63,94,0.14)"
                  : weatherPolicy.isBadWeather
                  ? "rgba(245,158,11,0.14)"
                  : "rgba(16,185,129,0.12)",
                border: weatherPolicy.deliveriesPaused
                  ? "1px solid rgba(244,63,94,0.4)"
                  : weatherPolicy.isBadWeather
                  ? "1px solid rgba(245,158,11,0.4)"
                  : "1px solid rgba(16,185,129,0.35)",
                borderRadius: "100px",
              }}>
                <span className="text-xs">
                  {weatherPolicy.deliveriesPaused
                    ? weatherPolicy.mode === "snow_halt"
                      ? "❄️"
                      : "⏸️"
                    : weatherPolicy.isBadWeather
                    ? weatherPolicy.condition === "snow"
                      ? "❄️"
                      : "🌧️"
                    : "🛵"}
                </span>
                <span
                  style={{
                    fontFamily: '"Space Grotesk", sans-serif',
                    fontSize: "11px",
                    fontWeight: 700,
                    letterSpacing: "0.05em",
                    color: weatherPolicy.deliveriesPaused ? "#fda4af" : weatherPolicy.isBadWeather ? "#fcd34d" : "#34d399",
                    textTransform: "uppercase",
                  }}
                >
                  {weatherPolicy.deliveriesPaused
                    ? "Deliveries Paused (Pickup Open)"
                    : weatherPolicy.isBadWeather
                    ? `${weatherPolicy.condition === "snow" ? "Snow" : "Rain"} Mode (${weatherPolicy.maxRadiusKm}km Zone)`
                    : "Express Delivery (16km Zone)"}
                </span>
              </div>
              <div style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "0.5rem 1rem",
                background: "rgba(114,221,253,0.06)",
                border: "1px solid rgba(114,221,253,0.15)",
                borderRadius: "100px",
              }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#72ddfd" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
                </svg>
                <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", fontWeight: 600, letterSpacing: "0.06em", color: C.primary }}>
                  Open Daily · 9:00 AM – 8:00 PM (Mon–Sun)
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Products Grid */}
        <h2 className="sr-only">Fresh Rainbow Trout Catalog</h2>
        <div className={productList.length === 1 ? "grid grid-cols-1 gap-8 max-w-md mx-auto" : "grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto"}>
          {productList.map((p) => (
            <ProductCard
              key={p.id}
              p={p}
              deliveriesPaused={Boolean(weatherPolicy.deliveriesPaused)}
              pauseMode={weatherPolicy.mode}
              pauseReason={weatherPolicy.pauseReason}
            />
          ))}
        </div>
      </section>

      {/* ── Trust strip ── */}
      <section style={{ borderTop: "1px solid rgba(114,221,253,0.07)", background: C.bgLow }}>
        <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "3.5rem 1.5rem", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "2rem 3rem" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ width: "44px", height: "44px", borderRadius: "12px", background: "rgba(114,221,253,0.1)", border: "1px solid rgba(114,221,253,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg className="w-5 h-5 text-[#72ddfd]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z" />
              </svg>
            </div>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.95rem", color: C.onSurface }}>Pure Filtered Water</span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.82rem", color: C.onSurfVar, lineHeight: 1.65 }}>Raised in clean groundwater systems, isolated from pollutants.</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ width: "44px", height: "44px", borderRadius: "12px", background: "rgba(114,221,253,0.1)", border: "1px solid rgba(114,221,253,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg className="w-5 h-5 text-[#72ddfd]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="9" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
            </div>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.95rem", color: C.onSurface }}>Harvested to Order</span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.82rem", color: C.onSurfVar, lineHeight: 1.65 }}>Freshly harvested to order and packed in 100% food-grade biodegradable polythene (0% ice).</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ width: "44px", height: "44px", borderRadius: "12px", background: "rgba(114,221,253,0.1)", border: "1px solid rgba(114,221,253,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg className="w-5 h-5 text-[#72ddfd]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <rect x="1" y="3" width="15" height="13" rx="2" />
                <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
                <circle cx="5.5" cy="18.5" r="2.5" />
                <circle cx="18.5" cy="18.5" r="2.5" />
              </svg>
            </div>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.95rem", color: C.onSurface }}>Pin-Point GPS Delivery</span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.82rem", color: C.onSurfVar, lineHeight: 1.65 }}>Delivered fresh within 2 hours to your shared GPS location across our 16km zone.</span>
          </div>
        </div>
      </section>

      {/* Ping animation */}
      <style>{`
        @keyframes ping {
          75%, 100% { transform: scale(2); opacity: 0; }
        }
      `}</style>
    </div>
  );
}
