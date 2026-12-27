"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { useCart } from "@/context/CartContext";
import { Product } from "@/lib/data";
import CleanedWeightDisclosure from "@/components/CleanedWeightDisclosure";

export default function ProductCard({
  p,
  deliveriesPaused = false,
  pauseMode = "auto",
  pauseReason = null,
  schedulingBlocked = false,
}: {
  p: Product;
  deliveriesPaused?: boolean;
  pauseMode?: string;
  pauseReason?: string | null;
  schedulingBlocked?: boolean;
}) {
  const { addItem } = useCart();
  const effectiveMin = Math.max(1, Number(p.minQuantity) || 1);
  const maxStock = p.stockKg !== undefined ? Math.max(0, Math.floor(p.stockKg)) : 99;
  const isOutOfStock = (p.stockKg !== undefined && p.stockKg <= 0) || (maxStock < effectiveMin);
  const [qty, setQty] = useState(() => Math.min(maxStock, effectiveMin));
  const [added, setAdded] = useState(false);
  const [storeIsOpen, setStoreIsOpen] = useState<boolean>(p.isOpen !== false);
  const [schedBlocked, setSchedBlocked] = useState<boolean>(Boolean(schedulingBlocked));
  const [pauseState, setPauseState] = useState({
    paused: Boolean(deliveriesPaused),
    mode: pauseMode,
    reason: pauseReason,
  });

  useEffect(() => {
    setStoreIsOpen(p.isOpen !== false);
  }, [p.isOpen]);

  useEffect(() => {
    setSchedBlocked(Boolean(schedulingBlocked));
    setPauseState({
      paused: Boolean(deliveriesPaused),
      mode: pauseMode,
      reason: pauseReason,
    });
  }, [deliveriesPaused, pauseMode, pauseReason, schedulingBlocked]);

  useEffect(() => {
    let active = true;
    fetch("/api/store-status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (typeof data.isOpen === "boolean") {
          setStoreIsOpen(data.isOpen);
        }
        if (typeof data.canSchedule === "boolean" && !data.isOpen) {
          setSchedBlocked(!data.canSchedule);
        }
        if (data.weatherPolicy) {
          setPauseState({
            paused: Boolean(data.weatherPolicy.deliveriesPaused || data.effectiveMaxRadiusKm === 0),
            mode: String(data.weatherPolicy.mode || "auto"),
            reason: data.weatherPolicy.pauseReason || null,
          });
          if (data.weatherPolicy.isBadWeather || data.weatherPolicy.deliveriesPaused) {
            setSchedBlocked(true);
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (p.minQuantity) {
      const min = Math.max(1, Number(p.minQuantity));
      setQty((prev) => (prev < min ? min : prev > maxStock ? maxStock : prev));
    }
  }, [p.minQuantity, maxStock]);

  const handleAdd = () => {
    if (isOutOfStock || pauseState.paused || (!storeIsOpen && schedBlocked)) return;
    addItem({
      id: p.id,
      name: p.name,
      price: p.price,
      originalPrice: p.originalPrice,
      quantity: Math.min(maxStock, Math.max(effectiveMin, qty)),
      unit: p.unit,
      image: p.img,
      minQuantity: effectiveMin,
      maxQuantity: maxStock,
    });
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  };

  const hasDiscount = Boolean(p.originalPrice && p.originalPrice > p.price);
  const discountAmount = hasDiscount ? (p.originalPrice! - p.price) : 0;
  const discountPercent = hasDiscount ? Math.round(((p.originalPrice! - p.price) / p.originalPrice!) * 100) : 0;
  const isOpen = storeIsOpen;
  const isGutted = p.id === "gutted-trout" || p.name.toLowerCase().includes("gutted");

  return (
    <div
      className="group flex flex-col w-full rounded-2xl overflow-hidden transition-all duration-300"
      style={{
        background: "rgba(16, 33, 44, 0.9)",
        border: "1px solid rgba(61, 74, 83, 0.5)",
        boxShadow: "0 4px 24px rgba(0,0,0,0.3)",
      }}
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLElement).style.border = "1px solid rgba(114,221,253,0.3)";
        (e.currentTarget as HTMLElement).style.boxShadow = "0 8px 40px rgba(114,221,253,0.12), 0 4px 24px rgba(0,0,0,0.4)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLElement).style.border = "1px solid rgba(61, 74, 83, 0.5)";
        (e.currentTarget as HTMLElement).style.boxShadow = "0 4px 24px rgba(0,0,0,0.3)";
      }}
    >
      {/* Clickable Image */}
      <Link
        href={`/shop/${p.id}`}
        className="relative block overflow-hidden cursor-pointer"
        style={{ aspectRatio: "16/9" }}
        aria-label={`View ${p.name} details`}
      >
        <Image
          src={p.img}
          alt={p.name}
          fill
          sizes="(max-width: 640px) 380px, (max-width: 1024px) 50vw, 400px"
          className="object-cover transition-transform duration-700 group-hover:scale-105"
        />
        {/* Gradient overlay — subtle, only at bottom */}
        <div
          className="absolute inset-0 pointer-events-none z-10"
          style={{ background: "linear-gradient(to top, rgba(16,33,44,0.85) 0%, rgba(16,33,44,0.1) 50%, transparent 100%)" }}
          aria-hidden="true"
        />

        {/* Top Badges & Actions Overlay */}
        <div className="absolute top-3.5 left-3.5 right-3.5 flex items-start justify-between gap-2 pointer-events-none z-20">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {/* Category / Form factor badge */}
            <span
              className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider backdrop-blur-md whitespace-nowrap"
              style={{
                background: "rgba(114,221,253,0.14)",
                border: "1px solid rgba(114,221,253,0.35)",
                color: "#72ddfd",
                fontFamily: '"Inter", sans-serif',
              }}
            >
              {p.label}
            </span>

            {/* Promotional Discount Badge */}
            {hasDiscount && (
              <span
                className="px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider backdrop-blur-md whitespace-nowrap"
                style={{
                  background: "rgba(34,197,94,0.25)",
                  border: "1px solid rgba(74,222,128,0.55)",
                  color: "#4ade80",
                  fontFamily: '"Space Grotesk", sans-serif',
                  boxShadow: "0 0 12px rgba(74, 222, 128, 0.25)",
                }}
              >
                {discountPercent}% OFF
              </span>
            )}

            {/* Fresh Delivery badge */}
            <span
              className="px-2 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider backdrop-blur-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 whitespace-nowrap"
              style={{ fontFamily: '"Space Grotesk", sans-serif' }}
            >
              🛵 Fresh Delivery
            </span>
          </div>

          {/* Details badge */}
          <span
            className="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider backdrop-blur-md transition-all duration-200 group-hover:text-white group-hover:border-white/30 group-hover:bg-slate-800/80 whitespace-nowrap pointer-events-auto"
            style={{
              background: "rgba(0,0,0,0.55)",
              border: "1px solid rgba(255,255,255,0.15)",
              color: "#9fadb8",
              fontFamily: '"Inter", sans-serif',
            }}
          >
            <span>Details →</span>
            <span className="sr-only"> for {p.name}</span>
          </span>
        </div>
      </Link>

      {/* Body */}
      <div className="flex flex-col gap-4 p-6">
        {/* Name + Description */}
        <div>
          <Link href={`/shop/${p.id}`} className="block group/title">
            <h3
              className="font-bold tracking-tight mb-1 transition-colors duration-200 group-hover/title:text-cyan-300"
              style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.35rem", color: "#dfedf9" }}
            >
              {p.name}
            </h3>
          </Link>
          <p
            className="leading-relaxed line-clamp-2"
            style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.84rem", color: "#9fadb8" }}
          >
            {p.desc}
          </p>
        </div>


        {/* Price & Strikethrough Section */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.95rem", color: "#9fadb8", fontWeight: 600 }}>₹</span>
            <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.75rem", fontWeight: 800, color: "#72ddfd", letterSpacing: "-0.03em" }}>
              {p.price.toLocaleString("en-IN")}
            </span>
            <span style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: "#9fadb8" }}>/ {p.unit}</span>

            {/* Strikethrough Market Benchmark Price */}
            {hasDiscount && (
              <span
                className="line-through ml-1 text-xs md:text-sm font-semibold"
                style={{
                  color: "#94a3b8",
                  fontFamily: '"Space Grotesk", sans-serif',
                  textDecorationColor: "#ef4444",
                }}
                title="Srinagar Retail Market Benchmark"
              >
                ₹{p.originalPrice?.toLocaleString("en-IN")}
              </span>
            )}

            {/* Savings Tag */}
            {hasDiscount && (
              <span
                className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ml-1"
                style={{
                  background: "rgba(34,197,94,0.12)",
                  color: "#4ade80",
                  border: "1px solid rgba(34,197,94,0.3)",
                  fontFamily: '"Space Grotesk", sans-serif',
                }}
                title="Savings compared to Srinagar wet fish retail markets"
              >
                Save ₹{discountAmount} vs Market
              </span>
            )}
          </div>

          {/* Minimum Order Badge */}
          <span
            className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider flex-shrink-0"
            style={{
              background: "rgba(114,221,253,0.15)",
              color: "#72ddfd",
              border: "1px solid rgba(114,221,253,0.35)",
              fontFamily: '"Space Grotesk", sans-serif',
              boxShadow: "0 0 10px rgba(114,221,253,0.1)",
            }}
          >
            MIN. {effectiveMin} {p.unit}
          </span>
        </div>

        {/* Transparent Live-Weight & Cleaning Split Disclosure */}
        {isGutted && (
          <CleanedWeightDisclosure variant="badge" weightKg={qty} ratePerKg={p.price} />
        )}

        {/* Fresh Delivery Reassurance OR Paused Notice */}
        {pauseState.paused ? (
          <div className={`flex items-center gap-1.5 text-[11px] font-bold ${pauseState.mode === "snow_halt" ? "text-rose-300" : "text-amber-300"}`}>
            <span>{pauseState.mode === "snow_halt" ? "❄️" : "⏸️"}</span>
            <span>Express Delivery &amp; Online Ordering Paused</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-400">
            <span>🛵</span>
            <span>Express Fresh Delivery (16km Srinagar Zone)</span>
          </div>
        )}

        {/* Divider */}
        <div style={{ height: "1px", background: "rgba(61,74,83,0.5)" }} />

        {/* Qty + Add to Cart — OR — Paused / Closed / Out of Stock state */}
        {pauseState.paused ? (
          <div
            className="space-y-2.5 p-3.5 rounded-xl"
            style={{
              background: pauseState.mode === "snow_halt" ? "rgba(239,68,68,0.08)" : "rgba(245,158,11,0.08)",
              border: pauseState.mode === "snow_halt" ? "1px solid rgba(248,113,113,0.35)" : "1px solid rgba(251,191,36,0.35)",
            }}
          >
            <p
              style={{
                fontFamily: '"Space Grotesk", sans-serif',
                fontSize: "0.82rem",
                fontWeight: 700,
                color: pauseState.mode === "snow_halt" ? "#fda4af" : "#fcd34d",
                margin: 0,
              }}
            >
              {pauseState.mode === "snow_halt"
                ? "❄️ Heavy Snowfall — Add to Cart & Delivery Paused"
                : "⏸️ Express Delivery & Add to Cart Temporarily Paused"}
            </p>
            <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.73rem", color: "#cbd5e1", margin: 0, lineHeight: 1.5 }}>
              {pauseState.reason ? `${pauseState.reason}. ` : ""}
              Visit our <strong style={{ color: "#6ee7b7" }}>Live Vending Center in Malabagh (9 AM – 8 PM Daily)</strong> for instant walk-in counter pickup.
            </p>
            <a
              href="https://maps.app.goo.gl/6FT5iLk5n8mbKSRU9"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 w-full py-2.5 px-3 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-all"
              style={{
                fontFamily: '"Space Grotesk", sans-serif',
                background: "rgba(16,185,129,0.14)",
                border: "1px solid rgba(16,185,129,0.35)",
                color: "#6ee7b7",
                textDecoration: "none",
              }}
            >
              <span>📍</span> Visit Malabagh Live Counter
            </a>
          </div>
        ) : !isOpen && schedBlocked ? (
          <div
            className="space-y-2 p-3.5 rounded-xl"
            style={{
              background: "rgba(245,158,11,0.08)",
              border: "1px solid rgba(251,191,36,0.35)",
            }}
          >
            <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.82rem", fontWeight: 700, color: "#fcd34d", margin: 0 }}>
              🌧️ Closed &amp; Advance Scheduling Paused
            </p>
            <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.73rem", color: "#cbd5e1", margin: 0, lineHeight: 1.5 }}>
              Next-day scheduling is paused during inclement weather. Check back at 9:00 AM IST!
            </p>
          </div>
        ) : !isOpen ? (
          /* ── Store Closed: Schedule Pre-Order Mode ── */
          <div className="space-y-2.5">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "0.5rem 0.75rem",
                background: "rgba(58,173,204,0.12)",
                border: "1px solid rgba(114,221,253,0.3)",
                borderRadius: "10px",
              }}
            >
              <span className="text-sm">📅</span>
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.72rem", color: "#c4ebff", margin: 0, lineHeight: 1.4 }}>
                <strong>Schedule Order:</strong> Pre-order now for next-day harvest &amp; delivery!
              </p>
            </div>

            <div className="flex items-center gap-3">
              {/* Quantity control */}
              <div
                className="flex items-center rounded-xl overflow-hidden flex-shrink-0"
                style={{ background: "rgba(3,16,24,0.8)", border: "1px solid rgba(61,74,83,0.6)" }}
              >
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(effectiveMin, q - 1))}
                  disabled={qty <= effectiveMin}
                  className="flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  style={{ width: "38px", height: "40px", color: "#72ddfd" }}
                  aria-label="Decrease quantity"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
                <span
                  className="text-center font-bold"
                  style={{ minWidth: "52px", fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.85rem", color: "#dfedf9" }}
                >
                  {qty} {p.unit}
                </span>
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.min(maxStock, q + 1))}
                  disabled={qty >= maxStock}
                  className="flex items-center justify-center transition-colors duration-150 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                  style={{ width: "38px", height: "40px", color: "#72ddfd" }}
                  aria-label="Increase quantity"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
              </div>

              {/* Add to Cart button for scheduled delivery */}
              <button
                type="button"
                onClick={handleAdd}
                className="flex-1 relative overflow-hidden rounded-xl font-bold uppercase tracking-widest text-xs transition-all duration-200 active:scale-95 cursor-pointer"
                style={{
                  height: "40px",
                  fontFamily: '"Space Grotesk", sans-serif',
                  background: added ? "rgba(114,221,253,0.15)" : "linear-gradient(135deg, #3aadcc 0%, #72ddfd 100%)",
                  color: added ? "#72ddfd" : "#002730",
                  border: added ? "1px solid rgba(114,221,253,0.4)" : "none",
                  boxShadow: "0 0 20px rgba(114,221,253,0.3)",
                }}
              >
                {added ? "✓ Added to Cart!" : "📅 Schedule Order"}
              </button>
            </div>
          </div>
        ) : isOutOfStock ? (
          /* ── Out of Stock ── */
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              padding: "0.75rem 1rem",
              background: "rgba(239,68,68,0.06)",
              border: "1px solid rgba(239,68,68,0.25)",
              borderRadius: "12px",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
              <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <div>
              <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.82rem", fontWeight: 700, color: "#f87171", margin: 0 }}>
                Out of Stock for Today
              </p>
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.72rem", color: "#9fadb8", margin: 0 }}>
                All live aquarium harvest sold out. Please come back tomorrow at 9:00 AM!
              </p>
            </div>
          </div>
        ) : (
          /* ── Normal Add to Cart ── */
          <div className="flex items-center gap-3">
            {/* Quantity control */}
            <div
              className="flex items-center rounded-xl overflow-hidden flex-shrink-0"
              style={{ background: "rgba(3,16,24,0.8)", border: "1px solid rgba(61,74,83,0.6)" }}
            >
              <button
                onClick={() => setQty((q) => Math.max(effectiveMin, q - 1))}
                disabled={qty <= effectiveMin}
                className="flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ width: "38px", height: "40px", color: "#72ddfd" }}
                onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(114,221,253,0.1)")}
                onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
                aria-label="Decrease quantity"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              <span
                className="text-center font-bold"
                style={{ minWidth: "52px", fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.85rem", color: "#dfedf9" }}
              >
                {qty} {p.unit}
              </span>
              <button
                onClick={() => setQty((q) => Math.min(maxStock, q + 1))}
                disabled={qty >= maxStock}
                className="flex items-center justify-center transition-colors duration-150 disabled:opacity-30 disabled:cursor-not-allowed"
                style={{ width: "38px", height: "40px", color: "#72ddfd" }}
                onMouseEnter={(e) => {
                  if (qty < maxStock) (e.currentTarget as HTMLElement).style.background = "rgba(114,221,253,0.1)";
                }}
                onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
                aria-label="Increase quantity"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
            </div>

            {/* Add to Cart */}
            <button
              onClick={handleAdd}
              className="flex-1 relative overflow-hidden rounded-xl font-bold uppercase tracking-widest text-xs transition-all duration-200 active:scale-95"
              style={{
                height: "40px",
                fontFamily: '"Space Grotesk", sans-serif',
                background: added ? "rgba(114,221,253,0.15)" : "#3aadcc",
                color: added ? "#72ddfd" : "#002730",
                border: added ? "1px solid rgba(114,221,253,0.4)" : "1px solid transparent",
                boxShadow: added ? "none" : "0 0 20px rgba(58,173,204,0.35)",
              }}
              onMouseEnter={(e) => {
                if (!added) (e.currentTarget as HTMLElement).style.boxShadow = "0 0 30px rgba(58,173,204,0.55)";
              }}
              onMouseLeave={(e) => {
                if (!added) (e.currentTarget as HTMLElement).style.boxShadow = "0 0 20px rgba(58,173,204,0.35)";
              }}
            >
              {added ? "✓ Added to Cart" : "Add to Cart"}
            </button>
          </div>
        )}
      </div>

      {/* Ping animation for stock dot */}
      <style>{`
        @keyframes ping {
          75%, 100% { transform: scale(2); opacity: 0; }
        }
      `}</style>
    </div>
  );
}
