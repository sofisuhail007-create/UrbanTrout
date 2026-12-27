import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import BreadcrumbJsonLd from "@/components/BreadcrumbJsonLd";
import { getGoogleReviewsData } from "@/lib/reviews";

export const metadata: Metadata = {
  title: "Our Malabagh Trout Farm & Cold-Water RAS",
  description:
    "How Urban Trout raises Rainbow Trout (Oncorhynchus mykiss) in Malabagh, Srinagar using cold groundwater, RAS biosecurity, and zero antibiotics.",
  alternates: {
    canonical: "https://urbantrout.in/our-farm",
  },
  openGraph: {
    title: "Our Malabagh Trout Farm & Cold-Water RAS | Urban Trout",
    description:
      "Deep borewell groundwater aquaculture in Malabagh, Srinagar. High dissolved oxygen, zero antibiotics, harvested live to order.",
    url: "https://urbantrout.in/our-farm",
    siteName: "Urban Trout",
    images: [
      {
        url: "https://urbantrout.in/images/farm-hero.jpg",
        width: 1200,
        height: 630,
        alt: "Urban Trout Farm in Malabagh, Srinagar",
      },
    ],
    locale: "en_IN",
    type: "website",
  },
};

export const revalidate = 86400;

const C = {
  bg: "#031018", bgLow: "#06151e", bgHigh: "#10212c", bgHighest: "#152834",
  primary: "#72ddfd", primaryCont: "#3aadcc", onPrimCont: "#002730",
  onSurface: "#dfedf9", onSurfVar: "#9fadb8", outline: "#6a7782", outlineVar: "#3d4a53",
};

