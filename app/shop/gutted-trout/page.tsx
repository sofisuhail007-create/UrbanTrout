import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import BreadcrumbJsonLd from "@/components/BreadcrumbJsonLd";
import AddToCartButton from "@/components/AddToCartButton";
import StoreClosedBanner from "@/components/StoreClosedBanner";
import ScheduledCatalog from "@/components/ScheduledCatalog";
import WeatherEffectOverlay from "@/components/WeatherEffectOverlay";
import { supabase } from "@/lib/supabase";
import { getCatalogProducts } from "@/lib/catalog";
import { getBusinessHoursInfo } from "@/lib/businessHours";
import { getCachedShopCatalogData } from "@/lib/shopCache";
import { isAdvanceSchedulingBlocked } from "@/lib/weatherPolicy";
import { getEffectiveServerWeatherPolicy } from "@/lib/weatherServer";

export const metadata: Metadata = {
  title: "Gutted & Chef-Cut Rainbow Trout (₹580/kg)",
  description:
    "Descaled, gutted, and chef-cut Rainbow Trout farmed in Malabagh, Srinagar. 0% ice biodegradable pack, delivered fresh within 2 hours.",
  alternates: {
    canonical: "https://urbantrout.in/shop/gutted-trout",
  },
  openGraph: {
    title: "Cleaned, Gutted & Chef-Cut Fresh Rainbow Trout | Urban Trout Srinagar",
    description: "Pan-ready, 100% fresh cleaned & chef-cut Rainbow Trout farmed in Srinagar. Delivered within 2 hours in clean food-grade packaging.",
    url: "https://urbantrout.in/shop/gutted-trout",
    siteName: "Urban Trout",
    images: [
      {
        url: "https://urbantrout.in/images/gutted-trout-v2.webp",
        width: 800,
        height: 600,
        alt: "Cleaned and Gutted Fresh Rainbow Trout Srinagar",
      },
    ],
  },
};

const C = {
  bg: "#031018",
  bgHigh: "#10212c",
  primary: "#72ddfd",
  primaryCont: "#3aadcc",
  onSurface: "#dfedf9",
  onSurfVar: "#9fadb8",
  outline: "#6a7782",
  outlineVar: "#3d4a53",
};

