
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import AddToCartButton from "@/components/AddToCartButton";
import StoreClosedBanner from "@/components/StoreClosedBanner";
import WeatherEffectOverlay from "@/components/WeatherEffectOverlay";
import ProductDetailsExtras from "@/components/ProductDetailsExtras";
import ProductReviewsSection from "@/components/ProductReviewsSection";
import { getAquariumDbClient } from "@/lib/aquariumStock";
import { getGoogleReviewsData } from "@/lib/reviews";
import { products } from "@/lib/data";
import { getBusinessHoursInfo } from "@/lib/businessHours";
import { isAdvanceSchedulingBlocked } from "@/lib/weatherPolicy";
import { getEffectiveServerWeatherPolicy } from "@/lib/weatherServer";

// Always evaluate live IST business hours, Supabase store overrides, and live aquarium stock per request
export const dynamic = "force-dynamic";
export const revalidate = 0;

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

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const db = getAquariumDbClient();
  const { data } = await db
    .from("inventory")
    .select("product_name, price_per_kg")
    .eq("product_id", slug)
    .single();

  const title = data?.product_name || (slug === "gutted-trout" ? "Cleaned & Gutted Rainbow Trout" : "Whole Fresh Rainbow Trout");
  const price = data?.price_per_kg ? `₹${data.price_per_kg}/Kg` : (slug === "gutted-trout" ? "₹580/Kg" : "₹540/Kg");
  const desc = `Order fresh ${title} (${price}) harvested live to order in Malabagh, Srinagar. Fresh 2-hour express delivery in food-grade biodegradable polythene (0% ice) across Srinagar 16km farm zone.`;
  const canonicalUrl = `https://urbantrout.in/shop/${slug}`;

  return {
    title: `${title} (${price}) - Fresh Srinagar Farm Harvest`,
    description: desc,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: `${title} (${price}) | Urban Trout Srinagar`,
      description: desc,
      url: canonicalUrl,
      siteName: "Urban Trout",
      images: [
        {
          url: slug === "gutted-trout" ? "https://urbantrout.in/images/gutted_trout_premium.webp" : "https://urbantrout.in/images/whole_trout.jpg",
          width: 1200,
          height: 630,
          alt: `${title} - Urban Trout Srinagar`,
        },
      ],
      locale: "en_IN",
      type: "website",
    },
  };
}

