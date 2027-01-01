"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { SiteIcon } from "@/components/ui/SiteIcon";

const C = {
  primary: "#72ddfd",
  onSurfVar: "#9fadb8",
  outline: "#6a7782",
  outlineVar: "#3d4a53",
};

export default function Footer() {
  const pathname = usePathname();
  const [reviewsData, setReviewsData] = useState<{ rating: number; reviewCount: number; mapsUrl: string }>({
    rating: 4.9,
    reviewCount: 61,
    mapsUrl: "https://maps.app.goo.gl/4N8A8ywhJpys9EaDA",
  });

  useEffect(() => {
    try {
      const cached = localStorage.getItem("ut_reviews_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.rating) setReviewsData(parsed);
      }
    } catch (_) {}

    fetch("/api/reviews")
      .then((res) => res.json())
      .then((data) => {
        if (data?.success && data?.reviews) {
          setReviewsData(data.reviews);
          try {
            localStorage.setItem("ut_reviews_cache", JSON.stringify(data.reviews));
          } catch (_) {}
        }
      })
      .catch(() => {});
  }, []);

  if (pathname?.startsWith("/admin") || pathname?.startsWith("/invoice")) return null;

  return (
    <footer
      className="w-full"
      style={{ background: "#020d14", borderTop: "1px solid rgba(61,74,83,0.35)" }}
      aria-label="Site footer"
    >
      <div className="max-w-7xl mx-auto px-8 py-16 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">

        {/* 1. Brand & Entity Info */}
        <div>
          <div className="mb-4">
            <Image
              src="/headerfooterlogo.png"
              alt="Urban Trout"
              width={160}
              height={40}
              sizes="160px"
              className="h-9 md:h-10 w-auto object-contain"
            />
          </div>
          <p
            style={{
              fontFamily: '"Manrope", sans-serif',
              fontSize: "0.84rem",
              color: C.onSurfVar,
              lineHeight: 1.75,
              maxWidth: "280px",
              marginBottom: "0.75rem",
            }}
          >
            Fresh, locally farmed Rainbow Trout in Srinagar. Harvested live to order and delivered fresh in 100% food-grade biodegradable packaging (0% ice) across our 16km express zone.
          </p>
          <span
            style={{
              fontFamily: '"Inter", sans-serif',
              fontSize: "11px",
              color: C.onSurfVar,
              lineHeight: 1.5,
              display: "block",
            }}
          >
            Operated by <strong style={{ color: "#c4ebff" }}>Skindar Mohd Sideeq</strong>
          </span>
          <span
            style={{
              fontFamily: '"Inter", sans-serif',
              fontSize: "11px",
              color: "#34d399",
              lineHeight: 1.5,
              display: "block",
              marginTop: "4px",
            }}
          >
            ✓ FSSAI Reg. No: <strong style={{ color: "#a7f3d0" }}>21026414000392</strong>
          </span>
        </div>

        {/* 2. Explore & Guides */}
        <div>
          <p
            className="font-bold"
            style={{
              fontFamily: '"Inter", sans-serif',
              fontSize: "10px",
              letterSpacing: "0.2em",
              textTransform: "uppercase",
              color: C.onSurfVar,
              marginBottom: "1.25rem",
            }}
          >
            Explore &amp; Guides
          </p>
          <nav aria-label="Explore navigation">
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "10px" }}>
            {[
              { href: "/shop", label: "Shop Fresh Catch" },
              { href: "/shop/gutted-trout", label: "Cleaned & Gutted Trout" },
              { href: "/account", label: "Track Order & My Account" },
              { href: "/delivery-calculator", label: "Delivery Fee Calculator" },
              { href: "/recipes", label: "50 Trout Recipes Hub" },
              { href: "/our-farm", label: "About Our Farm" },
              { href: "/trout-price-srinagar", label: "Trout Rates (2026 Guide)" },
              { href: "/fresh-trout-guide", label: "Freshness & Species Guide" },
              { href: "/bulk", label: "Bulk Wholesale Supply" },
              { href: "/farm-visits", label: "Pre-Notify Farm Visit" },
              { href: "/contact", label: "Contact Us" },
            ].map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  style={{
                    fontFamily: '"Manrope", sans-serif',
                    fontSize: "0.83rem",
                    color: C.onSurfVar,
                    textDecoration: "none",
                    transition: "color 0.2s",
                  }}
                  className="hover:text-primary transition-colors"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          </nav>
        </div>

        {/* 3. Customer Policies & Compliance */}
        <div>
          <p
            className="font-bold"
            style={{
              fontFamily: '"Inter", sans-serif',
              fontSize: "10px",
              letterSpacing: "0.2em",
              textTransform: "uppercase",
              color: C.onSurfVar,
              marginBottom: "1.25rem",
            }}
          >
            Policies &amp; Support
          </p>
          <nav aria-label="Policies navigation">
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "12px" }}>
            {[
              { href: "/refund-policy", label: "Refund & Cancellation" },
              { href: "/shipping-policy", label: "Shipping & Delivery" },
              { href: "/privacy", label: "Privacy Policy" },
              { href: "/terms", label: "Terms of Service" },
              { href: "/contact", label: "Grievance Redressal" },
            ].map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  style={{
                    fontFamily: '"Manrope", sans-serif',
                    fontSize: "0.85rem",
                    color: C.onSurfVar,
                    textDecoration: "none",
                    transition: "color 0.2s",
                  }}
                  className="hover:text-primary transition-colors"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          </nav>
        </div>

        {/* 4. Contact & Farm Location */}
        <div>
          <p
            className="font-bold"
            style={{
              fontFamily: '"Inter", sans-serif',
              fontSize: "10px",
              letterSpacing: "0.2em",
              textTransform: "uppercase",
              color: C.onSurfVar,
              marginBottom: "1.25rem",
            }}
          >
            Contact &amp; Farm Location
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginBottom: "1.25rem" }}>
            <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.84rem", color: C.onSurfVar }}>Malla Bagh Naseem Bagh, Srinagar — 190006, J&amp;K</p>
            <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.78rem", color: C.onSurfVar }}>Near R P School Girls Wing</p>
            
            {/* Primary number */}
            <div style={{ marginTop: "6px", display: "flex", flexDirection: "column", gap: "2px" }}>
              <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.15em", textTransform: "uppercase", color: C.onSurfVar }}>Primary &amp; WhatsApp</span>
              <a
                href="tel:+918491006127"
                style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1rem", fontWeight: 700, color: C.primary, textDecoration: "none" }}
              >
                +91 84910 06127
              </a>
            </div>

            {/* Alternate number */}
            <div style={{ marginTop: "4px", display: "flex", flexDirection: "column", gap: "2px" }}>
              <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.15em", textTransform: "uppercase", color: C.onSurfVar }}>Alternate</span>
              <a
                href="tel:+917006604148"
                style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.88rem", fontWeight: 600, color: C.onSurfVar, textDecoration: "none" }}
              >
                +91 70066 04148
              </a>
            </div>

            {/* Email (Protected with email_off to prevent Cloudflare edge HTML rewriting & hydration error #418) */}
            <div
              style={{ marginTop: "4px" }}
              dangerouslySetInnerHTML={{
                __html:
                  '<!--email_off--><a href="mailto:founder@urbantrout.in" style="font-family:\'Manrope\',sans-serif;font-size:0.82rem;color:#9fadb8;text-decoration:none;" class="hover:text-primary transition-colors">founder@urbantrout.in</a><!--/email_off-->',
              }}
            />

            {/* Operating Schedule */}
            <div style={{ marginTop: "6px", display: "flex", flexDirection: "column", gap: "2px" }}>
              <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.15em", textTransform: "uppercase", color: C.onSurfVar }}>Operating Schedule</span>
              <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.82rem", color: C.onSurfVar }}>
                Open Daily: <strong style={{ color: "#c4ebff" }}>9:00 AM – 8:00 PM</strong>
              </span>
              <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "11px", color: "#34d399", fontWeight: 600 }}>
                All 7 Days (Including Fridays)
              </span>
            </div>

            {/* Google Business Profile / Maps */}
            <div style={{ marginTop: "6px" }}>
              <a
                href={reviewsData.mapsUrl || "https://maps.app.goo.gl/4N8A8ywhJpys9EaDA"}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-cyan-400 font-bold hover:underline"
              >
                <SiteIcon name="mapPin" className="w-3.5 h-3.5" />
                <span>Urban Trout Aquaculture on Google Maps ({Number(reviewsData.rating).toFixed(1)} ★)</span>
                <SiteIcon name="arrowUpRight" className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
          {/* Social links */}
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            {/* Instagram */}
            <a
              href="https://www.instagram.com/urbantroutaquaculture/"
              target="_blank"
              rel="me noopener noreferrer"
              className="flex items-center justify-center rounded-xl transition-all hover:border-[#E4405F] hover:text-[#E4405F]"
              style={{
                width: "38px",
                height: "38px",
                border: `1px solid rgba(61,74,83,0.5)`,
                color: C.onSurfVar,
              }}
              aria-label="Urban Trout on Instagram"
              title="Follow @urbantroutaquaculture on Instagram"
            >
              <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
              </svg>
            </a>
            {/* Facebook */}
            <a
              href="https://www.facebook.com/profile.php?id=61594139671552"
              target="_blank"
              rel="me noopener noreferrer"
              className="flex items-center justify-center rounded-xl transition-all hover:border-[#1877F2] hover:text-[#1877F2]"
              style={{
                width: "38px",
                height: "38px",
                border: `1px solid rgba(61,74,83,0.5)`,
                color: C.onSurfVar,
              }}
              aria-label="Urban Trout on Facebook"
              title="Follow Urban Trout Aquaculture on Facebook"
            >
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                <path d="M22.675 0H1.325C.593 0 0 .593 0 1.325v21.351C0 23.407.593 24 1.325 24H12.82v-9.294H9.692v-3.622h3.128V8.413c0-3.1 1.893-4.788 4.659-4.788 1.325 0 2.463.099 2.795.143v3.24l-1.918.001c-1.504 0-1.795.715-1.795 1.763v2.313h3.587l-.467 3.622h-3.12V24h6.116c.73 0 1.323-.593 1.323-1.325V1.325C24 .593 23.407 0 22.675 0z" />
              </svg>
            </a>
            {/* WhatsApp */}
            <a
              href="https://wa.me/918491006127"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center rounded-xl transition-all"
              style={{
                width: "38px", height: "38px",
                border: `1px solid rgba(61,74,83,0.5)`,
                color: C.onSurfVar,
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLElement).style.borderColor = "#25D366";
                (e.currentTarget as HTMLElement).style.color = "#25D366";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLElement).style.borderColor = "rgba(61,74,83,0.5)";
                (e.currentTarget as HTMLElement).style.color = C.onSurfVar;
              }}
              aria-label="WhatsApp"
            >
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z" />
              </svg>
            </a>
            {/* Email Icon (Protected with email_off) */}
            <div
              dangerouslySetInnerHTML={{
                __html:
                  '<!--email_off--><a href="mailto:founder@urbantrout.in" class="flex items-center justify-center rounded-xl transition-all" style="width:38px;height:38px;border:1px solid rgba(61,74,83,0.5);color:#9fadb8;" aria-label="Email"><svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg></a><!--/email_off-->',
              }}
            />
          </div>
        </div>
      </div>

      {/* ─── BOTTOM COMPLIANCE & ATTRIBUTION BAR ─── */}
      <div
        className="max-w-7xl mx-auto px-6 sm:px-8 pt-6 pb-24 sm:pb-6 flex flex-col items-center gap-3.5 text-center"
        style={{ borderTop: "1px solid rgba(61,74,83,0.25)" }}
      >
        {/* Row 1: Policy Compliance Links */}
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
          {[
            { href: "/privacy", label: "Privacy Policy" },
            { href: "/terms", label: "Terms of Service" },
            { href: "/refund-policy", label: "Refund Policy" },
            { href: "/shipping-policy", label: "Shipping Policy" },
            { href: "/contact", label: "Contact Us" },
          ].map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="text-[11px] uppercase tracking-wider text-slate-400 hover:text-cyan-300 transition-colors"
              style={{ fontFamily: '"Inter", sans-serif' }}
            >
              {link.label}
            </Link>
          ))}
        </div>

        {/* Row 2: Copyright & Frixl Attribution (Clean single-line matching Stag Kashmir reference) */}
        <div
          className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-slate-400"
          style={{ fontFamily: '"Inter", sans-serif' }}
        >
          <span>© 2026 Urban Trout. All rights reserved.</span>
          <span className="text-slate-600 hidden sm:inline" aria-hidden="true">|</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span>Handcrafted with</span>
            <span
              className="animate-heartbeat inline-flex items-center justify-center text-rose-500"
              role="img"
              aria-label="love"
            >
              <svg className="w-3.5 h-3.5 stroke-rose-500 fill-none stroke-[2]" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z"
                />
              </svg>
            </span>
            <span>by</span>
            <a
              href="https://wa.me/917006604148?text=Hello%20Frixl%2C%20I%20saw%20your%20work%20on%20Urban%20Trout"
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold text-amber-400 hover:text-amber-300 transition-colors"
              title="Contact Frixl on WhatsApp (+91 70066 04148)"
            >
              Frixl
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
}