// Always evaluate live IST business hours, Supabase store overrides, and live aquarium stock per request
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function GuttedTroutPage() {
  const [{ settingsRows, invData, liveStock: liveStockRes }, weatherPolicy] = await Promise.all([
    getCachedShopCatalogData(),
    getEffectiveServerWeatherPolicy(),
  ]);

  const settingsMap: Record<string, string> = {};
  settingsRows.forEach((r) => {
    if (r.key && r.value !== undefined) settingsMap[r.key] = r.value;
  });

  const reviewsData = {
    rating: parseFloat(settingsMap.google_rating || "4.9") || 4.9,
    reviewCount: parseInt(settingsMap.google_reviews_count || "49", 10) || 49,
  };

  const effectiveHoursInfo = getBusinessHoursInfo(new Date(), {
    storeManuallyClosed: settingsMap.store_manually_closed === "true",
    farmMaintenanceActive: settingsMap.farm_maintenance_active === "true",
    allowFridayOrders: settingsMap.allow_friday_orders === "true",
    forceStoreOpen: settingsMap.force_store_open === "true",
  });
  const isManuallyClosedFlag = settingsMap.store_manually_closed === "true";

  const data = invData.find((item) => item.product_id === "gutted-trout");
  const price = data ? data.price_per_kg : 580;
  const minQuantity = data?.min_order_kg ? Number(data.min_order_kg) : 2;
  const originalPrice = data?.original_price_per_kg ? Number(data.original_price_per_kg) : 650;

  // ── Aquarium Stock (shared pool) ────────────────────────────────────────
  const aquariumStockKg: number | undefined = liveStockRes ? liveStockRes.remainingKg : undefined;

  // ── Primary phone for closed banner ─────────────────────────────────────
  const primaryPhone = settingsMap.primary_phone || "+918491006127";

  const isOutOfStock = aquariumStockKg !== undefined && (aquariumStockKg <= 0 || aquariumStockKg < minQuantity);
  const canOrder = effectiveHoursInfo.isOpen && !isOutOfStock;


  const productJsonLd = {
    "@context": "https://schema.org/",
    "@type": "Product",
    "name": "Fresh Premium Gutted & Chef-Cut Rainbow Trout",
    "image": ["https://urbantrout.in/images/gutted-trout-v2.webp"],
    "description": "Expertly cleaned, gutted, and pre-cut into pan-ready chef portions by default. Farmed locally in Srinagar and delivered fresh.",
    "sku": "UT-GUTTED-TROUT",
    "mpn": "UT-GUTTED-TROUT",
    "brand": {
      "@type": "Brand",
      "name": "Urban Trout"
    },
    "aggregateRating": {
      "@type": "AggregateRating",
      "ratingValue": String(Number(reviewsData.rating).toFixed(1)),
      "reviewCount": String(reviewsData.reviewCount),
      "bestRating": "5",
      "worstRating": "1"
    },
    "review": [
      {
        "@type": "Review",
        "author": {
          "@type": "Person",
          "name": "Bilal M."
        },
        "datePublished": "2026-07-10",
        "reviewBody": "100% pan-ready and completely fresh. Scaled and gutted thoroughly, delivered packed in clean food-grade packs within Srinagar.",
        "reviewRating": {
          "@type": "Rating",
          "ratingValue": "5"
        }
      }
    ],
    "offers": {
      "@type": "Offer",
      "url": "https://urbantrout.in/shop/gutted-trout",
      "priceCurrency": "INR",
      "price": price,
      "validFrom": "2025-01-01",
      "priceValidUntil": "2027-12-31",
      "availability": "https://schema.org/InStock",
      "itemCondition": "https://schema.org/NewCondition",
      "seller": {
        "@type": "Organization",
        "name": "Urban Trout"
      },
      "shippingDetails": {
        "@type": "OfferShippingDetails",
        "shippingRate": {
          "@type": "MonetaryAmount",
          "value": "0",
          "currency": "INR"
        },
        "shippingDestination": {
          "@type": "DefinedRegion",
          "addressCountry": "IN",
          "addressRegion": "Jammu and Kashmir",
          "addressLocality": "Srinagar"
        },
        "deliveryTime": {
          "@type": "ShippingDeliveryTime",
          "handlingTime": {
            "@type": "QuantitativeValue",
            "minValue": 0,
            "maxValue": 0,
            "unitCode": "DAY"
          },
          "transitTime": {
            "@type": "QuantitativeValue",
            "minValue": 0,
            "maxValue": 1,
            "unitCode": "DAY"
          }
        }
      },
      "hasMerchantReturnPolicy": {
        "@type": "MerchantReturnPolicy",
        "applicableCountry": "IN",
        "returnPolicyCategory": "https://schema.org/MerchantReturnNotPermitted",
        "merchantReturnDays": 0
      }
    }
  };

  const breadcrumbItems = [
    { name: "Home", item: "https://urbantrout.in" },
    { name: "Shop", item: "https://urbantrout.in/shop" },
    { name: "Gutted & Chef-Cut Rainbow Trout", item: "https://urbantrout.in/shop/gutted-trout" },
  ];

  // ── Render closed banner if outside hours ─────────────────────────────
  if (!effectiveHoursInfo.isOpen) {
    const productList = await getCatalogProducts(aquariumStockKg, false);
    return (
      <div style={{ background: C.bg, minHeight: "100vh" }}>
        <WeatherEffectOverlay
          active={Boolean(weatherPolicy.isBadWeather)}
          condition={weatherPolicy.condition}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }}
        />
        <BreadcrumbJsonLd items={breadcrumbItems} />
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
            pageTitle={`Fresh Gutted & Chef-Cut Rainbow Trout (₹${price}/Kg)`}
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
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }}
      />
      <BreadcrumbJsonLd items={breadcrumbItems} />
      <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "7rem 1.5rem 5rem" }}>

        {/* Breadcrumb */}
        <div style={{ marginBottom: "2.5rem" }}>
          <Link
            href="/shop"
            className="back-link"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              fontFamily: '"Inter", sans-serif',
              fontSize: "0.8rem",
              letterSpacing: "0.05em",
              color: C.onSurfVar,
              textDecoration: "none",
              textTransform: "uppercase",
              transition: "color 0.2s",
            }}
          >
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Back to Shop
          </Link>
        </div>

        {/* Product Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">

          {/* Image Gallery */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            {/* Main Image */}
            <div
              className="relative overflow-hidden rounded-2xl group"
              style={{
                aspectRatio: "4/3",
                background: C.bgHigh,
                border: `1px solid rgba(61,74,83,0.5)`,
              }}
            >
              <Image
                className="object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                src="/images/gutted-trout-v2.webp"
                alt="Fresh Premium Gutted & Chef-Cut Rainbow Trout"
                fill
                priority
                sizes="(max-width: 1024px) 100vw, 58vw"
              />
              <div
                className="absolute inset-0 pointer-events-none"
                style={{ background: "linear-gradient(to top, rgba(3,16,24,0.5) 0%, transparent 50%)" }}
              />
              {/* Badges */}
              <div className="absolute bottom-5 left-5 flex gap-2">
                {["Cleaned & Gutted", "Farm Fresh"].map((badge) => (
                  <span
                    key={badge}
                    style={{
                      padding: "4px 12px",
                      background: "rgba(16,33,44,0.85)",
                      backdropFilter: "blur(12px)",
                      borderRadius: "6px",
                      border: "1px solid rgba(114,221,253,0.2)",
                      fontFamily: '"Inter", sans-serif',
                      fontSize: "10px",
                      letterSpacing: "0.15em",
                      textTransform: "uppercase",
                      color: C.primary,
                    }}
                  >
                    {badge}
                  </span>
                ))}
              </div>
            </div>

            {/* Thumbnails */}
            <div className="grid grid-cols-3 gap-3">
              {[
                "/images/gutted_trout_detail_1_1779973776067.png",
                "/images/gutted_trout_detail_2_1779973796564.png",
                "/images/gutted_trout_detail_3_1779973815991.png",
              ].map((src, i) => (
                <div
                  key={i}
                  className="relative overflow-hidden rounded-xl"
                  style={{
                    aspectRatio: "1/1",
                    background: C.bgHigh,
                    border: "1px solid rgba(61,74,83,0.4)",
                    cursor: "pointer",
                  }}
                >
                  <Image
                    className="object-cover transition-transform duration-500 hover:scale-110"
                    src={src}
                    alt={`Gutted Trout detail ${i + 1}`}
                    fill
                    sizes="(max-width: 1024px) 33vw, 240px"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Product Info */}
          <div className="lg:col-span-5 flex flex-col gap-7">
            {/* Category + Title */}
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "0.75rem" }}>
                <div style={{ width: "24px", height: "1px", background: `rgba(114,221,253,0.5)` }} />
                <span
                  style={{
                    fontFamily: '"Inter", sans-serif',
                    fontSize: "10px",
                    letterSpacing: "0.2em",
                    textTransform: "uppercase",
                    color: C.primary,
                  }}
                >
                  Fresh From Our Farm
                </span>
              </div>
              <h1
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "clamp(2rem, 4vw, 2.75rem)",
                  fontWeight: 800,
                  letterSpacing: "-0.04em",
                  lineHeight: 1.05,
                  color: C.onSurface,
                  margin: 0,
                }}
              >
                Fresh Premium Gutted &amp; Chef-Cut{" "}<br />Rainbow Trout
              </h1>
            </div>

            {/* Description card */}
            <div
              style={{
                padding: "1.25rem 1.5rem",
                background: "rgba(16,33,44,0.7)",
                borderRadius: "14px",
                border: "1px solid rgba(61,74,83,0.5)",
              }}
            >
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.9rem", color: C.onSurfVar, lineHeight: 1.75, margin: 0 }}>
                Expertly descaled, gutted, and sliced into pan-ready chef steaks by default so it is ready to cook the moment it arrives.
                Harvested live from our crystal-clear cold-water tanks and packed in clean food-grade packs with zero kitchen mess.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", marginTop: "1rem" }}>
                {[
                  { icon: "🌿", label: "Zero Antibiotics" },
                  { icon: "🍳", label: "Pan-Ready" },
                  { icon: "💧", label: "Pure Spring Water" },
                ].map((tag) => (
                  <div key={tag.label} style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span style={{ fontSize: "14px" }}>{tag.icon}</span>
                    <span
                      style={{
                        fontFamily: '"Inter", sans-serif',
                        fontSize: "11px",
                        letterSpacing: "0.1em",
                        textTransform: "uppercase",
                        color: C.onSurfVar,
                      }}
                    >
                      {tag.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Divider */}
            <div style={{ height: "1px", background: "rgba(61,74,83,0.4)" }} />

            {/* Add to cart — or store closed / out of stock state */}
            <div>
              {canOrder ? (
                <>
                  <p
                    style={{
                      fontFamily: '"Inter", sans-serif',
                      fontSize: "10px",
                      letterSpacing: "0.2em",
                      textTransform: "uppercase",
                      color: C.outline,
                      marginBottom: "0.75rem",
                    }}
                  >
                    Select Quantity (KG)
                  </p>
                  <AddToCartButton
                    productId="gutted-trout"
                    productName="Fresh Premium Gutted & Chef-Cut Rainbow Trout"
                    price={price}
                    originalPrice={originalPrice}
                    unit="Kg"
                    image="/images/gutted-trout-v2.webp"
                    showDynamicPrice={true}
                    minQuantity={minQuantity}
                    maxQuantity={aquariumStockKg !== undefined ? Math.floor(aquariumStockKg) : 99}
                    deliveriesPaused={Boolean(weatherPolicy.deliveriesPaused)}
                    pauseMode={weatherPolicy.mode}
                    pauseReason={weatherPolicy.pauseReason}
                  />
                </>
              ) : !effectiveHoursInfo.isOpen ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "1rem 1.25rem",
                    background: "rgba(3,16,24,0.8)",
                    border: "1px solid rgba(61,74,83,0.5)",
                    borderRadius: "14px",
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9fadb8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                  <div>
                    <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.9rem", fontWeight: 700, color: C.onSurface, margin: 0 }}>
                      {effectiveHoursInfo.closedReason === "farm_maintenance"
                        ? "Closed for Farm Maintenance"
                        : effectiveHoursInfo.isFridayMaintenance
                        ? "Closed for Friday Farm Maintenance"
                        : "Store Closed"}
                    </p>
                    <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: C.onSurfVar, margin: 0 }}>
                      Opens {isManuallyClosedFlag ? "when we reopen" : effectiveHoursInfo.nextOpenLabel} · Open Daily: 9:00 AM – 8:00 PM
                    </p>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "1rem 1.25rem",
                    background: "rgba(239,68,68,0.07)",
                    border: "1px solid rgba(239,68,68,0.25)",
                    borderRadius: "14px",
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  <div>
                    <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.9rem", fontWeight: 700, color: "#f87171", margin: 0 }}>
                      Out of Stock for Today
                    </p>
                    <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: C.onSurfVar, margin: 0 }}>
                      All available live aquarium stock has been sold out for today. Fresh harvest opens again {effectiveHoursInfo.nextOpenLabel || "tomorrow at 9:00 AM"}!
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Quick stats */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "12px",
              }}
            >
              {[
                { label: "Protein / 100g", value: "20.5g" },
                { label: "Omega-3", value: "Rich" },
                { label: "Antibiotics", value: "Zero" },
                { label: "Harvest", value: "To Order" },
              ].map((stat) => (
                <div
                  key={stat.label}
                  style={{
                    padding: "14px 16px",
                    background: "rgba(16,33,44,0.6)",
                    borderRadius: "12px",
                    border: "1px solid rgba(61,74,83,0.4)",
                  }}
                >
                  <p
                    style={{
                      fontFamily: '"Inter", sans-serif',
                      fontSize: "9px",
                      letterSpacing: "0.15em",
                      textTransform: "uppercase",
                      color: C.primary,
                      margin: "0 0 4px",
                    }}
                  >
                    {stat.label}
                  </p>
                  <p
                    style={{
                      fontFamily: '"Space Grotesk", sans-serif',
                      fontSize: "1.4rem",
                      fontWeight: 700,
                      color: C.onSurface,
                      margin: 0,
                      letterSpacing: "-0.02em",
                    }}
                  >
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Cooking & Nutritional Section */}
        <section style={{ marginTop: "5rem" }}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Cooking Notes */}
            <div
              style={{
                padding: "2.5rem",
                borderRadius: "20px",
                background: "rgba(16,33,44,0.6)",
                backdropFilter: "blur(24px)",
                border: "1px solid rgba(61,74,83,0.4)",
              }}
            >
              <span
                style={{
                  display: "inline-block",
                  padding: "4px 14px",
                  borderRadius: "100px",
                  background: "rgba(114,221,253,0.12)",
                  border: "1px solid rgba(114,221,253,0.25)",
                  fontFamily: '"Inter", sans-serif',
                  fontSize: "10px",
                  letterSpacing: "0.2em",
                  textTransform: "uppercase",
                  color: C.primary,
                  marginBottom: "1.25rem",
                }}
              >
                Cooking Tips
              </span>
              <h2
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "1.75rem",
                  fontWeight: 800,
                  color: C.onSurface,
                  marginBottom: "0.75rem",
                  letterSpacing: "-0.03em",
                }}
              >
                Pan-Seared or Grilled
              </h2>
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.88rem", color: C.onSurfVar, lineHeight: 1.75, marginBottom: "1.5rem" }}>
                Because it is already gutted and cleaned, this fish cooks evenly and quickly. Season simply with salt, pepper, garlic, and fresh lemon butter.
              </p>
              <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "12px" }}>
                {[
                  "Delicate, tender flesh that flakes cleanly",
                  "Crispy skin when pan-seared on medium-high heat for 4-5 mins each side",
                  "Naturally sweet and mild taste with no muddy odor",
                ].map((item) => (
                  <li key={item} style={{ display: "flex", alignItems: "flex-start", gap: "10px", fontFamily: '"Manrope", sans-serif', fontSize: "0.88rem", color: C.onSurface }}>
                    <span style={{ color: C.primaryCont, marginTop: "2px", flexShrink: 0 }}>✓</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {/* Nutritional */}
            <div
              style={{
                padding: "2.5rem",
                borderRadius: "20px",
                background: "rgba(16,33,44,0.8)",
                border: "1px solid rgba(61,74,83,0.4)",
                position: "relative",
                overflow: "hidden",
              }}
            >
              <div style={{ position: "absolute", right: "-60px", bottom: "-60px", width: "280px", height: "280px", background: "rgba(114,221,253,0.05)", borderRadius: "50%", filter: "blur(60px)", pointerEvents: "none" }} />
              <span
                style={{
                  display: "inline-block",
                  padding: "4px 14px",
                  borderRadius: "100px",
                  background: "rgba(61,74,83,0.5)",
                  border: "1px solid rgba(61,74,83,0.7)",
                  fontFamily: '"Inter", sans-serif',
                  fontSize: "10px",
                  letterSpacing: "0.2em",
                  textTransform: "uppercase",
                  color: C.onSurfVar,
                  marginBottom: "1.25rem",
                }}
              >
                Health & Nutrition
              </span>
              <h2
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "1.75rem",
                  fontWeight: 800,
                  color: C.onSurface,
                  marginBottom: "0.75rem",
                  letterSpacing: "-0.03em",
                }}
              >
                Naturally Healthy
              </h2>
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.88rem", color: C.onSurfVar, lineHeight: 1.75, marginBottom: "1.5rem" }}>
                Grown in cold, clean water with quality feed. A lean, protein-dense superfood for your family.
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", position: "relative", zIndex: 1 }}>
                {[
                  { label: "Protein (Per 100g)", value: "20.5g" },
                  { label: "Omega-3 (EPA/DHA)", value: "High" },
                  { label: "Chemicals", value: "Zero" },
                  { label: "Calories / 100g", value: "~135 kcal" },
                ].map((s) => (
                  <div
                    key={s.label}
                    style={{
                      padding: "14px",
                      borderRadius: "12px",
                      background: "rgba(3,16,24,0.6)",
                      border: "1px solid rgba(61,74,83,0.4)",
                    }}
                  >
                    <p style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.12em", textTransform: "uppercase", color: C.primary, margin: "0 0 6px" }}>{s.label}</p>
                    <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.35rem", fontWeight: 700, color: C.onSurface, margin: 0, letterSpacing: "-0.02em" }}>{s.value}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Farm Freshness Promise */}
        <section style={{ marginTop: "4rem" }}>
          <div
            style={{
              padding: "3rem",
              borderRadius: "20px",
              background: "rgba(16,33,44,0.6)",
              border: "1px solid rgba(61,74,83,0.4)",
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div style={{ position: "absolute", right: "-80px", bottom: "-80px", width: "360px", height: "360px", background: "rgba(114,221,253,0.04)", borderRadius: "50%", filter: "blur(80px)", pointerEvents: "none" }} />
            <div style={{ position: "relative", zIndex: 1 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "14px", marginBottom: "1.25rem" }}>
                <div style={{ width: "44px", height: "44px", borderRadius: "50%", background: "rgba(114,221,253,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <span style={{ fontSize: "20px" }}>💧</span>
                </div>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.5rem", fontWeight: 800, color: C.onSurface, margin: 0, letterSpacing: "-0.03em" }}>
                  Our Farm Freshness Promise
                </h3>
              </div>
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "1rem", color: C.onSurfVar, lineHeight: 1.75, maxWidth: "640px", marginBottom: "2rem" }}>
                Raised in clean, continuously filtered cold water right here in Srinagar. Harvested only when you order, immediately packed fresh in food-grade biodegradable polythene (0% ice), and delivered to your shared GPS location across our 16km Srinagar express zone.
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: "1.5rem" }}>
                {[
                  { label: "Water Source", val: "Deep Borewell" },
                  { label: "Harvest", val: "To Order" },
                  { label: "Antibiotics", val: "Zero" },
                  { label: "Delivery", val: "Same Day" },
                ].map((stat) => (
                  <div key={stat.label}>
                    <p style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.15em", textTransform: "uppercase", color: C.primary, margin: "0 0 6px" }}>{stat.label}</p>
                    <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.35rem", fontWeight: 700, color: C.onSurface, margin: 0, letterSpacing: "-0.03em" }}>{stat.val}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

      </div>
    </div>
  );
}