export default async function DynamicProductPage({ params }: Props) {
  const { slug } = await params;
  if (slug === "whole-trout") {
    redirect("/shop/gutted-trout");
  }

  // Fetch inventory + all product/store/rating settings in ONE parallel batch (no external HTTP blocking)
  const db = getAquariumDbClient();
  const [{ data: invItem }, { data: settingsRows }, weatherPolicy, googleReviews] = await Promise.all([
    db.from("inventory").select("*").eq("product_id", slug).single(),
    db
      .from("app_settings")
      .select("key, value")
      .in("key", [
        "product_meta_" + slug,
        "google_rating",
        "google_reviews_count",
        "store_manually_closed",
        "farm_maintenance_active",
        "allow_friday_orders",
        "force_store_open",
        "primary_phone",
      ]),
    getEffectiveServerWeatherPolicy(),
    getGoogleReviewsData(),
  ]);

  const settingsMap: Record<string, string> = {};
  settingsRows?.forEach((r: any) => {
    if (r.key && r.value !== undefined) settingsMap[r.key] = r.value;
  });

  const reviewsData = {
    rating: Number(googleReviews.rating || parseFloat(settingsMap.google_rating || "4.9") || 4.9),
    reviewCount: Number(googleReviews.reviewCount || parseInt(settingsMap.google_reviews_count || "68", 10) || 68),
  };

  let savedMeta: Record<string, any> = {};
  if (settingsMap["product_meta_" + slug]) {
    try {
      savedMeta = JSON.parse(settingsMap["product_meta_" + slug]);
    } catch (e) {}
  }

  // Fallback to static data if not found in DB
  const staticFallback = products.find((p) => p.id === slug);

  if (!invItem && !staticFallback) {
    notFound();
  }

  const name = invItem?.product_name || staticFallback?.name || "Fresh Rainbow Trout";
  const price = invItem ? Number(invItem.price_per_kg) : (staticFallback?.price || 500);
  const minQuantity = invItem?.min_order_kg
    ? Number(invItem.min_order_kg)
    : savedMeta.min_order_kg
    ? Number(savedMeta.min_order_kg)
    : (staticFallback?.minQuantity || 1);
  const originalPrice = invItem?.original_price_per_kg
    ? Number(invItem.original_price_per_kg)
    : savedMeta.original_price_per_kg
    ? Number(savedMeta.original_price_per_kg)
    : (staticFallback?.originalPrice || Math.round(price * 1.2));

  const image = savedMeta.image_url || (invItem as any)?.image_url || staticFallback?.img || "/images/gutted_trout_premium.png";
  const label = savedMeta.label || (invItem as any)?.label || staticFallback?.label || "FRESH HARVEST";
  const description =
    savedMeta.description ||
    (invItem as any)?.description ||
    staticFallback?.desc ||
    "Sustainably farmed in the cold waters of Srinagar. Harvested live to order and delivered packed in clean food-grade packs for peak freshness and flavor.";

  const hasDiscount = originalPrice > price;
  const discountPercent = hasDiscount ? Math.round(((originalPrice - price) / originalPrice) * 100) : 0;

  const productSchema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: name,
    alternateName: "Oncorhynchus mykiss",
    description: description,
    image: image.startsWith("http") ? image : `https://urbantrout.in${image}`,
    sku: slug === "whole-trout" ? "UT-WHOLE-TROUT" : slug === "gutted-trout" ? "UT-GUTTED-TROUT" : slug,
    mpn: slug === "whole-trout" ? "UT-WHOLE-TROUT" : slug === "gutted-trout" ? "UT-GUTTED-TROUT" : slug,
    brand: {
      "@type": "Brand",
      name: "Urban Trout",
    },
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: String(Number(reviewsData.rating).toFixed(1)),
      reviewCount: String(reviewsData.reviewCount),
      bestRating: "5",
      worstRating: "1",
    },
    review: [
      {
        "@type": "Review",
        author: {
          "@type": "Person",
          name: slug === "whole-trout" ? "Tariq A." : "Bilal M.",
        },
        datePublished: slug === "whole-trout" ? "2026-06-15" : "2026-07-10",
        reviewBody:
          slug === "whole-trout"
            ? "Exceptionally fresh trout harvested directly to order in Srinagar. Perfect texture and delicate clean taste."
            : "100% pan-ready and completely fresh. Scaled and gutted thoroughly, delivered packed in clean food-grade packs within Srinagar.",
        reviewRating: {
          "@type": "Rating",
          ratingValue: "5",
          bestRating: "5",
        },
      },
    ],
    offers: {
      "@type": "Offer",
      price: price,
      priceCurrency: "INR",
      validFrom: "2025-01-01",
      priceValidUntil: "2027-12-31",
      itemCondition: "https://schema.org/NewCondition",
      availability: "https://schema.org/InStock",
      url: `https://urbantrout.in/shop/${slug}`,
      seller: {
        "@type": "Organization",
        name: "Urban Trout",
      },
      shippingDetails: {
        "@type": "OfferShippingDetails",
        shippingRate: {
          "@type": "MonetaryAmount",
          value: "0",
          currency: "INR",
        },
        shippingDestination: {
          "@type": "DefinedRegion",
          addressCountry: "IN",
          addressRegion: "Jammu and Kashmir",
          addressLocality: "Srinagar",
        },
        deliveryTime: {
          "@type": "ShippingDeliveryTime",
          handlingTime: {
            "@type": "QuantitativeValue",
            minValue: 0,
            maxValue: 0,
            unitCode: "DAY",
          },
          transitTime: {
            "@type": "QuantitativeValue",
            minValue: 0,
            maxValue: 1,
            unitCode: "DAY",
          },
        },
      },
      hasMerchantReturnPolicy: {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "IN",
        returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
        merchantReturnDays: 0,
      },
    },
  };

  // ── Business Hours & Store Overrides Check (reusing parallel settingsMap) ──
  const effectiveHoursInfo = getBusinessHoursInfo(new Date(), {
    storeManuallyClosed: settingsMap.store_manually_closed === "true",
    farmMaintenanceActive: settingsMap.farm_maintenance_active === "true",
    allowFridayOrders: settingsMap.allow_friday_orders === "true",
    forceStoreOpen: settingsMap.force_store_open === "true",
  });

  const primaryPhone = settingsMap.primary_phone || "+918491006127";

  return (
    <div style={{ background: C.bg, minHeight: "100vh" }}>
      <WeatherEffectOverlay
        active={Boolean(weatherPolicy.isBadWeather)}
        condition={weatherPolicy.condition}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productSchema).replace(/</g, "\\u003c") }}
      />

      {/* ── Scheduled Pre-Order / Delivery Pause Announcement Banner ── */}
      {weatherPolicy.deliveriesPaused ? (
        <div
          style={{
            background: weatherPolicy.mode === "snow_halt"
              ? "linear-gradient(135deg, rgba(239,68,68,0.18) 0%, rgba(16,33,44,0.95) 100%)"
              : "linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(16,33,44,0.95) 100%)",
            borderBottom: "1px solid rgba(248,113,113,0.35)",
            padding: "1rem 1.5rem",
            paddingTop: "6.5rem",
          }}
        >
          <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ fontSize: "20px" }}>{weatherPolicy.mode === "snow_halt" ? "❄️" : "⏸️"}</span>
            <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.92rem", fontWeight: 700, color: "#ffffff", margin: 0 }}>
              {weatherPolicy.mode === "snow_halt"
                ? "Heavy Snowfall Across Srinagar — All express deliveries & advance scheduling paused (Walk-in pickup at Malabagh open 9 AM – 8 PM)."
                : `Express deliveries & advance scheduling paused today (${weatherPolicy.pauseReason || "rider dispatch unavailable"}) — Walk-in pickup at Malabagh open 9 AM – 8 PM.`}
            </p>
          </div>
        </div>
      ) : !effectiveHoursInfo.isOpen && isAdvanceSchedulingBlocked(weatherPolicy) ? (
        <div
          style={{
            background: "linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(16,33,44,0.95) 100%)",
            borderBottom: "1px solid rgba(251,191,36,0.35)",
            padding: "1rem 1.5rem",
            paddingTop: "6.5rem",
          }}
        >
          <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ fontSize: "20px" }}>{weatherPolicy.condition === "snow" ? "❄️" : "🌧️"}</span>
            <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.92rem", fontWeight: 700, color: "#ffffff", margin: 0 }}>
              Active {weatherPolicy.condition === "snow" ? "Snowfall" : "Rain"} in Srinagar — Tomorrow/advance scheduling is paused. Express delivery within 0–{weatherPolicy.maxRadiusKm} km &amp; Malabagh pickup resume during open hours (9 AM – 8 PM).
            </p>
          </div>
        </div>
      ) : !effectiveHoursInfo.isOpen && (
        <div
          style={{
            background: "linear-gradient(135deg, rgba(58,173,204,0.18) 0%, rgba(16,33,44,0.95) 100%)",
            borderBottom: "1px solid rgba(114,221,253,0.3)",
            padding: "1rem 1.5rem",
            paddingTop: "6.5rem",
          }}
        >
          <div
            style={{
              maxWidth: "1280px",
              margin: "0 auto",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "0.75rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ fontSize: "20px" }}>📅</span>
              <p
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "0.92rem",
                  fontWeight: 700,
                  color: "#ffffff",
                  margin: 0,
                }}
              >
                Farm operations paused · <strong>Schedule your order now for {effectiveHoursInfo.nextOpenLabel || "tomorrow"} delivery</strong> (Select time slot at checkout)!
              </p>
            </div>
            <Link
              href="/checkout"
              style={{
                fontFamily: '"Space Grotesk", sans-serif',
                fontSize: "0.78rem",
                fontWeight: 800,
                color: "#72ddfd",
                textDecoration: "underline",
              }}
            >
              Go to Checkout →
            </Link>
          </div>
        </div>
      )}
      <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "7rem 1.5rem 5rem" }}>
        {/* Breadcrumb */}
        <div style={{ marginBottom: "2.5rem" }}>
          <Link
            href="/shop"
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
          {/* Image */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            <div
              className="relative overflow-hidden rounded-2xl group"
              style={{
                aspectRatio: "4/3",
                background: C.bgHigh,
                border: "1px solid rgba(61,74,83,0.5)",
              }}
            >
              <img
                className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                src={image}
                alt={name}
              />
              <div
                className="absolute inset-0 pointer-events-none"
                style={{ background: "linear-gradient(to top, rgba(3,16,24,0.5) 0%, transparent 50%)" }}
              />

              {/* Badges */}
              <div className="absolute bottom-5 left-5 right-5 flex flex-wrap items-center gap-2 pointer-events-none z-20">
                <span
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
                    whiteSpace: "nowrap",
                  }}
                >
                  {label}
                </span>
                {hasDiscount && (
                  <span
                    style={{
                      padding: "4px 12px",
                      background: "rgba(34,197,94,0.22)",
                      backdropFilter: "blur(12px)",
                      borderRadius: "6px",
                      border: "1px solid rgba(74,222,128,0.5)",
                      fontFamily: '"Space Grotesk", sans-serif',
                      fontSize: "10px",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      color: "#4ade80",
                      whiteSpace: "nowrap",
                      boxShadow: "0 0 10px rgba(74, 222, 128, 0.2)",
                    }}
                  >
                    {discountPercent}% OFF
                  </span>
                )}
                <span
                  style={{
                    padding: "4px 12px",
                    background: "rgba(16,185,129,0.25)",
                    backdropFilter: "blur(12px)",
                    borderRadius: "6px",
                    border: "1px solid rgba(16,185,129,0.45)",
                    fontFamily: '"Space Grotesk", sans-serif',
                    fontSize: "10px",
                    fontWeight: 800,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    color: "#34d399",
                    whiteSpace: "nowrap",
                  }}
                >
                  🛵 FRESH DELIVERY
                </span>
              </div>
            </div>
          </div>

          {/* Product Info */}
          <div className="lg:col-span-5 flex flex-col gap-7">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "0.75rem" }}>
                <div style={{ width: "24px", height: "1px", background: "rgba(114,221,253,0.5)" }} />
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
                {name}
              </h1>

              {/* Clickable Google Rating + Trust Strip */}
              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <a
                  href="#reviews"
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-400/10 hover:bg-amber-400/20 border border-amber-400/35 text-xs font-mono transition-all"
                  style={{ textDecoration: "none" }}
                >
                  <span className="text-amber-400 tracking-wide">★★★★★</span>
                  <strong className="text-amber-200">{Number(reviewsData.rating).toFixed(1)}</strong>
                  <span className="text-slate-400">({reviewsData.reviewCount} Google Reviews)</span>
                </a>
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-mono font-semibold text-emerald-300">
                  <span>❄️</span>
                  <span>0% Ice Weight</span>
                </span>
              </div>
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
                {description}
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", marginTop: "1rem" }}>
                {[
                  { icon: "🌿", label: "Zero Antibiotics" },
                  { icon: "💧", label: "Himalayan Spring" },
                  { icon: "📦", label: "Double-Packed Fresh" },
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

            {/* Add to cart */}
            <div>
              {/* Express Delivery OR Paused Callout Banner */}
              {weatherPolicy.deliveriesPaused ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    padding: "10px 14px",
                    background: weatherPolicy.mode === "snow_halt" ? "rgba(239,68,68,0.14)" : "rgba(245,158,11,0.14)",
                    border: weatherPolicy.mode === "snow_halt" ? "1px solid rgba(248,113,113,0.4)" : "1px solid rgba(251,191,36,0.4)",
                    borderRadius: "12px",
                    marginBottom: "1.25rem",
                  }}
                >
                  <span style={{ fontSize: "18px" }}>{weatherPolicy.mode === "snow_halt" ? "❄️" : "⏸️"}</span>
                  <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.82rem", color: "#e2e8f0", margin: 0, fontWeight: 600 }}>
                    <strong style={{ color: weatherPolicy.mode === "snow_halt" ? "#fda4af" : "#fcd34d" }}>Express Deliveries &amp; Online Ordering Paused</strong> —{" "}
                    {weatherPolicy.pauseReason || "Express deliveries are paused right now"}. Visit our Malabagh Live Counter (9 AM – 8 PM Daily) for walk-in pickup!
                  </p>
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    padding: "10px 14px",
                    background: "rgba(16,185,129,0.12)",
                    border: "1px solid rgba(16,185,129,0.35)",
                    borderRadius: "12px",
                    marginBottom: "1.25rem",
                  }}
                >
                  <span style={{ fontSize: "18px" }}>🛵</span>
                  <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.82rem", color: "#a7f3d0", margin: 0, fontWeight: 600 }}>
                    <strong style={{ color: "#34d399" }}>Pin-Point Express Delivery</strong> across Srinagar (16km Zone). Harvested live to order, packed in food-grade biodegradable polythene (0% ice), &amp; delivered to your shared GPS pin within 2 hours.
                  </p>
                </div>
              )}

              {!weatherPolicy.deliveriesPaused && (
                <p
                  style={{
                    fontFamily: '"Inter", sans-serif',
                    fontSize: "10px",
                    letterSpacing: "0.2em",
                    textTransform: "uppercase",
                    color: C.outline,
                    marginBottom: "1rem",
                  }}
                >
                  Select Quantity (Kg)
                </p>
              )}
              <AddToCartButton
                productId={slug}
                productName={name}
                price={price}
                originalPrice={originalPrice}
                unit="Kg"
                image={image}
                showDynamicPrice={true}
                minQuantity={minQuantity}
                deliveriesPaused={Boolean(weatherPolicy.deliveriesPaused)}
                pauseMode={weatherPolicy.mode}
                pauseReason={weatherPolicy.pauseReason}
              />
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
                { label: "Origin", value: "Srinagar" },
                { label: "Harvest", value: "To Order" },
                { label: "Antibiotics", value: "Zero" },
                { label: "Delivery", value: "Express • 2 Hours" },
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
                      fontSize: "1.3rem",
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

        <ProductDetailsExtras />

        <ProductReviewsSection reviewsData={googleReviews} />
      </div>
    </div>
  );
}
