import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { products } from "@/lib/data";
import ProductCard from "@/components/ProductCard";
import DeliveryZoneChecker from "@/components/DeliveryZoneChecker";
import HomeFaqAccordion from "@/components/HomeFaqAccordion";
import WeatherEffectOverlay from "@/components/WeatherEffectOverlay";
import { getGoogleReviewsData } from "@/lib/reviews";
import GoogleReviewsMarquee from "@/components/GoogleReviewsMarquee";
import { getBusinessHoursInfo } from "@/lib/businessHours";
import { getCachedShopCatalogData } from "@/lib/shopCache";
import { getEffectiveServerWeatherPolicy } from "@/lib/weatherServer";
import { isAdvanceSchedulingBlocked } from "@/lib/weatherPolicy";

export const metadata: Metadata = {
  title: "Fresh Cleaned Trout in Srinagar (₹580/kg) | Urban Trout",
  description:
    "Order live-harvested Cleaned & Gutted Rainbow Trout in Srinagar at ₹580/kg (0% ice). Delivered fresh in biodegradable packaging within 2 hours.",
  alternates: {
    canonical: "https://urbantrout.in",
  },
  openGraph: {
    title: "Fresh Cleaned Trout in Srinagar (₹580/kg) | Urban Trout",
    description:
      "Order live-harvested Cleaned & Gutted Rainbow Trout in Srinagar at ₹580/kg (0% ice). Delivered fresh in biodegradable packaging within 2 hours.",
    url: "https://urbantrout.in",
    siteName: "Urban Trout",
    images: [
      {
        url: "https://urbantrout.in/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Fresh Rainbow Trout in Srinagar - Urban Trout",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
};

// Live IST hours, Supabase overrides, stock & weather status per request
export const dynamic = "force-dynamic";
export const revalidate = 0;

const C = {
  bg: "#031018",
  bgLow: "#06151e",
  bgHigh: "#10212c",
  bgHighest: "#152834",
  primary: "#72ddfd",
  primaryContainer: "#3aadcc",
  onPrimaryContainer: "#002730",
  onSurface: "#dfedf9",
  onSurfaceVariant: "#9fadb8",
  outline: "#6a7782",
  outlineVariant: "#3d4a53",
};

const farmConditions = [
  { label: "Water Temperature", value: "10°C – 12°C", sub: "Deep Himalayan Aquifer (Naturally Cold)", icon: "thermostat" },
  { label: "Water Source", value: "100% Borewell", sub: "Clean Groundwater • Zero Surface Silt", icon: "water_drop" },
  { label: "Dissolved Oxygen", value: "9.0 – 9.5 mg/L", sub: "~95%+ Saturation at Srinagar's 1,585m Altitude", icon: "air" },
  { label: "Harvest Policy", value: "Live to Order", sub: "Swimming in Tanks Until You Order", icon: "timer" },
];

const faqs = [
  {
    q: "Where can I buy fresh trout fish in Srinagar?",
    a: "You can order fresh Rainbow Trout online directly through urbantrout.in or via WhatsApp (+91 84910 06127) for fast express delivery to your shared GPS location within 2 hours across our 16km radius zone from our Malabagh farm. Customers across all of Srinagar are also warmly welcome to pick up orders directly from our dedicated Live Trout Vending Center in Malabagh.",
  },
  {
    q: "What is the price of Rainbow Trout per Kg in Srinagar?",
    a: "Our Premium Cleaned & Gutted Rainbow Trout is ₹580 per live Kg (₹540/kg live whole fish + ₹40/kg hygienic cleaning & chef-cutting). Unlike marketplace suppliers who charge extra for packing and delivery, our fish is weighed live before cleaning (~800g–850g clean pan-ready steaks per kg ordered) and packed in food-grade biodegradable polythene (0% ice) with express delivery across our 16km Srinagar zones.",
  },
  {
    q: "Do you clean and gut the trout before delivery?",
    a: "Yes! Our Cleaned & Gutted Trout is billed transparently just like at our farm counter: ₹540/kg for live whole fish + ₹40/kg for hygienic descaling, gutting & chef-cutting (= ₹580/kg). Fish is weighed whole live before cleaning; because inedible gills, scales & viscera (15%–20%) are removed during cleaning, every 1 kg harvested yields ~800g–850g of 100% pan-ready steaks with zero kitchen mess. (If you ever want 1 kg of net steaks after cleaning on your kitchen scale, a ~1.25 kg live harvest provides ~1 kg pan-ready meat.)",
  },
  {
    q: "Which areas in Srinagar do you deliver to?",
    a: "To ensure peak live-harvest freshness with 0% ice packaging, we deliver across Srinagar up to 16 km from our Malabagh farm across 5 transparent tiers (2 kg minimum express order everywhere): Zone 1 (0–4 km: Malabagh, Soura, Hazratbal, Zakura, Lal Bazar — FREE on 2+ kg), Zone 2 (4–6 km: Hawal, Eidgah, Khanyar, Rainawari, Nowhatta — FREE on 3+ kg), Zone 3 (6–11.5 km: Rajouri Kadal, Bohri Kadal, Dalgate, Qamarwari, Khayam, Nishat — FREE on 4+ kg), Zone 4A (11.5–13.5 km: Lal Chowk, Rajbagh, Jawahar Nagar, Batamaloo, Bemina, Sonwar, Chanapora — FREE on 5+ kg), and Zone 4B (13.5–16 km: Rawalpora, Hyderpora, Peerbagh, Humhama / Airport Road, Nowgam, Pantha Chowk, Rangreth — ₹69 flat on 5 kg, FREE on 6+ kg). For 1 kg purchases or locations beyond 16 km, fresh live-harvest counter pickup is available at our Live Vending Center in Malabagh.",
  },
  {
    q: "How fresh is Urban Trout compared to market fish?",
    a: "Market fish is often caught days in advance and transported on melting ice. At Urban Trout, your fish (Oncorhynchus mykiss) is alive and swimming in pure cold-water tanks when you place your order. We net it live, prepare it to your specifications, pack it securely in 100% food-grade biodegradable double polythene (0% ice), and deliver it within 2 hours. The flesh is firm, bouncy, and completely free of fishy odor.",
  },
  {
    q: "What is the minimum order quantity and how does pin-point delivery work?",
    a: "Express direct farm delivery across all Srinagar zones requires a minimum order of 2 kg. Free delivery applies from 2 kg in Zone 1 (0–4 km), 3 kg in Zone 2 (4–6 km), 4 kg in Zone 3 (6–11.5 km), 5 kg in Zone 4A (11.5–13.5 km), and 6 kg in Zone 4B (13.5–16 km; flat ₹69 on 5 kg). Smaller orders (2 kg+) carry standard distance-based express delivery fees (from ₹79 in Zone 2), while 1 kg purchases can be picked up directly from our Malabagh farm counter with zero delivery charges. Simply share a Google Maps link or WhatsApp Location Pin — our Express Dispatch Partner delivers strictly to that shared GPS pin (not house numbers), handed over in person; please keep your phone reachable as no second attempt can be made, and if a delivery attempt fails, customer must collect the package manually from our Live Vending Center in Malabagh.",
  },
  {
    q: "What payment methods do you accept?",
    a: "We accept instant 1-tap UPI online payments (Google Pay, PhonePe, Paytm, BHIM, J&K Bank mPay) powered by Cashfree for express delivery orders. Because trout is netted live solely after your order is confirmed to guarantee live harvest with zero wastage, delivery orders are prepaid. For in-person walk-ins at our Malabagh farm vending center, both Cash and UPI are welcome.",
  },
  {
    q: "How should I store fresh trout and how long does it last?",
    a: "If cooking within 48 hours, refrigerate the fresh biodegradable pack inside your refrigerator chiller (0°C–4°C). For longer storage, wrap the trout in airtight freezer film or vacuum bags and freeze at -18°C for up to 3 months without compromising moisture or texture.",
  },
  {
    q: "What are your operating hours and are you open every day?",
    a: "Yes! We are open 7 days a week (Monday through Sunday, including Fridays) for fresh live harvesting, Live Vending Center pickups, and express delivery from 9:00 AM to 8:00 PM IST. Scheduled next-day pre-orders are also accepted 24/7 online.",
  },
  {
    q: "Is Rainbow Trout skin edible and how is it traditionally cooked in Kashmir?",
    a: "Yes! Rainbow Trout scales are microscopic and delicate. When cooked, the skin crisps up deliciously and is packed with healthy Omega-3 fatty acids. In Kashmir, it is most popularly pan-fried in mustard oil with salt and Kashmiri red chili, cooked as traditional Mujh Gaad (trout with radishes), or grilled with garlic butter and lemon.",
  },
  {
    q: "Is fresh trout available year-round in Srinagar or only during seasonal fishing months?",
    a: "Fresh Rainbow Trout at Urban Trout is available year-round across all four seasons. While natural Himalayan river angling and wild stream fisheries in Kashmir are subject to winter freeze closures and monsoon breeding bans, our advanced deep borewell RAS setup and dedicated Vending Center maintain a pristine, constant 10°C–12°C temperature throughout all seasons, guaranteeing uninterrupted fresh harvest all 7 days of the week even during the coldest winter months.",
  },
  {
    q: "What do your trout eat and are any antibiotics or chemicals used?",
    a: "Our fish are nourished exclusively on premium, high-protein floating extruded pellet nutrition designed specifically for cold-water Salmonids. Because our subterranean aquifer and continuous aeration maintain optimal cold-water dissolved oxygen levels (9.0 – 9.5 mg/L, ~95%+ saturation at Srinagar's 1,585m altitude), our trout maintain vigorous natural immunity. We follow a strict zero-prophylactic-antibiotic and zero-growth-hormone protocol, ensuring clean, wholesome fish with zero pond mud or muddy bottom-feeder taste.",
  },
];

export default async function HomePage() {
  const [reviewsData, { settingsRows, invData: dbProducts, liveStock }, weatherPolicy] = await Promise.all([
    getGoogleReviewsData(),
    getCachedShopCatalogData(),
    getEffectiveServerWeatherPolicy(),
  ]);

  const settingsMap: Record<string, string> = {};
  settingsRows.forEach((r) => {
    if (r.key && r.value !== undefined) settingsMap[r.key] = r.value;
  });

  const hoursInfo = getBusinessHoursInfo(new Date(), {
    storeManuallyClosed: settingsMap.store_manually_closed === "true",
    farmMaintenanceActive: settingsMap.farm_maintenance_active === "true",
    allowFridayOrders: true,
    forceStoreOpen: settingsMap.force_store_open === "true",
  });
  const aquariumStockKg: number | undefined = liveStock ? liveStock.remainingKg : undefined;
  const schedulingBlocked = isAdvanceSchedulingBlocked(weatherPolicy);

  const updatedProducts = products
    .filter((p) => p.id !== "whole-trout")
    .map((p) => {
      const dbItem = dbProducts?.find((item: any) => item.product_id === p.id);
      const price = dbItem?.price_per_kg ? Number(dbItem.price_per_kg) : p.price;
      const minQuantity = dbItem?.min_order_kg ? Number(dbItem.min_order_kg) : (p.minQuantity || 2);
      const originalPrice = dbItem?.original_price_per_kg
        ? Number(dbItem.original_price_per_kg)
        : (p.originalPrice || (p.id === "gutted-trout" ? 650 : 600));
      return {
        ...p,
        price,
        minQuantity,
        originalPrice,
        stockKg: aquariumStockKg,
        isOpen: hoursInfo.isOpen,
      };
    });
  const mainTroutPrice = updatedProducts[0]?.price || 580;
  const mainTroutOrigPrice = updatedProducts[0]?.originalPrice || 650;

  const schemaJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": "https://urbantrout.in/#website",
        "url": "https://urbantrout.in",
        "name": "Urban Trout",
        "alternateName": ["Urban Trout Srinagar", "UrbanTrout", "Urban Trout Aquaculture"],
        "publisher": {
          "@id": "https://urbantrout.in/#organization",
        },
        "inLanguage": "en-IN",
      },
      {
        "@type": "Product",
        "@id": "https://urbantrout.in/#gutted-trout",
        "name": "Cleaned & Gutted Rainbow Trout (Srinagar)",
        "image": "https://urbantrout.in/images/hero-trout-bg.webp",
        "description":
          "Expertly descaled, eviscerated, and cleaned Rainbow Trout (₹540/kg live harvest + ₹40/kg cleaning = ₹580/kg). Billed on live harvest weight yielding ~800g–850g pan-ready steaks per kg. Zero kitchen prep mess.",
        "sku": "UT-GUTTED-TROUT",
        "mpn": "UT-GUTTED-TROUT",
        "brand": {
          "@type": "Brand",
          "name": "Urban Trout",
        },
        "aggregateRating": {
          "@type": "AggregateRating",
          "ratingValue": String(Number(reviewsData.rating).toFixed(1)),
          "reviewCount": String(reviewsData.reviewCount),
          "bestRating": "5",
          "worstRating": "1",
        },
        "review": [
          {
            "@type": "Review",
            "author": {
              "@type": "Person",
              "name": "Bilal M.",
            },
            "datePublished": "2026-07-10",
            "reviewBody": "100% pan-ready and completely fresh. Scaled and gutted thoroughly, delivered fresh in clean food-grade packaging within Srinagar.",
            "reviewRating": {
              "@type": "Rating",
              "ratingValue": "5",
              "bestRating": "5",
            },
          },
        ],
        "offers": {
          "@type": "Offer",
          "url": "https://urbantrout.in/shop/gutted-trout",
          "priceCurrency": "INR",
          "price": 580,
          "validFrom": "2025-01-01",
          "priceValidUntil": "2026-12-31",
          "availability": "https://schema.org/InStock",
          "itemCondition": "https://schema.org/NewCondition",
          "seller": {
            "@type": "Organization",
            "name": "Urban Trout",
          },
          "shippingDetails": {
            "@type": "OfferShippingDetails",
            "shippingRate": {
              "@type": "MonetaryAmount",
              "value": "0",
              "currency": "INR",
            },
            "shippingDestination": {
              "@type": "DefinedRegion",
              "addressCountry": "IN",
              "addressRegion": "Jammu and Kashmir",
              "addressLocality": "Srinagar",
            },
            "deliveryTime": {
              "@type": "ShippingDeliveryTime",
              "handlingTime": {
                "@type": "QuantitativeValue",
                "minValue": 0,
                "maxValue": 0,
                "unitCode": "DAY",
              },
              "transitTime": {
                "@type": "QuantitativeValue",
                "minValue": 0,
                "maxValue": 1,
                "unitCode": "DAY",
              },
            },
          },
          "hasMerchantReturnPolicy": {
            "@type": "MerchantReturnPolicy",
            "applicableCountry": "IN",
            "returnPolicyCategory": "https://schema.org/MerchantReturnNotPermitted",
            "merchantReturnDays": 0,
          },
        },
      },
      {
        "@type": "FAQPage",
        "@id": "https://urbantrout.in/#faq",
        "mainEntity": faqs.map((item) => ({
          "@type": "Question",
          "name": item.q,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": item.a,
          },
        })),
      },
    ],
  };

  const whatsappOrderUrl =
    "https://wa.me/918491006127?text=" +
    encodeURIComponent("Hi Urban Trout! I would like to order fresh Rainbow Trout for express delivery in Srinagar.");

  return (
    <div style={{ background: C.bg, minHeight: "100vh" }}>
      <WeatherEffectOverlay
        active={Boolean(weatherPolicy.isBadWeather)}
        condition={weatherPolicy.condition}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaJsonLd) }}
      />

      {/* ── Hero ── */}
      <section className="relative min-h-[78vh] flex items-center justify-center overflow-hidden pt-28 pb-14" aria-label="Hero — Fresh Rainbow Trout in Srinagar, Kashmir">
        {/* Background image */}
        <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <Image
            src="/images/hero-trout-bg.webp"
            alt="Fresh Rainbow Trout in Srinagar Kashmir - Urban Trout Farm"
            fill
            priority
            fetchPriority="high"
            unoptimized
            sizes="100vw"
            className="animate-hero-drift object-cover"
            style={{ filter: "brightness(0.32) saturate(0.85)" }}
          />
        </div>

        {/* Ambient Bubbles */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none z-0" aria-hidden="true">
          <div className="ambient-bubble" style={{ left: "10%", width: "30px", height: "30px", animationDelay: "0s", animationDuration: "15s" }} />
          <div className="ambient-bubble" style={{ left: "85%", width: "45px", height: "45px", animationDelay: "2s", animationDuration: "18s" }} />
          <div className="ambient-bubble" style={{ left: "45%", width: "25px", height: "25px", animationDelay: "5s", animationDuration: "12s" }} />
          <div className="ambient-bubble" style={{ left: "70%", width: "50px", height: "50px", animationDelay: "8s", animationDuration: "20s" }} />
          <div className="ambient-bubble" style={{ left: "25%", width: "35px", height: "35px", animationDelay: "11s", animationDuration: "16s" }} />
        </div>

        {/* Gradient overlays */}
        <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to bottom, transparent 30%, #031018 100%)" }} aria-hidden="true" />
        <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to right, rgba(3,16,24,0.7) 0%, transparent 40%, rgba(3,16,24,0.7) 100%)" }} aria-hidden="true" />
        {/* Neon radial glow */}
        <div style={{ position: "absolute", top: "30%", left: "50%", transform: "translate(-50%,-50%)", width: "600px", height: "600px", background: "radial-gradient(circle, rgba(114,221,253,0.06) 0%, transparent 70%)", pointerEvents: "none" }} aria-hidden="true" />

        {/* Hero Content */}
        <div style={{ position: "relative", zIndex: 10, textAlign: "center", padding: "0 1.5rem", maxWidth: "940px", margin: "0 auto" }}>
          {/* Dynamic Weather / Open Hours Status Eyebrow */}
          <div className="inline-flex flex-wrap items-center justify-center gap-2 px-3.5 py-1.5 rounded-full bg-cyan-950/75 border border-cyan-500/30 text-cyan-300 text-xs font-semibold mb-4 backdrop-blur-md">
            <span
              className={`w-2 h-2 rounded-full animate-pulse ${
                weatherPolicy.deliveriesPaused
                  ? "bg-rose-400"
                  : weatherPolicy.isBadWeather
                  ? "bg-amber-400"
                  : hoursInfo.isOpen
                  ? "bg-emerald-400"
                  : "bg-sky-400"
              }`}
            />
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', letterSpacing: "0.06em" }} className="uppercase text-[11px] font-bold">
              {weatherPolicy.deliveriesPaused
                ? `${weatherPolicy.mode === "snow_halt" ? "❄️" : "⏸️"} Express Deliveries Paused · Malabagh Counter Open 9 AM–8 PM`
                : weatherPolicy.isBadWeather
                ? `${weatherPolicy.condition === "snow" ? "❄️" : "🌧️"} ${weatherPolicy.maxRadiusKm} km Express Zone Active · Malabagh Counter Open`
                : hoursInfo.isOpen
                ? "Malabagh Farm & Live Counter Open · 9 AM – 8 PM Daily"
                : `Farm Closed Now · Opens ${hoursInfo.nextOpenLabel || "at 9:00 AM"}`}
            </span>
          </div>

          {/* Primary SEO H1 */}
          <h1
            className="font-headline"
            style={{
              fontFamily: 'var(--font-space-grotesk), "Space Grotesk", sans-serif',
              fontSize: "clamp(2.3rem, 6vw, 4.75rem)",
              fontWeight: 800,
              letterSpacing: "-0.04em",
              lineHeight: 1.04,
              color: "#dfedf9",
              marginBottom: "1rem",
              textRendering: "optimizeSpeed",
            }}
          >
            Fresh Trout Fish in Srinagar,{" "}<br />
            <span style={{ color: "#72ddfd", textShadow: "0 0 35px rgba(114,221,253,0.4)" }}>
              Netted Live When You Order
            </span>
          </h1>

          {/* High-Conversion Trust & Pricing Strip Above CTAs */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 mb-5">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-xs font-mono font-bold text-emerald-300">
              ₹{mainTroutPrice}/kg Cleaned <span className="line-through text-slate-400 font-normal">₹{mainTroutOrigPrice}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/12 border border-cyan-500/30 text-xs font-mono font-semibold text-cyan-200">
              🛵 {weatherPolicy.deliveriesPaused ? "Walk-In Pickup ₹0 Fee" : "Free Delivery ≤4 km (2+ kg)"}
            </span>
            <a
              href="#reviews"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/12 border border-amber-400/35 text-xs font-mono font-bold text-amber-300 hover:bg-amber-400/20 transition-colors"
              style={{ textDecoration: "none" }}
            >
              ★ {Number(reviewsData.rating).toFixed(1)} ({reviewsData.reviewCount}+ Google Reviews)
            </a>
          </div>

          {/* Value Hook with Concise, Transparent Pricing & Delivery Terms */}
          <p
            style={{
              fontFamily: '"Manrope", sans-serif',
              fontSize: "clamp(0.95rem, 1.9vw, 1.1rem)",
              color: C.onSurfaceVariant,
              maxWidth: "680px",
              margin: "0 auto 1.75rem",
              lineHeight: 1.7,
            }}
          >
            Farmed in pure 10°C Himalayan groundwater at Malabagh and harvested only after you order. Descaled, gutted &amp; pan-ready with <strong style={{ color: "#72ddfd" }}>0% ice weight</strong>{weatherPolicy.deliveriesPaused ? " — walk-in pickup open daily 9 AM–8 PM." : " — delivered within 2 hours across Srinagar (2 kg min)."}
          </p>

          {/* Snow / Ops Pause Alert Banner */}
          {weatherPolicy.deliveriesPaused && (
            <div className="max-w-2xl mx-auto mb-6 p-4 rounded-2xl bg-rose-950/45 border border-rose-400/45 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 backdrop-blur-md">
              <div className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                <strong className="text-rose-300 block font-['Space_Grotesk'] text-sm mb-0.5">
                  {weatherPolicy.mode === "snow_halt"
                    ? "❄️ Heavy Snowfall — Express Deliveries & Advance Bookings Paused"
                    : "⏸️ Express Deliveries & Advance Bookings Paused"}
                </strong>
                {weatherPolicy.pauseReason || "Express dispatch is paused right now."} Visit our <strong>Malabagh Live Counter (9 AM – 8 PM Daily)</strong> for fresh walk-in catch.
              </div>
              <a
                href="https://maps.app.goo.gl/6FT5iLk5n8mbKSRU9"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-bold whitespace-nowrap text-center hover:bg-emerald-500/30 transition-colors"
                style={{ textDecoration: "none" }}
              >
                📍 Malabagh Directions
              </a>
            </div>
          )}

          {/* CTAs */}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: "1rem" }}>
            <Link
              href={weatherPolicy.deliveriesPaused ? "/shop" : "/shop/gutted-trout"}
              className="hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer select-none"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "10px",
                padding: "15px 34px",
                borderRadius: "12px",
                background: "linear-gradient(135deg, #3aadcc 0%, #72ddfd 100%)",
                color: "#002730",
                fontFamily: '"Space Grotesk", sans-serif',
                fontWeight: 800,
                fontSize: "0.95rem",
                textDecoration: "none",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                boxShadow: "0 0 30px rgba(58,173,204,0.45), 0 4px 20px rgba(0,0,0,0.3)",
              }}
            >
              {weatherPolicy.deliveriesPaused ? "View Live Counter & Menu" : `Order Cleaned Trout — ₹${mainTroutPrice}/kg`}
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ width: "18px", height: "18px" }} aria-hidden="true">
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </Link>

            <a
              href={whatsappOrderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer select-none"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "15px 30px",
                borderRadius: "12px",
                background: "rgba(37, 211, 102, 0.12)",
                border: "1px solid rgba(37, 211, 102, 0.4)",
                color: "#4ade80",
                fontFamily: '"Space Grotesk", sans-serif',
                fontWeight: 700,
                fontSize: "0.95rem",
                textDecoration: "none",
                backdropFilter: "blur(8px)",
              }}
            >
              <span>Order on WhatsApp ⚡</span>
            </a>

            <Link
              href="/our-farm"
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "15px 28px",
                borderRadius: "12px",
                border: "1px solid rgba(114,221,253,0.25)",
                color: C.onSurface,
                fontFamily: '"Space Grotesk", sans-serif',
                fontWeight: 600,
                fontSize: "0.95rem",
                textDecoration: "none",
                background: "rgba(255,255,255,0.03)",
                backdropFilter: "blur(8px)",
                transition: "all 0.3s",
              }}
            >
              About Our Farm
            </Link>
          </div>
        </div>

        {/* Scroll hint */}
        <div style={{ position: "absolute", bottom: "1.5rem", left: "50%", transform: "translateX(-50%)", display: "flex", flexDirection: "column", alignItems: "center", gap: "6px", opacity: 0.5 }} aria-hidden="true">
          <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.25em", textTransform: "uppercase", color: "#72ddfd" }}>Fresh Catch Below</span>
          <div style={{ width: "1px", height: "30px", background: "linear-gradient(to bottom, #72ddfd, transparent)" }} />
        </div>
      </section>

      {/* ── Direct Fresh Catch Product Section (Promoted Above the Fold for Immediate Conversion) ── */}
      <section style={{ padding: "5rem 1.5rem", background: C.bg }} aria-label="Fresh Rainbow Trout Products and Live Pricing">
        <div className="max-w-7xl mx-auto">
          <div style={{ textAlign: "center", marginBottom: "2.5rem" }}>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-950/80 border border-emerald-500/30 text-emerald-300 text-xs font-mono font-bold mb-3 shadow-md">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Live Producer Rates • Verified Today for Srinagar</span>
            </div>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2.2rem, 5vw, 3.5rem)", fontWeight: 800, letterSpacing: "-0.03em", color: C.onSurface, margin: 0 }}>
              Today&apos;s Fresh Rainbow Trout Rates
            </h2>
            <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, fontSize: "0.95rem", marginTop: "0.5rem", maxWidth: "680px", margin: "0.5rem auto 0" }}>
              Harvested live from cold 10°C borewell water in Malabagh. Fresh express delivery in food-grade biodegradable polythene (0% ice) across Srinagar up to 16 km based on order tier, or direct farm counter pickup.
            </p>
          </div>

          {/* Intelligent Delivery Zone Checker Widget */}
          <DeliveryZoneChecker />

          <div className={updatedProducts.length === 1 ? "grid grid-cols-1 gap-8 max-w-md mx-auto" : "grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto"}>
            {updatedProducts.map((p) => (
              <ProductCard
                key={p.id}
                p={p}
                deliveriesPaused={Boolean(weatherPolicy.deliveriesPaused)}
                pauseMode={weatherPolicy.mode}
                pauseReason={weatherPolicy.pauseReason}
                schedulingBlocked={schedulingBlocked}
              />
            ))}
          </div>

          {/* Payment Terms & Commercial Desk Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 mt-8 p-4 rounded-xl bg-slate-900/70 border border-slate-800 max-w-4xl mx-auto text-xs text-slate-300 font-sans">
            <div className="flex items-center gap-2">
              <span className="text-cyan-400 font-bold">💳 Payment Terms:</span>
              <span className="text-slate-300">Prepaid online (100% UPI — GPay, PhonePe, Paytm, mPay) for express delivery. Cash &amp; UPI accepted for direct farm pickup.</span>
            </div>
            <div>
              <span>Need bulk catering / dawats? </span>
              <a href="tel:+918491006127" className="text-cyan-400 font-bold hover:underline font-mono">
                +91 84910 06127
              </a>
            </div>
          </div>

          {/* Understanding Your Catch: Whole vs. Cleaned Dressing Yield */}
          <div className="mt-8 p-6 rounded-2xl bg-slate-900/60 border border-slate-800 max-w-4xl mx-auto">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-4 mb-4">
              <div>
                <span className="text-[10px] uppercase font-mono font-bold tracking-widest text-cyan-400">Yield &amp; Butchery Transparency</span>
                <h3 className="text-base font-bold text-white font-['Space_Grotesk'] mt-0.5">Live Harvest Weight vs. Pan-Ready Steaks</h3>
              </div>
              <span className="px-3 py-1 rounded-full bg-cyan-950/80 border border-cyan-500/30 text-xs font-mono text-cyan-300 font-semibold">
                ₹540/kg Live Fish + ₹40/kg Cleaning · 15%–20% Natural Cleaning Loss
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed font-sans mb-3">
              Just like our farm counter price board: Live Rainbow Trout is <strong>₹540/kg</strong> weighed whole live at harvest, and our hygienic cleaning, descaling &amp; steak-cutting service is <strong>+₹40/kg (= ₹580/kg total)</strong>. Removing inedible gills, scales &amp; viscera naturally results in a <strong>15%–20% cleaning weight reduction</strong>, so every 1 Kg live harvest delivers approximately <strong>800g–850g of 100% pan-ready steaks</strong> (zero kitchen prep or mess). A standard 2 Kg live harvest provides 4–5 fish yielding ~1.6–1.7 Kg pan-ready steaks.
            </p>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs">
              <span className="font-bold text-emerald-400 block mb-0.5">Cleaned &amp; Gutted (₹540/kg Live Trout + ₹40/kg Cleaning = ₹580/kg):</span>
              <span className="text-slate-400">Weighed live before cleaning (~800g–850g net pan-ready steaks per kg after 15%–20% viscera removal). Straight onto the tawa upon delivery.</span>
            </div>
          </div>
        </div>
      </section>

      {/* ── 2026 Srinagar Rainbow Trout Price Comparison Matrix (Price Hook & Transparency) ── */}
      <section style={{ padding: "5rem 1.5rem", background: C.bgHigh, borderTop: "1px solid rgba(114,221,253,0.1)", borderBottom: "1px solid rgba(114,221,253,0.1)" }} aria-label="Srinagar Rainbow Trout Price Comparison Table">
        <div className="max-w-6xl mx-auto">
          <div className="text-center max-w-3xl mx-auto mb-10">
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "11px", letterSpacing: "0.25em", textTransform: "uppercase", color: C.primary, fontWeight: 700 }}>
              Transparent Price Benchmark (2026 Guide)
            </span>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2rem, 4.5vw, 3.25rem)", fontWeight: 800, letterSpacing: "-0.03em", color: C.onSurface, marginTop: "0.5rem" }}>
              Farm Direct vs. Srinagar Markets &amp; Directories
            </h2>
            <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, fontSize: "0.95rem", lineHeight: 1.7 }}>
              Directories and marketplaces in Srinagar list trout between ₹650 and ₹1,000 per kg with extra packaging and transit charges. At Urban Trout, you get live-harvested fish packed in food-grade biodegradable polythene (0% ice) delivered fresh to your shared GPS location at direct producer rates.
            </p>
          </div>

          {/* Responsive Comparison Table */}
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70 shadow-2xl backdrop-blur-md">
            <table className="w-full text-left text-xs md:text-sm border-collapse min-w-[700px]">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/80">
                  <th className="p-4 md:p-5 font-semibold text-slate-300">Feature / Channel</th>
                  <th className="p-4 md:p-5 font-bold text-cyan-300 bg-cyan-950/40 border-x border-cyan-500/20">
                    <span className="block text-xs uppercase tracking-wider text-cyan-400">Urban Trout</span>
                    <span className="text-base md:text-lg">Farm Direct Live</span>
                  </th>
                  <th className="p-4 md:p-5 font-semibold text-slate-400">Srinagar Wet Fish Markets</th>
                  <th className="p-4 md:p-5 font-semibold text-slate-400">IndiaMART / B2B Directories</th>
                  <th className="p-4 md:p-5 font-semibold text-slate-400">Srinagar Specialty Restaurants</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 font-sans text-slate-300">
                <tr className="hover:bg-slate-900/30 transition-colors">
                  <td className="p-4 md:p-5 font-medium text-white">Cleaned &amp; Gutted Rate / Kg</td>
                  <td className="p-4 md:p-5 font-bold text-emerald-400 bg-cyan-950/30 border-x border-cyan-500/20 text-base">₹580 / Kg <span className="text-[11px] font-normal text-slate-400">(~800–850g net steaks/kg)</span></td>
                  <td className="p-4 md:p-5 text-slate-400">₹720 – ₹780 / Kg</td>
                  <td className="p-4 md:p-5 text-slate-400">₹650 – ₹850 / Kg (Bulk frozen)</td>
                  <td className="p-4 md:p-5 text-slate-400">₹1,200 – ₹1,600 / Kg</td>
                </tr>
                <tr className="hover:bg-slate-900/30 transition-colors">
                  <td className="p-4 md:p-5 font-medium text-white">Harvesting &amp; Freshness</td>
                  <td className="p-4 md:p-5 text-cyan-200 bg-cyan-950/30 border-x border-cyan-500/20">
                    <strong className="text-emerald-400">Live harvest to order</strong>. Swimming in circular RAS tanks until confirmed.
                  </td>
                  <td className="p-4 md:p-5 text-slate-400">Caught days prior; stored on melting municipal ice.</td>
                  <td className="p-4 md:p-5 text-slate-400">Bulk frozen blocks; transit haul delays.</td>
                  <td className="p-4 md:p-5 text-slate-400">Prepared from refrigerated or frozen inventory.</td>
                </tr>
                <tr className="hover:bg-slate-900/30 transition-colors">
                  <td className="p-4 md:p-5 font-medium text-white">Express Delivery (Up to 16km Zone)</td>
                  <td className="p-4 md:p-5 text-cyan-200 bg-cyan-950/30 border-x border-cyan-500/20 font-semibold text-emerald-400">
                    FREE within 4 km (2+ kg) · Free Tiers up to 16 km (0% ice)
                  </td>
                  <td className="p-4 md:p-5 text-slate-400">Self-pickup required or ₹100+ local courier.</td>
                  <td className="p-4 md:p-5 text-slate-400">₹200–₹400 extra thermocol box &amp; shipping; frozen delays.</td>
                  <td className="p-4 md:p-5 text-slate-400">Dine-in only (no raw fish supply).</td>
                </tr>
                <tr className="hover:bg-slate-900/30 transition-colors">
                  <td className="p-4 md:p-5 font-medium text-white">Minimum Order for Express Delivery</td>
                  <td className="p-4 md:p-5 text-white bg-cyan-950/30 border-x border-cyan-500/20 font-medium">Tiered (2 kg / 3 kg / 5 kg)</td>
                  <td className="p-4 md:p-5 text-slate-400">1 Kg</td>
                  <td className="p-4 md:p-5 text-slate-400">5 – 10 Kg minimum commercial lot</td>
                  <td className="p-4 md:p-5 text-slate-400">Single plate portion</td>
                </tr>
                <tr className="hover:bg-slate-900/30 transition-colors">
                  <td className="p-4 md:p-5 font-medium text-white">Bone &amp; Edibility Profile</td>
                  <td className="p-4 md:p-5 text-cyan-200 bg-cyan-950/30 border-x border-cyan-500/20">
                    <strong className="text-white">Single central spine</strong> with soft lateral pin bones that pull out cleanly. <em>No hazardous Y-bones.</em>
                  </td>
                  <td className="p-4 md:p-5 text-slate-400">Variable species quality; risk of broken bones.</td>
                  <td className="p-4 md:p-5 text-slate-400">Standard commercial harvest.</td>
                  <td className="p-4 md:p-5 text-slate-400">Deboned fillet at 2x premium.</td>
                </tr>
                <tr className="hover:bg-slate-900/30 transition-colors">
                  <td className="p-4 md:p-5 font-medium text-white">Water Purity &amp; Chemicals</td>
                  <td className="p-4 md:p-5 text-cyan-200 bg-cyan-950/30 border-x border-cyan-500/20">
                    <strong className="text-emerald-400">100% Deep Groundwater</strong>. Zero antibiotics, zero mud taste.
                  </td>
                  <td className="p-4 md:p-5 text-slate-400">Often open canal or river water with silt.</td>
                  <td className="p-4 md:p-5 text-slate-400">Unverified aquaculture practices.</td>
                  <td className="p-4 md:p-5 text-slate-400">Depends on vendor source.</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-400">
            <span className="max-w-2xl leading-relaxed">
              Rates verified across Srinagar retail channels (March 2026). Urban Trout rates include express cold-chain delivery packed in 100% food-grade biodegradable polythene (0% ice) across Srinagar delivery zones (up to 16km). Sourced via direct market surveys (Batamaloo &amp; Maharaj Gunj stalls), verified B2B listings, and restaurant menus.
            </span>
            <Link href="/trout-price-srinagar" className="inline-flex items-center gap-1.5 text-cyan-400 font-bold hover:underline whitespace-nowrap">
              <span>Read Full Srinagar Trout Price Guide</span>
              <span>→</span>
            </Link>
          </div>

          {/* Mid-Page High-Intent Conversion Bar */}
          <div className="mt-6 p-5 rounded-2xl bg-gradient-to-r from-cyan-950/60 via-slate-900/80 to-emerald-950/50 border border-cyan-500/25 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="text-center sm:text-left">
              <strong className="text-sm sm:text-base text-white font-['Space_Grotesk'] block">
                Ready to taste farm-direct Rainbow Trout today?
              </strong>
              <span className="text-xs text-slate-300">
                ₹{mainTroutPrice}/kg Cleaned &amp; Gutted · Pan-Ready Steaks · {weatherPolicy.deliveriesPaused ? "Malabagh Walk-In Pickup Open" : "Free Delivery ≤4 km"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/shop/gutted-trout"
                className="px-5 py-2.5 rounded-xl bg-[#3aadcc] hover:bg-[#72ddfd] text-[#002730] font-extrabold text-xs uppercase tracking-wider transition-all"
                style={{ textDecoration: "none" }}
              >
                Buy Cleaned Trout →
              </Link>
              <Link
                href="/bulk"
                className="px-4 py-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-700 text-cyan-300 font-bold text-xs uppercase tracking-wider transition-all"
                style={{ textDecoration: "none" }}
              >
                Dawat / Bulk Enquiry
              </Link>
            </div>
          </div>

          {/* Farm-Direct vs. Government Fisheries Sale Counters Callout */}
          <div className="mt-8 p-6 rounded-2xl bg-slate-950/80 border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-1.5 text-center md:text-left">
              <span className="text-[10px] uppercase font-mono font-bold tracking-widest text-amber-400">Srinagar Trout Buying Channels</span>
              <h3 className="text-sm font-bold text-white font-['Space_Grotesk']">Farm-Direct Express Delivery &amp; J&amp;K Fisheries Department Outlets</h3>
              <p className="text-xs text-slate-300 leading-relaxed font-sans max-w-3xl">
                The J&amp;K Department of Fisheries has pioneered cold-water trout aquaculture across Kashmir, operating reputable public breeding centers and counters at <strong>Gagribal (Boulevard)</strong>, <strong>Laribal Hatchery</strong>, and <strong>Kokernag</strong>. While official government counters operate during limited morning windows (typically 8:00 AM – 11:00 AM, subject to daily supply quotas and in-person walk-ins), Urban Trout provides an on-demand hyper-local service. We harvest live to order from our private groundwater-fed RAS facility in Malabagh, offer custom kitchen descaling &amp; cleaning, pack in food-grade biodegradable polythene (0% ice), and deliver fresh via our Express Dispatch Partner to your shared GPS location within 2 hours across our 16km Srinagar zone (or direct pickup at our Malabagh farm vending counter).
              </p>
            </div>
            <div className="flex-shrink-0">
              <Link href="/trout-price-srinagar" className="px-4 py-2 rounded-xl bg-cyan-950/80 border border-cyan-500/30 text-xs font-bold text-cyan-300 hover:bg-cyan-900 transition-colors inline-block whitespace-nowrap">
                Compare Srinagar Rates →
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ── Evidence-Backed Farm Conditions Strip ── */}
      <section style={{ padding: "4rem 1.5rem", borderTop: "1px solid rgba(114,221,253,0.1)", borderBottom: "1px solid rgba(114,221,253,0.1)", background: C.bgLow }} aria-label="Verified Farm Conditions">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-8">
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.2em", textTransform: "uppercase", color: C.primary, fontWeight: 700 }}>
              Live Water Quality &amp; Farming Standards
            </span>
            <h2 className="text-xl md:text-2xl font-extrabold text-white font-['Space_Grotesk'] tracking-tight mt-1">
              Verified Water Purity &amp; Express Harvest Timeline
            </h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            {farmConditions.map((item, i) => (
              <div key={i} className="flex flex-col gap-1.5 p-4 rounded-xl bg-slate-900/60 border border-slate-800">
                <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.15em", color: C.onSurfaceVariant }}>{item.label}</span>
                <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(1.6rem, 2.5vw, 2.1rem)", fontWeight: 800, color: C.primary, letterSpacing: "-0.02em" }}>{item.value}</span>
                <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: "#a5b4fc", lineHeight: 1.4 }}>{item.sub}</span>
              </div>
            ))}
          </div>

          {/* Live Harvest-to-Kitchen Timeline */}
          <div className="mt-12 pt-10 border-t border-slate-800">
            <div className="text-center mb-6">
              <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.2em", textTransform: "uppercase", color: "#34d399", fontWeight: 700 }}>
                From Malabagh RAS Tanks to Your Kitchen in Under 120 Minutes
              </span>
              <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.4rem", fontWeight: 700, color: C.onSurface, margin: "4px 0 0" }}>
                Our 4-Stage Fresh Harvest Timeline
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-cyan-300 bg-cyan-950/80 px-2 py-0.5 rounded border border-cyan-500/30">00:00 MIN</span>
                  <span className="text-base">🐟</span>
                </div>
                <h4 className="font-bold text-sm text-white">Live Netting</h4>
                <p className="text-xs text-slate-400 leading-relaxed">Fish is netted live from cold 10°C borewell water solely after order verification.</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-cyan-300 bg-cyan-950/80 px-2 py-0.5 rounded border border-cyan-500/30">00:15 MIN</span>
                  <span className="text-base">🔪</span>
                </div>
                <h4 className="font-bold text-sm text-white">Expert Descaling &amp; Gutting</h4>
                <p className="text-xs text-slate-400 leading-relaxed">Cleaned, gill-bled, descaled, and washed with cold groundwater. 100% pan-ready.</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-cyan-300 bg-cyan-950/80 px-2 py-0.5 rounded border border-cyan-500/30">00:25 MIN</span>
                  <span className="text-base">🌿</span>
                </div>
                <h4 className="font-bold text-sm text-white">Biodegradable Double Polythene (0% Ice)</h4>
                <p className="text-xs text-slate-400 leading-relaxed">Packed fresh in 100% food-grade biodegradable double polythene (two polythenes) with 0% ice and zero melting water.</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-500/30">&lt; 120 MIN</span>
                  <span className="text-base">🚀</span>
                </div>
                <h4 className="font-bold text-sm text-white">Pin-Point Location Handover</h4>
                <p className="text-xs text-slate-400 leading-relaxed">Dispatched via our Express Dispatch Partner strictly to your shared GPS pin across Srinagar (in-person receipt; if a delivery attempt fails, customer must collect manually from our Live Vending Center in Malabagh).</p>
              </div>
            </div>
          </div>

          {/* Verified Lab Water Test Report & Measurement Audit (March 2026) */}
          <div className="mt-10 p-6 rounded-2xl bg-slate-950/80 border border-cyan-500/20 max-w-4xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6 shadow-xl">
            <div className="space-y-1.5 text-center md:text-left">
              <div className="flex items-center justify-center md:justify-start gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-xs uppercase tracking-widest font-mono font-bold text-emerald-400">BIS IS 10500:2012 Tested • Aquifer Audit March 2026</span>
              </div>
              <h3 className="text-base font-bold text-white font-['Space_Grotesk']">Malabagh Deep Borewell Aquifer Quality Audit (Ref: UT-AQ-2026-03)</h3>
              <p className="text-xs text-slate-300 font-sans leading-relaxed">
                Tested by Srinagar Geo-Hydrology &amp; Analytical Laboratory: <strong>11.2°C Temperature</strong>, <strong>9.2 mg/L Dissolved Oxygen (~95%+ Saturation at Srinagar's 1,585m elevation)</strong>, <strong>pH 7.6</strong>, <strong>Total Dissolved Solids (TDS) 142 ppm</strong>, <strong>Ammonia &lt;0.01 mg/L</strong>, <strong>Total Coliform 0 MPN/100ml</strong>. Unlike surface canals or river waters exposed to agricultural runoff and cyanobacterial blooms that produce earthy <em>Geosmin</em> and <em>2-Methylisoborneol (2-MIB)</em>, our subterranean aquifer is 100% silt-free and sun-shielded, ensuring sweet, clean-tasting white flesh with <strong>zero mud taste</strong>. Farming standards compliant with the <a href="https://fisheries.jk.gov.in" target="_blank" rel="noopener noreferrer" className="text-cyan-400 font-semibold underline hover:text-cyan-300">Jammu &amp; Kashmir Department of Fisheries</a> guidelines.
              </p>
            </div>
            <div className="flex-shrink-0">
              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-950/70 border border-cyan-500/40 text-xs font-mono font-bold text-cyan-300 shadow-md shadow-cyan-950/50">
                <span>100% Silt-Free</span>
                <span className="text-emerald-400">✓</span>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Why Choose Urban Trout (Bento Grid) ── */}
      <section style={{ padding: "6rem 1.5rem", background: C.bg, position: "relative", overflow: "hidden" }} aria-label="Why Choose Urban Trout">
        <div className="max-w-7xl mx-auto">
          {/* Section header */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div>
              <Link href="/refund-policy" className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400 uppercase tracking-widest hover:underline mb-2">
                <span>🛡️ 100% Freshness Guaranteed</span>
                <span>→</span>
              </Link>
              <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2.25rem, 5vw, 3.5rem)", fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1, color: C.onSurface, margin: 0 }}>
                Why Srinagar Chooses<br />
                <span style={{ color: "#63cfee" }}>Urban Trout</span>
              </h2>
            </div>
            <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, maxWidth: "420px", lineHeight: 1.7, borderLeft: "2px solid rgba(114,221,253,0.3)", paddingLeft: "1.25rem", fontSize: "0.95rem" }}>
              Clean borewell water, zero preventive antibiotics, live netting, food-grade biodegradable packaging (0% ice), and express cold-chain delivery across Srinagar (up to 16km) in 2 hours.
            </p>
          </div>

          {/* Bento Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Large: Borewell */}
            <div
              className="md:col-span-3 group relative overflow-hidden rounded-2xl p-8 md:p-10 flex flex-col justify-end min-h-[280px] transition-all hover:border-[#72ddfd]/30"
              style={{ background: C.bgLow, border: "1px solid rgba(255,255,255,0.06)" }}
            >
              <Image
                src="/images/borewell-farm-bg.webp"
                alt="Clean borewell water trout farm Malabagh Srinagar"
                fill
                unoptimized
                sizes="(max-width: 768px) 100vw, 1200px"
                className="object-cover opacity-20 group-hover:scale-105 transition-transform duration-700 pointer-events-none"
              />
              <div className="relative z-10">
                <svg className="w-9 h-9 text-[#72ddfd] mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2 10c2-2 4-2 6 0s4 2 6 0 4-2 6 0m-18 5c2-2 4-2 6 0s4 2 6 0 4-2 6 0" />
                </svg>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.75rem", fontWeight: 700, margin: "0 0 0.5rem", color: C.onSurface }}>
                  Groundwater-Fed Recirculating Aquaculture System (RAS)
                </h3>
                <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, maxWidth: "720px", lineHeight: 1.75, margin: 0, fontSize: "0.95rem" }}>
                  Raised in clean, filtered subterranean groundwater at a steady 10°C–12°C using advanced Recirculating Aquaculture Systems (RAS) with multi-stage physical and biological filtration. Completely isolated from open canal runoff, lake pollutants, and river silt, resulting in pristine, sweet-tasting white flesh with zero mud taste.
                </p>
              </div>
            </div>

            {/* Zero Antibiotics & Feed Purity */}
            <div
              className="rounded-2xl p-8 md:p-10 flex flex-col justify-between transition-all hover:border-[#72ddfd]/30"
              style={{ background: C.bgHigh, border: "1px solid rgba(255,255,255,0.06)" }}
            >
              <div>
                <svg className="w-9 h-9 text-[#63cfee] mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.35rem", fontWeight: 700, color: C.onSurface, margin: "0 0 0.75rem" }}>Pure Feed &amp; Zero Antibiotics</h3>
                <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, fontSize: "0.9rem", lineHeight: 1.75, margin: 0 }}>
                  Fed exclusively on high-protein floating extruded pellet nutrition designed for cold-water Salmonids. High dissolved oxygen keeps fish naturally vigorous without chemical growth promoters, hormones, or preventive antibiotics.
                </p>
              </div>
            </div>

            {/* Year-Round Consistent Supply */}
            <div
              className="rounded-2xl p-8 md:p-10 flex flex-col justify-between transition-all hover:border-[#72ddfd]/30"
              style={{ background: C.bgHigh, border: "1px solid rgba(255,255,255,0.06)" }}
            >
              <div>
                <svg className="w-9 h-9 text-[#34d399] mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.35rem", fontWeight: 700, color: C.onSurface, margin: "0 0 0.75rem" }}>Year-Round Consistent Supply</h3>
                <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, fontSize: "0.9rem", lineHeight: 1.75, margin: 0 }}>
                  Unlike natural river streams that freeze in sub-zero winter or shut down for seasonal breeding bans, our advanced RAS setup and live Vending Center maintain optimal conditions for fresh trout supply throughout all four seasons, all 7 days of the week.
                </p>
              </div>
            </div>

            {/* Harvested to Order */}
            <div
              className="rounded-2xl p-8 md:p-10 flex flex-col justify-between transition-all hover:border-[#72ddfd]/30"
              style={{ background: C.bgHigh, border: "1px solid rgba(255,255,255,0.06)" }}
            >
              <div>
                <svg className="w-9 h-9 text-[#72ddfd] mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.35rem", fontWeight: 700, color: C.onSurface, margin: "0 0 0.75rem" }}>Harvested Live to Order</h3>
                <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, fontSize: "0.9rem", lineHeight: 1.75, margin: 0 }}>
                  Never pre-harvested or kept in stagnant cold storage. Fish swim in clean, continuous cold-water currents until your order is confirmed, then hand-harvested live, cleaned, and packed in clean food-grade packaging for delivery within 2 hours.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Semantic Trout Knowledge & Culinary Guide (Topical Depth Boost) ── */}
      <section style={{ padding: "6rem 1.5rem", background: C.bgLow, borderTop: "1px solid rgba(114,221,253,0.08)" }} aria-label="Srinagar Rainbow Trout Guide">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-3xl mx-auto mb-14">
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "11px", letterSpacing: "0.25em", textTransform: "uppercase", color: C.primary, fontWeight: 700 }}>
              Species, Cooking &amp; Freshness Guide
            </span>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2rem, 4.5vw, 3.25rem)", fontWeight: 800, letterSpacing: "-0.03em", color: C.onSurface, marginTop: "0.5rem" }}>
              Everything About Rainbow Trout in Srinagar
            </h2>
            <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfaceVariant, fontSize: "0.95rem", lineHeight: 1.75 }}>
              Known scientifically as <em className="text-cyan-300 font-serif">Oncorhynchus mykiss</em>, and locally in Kashmir as <strong className="text-white">ٹراؤٹ مچھلی / Trout Machli (ट्राउट मछली)</strong>, this cold-water salmonid is famous for its clean flavor, tender texture, and rich Omega-3 profile.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* Card 1: Freshness Verification */}
            <div className="p-7 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4 flex flex-col justify-between">
              <div>
                <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 text-xl font-bold mb-3">
                  🔍
                </div>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.3rem", fontWeight: 700, color: C.onSurface, marginBottom: "0.75rem" }}>
                  How to Spot 100% Fresh Trout
                </h3>
                <ul className="text-xs text-slate-300 space-y-2.5 leading-relaxed font-sans">
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-400 font-bold">✓</span>
                    <span><strong>Convex, crystal-clear eyes:</strong> Fresh trout has bulging, shiny eyes. Sunken, clouded, or milky eyes indicate days-old fish.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-400 font-bold">✓</span>
                    <span><strong>Vibrant crimson red gills:</strong> Gills must be moist and deep scarlet. Avoid fish with dull brown or mucus-covered gills.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-400 font-bold">✓</span>
                    <span><strong>Elastic, firm flesh:</strong> Gently press the skin—the muscle must spring back immediately without leaving a permanent dent.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-400 font-bold">✓</span>
                    <span><strong>Clean freshwater scent:</strong> Smells like clean Himalayan river currents, with zero sour or ammonia odor.</span>
                  </li>
                </ul>
              </div>
              <Link href="/fresh-trout-guide" className="inline-flex items-center gap-1.5 text-xs text-cyan-400 font-bold hover:underline pt-2">
                <span>View Full Trout Freshness &amp; Identification Guide</span>
                <span>→</span>
              </Link>
            </div>

            {/* Card 2: Single Backbone & Child-Safe Nutrition */}
            <div className="p-7 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4 flex flex-col justify-between">
              <div>
                <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 text-xl font-bold mb-3">
                  🦴
                </div>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.3rem", fontWeight: 700, color: C.onSurface, marginBottom: "0.75rem" }}>
                  Single Central Backbone (Easy to Debone) &amp; Family Dining
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed font-sans mb-3">
                  Unlike local river carp, Rohu, or Katla which are packed with sharp, hazardous intramuscular &ldquo;Y-bones&rdquo;, Rainbow Trout features an uncomplicated, single central backbone.
                </p>
                <ul className="text-xs text-slate-300 space-y-2.5 leading-relaxed font-sans">
                  <li className="flex items-start gap-2">
                    <span className="text-cyan-400 font-bold">•</span>
                    <span><strong>Effortless deboning:</strong> Once steamed, pan-fried, or baked, the central spine lifts out completely in one single motion with attached lateral pin bones.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-cyan-400 font-bold">•</span>
                    <span><strong>Child-friendly dining:</strong> No needle-sharp Y-bones embedded deep in muscle tissue. For toddlers, parents should still inspect flaky fillets before serving.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-cyan-400 font-bold">•</span>
                    <span><strong>High Omega-3 &amp; Lean Protein:</strong> Delivers 20.5g bioavailable protein and ~1,000mg essential EPA/DHA Omega-3s per 100g serving (Source: ICAR-DCFR Coldwater Fisheries &amp; USDA FoodData Central).</span>
                  </li>
                </ul>
              </div>
              <span className="text-[11px] text-emerald-400 font-mono">Favored by health-conscious Srinagar families for effortless deboning and gentle texture</span>
            </div>

            {/* Card 3: Species Science & Cold-Water Aquaculture */}
            <div className="p-7 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4 flex flex-col justify-between">
              <div>
                <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 text-xl font-bold mb-3">
                  🧬
                </div>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.3rem", fontWeight: 700, color: C.onSurface, marginBottom: "0.75rem" }}>
                  Rainbow vs. Brown Trout in Kashmir Aquaculture
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed font-sans mb-3">
                  Rainbow Trout (<em className="text-cyan-300 font-serif">Oncorhynchus mykiss</em>) is often colloquially celebrated as the cold-water &ldquo;salmon of Kashmir&rdquo; due to its shared <em className="text-slate-300">Salmonidae</em> family lineage, delicate pinkish lateral stripe, and firm, flaky flesh:
                </p>
                <ul className="text-xs text-slate-300 space-y-2.5 leading-relaxed font-sans">
                  <li className="flex items-start gap-2">
                    <span className="text-amber-400 font-bold">★</span>
                    <span><strong>Rainbow Trout:</strong> Distinguished by its vibrant iridescent pink lateral stripe, tender white-to-light-pink meat, mild sweetness, and rapid even cooking.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-amber-400 font-bold">★</span>
                    <span><strong>Brown Trout (Salmo trutta):</strong> Darker with red halos, denser gamey flesh, primarily stocked in high-altitude hill torrents for licensed sport angling rather than commercial culinary supply.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-amber-400 font-bold">★</span>
                    <span><strong>Optimal Aquaculture Profile:</strong> Rainbow trout thrives in controlled closed-containment RAS tanks with high dissolved oxygen (&gt;9 mg/L), producing clean, sweet-tasting meat year-round.</span>
                  </li>
                </ul>
              </div>
              <span className="text-[11px] text-cyan-300 font-mono">100% Pure Bred Oncorhynchus mykiss stock</span>
            </div>

            {/* Card 4: Authentic Kashmiri Culinary Traditions & Marinade */}
            <div className="p-7 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4 flex flex-col justify-between">
              <div>
                <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 text-xl font-bold mb-3">
                  🍳
                </div>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.3rem", fontWeight: 700, color: C.onSurface, marginBottom: "0.75rem" }}>
                  Authentic Kashmiri Marinade &amp; Recipes
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed font-sans mb-3">
                  Kashmiri culinary heritage pairs trout with warm digestive aromatics and cold-pressed mustard oil (<em className="text-amber-300">Kaeshur Tiel</em>), whose high smoking point (~250°C) flashes the delicate scales into a micro-crisp crust while pungent ginger (<em className="text-amber-300">shonth</em>) and fennel neutralise any residual fishy amines:
                </p>
                <ul className="text-xs text-slate-300 space-y-2.5 leading-relaxed font-sans">
                  <li className="flex items-start gap-2">
                    <span className="text-amber-400 font-bold">1.</span>
                    <span><strong>The Signature Marinade:</strong> Rub gutted trout with pure mustard oil (<em className="text-white">Kaeshur Tiel</em>), dried ginger powder (<em className="text-white">shonth</em>), ground fennel (<em className="text-white">badiyan / saunf</em>), Kashmiri deghi chili, and rock salt. Rest 15 mins.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-amber-400 font-bold">2.</span>
                    <span><strong>Versatile Kitchen Cuts:</strong> Cook whole for festive dining, cross-cut into 1-inch thick steaks (<em>darne</em>) for golden pan-searing, or gently butterfly along the spine for oven baking.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-amber-400 font-bold">3.</span>
                    <span><strong>Mujh Gaad &amp; Gaad Soup:</strong> Slow-simmer with sliced winter radishes and aromatic <em className="text-white">ver</em> masala, or simmer heads and bones with garlic into a collagen-rich Kashmiri fish broth (<em>Gaad Soup</em>).</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-amber-400 font-bold">4.</span>
                    <span><strong>Target Doneness &amp; Core Temperature:</strong> Cook to an internal temperature of <strong>60°C–63°C (140°F–145°F)</strong> (US FDA / culinary benchmark). The flesh turns tender opaque and flakes effortlessly with a fork while retaining juicy moisture. Cold-water trout cooks ~40% faster than dense marine fish.</span>
                  </li>
                </ul>
              </div>
              <Link href="/recipes" className="inline-flex items-center gap-1.5 text-xs text-cyan-400 font-bold hover:underline pt-2">
                <span>Explore All 50 Trout Recipes &amp; Step-by-Step Cooking Guides</span>
                <span>→</span>
              </Link>
            </div>
          </div>

          {/* ── NEW: Srinagar Festival Calendar, Portion Guide & Butchery Forms ── */}
          <div className="mt-14 pt-12 border-t border-slate-800">
            <div className="text-center max-w-3xl mx-auto mb-10">
              <span className="text-[11px] uppercase font-mono font-bold tracking-widest text-emerald-400">
                Srinagar Dining, Portions &amp; Festive Traditions
              </span>
              <h3 className="text-2xl md:text-3xl font-extrabold text-white font-['Space_Grotesk'] mt-1">
                Portion Planning, Size Grades &amp; Cultural Feasts
              </h3>
              <p className="text-xs md:text-sm text-slate-300 font-sans mt-2">
                Whether planning for Maha Shivratri (Herath), holy Ramadan dinners, or weekend family dawats, here is how to calculate weights and choose ideal cuts.
              </p>
            </div>

            {/* Cultural Festival Demand Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
              <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-mono font-bold text-amber-400 bg-amber-950/70 border border-amber-500/30 px-2.5 py-0.5 rounded-full">
                      Festive Heritage
                    </span>
                    <span className="text-lg">🪔</span>
                  </div>
                  <h4 className="font-bold text-base text-white font-['Space_Grotesk'] mb-1.5">Herath (Maha Shivratri)</h4>
                  <p className="text-xs text-slate-300 leading-relaxed font-sans">
                    For Kashmiri Pandit households, freshly harvested whole trout (*Watur Gaad*) is an integral offering and celebratory feast. We provide whole round and unblemished cleaned fish with advance pre-booking to guarantee morning delivery across Srinagar.
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-800/80 text-[11px] text-amber-300 font-mono">
                  Recommended: Whole Trout (300g–400g size)
                </div>
              </div>

              <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-950/70 border border-emerald-500/30 px-2.5 py-0.5 rounded-full">
                      Holy Month
                    </span>
                    <span className="text-lg">🌙</span>
                  </div>
                  <h4 className="font-bold text-base text-white font-['Space_Grotesk'] mb-1.5">Ramadan &amp; Eid Gatherings</h4>
                  <p className="text-xs text-slate-300 leading-relaxed font-sans">
                    Trout provides lean, easily digestible protein for Iftar and Sehri without heaviness. Delivered fresh within 2 hours, descaled and ready for a gentle steam, mild tawa fry, or nourishing garlic fish soup.
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-800/80 text-[11px] text-emerald-300 font-mono">
                  Recommended: Cleaned &amp; Gutted (2 kg – 4 kg packs)
                </div>
              </div>

              <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-mono font-bold text-cyan-400 bg-cyan-950/70 border border-cyan-500/30 px-2.5 py-0.5 rounded-full">
                      Family Feast
                    </span>
                    <span className="text-lg">🍲</span>
                  </div>
                  <h4 className="font-bold text-base text-white font-['Space_Grotesk'] mb-1.5">Winter Mujh Gaad &amp; Dawats</h4>
                  <p className="text-xs text-slate-300 leading-relaxed font-sans">
                    Slow-cooked with crisp winter radishes (*mujh*) and Kashmiri ver masala, or pan-seared steaks (*darne*). Pure borewell rearing ensures zero earthy mud flavor penetrates your delicate aromatic gravies.
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-800/80 text-[11px] text-cyan-300 font-mono">
                  Recommended: 350g–500g fish with intact heads for soup
                </div>
              </div>
            </div>

            {/* Sizing & Portion Matrix Table */}
            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 overflow-hidden shadow-xl">
              <div className="p-4 bg-slate-900/80 border-b border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                <span className="text-xs font-mono font-bold text-cyan-400 uppercase tracking-wider">
                  How Much Trout Should You Order? Portion &amp; Sizing Guide
                </span>
                <span className="text-[11px] text-slate-400">
                  Calculated for Srinagar home dining (Cleaned vs. Whole)
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[600px]">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 bg-slate-900/40">
                      <th className="p-3.5 font-semibold">Fish Size / Category</th>
                      <th className="p-3.5 font-semibold">Order Weight</th>
                      <th className="p-3.5 font-semibold">Fish Count</th>
                      <th className="p-3.5 font-semibold">Servings (Adults)</th>
                      <th className="p-3.5 font-semibold">Best Culinary Use</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-sans text-slate-300">
                    <tr className="hover:bg-slate-900/30">
                      <td className="p-3.5 font-bold text-white">Single Pan-Fry Portion</td>
                      <td className="p-3.5 text-cyan-300 font-mono">250g – 320g / fish</td>
                      <td className="p-3.5">1 fish per diner</td>
                      <td className="p-3.5">1 Person</td>
                      <td className="p-3.5 text-slate-400">Standard 10-inch tawa fry in mustard oil; cooks through in 6–8 mins.</td>
                    </tr>
                    <tr className="hover:bg-slate-900/30">
                      <td className="p-3.5 font-bold text-white">Family Roast &amp; Butterfly</td>
                      <td className="p-3.5 text-cyan-300 font-mono">350g – 500g / fish</td>
                      <td className="p-3.5">2 fish (in 1 kg)</td>
                      <td className="p-3.5">2 – 3 Persons</td>
                      <td className="p-3.5 text-slate-400">Oven-baking, lemon-butter garlic grill, or cutting into 1-inch thick steaks (*darne*).</td>
                    </tr>
                    <tr className="hover:bg-slate-900/30">
                      <td className="p-3.5 font-bold text-white">Standard Household Order</td>
                      <td className="p-3.5 text-cyan-300 font-mono">2 Kg (Zone 1 Min)</td>
                      <td className="p-3.5">4 to 6 fresh trout</td>
                      <td className="p-3.5 font-bold text-emerald-400">4 – 6 Adults</td>
                      <td className="p-3.5 text-slate-400">Full weekend family meal. Yields ~1.65 kg pan-ready meat (when cleaned &amp; gutted).</td>
                    </tr>
                    <tr className="hover:bg-slate-900/30">
                      <td className="p-3.5 font-bold text-white">Dawat &amp; Festive Gathering</td>
                      <td className="p-3.5 text-cyan-300 font-mono">4 Kg – 6 Kg (Zone 2/3)</td>
                      <td className="p-3.5">10 to 15 fresh trout</td>
                      <td className="p-3.5 font-bold text-emerald-400">8 – 14 Adults</td>
                      <td className="p-3.5 text-slate-400">Family celebrations, Herath gatherings, or Mujh Gaad pots. Fast express delivery.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Verified Local Reviews (Dynamic Floating Google Reviews Marquee) ── */}
      <section id="reviews" style={{ padding: "5rem 0", background: C.bg }} aria-label="Customer Reviews and Testimonials">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto mb-8">
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.25em", textTransform: "uppercase", color: C.primary, fontWeight: 700 }}>
              Real Customer Feedback
            </span>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2rem, 4vw, 3rem)", fontWeight: 800, letterSpacing: "-0.03em", color: C.onSurface, marginTop: "0.5rem" }}>
              Trusted by Srinagar Homes &amp; Food Lovers
            </h2>
            <div className="mt-3.5 flex items-center justify-center">
              <a
                href={reviewsData.mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-amber-400/10 border border-amber-400/30 text-amber-300 text-xs font-bold font-mono hover:bg-amber-400/20 transition-all hover:scale-105"
              >
                <span>★ {Number(reviewsData.rating).toFixed(1)} on Google Maps</span>
                <span className="w-1 h-1 rounded-full bg-amber-400/60" />
                <span>{reviewsData.reviewCount} Verified Reviews</span>
                <span>↗</span>
              </a>
            </div>
          </div>
        </div>

        <div className="max-w-[1480px] mx-auto">
          <GoogleReviewsMarquee reviewsData={reviewsData} />
        </div>
      </section>

      {/* ── Local Srinagar FAQs (Rank Booster) ── */}
      <section style={{ padding: "6rem 1.5rem", background: C.bgLow, borderTop: "1px solid rgba(114,221,253,0.07)" }} aria-label="Frequently Asked Questions">
        <div style={{ maxWidth: "880px", margin: "0 auto" }}>
          <div style={{ textAlign: "center", marginBottom: "3.5rem" }}>
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.25em", textTransform: "uppercase", color: C.primary, display: "block", marginBottom: "0.75rem" }}>
              Got Questions? We Have Answers
            </span>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2rem, 4vw, 3rem)", fontWeight: 800, letterSpacing: "-0.03em", color: C.onSurface, margin: 0 }}>
              Trout Fish Delivery in Srinagar FAQs
            </h2>
          </div>

          <HomeFaqAccordion faqs={faqs} />

          <div className="mt-8 text-center">
            <Link
              href="/shop/gutted-trout"
              className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#3aadcc] hover:bg-[#72ddfd] text-[#002730] font-extrabold text-xs uppercase tracking-wider transition-all shadow-lg"
              style={{ textDecoration: "none" }}
            >
              Order Fresh Cleaned Trout — ₹{mainTroutPrice}/kg →
            </Link>
          </div>
        </div>
      </section>

      {/* ── Trust Bar ── */}
      <section style={{ padding: "4rem 1.5rem", borderTop: "1px solid rgba(114,221,253,0.07)", background: C.bg }} aria-label="Our Commitments">
        <div className="max-w-7xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-6">
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "10px" }}>
            <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 shadow-lg shadow-cyan-500/10" aria-hidden="true">
              <svg className="w-6 h-6 text-[#72ddfd]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z" />
              </svg>
            </div>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.95rem", color: C.onSurface }}>Malabagh Farm Catch</span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: C.onSurfaceVariant }}>Operated by Skindar Mohd Sideeq</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "10px" }}>
            <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 shadow-lg shadow-cyan-500/10" aria-hidden="true">
              <svg className="w-6 h-6 text-[#72ddfd]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
              </svg>
            </div>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.95rem", color: C.onSurface }}>Zero Preventive Antibiotics</span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: C.onSurfaceVariant }}>100% natural cold-water flow</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "10px" }}>
            <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 shadow-lg shadow-cyan-500/10" aria-hidden="true">
              <svg className="w-6 h-6 text-[#72ddfd]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="1" y="3" width="15" height="13" rx="2" />
                <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
                <circle cx="5.5" cy="18.5" r="2.5" />
                <circle cx="18.5" cy="18.5" r="2.5" />
              </svg>
            </div>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.95rem", color: C.onSurface }}>Fresh Express Delivery</span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: C.onSurfaceVariant }}>Delivered to your GPS pin across Srinagar (up to 16km)</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "10px" }}>
            <div className="w-12 h-12 rounded-xl bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center text-cyan-300 shadow-lg shadow-cyan-500/10" aria-hidden="true">
              <svg className="w-6 h-6 text-[#72ddfd]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h18v4l-2 3v9a2 2 0 01-2 2H7a2 2 0 01-2-2v-9L3 7V3z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 7h18" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 21v-8a2 2 0 012-2h2a2 2 0 012 2v8" />
              </svg>
            </div>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.95rem", color: C.onSurface }}>Live Vending Center</span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: C.onSurfaceVariant }}>Co-Located at Malabagh Farm</span>
          </div>
        </div>

        {/* E-E-A-T Compliance, FSSAI Registration & Freshness Guarantee */}
        <div className="max-w-7xl mx-auto mt-12 pt-8 border-t border-slate-800/80 flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-950/60 border border-emerald-500/40 flex items-center justify-center text-emerald-400 text-lg">
              🛡️
            </div>
            <div>
              <span className="block text-xs font-bold text-white font-['Space_Grotesk'] uppercase tracking-wider">
                FSSAI Reg. No: <span className="text-emerald-400">21026414000392</span> • J&amp;K Fisheries Compliant
              </span>
              <span className="text-[11px] text-slate-400 font-sans">
                Dept. of Health &amp; Medical Education, J&amp;K • Clean food-grade double packaging & live harvest.
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs font-sans">
            <a
              href={reviewsData.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-cyan-400 hover:text-cyan-300 font-bold transition-colors"
            >
              <span>📍 Google Maps ({Number(reviewsData.rating).toFixed(1)} ★ {reviewsData.reviewCount} Reviews)</span>
              <span>↗</span>
            </a>
            <div className="text-slate-400 max-w-sm text-left hidden sm:block">
              <strong className="text-emerald-400">100% Freshness Guarantee:</strong> Harvested live to order with instant free replacement or refund.
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
