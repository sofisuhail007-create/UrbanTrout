import type { Metadata } from "next";
import Link from "next/link";
import BreadcrumbJsonLd from "@/components/BreadcrumbJsonLd";

export const metadata: Metadata = {
  title: "Trout Price Per Kg in Srinagar (2026 Rates)",
  description:
    "Official 2026 Srinagar Rainbow Trout rate: ₹580/kg (₹540 live trout + ₹40 cleaning), 0% ice biodegradable pack, and 2-hour farm-direct delivery.",
  keywords: [
    "Rainbow Trout Price Srinagar",
    "Trout Price in Srinagar",
    "Rainbow Trout Price Srinagar 2026",
    "Buy Trout Online Srinagar",
    "Trout Fish Price Per Kg Srinagar",
    "Fresh Trout Delivery Srinagar",
    "Cleaned Gutted Trout Srinagar",
  ],
  alternates: {
    canonical: "https://urbantrout.in/trout-price-srinagar",
  },
  openGraph: {
    title: "Rainbow Trout Price Per Kg in Srinagar (2026 Rates) | Urban Trout",
    description:
      "Farm-direct live harvest rate for Cleaned & Gutted Rainbow Trout in Srinagar: ₹580/kg (₹540 live fish + ₹40 cleaning), packed in food-grade biodegradable polythene (0% ice) with express delivery across our 16km zone within 2 hours.",
    url: "https://urbantrout.in/trout-price-srinagar",
    siteName: "Urban Trout",
    images: [
      {
        url: "https://urbantrout.in/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Rainbow Trout Price in Srinagar - Urban Trout 2026 Live Rates",
      },
    ],
    locale: "en_IN",
    type: "article",
  },
};

const C = {
  bg: "#031018",
  bgLow: "#06151e",
  bgHigh: "#10212c",
  primary: "#72ddfd",
  primaryCont: "#3aadcc",
  onSurface: "#dfedf9",
  onSurfVar: "#9fadb8",
};

const priceFaqs = [
  {
    q: "What is the current rate of Rainbow Trout per kg in Srinagar for 2026?",
    a: "At Urban Trout farm in Malabagh, Srinagar, our Premium Cleaned & Gutted Rainbow Trout is ₹580 per live kg (₹540/kg live whole fish + ₹40/kg cleaning). Packed fresh in 100% food-grade biodegradable polythene (0% ice) with fast express delivery to your shared GPS location across our 16km farm perimeter (2 kg minimum express order; free delivery from 2 kg in Zone 1, 3 kg in Zone 2, 4 kg in Zone 3, 5 kg in Zone 4A, and 6 kg in Zone 4B) within 90–120 minutes of harvest.",
  },
  {
    q: "Why are market fish and IndiaMART rates higher than Urban Trout?",
    a: "Market fish sellers and IndiaMART brokers operate through multiple layers of middlemen, transit freight, and packaging surcharges, charging between ₹650 and ₹1,000 per kg. Because Urban Trout harvests directly from our Malabagh cold-water RAS tanks and fulfills through our dedicated Srinagar vending center, there are zero middleman commissions or freight overheads.",
  },
  {
    q: "What is the minimum order quantity for express delivery?",
    a: "Express delivery across Srinagar requires a 2 kg minimum order across all zones (1 kg walk-in pickup is available at our Malabagh counter). Free express delivery starts at 2 kg in Zone 1 (0–4 km), 3 kg in Zone 2 (4–6 km), 4 kg in Zone 3 (6–11.5 km), 5 kg in Zone 4A (11.5–13.5 km), and 6 kg in Zone 4B (13.5–16 km, with flat ₹69 on 5 kg). Standard location-based express delivery fees apply for 2+ kg orders below the free threshold.",
  },
  {
    q: "Is there any extra charge for descaling, gutting, or express delivery?",
    a: "All charges are upfront like our farm price board: Whole live trout is ₹540/kg and hygienic descaling, gutting & chef-cutting is +₹40/kg (= ₹580/kg total on live harvest weight). Removing inedible gills, scales & viscera naturally yields ~800g–850g of pan-ready steaks per kg harvested (15%–20% natural visceral loss). Pin-point express delivery within our 16km Srinagar zones is free on eligible MOQs (2–5 kg by zone) with food-grade biodegradable polythene (0% ice).",
  },
  {
    q: "Why choose hyper-local Srinagar farm trout over fish transported from outer districts?",
    a: "Trout sourced from distant outer districts travels 4 to 8 hours over highway traffic on melting ice, causing flesh to soften and lose its natural resilience. Urban Trout is farmed right here in Malabagh, Srinagar. Your fish swims in cold deep borewell groundwater until your order is confirmed, packed fresh in food-grade biodegradable polythene (0% ice) and delivered to your shared GPS location pin in 90–120 minutes with peak freshness intact.",
  },
];

const articleJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Article",
      "headline": "Rainbow Trout Price Per Kg in Srinagar: 2026 Market Rates & Direct Producer Comparison",
      "description": "Comprehensive 2026 price guide comparing direct producer rates, market rates, and restaurant pricing for Rainbow Trout in Srinagar, Kashmir.",
      "image": "https://urbantrout.in/og-image.jpg",
      "author": {
        "@type": "Person",
        "name": "Skindar Mohd Sideeq",
        "jobTitle": "Head Aquaculturist & Founder",
      },
      "publisher": {
        "@type": "Organization",
        "name": "Urban Trout",
        "logo": "https://urbantrout.in/sitelogo.png",
      },
      "datePublished": "2026-01-15T08:00:00+05:30",
      "dateModified": "2026-03-23T22:00:00+05:30",
      "mainEntityOfPage": "https://urbantrout.in/trout-price-srinagar",
    },
    {
      "@type": "FAQPage",
      "mainEntity": priceFaqs.map((faq) => ({
        "@type": "Question",
        "name": faq.q,
        "acceptedAnswer": {
          "@type": "Answer",
          "text": faq.a,
        },
      })),
    },
  ],
};

export default function TroutPriceSrinagarPage() {
  return (
    <div style={{ background: C.bg, minHeight: "100vh" }} className="pt-28 pb-20">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
      />
      <BreadcrumbJsonLd
        items={[
          { name: "Home", item: "https://urbantrout.in" },
          { name: "Trout Price in Srinagar", item: "https://urbantrout.in/trout-price-srinagar" },
        ]}
      />

      <div className="max-w-4xl mx-auto px-6">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 text-xs text-slate-400 mb-6 font-mono" aria-label="Breadcrumb">
          <Link href="/" className="hover:text-cyan-300">Home</Link>
          <span>/</span>
          <span className="text-cyan-400">Price Guide 2026</span>
        </nav>

        {/* Header */}
        <header className="mb-12">
          <span className="text-xs uppercase tracking-widest text-cyan-400 font-bold font-mono">
            Srinagar Cold-Water Aquaculture Benchmark
          </span>
          <h1
            style={{ fontFamily: '"Space Grotesk", sans-serif', color: C.onSurface }}
            className="text-3xl md:text-5xl font-extrabold tracking-tight mt-3 mb-5 leading-tight"
          >
            Rainbow Trout Price Per Kg in Srinagar (2026 Live Rates)
          </h1>
          <p
            style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar }}
            className="text-base md:text-lg leading-relaxed"
          >
            Looking to buy <Link href="/" className="text-cyan-400 font-semibold underline hover:text-cyan-300">fresh Rainbow Trout in Srinagar</Link> (<em className="text-cyan-300 font-serif">Oncorhynchus mykiss</em>) without overpaying? Here is the transparent breakdown of live harvest rates from our modern RAS tanks versus local wet markets and online directories.
          </p>
        </header>

        {/* Live Rates Card (Cleaned & Gutted Only) */}
        <div className="max-w-xl mx-auto mb-12">
          <div className="p-8 rounded-2xl bg-slate-900/90 border border-emerald-500/40 shadow-xl shadow-emerald-950/30">
            <span className="text-xs uppercase tracking-widest font-mono text-emerald-300 font-bold">Pan-Ready Steaks • Incl. Cleaning</span>
            <h2 className="text-2xl font-bold text-white mt-1 mb-2 font-['Space_Grotesk']">Cleaned &amp; Gutted Trout</h2>
            <div className="flex items-baseline gap-2 mb-4">
              <span className="text-4xl font-extrabold text-emerald-400 font-mono">₹580</span>
              <span className="text-slate-400 text-sm">/ Live Kg</span>
            </div>
            <ul className="text-xs text-slate-300 space-y-2 mb-6 font-sans">
              <li>✓ Descaled, cleaned &amp; cut into steaks (incl. cleaning)</li>
              <li>✓ Weighed before cleaning — delivers ~800–850g pan-ready steaks per kg</li>
              <li>✓ Fresh express delivery (biodegradable polythene, 0% ice) across 16km perimeter</li>
              <li>✓ Single central spine, effortless to debone (child-friendly)</li>
            </ul>
            <Link
              href="/shop/gutted-trout"
              className="block text-center py-3 px-6 rounded-xl font-bold bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-colors uppercase tracking-wider text-xs font-['Space_Grotesk']"
            >
              Order Gutted Trout (₹580/kg)
            </Link>
          </div>
        </div>

        {/* Content Section 1: Detailed Comparison Table */}
        <section className="prose prose-invert max-w-none mb-14 text-slate-300">
          <h2 className="text-2xl font-bold text-white font-['Space_Grotesk'] mb-4">
            How Urban Trout Compares Against Local Sellers (2026 Matrix)
          </h2>
          <p className="text-sm leading-relaxed mb-6 font-sans">
            In Srinagar, fish buyers typically purchase trout from three channels: local wet fish stalls (e.g., in Batamaloo, Dalgate, or Hazratbal), marketplace listings on IndiaMART, or high-end dining restaurants. Here is how they compare in cost, freshness, and convenience:
          </p>

          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60 mb-8">
            <table className="w-full text-left text-xs md:text-sm">
              <thead className="bg-slate-900 text-slate-300 border-b border-slate-800">
                <tr>
                  <th className="p-4">Channel</th>
                  <th className="p-4 text-cyan-300">Rate / Kg</th>
                  <th className="p-4">Delivery Fee</th>
                  <th className="p-4">Freshness State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-slate-400 font-sans">
                <tr>
                  <td className="p-4 font-bold text-white">Urban Trout (Farm Direct)</td>
                  <td className="p-4 font-bold text-emerald-400">₹580 / Kg</td>
                  <td className="p-4 text-emerald-400 font-bold">FREE (Tiered MOQ)</td>
                  <td className="p-4 text-slate-300">Live harvested to order from Malabagh RAS tanks</td>
                </tr>
                <tr>
                  <td className="p-4 font-medium text-slate-300">Srinagar Wet Fish Markets</td>
                  <td className="p-4">₹650 – ₹720</td>
                  <td className="p-4">Self pickup / ₹100 auto</td>
                  <td className="p-4">Pre-harvested, stored on melting ice</td>
                </tr>
                <tr>
                  <td className="p-4 font-medium text-slate-300">IndiaMART / Marketplace B2B</td>
                  <td className="p-4">₹650 – ₹1,000</td>
                  <td className="p-4">₹200–₹400 thermocol box</td>
                  <td className="p-4">Frozen stock / transit delays</td>
                </tr>
                <tr>
                  <td className="p-4 font-medium text-slate-300">Srinagar Specialty Restaurants</td>
                  <td className="p-4">₹1,000 – ₹1,400</td>
                  <td className="p-4">Dine-in only</td>
                  <td className="p-4">Cooked portion</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Farm-Direct Freshness Excellence Section */}
          <div className="p-8 rounded-2xl bg-slate-900/80 border border-cyan-500/30 mb-10">
            <h3 className="text-xl font-bold text-white font-['Space_Grotesk'] mb-3">
              Why Farm-Direct RAS Aquaculture Delivers Superior Freshness in Srinagar
            </h3>
            <p className="text-sm leading-relaxed text-slate-300 font-sans mb-4">
              Rainbow Trout (<em className="text-cyan-300 font-serif">Oncorhynchus mykiss</em>) is one of the most delicate freshwater cold-water fish in the world. Its meat quality depends entirely on water purity, live harvest timing, and rapid express delivery. Here is how Urban Trout guarantees premier freshness:
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-sans text-slate-300 mt-4">
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-cyan-300 font-bold text-sm block mb-1">⏱️ Harvested Live to Order (90–120 Min Delivery)</span>
                We do not maintain dead storage inventory. Your trout is netted from our Malabagh tanks only after your order is confirmed, packed fresh in food-grade biodegradable polythene (0% ice), and delivered via our Express Dispatch Partner to your shared GPS location within 90–120 minutes.
              </div>
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-emerald-300 font-bold text-sm block mb-1">💧 Deep Borewell Himalayan Groundwater</span>
                Our Recirculating Aquaculture Systems (RAS) draw pristine, naturally cold groundwater (10°C–12°C) from deep aquifers, completely isolated from open river mud, lake silt, or agricultural runoff.
              </div>
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-cyan-300 font-bold text-sm block mb-1">💰 Transparent Producer Pricing</span>
                By ordering directly from the farm, there are zero middleman commissions or markups. You get premium Cleaned &amp; Gutted trout at ₹580/kg (₹540 live trout + ₹40 cleaning) with tiered delivery up to 16 km.
              </div>
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-emerald-300 font-bold text-sm block mb-1">🛡️ FSSAI Hygiene &amp; Biodegradable Packaging (0% Ice)</span>
                Every fish is processed under strict food-hygiene standards (FSSAI Reg. No. 21026414000392) and sealed immediately in 100% food-grade biodegradable polythene (two polythenes) with 0% ice and zero chemicals.
              </div>
            </div>
          </div>

          <h3 className="text-xl font-bold text-white font-['Space_Grotesk'] mt-8 mb-3">
            How ₹540/kg Live Weight + ₹40/kg Cleaning Works (And Why It Still Beats Markets)
          </h3>
          <p className="text-sm leading-relaxed font-sans mb-4">
            Every live trout contains approximately <strong>15%–20%</strong> natural weight in gills, scales, and viscera. At our farm counter and online, we price clearly: <strong>₹540/kg for live whole fish + ₹40/kg for expert cleaning &amp; steak cutting = ₹580/kg</strong> billed on live harvest weight, delivering roughly <strong>800g–850g of clean pan-ready steaks</strong> per kg ordered (an effective pan-ready cost of ₹682–₹725/kg).
          </p>
          <p className="text-sm leading-relaxed font-sans mb-6">
            By comparison, when Srinagar wet markets sell whole fish at ₹650–₹720/kg before cleaning loss (or extra cutting fees), your true pan-ready cost climbs to <strong>₹765–₹900 per kg</strong> — plus hours on melting ice. Urban Trout saves you ₹80–₹175+ per edible kg with live tank freshness and zero kitchen mess.
          </p>
        </section>

        {/* FAQs */}
        <section className="mb-14">
          <h2 className="text-2xl font-bold text-white font-['Space_Grotesk'] mb-6">
            Frequently Asked Questions: Srinagar Trout Pricing
          </h2>
          <div className="space-y-4">
            {priceFaqs.map((faq, idx) => (
              <div key={idx} className="p-6 rounded-xl bg-slate-900/60 border border-slate-800">
                <h3 className="text-base font-bold text-cyan-200 font-['Space_Grotesk'] mb-2">{faq.q}</h3>
                <p className="text-xs md:text-sm text-slate-400 font-sans leading-relaxed">{faq.a}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Next Guides Nav */}
        <div className="p-8 rounded-2xl bg-cyan-950/30 border border-cyan-500/20 flex flex-col md:flex-row items-center justify-between gap-6">
          <div>
            <h3 className="text-lg font-bold text-white font-['Space_Grotesk']">Ready to Cook Kashmiri Style?</h3>
            <p className="text-xs text-slate-400 font-sans mt-1">
              Learn our authentic mustard oil (Kaeshur Tiel) crispy pan-fry and classic Muji Gaad recipes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/recipes"
              className="py-2.5 px-5 rounded-lg text-xs font-bold font-['Space_Grotesk'] bg-slate-800 text-cyan-300 hover:bg-slate-700 transition-colors"
            >
              50 Trout Recipes →
            </Link>
            <Link
              href="/bulk"
              className="py-2.5 px-5 rounded-lg text-xs font-bold font-['Space_Grotesk'] bg-slate-800 text-emerald-300 hover:bg-slate-700 transition-colors"
            >
              Dawat / Bulk Rates →
            </Link>
            <Link
              href="/shop/gutted-trout"
              className="py-2.5 px-5 rounded-lg text-xs font-bold font-['Space_Grotesk'] bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors"
            >
              Order Now (₹580/kg) →
            </Link>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Conversion Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 p-3 bg-[#031018]/95 backdrop-blur-md border-t border-cyan-500/25 flex items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-mono text-slate-400 block">Cleaned &amp; Pan-Ready</span>
          <span className="text-sm font-extrabold text-[#72ddfd] font-['Space_Grotesk']">₹580/kg · Free ≤4 km</span>
        </div>
        <Link
          href="/shop/gutted-trout"
          className="px-4 py-2.5 rounded-xl bg-[#3aadcc] text-[#002730] font-extrabold text-xs uppercase tracking-wider"
        >
          Order Online →
        </Link>
      </div>
    </div>
  );
}
