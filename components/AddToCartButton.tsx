"use client";

import { useState, useEffect } from "react";
import { useCart } from "@/context/CartContext";
import toast from "react-hot-toast";
import { calculateTroutNutrition } from "@/lib/nutrition";
import NutritionModal from "@/components/NutritionModal";
import CleanedWeightDisclosure from "@/components/CleanedWeightDisclosure";

type Props = {
  productId: string;
  productName: string;
  price: number;
  originalPrice?: number;
  unit: string;
  image: string;
  variant?: "primary" | "secondary";
  showDynamicPrice?: boolean;
  minQuantity?: number;
  maxQuantity?: number;
  deliveriesPaused?: boolean;
  pauseMode?: string;
  pauseReason?: string | null;
};

export default function AddToCartButton({
  productId,
  productName,
  price,
  originalPrice,
  unit,
  image,
  variant = "primary",
  showDynamicPrice = false,
  minQuantity = 1,
  maxQuantity = 99,
  deliveriesPaused = false,
  pauseMode = "auto",
  pauseReason = null,
}: Props) {
  const { addItem } = useCart();
  const effectiveMin = Math.max(1, Number(minQuantity) || 1);
  const effectiveMax = Math.max(effectiveMin, Number(maxQuantity) || 99);
  const [qty, setQty] = useState(() => Math.min(effectiveMax, effectiveMin));
  const [added, setAdded] = useState(false);
  const [showNutritionModal, setShowNutritionModal] = useState(false);
  const [pauseState, setPauseState] = useState({
    paused: Boolean(deliveriesPaused),
    mode: pauseMode,
    reason: pauseReason,
  });

  useEffect(() => {
    setPauseState({
      paused: Boolean(deliveriesPaused),
      mode: pauseMode,
      reason: pauseReason,
    });
  }, [deliveriesPaused, pauseMode, pauseReason]);

  useEffect(() => {
    let active = true;
    fetch("/api/store-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.weatherPolicy) return;
        setPauseState({
          paused: Boolean(data.weatherPolicy.deliveriesPaused || data.effectiveMaxRadiusKm === 0),
          mode: String(data.weatherPolicy.mode || "auto"),
          reason: data.weatherPolicy.pauseReason || null,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (minQuantity) {
      const min = Math.max(1, Number(minQuantity));
      setQty((prev) => (prev < min ? min : prev > effectiveMax ? effectiveMax : prev));
    }
  }, [minQuantity, effectiveMax]);

  const isTroutProduct = productId === "gutted-trout" || productId === "whole-trout" || unit.toLowerCase().includes("kg");
  const isGutted = productId === "gutted-trout" || productName.toLowerCase().includes("gutted");
  const currentQuantity = Math.min(effectiveMax, Math.max(effectiveMin, qty));
  const nutrition = calculateTroutNutrition(currentQuantity, isGutted);

  const handleAdd = () => {
    if (pauseState.paused) return;
    addItem({
      id: productId,
      name: productName,
      price,
      originalPrice,
      quantity: currentQuantity,
      unit,
      image,
      minQuantity: effectiveMin,
      maxQuantity: effectiveMax,
    });
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);

    if (isTroutProduct) {
      toast.custom(
        (t) => (
          <div
            className={`${
              t.visible ? "opacity-100 scale-100" : "opacity-0 scale-95"
            } max-w-md w-full bg-[#0a1b24] border border-cyan-500/40 shadow-2xl rounded-2xl pointer-events-auto p-4 transition-all duration-300`}
            style={{
              boxShadow: "0 20px 45px rgba(0, 0, 0, 0.7), 0 0 30px rgba(114, 221, 253, 0.25)",
            }}
          >
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-cyan-950/90 border border-cyan-500/40 flex items-center justify-center text-2xl flex-shrink-0">
                🐟
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <p className="text-xs font-bold text-cyan-300 font-['Space_Grotesk'] uppercase tracking-wider">
                    Added {currentQuantity} Kg Catch to Cart!
                  </p>
                  <span className="text-[10px] font-mono text-emerald-400 font-bold bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30 flex-shrink-0">
                    0g Carbs
                  </span>
                </div>
                <p className="text-sm font-extrabold text-white font-['Space_Grotesk']">
                  ⚡ ~{nutrition.proteinGrams}g Pure Protein &amp; ~{(nutrition.omega3Mg / 1000).toFixed(1)}g Omega-3
                </p>
                <p className="text-[11px] text-slate-300 mt-1 leading-snug">
                  {nutrition.headlineFact}
                </p>
              </div>
            </div>
          </div>
        ),
        { duration: 4500, position: "top-center" }
      );
    }
  };

  const hasDiscount = Boolean(originalPrice && originalPrice > price);
  const discountAmount = hasDiscount ? (originalPrice! - price) * qty : 0;
  const discountPercent = hasDiscount ? Math.round(((originalPrice! - price) / originalPrice!) * 100) : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Dynamic Price */}
      {showDynamicPrice && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span
              style={{
                fontFamily: '"Space Grotesk", sans-serif',
                fontSize: "0.95rem",
                color: "#9fadb8",
                fontWeight: 600,
              }}
            >
              ₹
            </span>
            <span
              style={{
                fontFamily: '"Space Grotesk", sans-serif',
                fontSize: "3rem",
                fontWeight: 800,
                letterSpacing: "-0.04em",
                color: "#72ddfd",
                lineHeight: 1,
              }}
            >
              {(price * qty).toLocaleString("en-IN")}
            </span>

            {/* Strikethrough Original Total */}
            {hasDiscount && (
              <span
                className="line-through text-lg font-semibold"
                style={{
                  color: "#64748b",
                  fontFamily: '"Space Grotesk", sans-serif',
                  textDecorationColor: "#ef4444",
                }}
              >
                ₹{(originalPrice! * qty).toLocaleString("en-IN")}
              </span>
            )}

            <span
              style={{
                fontFamily: '"Manrope", sans-serif',
                fontSize: "0.85rem",
                color: "#6a7782",
                marginLeft: "2px",
              }}
            >
              {qty === 1 ? `/ ${unit}` : `(${qty} ${unit} total)`}
            </span>
          </div>

          {/* Savings Pill */}
          {hasDiscount && (
            <div className="flex items-center gap-2">
              <span
                className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1"
                style={{
                  background: "rgba(34,197,94,0.15)",
                  color: "#4ade80",
                  border: "1px solid rgba(34,197,94,0.35)",
                  fontFamily: '"Space Grotesk", sans-serif',
                }}
              >
                ✓ Save ₹{discountAmount.toLocaleString("en-IN")} ({discountPercent}% OFF)
              </span>
              <span className="text-xs text-slate-500 font-mono">
                (Original: ₹{originalPrice}/kg → Special: ₹{price}/kg)
              </span>
            </div>
          )}

          {isGutted && (
            <CleanedWeightDisclosure variant="inline" weightKg={currentQuantity} ratePerKg={price} />
          )}
        </div>
      )}

      {/* Quantity selector OR Paused Notice */}
      {pauseState.paused ? (
        <div
          className="p-4 rounded-2xl space-y-3"
          style={{
            background: pauseState.mode === "snow_halt" ? "rgba(239,68,68,0.10)" : "rgba(245,158,11,0.10)",
            border: pauseState.mode === "snow_halt" ? "1.5px solid rgba(248,113,113,0.45)" : "1.5px solid rgba(251,191,36,0.45)",
          }}
        >
          <div className="flex items-start gap-3">
            <span className="text-xl leading-none">{pauseState.mode === "snow_halt" ? "❄️" : "⏸️"}</span>
            <div>
              <p
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "0.95rem",
                  fontWeight: 800,
                  color: pauseState.mode === "snow_halt" ? "#fda4af" : "#fcd34d",
                  margin: "0 0 4px",
                }}
              >
                {pauseState.mode === "snow_halt"
                  ? "Heavy Snowfall — Online Ordering & Delivery Paused"
                  : "Express Deliveries & Online Ordering Temporarily Paused"}
              </p>
              <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: "#cbd5e1", margin: 0, lineHeight: 1.55 }}>
                {pauseState.reason ? `${pauseState.reason}. ` : ""}
                Please check back once weather &amp; roads clear, or visit our <strong style={{ color: "#6ee7b7" }}>Live Vending Center in Malabagh (Open Daily 9 AM – 8 PM)</strong> for instant walk-in pickup.
              </p>
            </div>
          </div>
          <a
            href="https://maps.app.goo.gl/6FT5iLk5n8mbKSRU9"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 w-full py-3 rounded-xl font-bold uppercase tracking-wider text-xs transition-all"
            style={{
              fontFamily: '"Space Grotesk", sans-serif',
              background: "rgba(16,185,129,0.16)",
              border: "1px solid rgba(16,185,129,0.4)",
              color: "#6ee7b7",
              textDecoration: "none",
            }}
          >
            <span>📍</span> Get Directions to Malabagh Live Counter
          </a>
        </div>
      ) : (
        <div className="flex items-center gap-4">
          <div
            className="flex items-center rounded-xl overflow-hidden"
            style={{
              background: "rgba(3,16,24,0.8)",
              border: "1px solid rgba(61,74,83,0.6)",
            }}
          >
            <button
              onClick={() => setQty((q) => Math.max(effectiveMin, q - 1))}
              disabled={qty <= effectiveMin}
              className="flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ width: "44px", height: "44px", color: "#72ddfd" }}
              onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(114,221,253,0.1)")}
              onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
              aria-label="Decrease quantity"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
            <span
              style={{
                minWidth: "70px",
                textAlign: "center",
                fontFamily: '"Space Grotesk", sans-serif',
                fontWeight: 700,
                fontSize: "0.95rem",
                color: "#dfedf9",
              }}
            >
              {qty} {unit}
            </span>
            <button
              onClick={() => setQty((q) => Math.min(effectiveMax, q + 1))}
              disabled={qty >= effectiveMax}
              className="flex items-center justify-center transition-colors duration-150 disabled:opacity-30 disabled:cursor-not-allowed"
              style={{ width: "44px", height: "44px", color: "#72ddfd" }}
              onMouseEnter={(e) => {
                if (qty < effectiveMax) (e.currentTarget as HTMLElement).style.background = "rgba(114,221,253,0.1)";
              }}
              onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
              aria-label="Increase quantity"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
          </div>

          <span
            style={{
              fontFamily: '"Manrope", sans-serif',
              fontSize: "0.8rem",
              color: effectiveMin > 1 ? "#72ddfd" : "#6a7782",
              fontWeight: effectiveMin > 1 ? 600 : 400,
            }}
          >
            Min. {effectiveMin} {unit}
          </span>
        </div>
      )}

      {/* Live Fact-Checked Nutrition Yield Pill */}
      {isTroutProduct && (
        <div
          className="p-3.5 rounded-2xl transition-all duration-300"
          style={{
            background: "linear-gradient(135deg, rgba(16,33,44,0.9) 0%, rgba(13,40,55,0.75) 100%)",
            border: "1px solid rgba(114,221,253,0.22)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
          }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-cyan-300 font-['Space_Grotesk'] uppercase tracking-wider flex items-center gap-1.5">
              <span>🧬</span> {currentQuantity} Kg Catch Nutritional Yield
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-emerald-400 font-mono font-bold bg-emerald-950/70 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                Fact-Checked
              </span>
              <button
                type="button"
                onClick={() => setShowNutritionModal(true)}
                className="relative flex items-center justify-center w-5 h-5 rounded-full bg-gradient-to-tr from-cyan-400 to-teal-300 text-slate-950 font-black text-[11px] shadow-[0_0_12px_rgba(114,221,253,0.7)] hover:shadow-[0_0_18px_rgba(114,221,253,0.9)] hover:scale-110 active:scale-95 transition-all cursor-pointer ring-1 ring-cyan-200"
                title="The Nutrition Game: Click to view complete science breakdown"
                aria-label="View Nutrition Science Breakdown"
              >
                <span className="leading-none select-none">!</span>
                <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center py-1">
            <div className="bg-slate-950/70 rounded-xl p-2 border border-slate-800/80">
              <span className="text-[10px] text-slate-400 block uppercase font-mono tracking-tight">Pure Protein</span>
              <strong className="text-base text-cyan-300 font-bold font-['Space_Grotesk']">
                ~{nutrition.proteinGrams}g
              </strong>
              <span className="text-[9px] text-emerald-400 block">≈ {nutrition.wholeEggEquivalent} Whole Eggs</span>
            </div>

            <div className="bg-slate-950/70 rounded-xl p-2 border border-slate-800/80">
              <span className="text-[10px] text-slate-400 block uppercase font-mono tracking-tight">EPA + DHA</span>
              <strong className="text-base text-emerald-400 font-bold font-['Space_Grotesk']">
                ~{(nutrition.omega3Mg / 1000).toFixed(1)}g
              </strong>
              <span className="text-[9px] text-slate-400 block">Omega-3s</span>
            </div>

            <div className="bg-slate-950/70 rounded-xl p-2 border border-slate-800/80">
              <span className="text-[10px] text-slate-400 block uppercase font-mono tracking-tight">Natural D3</span>
              <strong className="text-base text-amber-300 font-bold font-['Space_Grotesk']">
                ~{nutrition.vitaminDIU.toLocaleString("en-IN")} IU
              </strong>
              <span className="text-[9px] text-slate-400 block">Immunity</span>
            </div>
          </div>

          <div
            onClick={() => setShowNutritionModal(true)}
            className="mt-2 p-2 rounded-xl bg-cyan-950/30 hover:bg-cyan-950/60 border border-cyan-500/20 hover:border-cyan-500/40 transition-all cursor-pointer group flex items-center justify-between gap-2"
            title="Click to explore the complete Nutrition Game flash card"
          >
            <p className="text-[11px] text-slate-300 leading-snug">
              ⚡ {nutrition.headlineFact}
            </p>
            <span className="flex-shrink-0 flex items-center gap-1 text-[10px] font-mono font-bold text-cyan-300 group-hover:text-cyan-200 underline">
              <span>Explore</span>
              <span className="w-3.5 h-3.5 rounded-full bg-cyan-400 text-slate-950 flex items-center justify-center font-black text-[9px]">!</span>
            </span>
          </div>
        </div>
      )}

      {/* Add to cart button */}
      {pauseState.paused ? (
        <button
          type="button"
          disabled
          className="w-full rounded-xl font-bold uppercase tracking-widest text-sm cursor-not-allowed opacity-60"
          style={{
            height: "52px",
            fontFamily: '"Space Grotesk", sans-serif',
            background: "rgba(51,65,85,0.45)",
            color: "#cbd5e1",
            border: "1px solid rgba(148,163,184,0.3)",
          }}
        >
          {pauseState.mode === "snow_halt" ? "❄️ Online Ordering Paused (Snowfall)" : "⏸️ Online Ordering Paused"}
        </button>
      ) : variant === "primary" ? (
        <button
          onClick={handleAdd}
          className="relative overflow-hidden rounded-xl font-bold uppercase tracking-widest text-sm transition-all duration-200 active:scale-[0.98] w-full"
          style={{
            height: "52px",
            fontFamily: '"Space Grotesk", sans-serif',
            background: added ? "rgba(114,221,253,0.12)" : "#3aadcc",
            color: added ? "#72ddfd" : "#002730",
            border: added ? "1px solid rgba(114,221,253,0.35)" : "1px solid transparent",
            boxShadow: added ? "none" : "0 0 28px rgba(58,173,204,0.4), 0 4px 16px rgba(0,0,0,0.2)",
            transition: "all 0.2s ease",
          }}
          onMouseEnter={(e) => {
            if (!added) (e.currentTarget as HTMLElement).style.boxShadow = "0 0 40px rgba(58,173,204,0.6), 0 4px 16px rgba(0,0,0,0.3)";
          }}
          onMouseLeave={(e) => {
            if (!added) (e.currentTarget as HTMLElement).style.boxShadow = "0 0 28px rgba(58,173,204,0.4), 0 4px 16px rgba(0,0,0,0.2)";
          }}
        >
          {/* Shimmer */}
          {!added && (
            <div
              className="absolute inset-0 opacity-0 hover:opacity-100 transition-opacity duration-300"
              style={{
                background: "linear-gradient(105deg, transparent 40%, rgba(255,255,255,0.18) 50%, transparent 60%)",
              }}
            />
          )}
          <span className="relative z-10">
            {added ? "✓ Added to Cart" : "Add to Cart"}
          </span>
        </button>
      ) : (
        <button
          onClick={handleAdd}
          className="w-full rounded-xl font-bold uppercase tracking-widest text-sm transition-all duration-200 active:scale-[0.98]"
          style={{
            height: "52px",
            fontFamily: '"Space Grotesk", sans-serif',
            background: "rgba(114,221,253,0.07)",
            color: "#72ddfd",
            border: "1px solid rgba(114,221,253,0.2)",
          }}
          onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(114,221,253,0.14)")}
          onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "rgba(114,221,253,0.07)")}
        >
          {added ? "✓ Added" : "Add to Selection"}
        </button>
      )}

      {/* Immersive Nutrition Science Flash Card */}
      {isTroutProduct && (
        <NutritionModal
          isOpen={showNutritionModal}
          onClose={() => setShowNutritionModal(false)}
          kg={currentQuantity}
          isGutted={isGutted}
        />
      )}
    </div>
  );
}