export default async function OurFarmPage() {
  const reviewsData = await getGoogleReviewsData();
  return (
    <div style={{ background: C.bg, minHeight: "100vh" }}>
      <BreadcrumbJsonLd
        items={[
          { name: "Home", item: "https://urbantrout.in" },
          { name: "Our Farm", item: "https://urbantrout.in/our-farm" },
        ]}
      />
      {/* ── Hero ── */}
      <section className="relative pt-32 pb-20 px-6 overflow-hidden">
        <div style={{ position: "absolute", top: "20%", right: "0", width: "500px", height: "500px", background: "radial-gradient(circle, rgba(114,221,253,0.06) 0%, transparent 70%)", pointerEvents: "none" }} />

        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <div>
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.25em", textTransform: "uppercase", color: C.primary, display: "block", marginBottom: "1.25rem" }}>Freshwater Aquaculture</span>
            <h1 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2.75rem, 6vw, 4.75rem)", fontWeight: 800, letterSpacing: "-0.04em", lineHeight: 0.95, color: C.onSurface, margin: "0 0 1.75rem" }}>
              Pure Water.{" "}<br />
              <span style={{ color: "#63cfee", textShadow: "0 0 30px rgba(99,207,238,0.4)" }}>Fresh Harvest.</span>
            </h1>
            <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "1.05rem", color: C.onSurfVar, lineHeight: 1.75, margin: "0 0 2.5rem", maxWidth: "480px" }}>
              Located in Srinagar at Malabagh, our farm raises Rainbow Trout in clean, continuously filtered cold water. We farm with care, harvest only when you order, pack in food-grade biodegradable polythene (0% ice), and deliver fresh to your shared GPS location within 2 hours.
            </p>
            <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
              <Link href="/shop" style={{ padding: "13px 28px", borderRadius: "10px", background: C.primaryCont, color: C.onPrimCont, fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "0.875rem", textDecoration: "none", boxShadow: "0 0 20px rgba(58,173,204,0.3)" }}>
                Shop Fresh Catch
              </Link>
              <a href="#how-we-farm" style={{ padding: "13px 28px", borderRadius: "10px", border: "1px solid rgba(114,221,253,0.2)", color: C.onSurface, fontFamily: '"Space Grotesk", sans-serif', fontWeight: 600, fontSize: "0.875rem", textDecoration: "none", background: "rgba(255,255,255,0.03)" }}>
                How We Farm
              </a>
            </div>
          </div>

          {/* Hero image */}
          <div className="relative">
            <div style={{ position: "absolute", inset: 0, border: "1px solid rgba(114,221,253,0.15)", borderRadius: "18px", transform: "rotate(2deg)" }} />
            <div className="relative h-80 md:h-96 rounded-2xl overflow-hidden" style={{ border: "1px solid rgba(255,255,255,0.08)" }}>
              <Image
                src="/images/farm-hero.jpg"
                alt="Urban Trout Farm in Srinagar"
                fill
                priority
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-cover opacity-85"
              />
              {/* Status overlay */}
              <div className="absolute bottom-5 left-5 right-5 p-4 rounded-xl" style={{ background: "rgba(6,21,30,0.88)", backdropFilter: "blur(16px)", border: "1px solid rgba(114,221,253,0.15)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
                  <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: C.primary, boxShadow: "0 0 8px #72ddfd" }} />
                  <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.2em", textTransform: "uppercase", color: C.primary }}>Farm Active</span>
                </div>
                <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "1rem", color: C.onSurface }}>Malabagh, Srinagar</span>
              </div>
            </div>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/trout-price-srinagar" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              2026 Srinagar Price Guide →
            </Link>
            <Link href="/recipes" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              50 Kashmiri Trout Recipes →
            </Link>
            <Link href="/bulk" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              Bulk &amp; Dawat Supply →
            </Link>
          </div>
        </div>
      </section>

      {/* ── How We Farm ── */}
      <section id="how-we-farm" className="py-20 px-6" style={{ background: C.bgLow, borderTop: "1px solid rgba(114,221,253,0.07)" }}>
        <div className="max-w-7xl mx-auto">
          <div className="mb-12">
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.2em", textTransform: "uppercase", color: C.primary, display: "block", marginBottom: "0.5rem" }}>Our Process</span>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2rem, 4vw, 3rem)", fontWeight: 800, letterSpacing: "-0.03em", color: C.onSurface, margin: "0 0 0.75rem" }}>How We Farm Fresh Trout</h2>
            <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar, maxWidth: "600px", lineHeight: 1.75, margin: 0 }}>We pump pure, naturally cold Himalayan groundwater (10°C–12°C) through closed-loop RAS (Recirculating Aquaculture System) tanks with mechanical and biological filtration to provide our trout with oxygen-rich currents, 100% free from pollutants, Dal Lake silt, and mud.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {/* Deep Borewell Water */}
            <div className="p-8 rounded-2xl flex flex-col gap-3" style={{ background: C.bgHigh, border: "1px solid rgba(255,255,255,0.06)" }}>
              <div style={{ width: "48px", height: "48px", borderRadius: "12px", background: "rgba(114,221,253,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span style={{ fontSize: "24px" }}>💧</span>
              </div>
              <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.2rem", fontWeight: 700, color: C.onSurface, margin: 0 }}>Deep Borewell Water</h3>
              <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar, lineHeight: 1.7, fontSize: "0.88rem", margin: 0 }}>
                Our water comes from deep ground aquifers, completely isolated from surface runoff, open canal pollution, and seasonal mud.
              </p>
            </div>

            {/* Continuous Aeration & Filtration */}
            <div className="p-8 rounded-2xl flex flex-col gap-3" style={{ background: C.bgHigh, border: "1px solid rgba(255,255,255,0.06)" }}>
              <div style={{ width: "48px", height: "48px", borderRadius: "12px", background: "rgba(114,221,253,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span style={{ fontSize: "24px" }}>💨</span>
              </div>
              <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.2rem", fontWeight: 700, color: C.onSurface, margin: 0 }}>Oxygen-Rich Currents</h3>
              <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar, lineHeight: 1.7, fontSize: "0.88rem", margin: 0 }}>
                Trout thrive in fast, cold water. Our tanks maintain high oxygen levels so the fish stay active, lean, and firm.
              </p>
            </div>

            {/* Zero Antibiotics */}
            <div className="p-8 rounded-2xl flex flex-col gap-3" style={{ background: C.bgHigh, border: "1px solid rgba(255,255,255,0.06)" }}>
              <div style={{ width: "48px", height: "48px", borderRadius: "12px", background: "rgba(114,221,253,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span style={{ fontSize: "24px" }}>🌿</span>
              </div>
              <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.2rem", fontWeight: 700, color: C.onSurface, margin: 0 }}>Zero Antibiotics</h3>
              <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar, lineHeight: 1.7, fontSize: "0.88rem", margin: 0 }}>
                Because our water is continuously filtered and clean, our fish stay healthy naturally without needing preventative antibiotics.
              </p>
            </div>

            {/* Harvested to Order */}
            <div className="p-8 rounded-2xl flex flex-col gap-3" style={{ background: C.bgHigh, border: "1px solid rgba(255,255,255,0.06)" }}>
              <div style={{ width: "48px", height: "48px", borderRadius: "12px", background: "rgba(114,221,253,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span style={{ fontSize: "24px" }}>🐟</span>
              </div>
              <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.2rem", fontWeight: 700, color: C.onSurface, margin: 0 }}>Harvested to Order</h3>
              <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar, lineHeight: 1.7, fontSize: "0.88rem", margin: 0 }}>
                We don&apos;t keep fish sitting in cold storage. Once you confirm your order, we harvest, clean, pack in food-grade biodegradable polythene (0% ice), and deliver directly.
              </p>
            </div>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/trout-price-srinagar" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              2026 Srinagar Price Guide →
            </Link>
            <Link href="/recipes" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              50 Kashmiri Trout Recipes →
            </Link>
            <Link href="/bulk" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              Bulk &amp; Dawat Supply →
            </Link>
          </div>
        </div>
      </section>

      {/* ── Farm Values ── */}
      <section className="py-20 px-6" style={{ background: C.bg, borderTop: "1px solid rgba(114,221,253,0.07)" }}>
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <div>
            <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.2em", textTransform: "uppercase", color: C.primary, display: "block", marginBottom: "1rem" }}>Our Promise</span>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "clamp(2.25rem, 5vw, 3.5rem)", fontWeight: 800, letterSpacing: "-0.04em", lineHeight: 1, color: C.onSurface, margin: "0 0 1.5rem" }}>
              What Makes Our<br />
              <span style={{ color: "#72ddfd" }}>Trout Taste Better?</span>
            </h2>
            <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "1rem", color: C.onSurfVar, lineHeight: 1.75, margin: "0 0 2rem" }}>
              Traditional market fish is often caught hours or days earlier and stored on melting ice. At Urban Trout, our fish is swimming in water just hours before it reaches your pan.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
              {[
                { title: "No Muddy Odor", desc: "Filtered water means clean gills and fresh, sweet flesh without riverbed taint." },
                { title: "Firm, Flaky Texture", desc: "Continuous swimming currents ensure firm muscle structure that flakes perfectly." },
                { title: "Same-Day Delivery in Srinagar", desc: "Packed in food-grade biodegradable polythene (0% ice) and delivered fresh within hours of harvest to preserve original moisture and flavor." },
                { title: "FSSAI Registered Food Business", desc: "Reg. No: 21026414000392 (Dept. of Health & Medical Education, J&K). Full compliance with national food hygiene standards." },
              ].map(item => (
                <div key={item.title} style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
                  <span style={{ color: C.primaryCont, fontSize: "16px", marginTop: "2px" }}>✓</span>
                  <div>
                    <h4 style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "1rem", color: C.onSurface, margin: "0 0 2px" }}>{item.title}</h4>
                    <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.85rem", color: C.onSurfVar, lineHeight: 1.6, margin: 0 }}>{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Image */}
          <div className="relative h-80 md:h-[420px] rounded-2xl overflow-hidden" style={{ border: "1px solid rgba(114,221,253,0.15)" }}>
            <Image
              src="/images/farm-tanks.jpg"
              alt="Urban Trout aquaculture fish tanks in Malabagh, Srinagar"
              fill
              sizes="(max-width: 1024px) 100vw, 50vw"
              className="object-cover"
            />
            <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to top, #031018 0%, transparent 60%)" }} />
            <div style={{ position: "absolute", bottom: "2rem", left: "2rem", right: "2rem" }}>
              <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 700, fontSize: "1.25rem", color: C.onSurface }}>Urban Trout Aquaculture Farm</span>
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.85rem", color: C.onSurfVar, margin: "4px 0 0" }}>Malla Bagh Naseem Bagh Hazratbal, Zone-III, Srinagar</p>
              <div style={{ marginTop: "10px", display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" }}>
                <a
                  href={reviewsData.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-cyan-400 font-bold hover:underline"
                >
                  <span>📍 View on Google Maps ({Number(reviewsData.rating).toFixed(1)} ★ {reviewsData.reviewCount} Reviews)</span>
                  <span>↗</span>
                </a>
                <Link
                  href="/farm-visits"
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-xs text-cyan-200 font-bold hover:bg-cyan-500/25 transition-colors"
                >
                  <span>📅 Book Guided Farm Visit →</span>
                </Link>
              </div>
            </div>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/trout-price-srinagar" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              2026 Srinagar Price Guide →
            </Link>
            <Link href="/recipes" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              50 Kashmiri Trout Recipes →
            </Link>
            <Link href="/bulk" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              Bulk &amp; Dawat Supply →
            </Link>
          </div>
        </div>
      </section>

      {/* ── Product CTA ── */}
      <section className="py-20 px-6" style={{ background: C.bgLow, borderTop: "1px solid rgba(114,221,253,0.07)" }}>
        <div className="max-w-7xl mx-auto">
          <div style={{ textAlign: "center", marginBottom: "3rem" }}>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "2.5rem", fontWeight: 800, letterSpacing: "-0.03em", color: C.onSurface, margin: "0 0 0.5rem" }}>Taste the Difference</h2>
            <p style={{ fontFamily: '"Manrope", sans-serif', color: C.onSurfVar, fontSize: "0.95rem" }}>Order today and get fresh catch packed in food-grade biodegradable polythene (0% ice) delivered to your shared GPS location.</p>
          </div>
          <div className="grid grid-cols-1 gap-6 max-w-md mx-auto">
            {[
              { href: "/shop/gutted-trout", label: "CLEANED & GUTTED", title: "Fresh Premium Gutted & Chef-Cut Trout (₹580/kg)", img: "/images/gutted-trout-v2.webp" },
            ].map(p => (
              <Link key={p.href} href={p.href} className="group relative rounded-2xl overflow-hidden block aspect-[16/10]" style={{ border: `1px solid rgba(61,74,83,0.5)`, textDecoration: "none" }}>
                <Image src={p.img} alt={p.title} fill sizes="(max-width: 768px) 100vw, 448px" className="object-cover group-hover:scale-105 transition-transform duration-500" />
                <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to top, rgba(3,16,24,0.85) 0%, transparent 55%)" }} />
                <div style={{ position: "absolute", bottom: "1.5rem", left: "1.5rem" }}>
                  <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.2em", textTransform: "uppercase", color: C.primary, display: "block", marginBottom: "0.3rem" }}>{p.label}</span>
                  <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.25rem", fontWeight: 700, color: C.onSurface, margin: 0 }}>{p.title}</h3>
                </div>
              </Link>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/trout-price-srinagar" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              2026 Srinagar Price Guide →
            </Link>
            <Link href="/recipes" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              50 Kashmiri Trout Recipes →
            </Link>
            <Link href="/bulk" className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-cyan-300 transition-colors">
              Bulk &amp; Dawat Supply →
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
