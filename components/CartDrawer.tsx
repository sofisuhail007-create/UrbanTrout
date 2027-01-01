"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useCart } from "@/context/CartContext";
import { usePathname } from "next/navigation";
import { getBusinessHoursInfo } from "@/lib/businessHours";
import { calculateTroutNutrition } from "@/lib/nutrition";
import NutritionModal from "@/components/NutritionModal";
import CleanedWeightDisclosure from "@/components/CleanedWeightDisclosure";
import {
  HoldToConfirmButton,
  RollingNumber,
  captureSharedOrigin,
} from "@/components/ui/MotionPrimitives";
import { SiteIcon } from "@/components/ui/SiteIcon";

const C = {
  bg: "#031018", bgHigh: "#10212c", bgHighest: "#152834",
  primary: "#72ddfd", primaryCont: "#3aadcc", onPrimCont: "#002730",
  onSurface: "#dfedf9", onSurfVar: "#9fadb8", outline: "#6a7782", outlineVar: "#3d4a53",
};

export default function CartDrawer() {
  const { isOpen, closeCart, items, removeItem, updateQuantity, clearCart, total, totalSavings, aquariumStockKg } = useCart();
  const pathname = usePathname();
  const [storeStatus, setStoreStatus] = useState(() => getBusinessHoursInfo());
  const [deliveriesPaused, setDeliveriesPaused] = useState(false);
  const [pauseMode, setPauseMode] = useState<string>("auto");
  const [isBadWeather, setIsBadWeather] = useState(false);
  const [canScheduleWhenClosed, setCanScheduleWhenClosed] = useState(true);
  const [showNutritionModal, setShowNutritionModal] = useState(false);

  const totalTroutKg = items
    .filter((i) => i.id === "gutted-trout" || i.id === "whole-trout" || i.unit.toLowerCase().includes("kg"))
    .reduce((sum, i) => sum + i.quantity, 0);
  const guttedCartItems = items.filter(
    (i) => i.id === "gutted-trout" || i.name.toLowerCase().includes("gutted")
  );
  const guttedCartKg = guttedCartItems.reduce((sum, i) => sum + i.quantity, 0);
  const guttedCartRate = guttedCartItems[0]?.price || 580;

  const cartNutrition = calculateTroutNutrition(totalTroutKg, true);

  useEffect(() => {
    fetch("/api/store-status", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (data && typeof data.isOpen === "boolean") {
          setStoreStatus({
            isOpen: data.isOpen,
            isFridayMaintenance: Boolean(data.isFridayMaintenance),
            isFarmMaintenance: Boolean(data.farmMaintenanceActive),
            allowFridayOrders: Boolean(data.allowFridayOrders),
            closedReason: data.closedReason,
            nextOpenLabel: data.nextOpenLabel || "",
            nextOpenISO: data.nextOpenISO || "",
            currentISTHour: 0,
            currentISTMinute: 0,
            currentISTDay: 0,
          });
          setDeliveriesPaused(Boolean(data.weatherPolicy?.deliveriesPaused || data.effectiveMaxRadiusKm === 0));
          setPauseMode(String(data.weatherPolicy?.mode || "auto"));
          setIsBadWeather(Boolean(data.weatherPolicy?.isBadWeather));
          setCanScheduleWhenClosed(data.canSchedule !== false);
        }
      })
      .catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    if (pathname.startsWith("/admin")) return;
    const root = document.documentElement;
    if (isOpen || showNutritionModal) {
      root.setAttribute("data-store-overlay-open", "true");
    } else {
      root.removeAttribute("data-store-overlay-open");
    }
    return () => {
      root.removeAttribute("data-store-overlay-open");
    };
  }, [isOpen, showNutritionModal, pathname]);

  if (pathname.startsWith("/admin")) return null;

  return (
    <>
      {/* Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-[55] transition-opacity"
          style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
          onClick={closeCart}
        />
      )}

      {/* Drawer */}
      <aside
        className={`ut-liquid-glass fixed right-0 top-0 h-full z-[60] flex flex-col transition-transform duration-500 ease-in-out !border-y-0 !border-r-0 !rounded-none ${isOpen ? "translate-x-0" : "translate-x-full"}`}
        style={{
          width: "100%",
          maxWidth: "420px",
          boxShadow: "-12px 0 48px rgba(0,0,0,0.6)",
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5" style={{ borderBottom: `1px solid rgba(61,74,83,0.4)` }}>
          <div>
            <h2 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.15rem", fontWeight: 800, color: C.primary, margin: 0, letterSpacing: "-0.02em" }}>
              Your Selection
            </h2>
            <p style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.2em", textTransform: "uppercase", color: C.onSurfVar, margin: "4px 0 0" }}>
              Premium Srinagar Stock
            </p>
          </div>
          <div className="flex items-center gap-2">
            {items.length > 0 && (
              <HoldToConfirmButton
                onConfirm={() => clearCart()}
                holdingLabel="Hold..."
                confirmedLabel="Cleared"
                holdMs={800}
                progressColorClassName="bg-rose-500/35"
                barColorClassName="bg-rose-400"
                title="Hold to clear your entire selection"
                className="px-2.5 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase tracking-wider text-rose-300 border border-rose-500/30 bg-rose-950/30 hover:bg-rose-950/55 cursor-pointer"
              >
                Clear Cart
              </HoldToConfirmButton>
            )}
            <button
              onClick={closeCart}
            className="flex items-center justify-center rounded-xl transition-colors"
            style={{ width: "38px", height: "38px", border: `1px solid rgba(61,74,83,0.5)`, color: C.onSurfVar, background: "transparent" }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.background = "rgba(239,68,68,0.1)";
              (e.currentTarget as HTMLElement).style.borderColor = "rgba(239,68,68,0.3)";
              (e.currentTarget as HTMLElement).style.color = "#f87171";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.background = "transparent";
              (e.currentTarget as HTMLElement).style.borderColor = "rgba(61,74,83,0.5)";
              (e.currentTarget as HTMLElement).style.color = C.onSurfVar;
            }}
            aria-label="Close cart"
          >
            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
          </div>
        </div>

        {/* Items */}
        <div className="flex-grow overflow-y-auto px-6 py-5 space-y-4">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center gap-4">
              <div style={{ width: "72px", height: "72px", borderRadius: "50%", background: "rgba(114,221,253,0.06)", border: `1px solid rgba(114,221,253,0.12)`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <svg width="32" height="32" fill="none" stroke={C.primary} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" style={{ opacity: 0.5 }}>
                  <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" />
                  <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                </svg>
              </div>
              <div>
                <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.9rem", fontWeight: 600, color: C.onSurfVar, marginBottom: "4px" }}>Your cart is empty</p>
                <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.8rem", color: C.outline }}>Add fresh trout to get started.</p>
              </div>
              <Link
                href="/shop"
                onClick={closeCart}
                style={{
                  display: "inline-block",
                  padding: "10px 24px",
                  borderRadius: "10px",
                  background: C.primaryCont,
                  color: C.onPrimCont,
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  textDecoration: "none",
                  marginTop: "4px",
                }}
              >
                Browse Products
              </Link>
            </div>
          ) : (
            items.map((item) => {
              const hasItemDiscount = Boolean(item.originalPrice && item.originalPrice > item.price);
              const unitSavings = hasItemDiscount ? (item.originalPrice! - item.price) : 0;
              const itemSavings = hasItemDiscount ? unitSavings * item.quantity : 0;

              const isAquarium = item.id === "gutted-trout" || item.id === "whole-trout";
              const otherAquariumQty = items
                .filter((i) => (i.id === "gutted-trout" || i.id === "whole-trout") && i.id !== item.id)
                .reduce((sum, i) => sum + i.quantity, 0);
              const maxStock = aquariumStockKg !== null && isAquarium
                ? Math.floor(aquariumStockKg)
                : (item.maxQuantity || 99);
              const canIncrease = isAquarium
                ? (item.quantity + otherAquariumQty) < maxStock
                : item.quantity < maxStock;

              return (
                <div
                  key={item.id}
                  className="flex gap-3 p-4 rounded-2xl"
                  style={{ background: "rgba(16,33,44,0.8)", border: `1px solid rgba(61,74,83,0.4)` }}
                >
                  {/* Image */}
                  <div style={{ width: "60px", height: "60px", borderRadius: "10px", overflow: "hidden", flexShrink: 0, border: `1px solid rgba(61,74,83,0.4)` }}>
                    <img src={item.image} alt={item.name} className="w-full h-full object-cover" />
                  </div>

                  {/* Info */}
                  <div className="flex-grow">
                    <div className="flex justify-between items-start mb-1">
                      <h4 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.85rem", fontWeight: 700, color: C.onSurface, lineHeight: 1.2 }}>{item.name}</h4>
                      <button
                        onClick={() => removeItem(item.id)}
                        className="flex items-center justify-center transition-colors ml-2 flex-shrink-0"
                        style={{ color: C.outline, width: "22px", height: "22px" }}
                        onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = "#f87171")}
                        onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = C.outline)}
                        aria-label="Remove item"
                      >
                        <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24">
                          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    </div>

                    {/* Price and Original Strikethrough */}
                    <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                      <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.85rem", fontWeight: 700, color: C.primary }}>
                        ₹{item.price} / {item.unit}
                      </span>
                      {hasItemDiscount && (
                        <span
                          className="line-through text-xs font-semibold"
                          style={{ color: "#64748b", fontFamily: '"Space Grotesk", sans-serif', textDecorationColor: "#ef4444" }}
                        >
                          ₹{item.originalPrice}
                        </span>
                      )}
                      {hasItemDiscount && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                          Save ₹{itemSavings}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between">
                      <div className="flex items-center rounded-lg overflow-hidden" style={{ border: `1px solid rgba(61,74,83,0.5)`, background: "rgba(3,16,24,0.6)" }}>
                        <button
                          onClick={() => updateQuantity(item.id, item.quantity - 1)}
                          disabled={item.quantity <= (item.minQuantity || 1)}
                          className="flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          style={{ width: "28px", height: "28px", color: C.primary }}
                        >
                          <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12" /></svg>
                        </button>
                        <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "12px", fontWeight: 700, color: C.onSurface, minWidth: "32px", textAlign: "center" }}>
                          {item.quantity} {item.unit}
                        </span>
                        <button
                          onClick={() => updateQuantity(item.id, item.quantity + 1)}
                          disabled={!canIncrease}
                          className="flex items-center justify-center transition-colors disabled:opacity-20 disabled:cursor-not-allowed"
                          style={{ width: "28px", height: "28px", color: C.primary }}
                          title={!canIncrease ? "Maximum available stock reached" : "Increase"}
                        >
                          <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                        </button>
                      </div>
                      <span style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.9rem", fontWeight: 800, color: C.primary }}>
                        <RollingNumber value={item.price * item.quantity} prefix="₹" />
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {/* Catch Nutritional Powerhouse (Interactive Fact Check inside scroll area) */}
          {items.length > 0 && totalTroutKg > 0 && (
            <div
              className="p-3.5 rounded-2xl transition-all duration-300 mt-2"
              style={{
                background: "linear-gradient(135deg, rgba(8,27,38,0.95) 0%, rgba(13,38,52,0.85) 100%)",
                border: "1px solid rgba(114,221,253,0.28)",
                boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
              }}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-cyan-300 font-['Space_Grotesk'] uppercase tracking-wider flex items-center gap-1.5">
                  <SiteIcon name="dna" className="w-3.5 h-3.5" />
                  <span>{totalTroutKg} Kg Catch Nutritional Yield</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono text-emerald-400 font-bold bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
                    Fact-Checked
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      captureSharedOrigin(e, "nutrition-modal");
                      setShowNutritionModal(true);
                    }}
                    className="relative flex items-center justify-center w-5 h-5 rounded-full bg-gradient-to-tr from-cyan-400 to-teal-300 text-slate-950 font-black text-[11px] shadow-[0_0_12px_rgba(114,221,253,0.7)] hover:shadow-[0_0_18px_rgba(114,221,253,0.9)] hover:scale-110 active:scale-95 transition-all cursor-pointer ring-1 ring-cyan-200"
                    title="The Nutrition Game: Click to view complete science breakdown"
                    aria-label="View Nutrition Science Breakdown"
                  >
                    <span className="leading-none select-none">!</span>
                    <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-center py-1">
                <div className="bg-slate-950/70 p-2 rounded-xl border border-slate-800/80">
                  <span className="text-[10px] text-slate-400 block font-mono uppercase tracking-tight">Pure Protein</span>
                  <strong className="text-sm sm:text-base text-cyan-300 font-bold font-['Space_Grotesk']">
                    ~{cartNutrition.proteinGrams}g
                  </strong>
                  <span className="text-[9px] text-emerald-400 block">≈ {cartNutrition.wholeEggEquivalent} Whole Eggs</span>
                </div>

                <div className="bg-slate-950/70 p-2 rounded-xl border border-slate-800/80">
                  <span className="text-[10px] text-slate-400 block font-mono uppercase tracking-tight">EPA + DHA</span>
                  <strong className="text-sm sm:text-base text-emerald-400 font-bold font-['Space_Grotesk']">
                    ~{(cartNutrition.omega3Mg / 1000).toFixed(1)}g
                  </strong>
                  <span className="text-[9px] text-slate-400 block">Omega-3s</span>
                </div>

                <div className="bg-slate-950/70 p-2 rounded-xl border border-slate-800/80">
                  <span className="text-[10px] text-slate-400 block font-mono uppercase tracking-tight">Natural D3</span>
                  <strong className="text-sm sm:text-base text-amber-300 font-bold font-['Space_Grotesk']">
                    ~{cartNutrition.vitaminDIU.toLocaleString("en-IN")} IU
                  </strong>
                  <span className="text-[9px] text-slate-400 block">Immunity</span>
                </div>
              </div>

              <div
                onClick={(e) => {
                  captureSharedOrigin(e, "nutrition-modal");
                  setShowNutritionModal(true);
                }}
                className="mt-2 p-2 rounded-xl bg-cyan-950/40 hover:bg-cyan-950/70 border border-cyan-500/25 hover:border-cyan-500/40 transition-all cursor-pointer group flex items-center justify-between gap-2"
                title="Click to explore the complete Nutrition Game flash card"
              >
                <p className="text-[11px] text-slate-300 leading-snug flex items-start gap-1.5">
                  <SiteIcon name="zap" className="w-3.5 h-3.5 text-cyan-300 mt-0.5" />
                  <span><strong>Fact Check:</strong> {cartNutrition.headlineFact}</span>
                </p>
                <span className="flex-shrink-0 flex items-center gap-1 text-[10px] font-mono font-bold text-cyan-300 group-hover:text-cyan-200 underline">
                  <span>Explore</span>
                  <span className="w-3.5 h-3.5 rounded-full bg-cyan-400 text-slate-950 flex items-center justify-center font-black text-[9px]">!</span>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div className="px-5 py-4 space-y-3" style={{ borderTop: `1px solid rgba(61,74,83,0.4)`, background: "rgba(6,21,30,0.98)" }}>
            {/* Transparent Live-Weight & Cleaning Split for Cleaned & Gutted Items */}
            {guttedCartKg > 0 && (
              <CleanedWeightDisclosure variant="badge" weightKg={guttedCartKg} ratePerKg={guttedCartRate} />
            )}

            {/* Total Savings Banner */}
            {totalSavings > 0 && (
              <div
                className="flex items-center justify-between px-3.5 py-2 rounded-xl text-xs font-bold"
                style={{
                  background: "rgba(34,197,94,0.12)",
                  border: "1px solid rgba(34,197,94,0.35)",
                  color: "#4ade80",
                  fontFamily: '"Space Grotesk", sans-serif',
                }}
              >
                <span className="flex items-center gap-1.5">
                  <SiteIcon name="sparkles" className="w-3.5 h-3.5" />
                  <span>You Save on This Order:</span>
                </span>
                <RollingNumber value={totalSavings} prefix="₹" className="text-sm font-bold" />
              </div>
            )}

            {/* Delivery Assurance / Pause Status */}
            {deliveriesPaused ? (
              <div
                className="flex items-center justify-between px-3.5 py-2 rounded-xl text-xs font-semibold"
                style={{
                  background: pauseMode === "snow_halt" ? "rgba(239,68,68,0.14)" : "rgba(245,158,11,0.14)",
                  border: pauseMode === "snow_halt" ? "1px solid rgba(248,113,113,0.4)" : "1px solid rgba(251,191,36,0.4)",
                  color: pauseMode === "snow_halt" ? "#fda4af" : "#fcd34d",
                  fontFamily: '"Space Grotesk", sans-serif',
                }}
              >
                <span className="flex items-center gap-1.5">
                  <SiteIcon name={pauseMode === "snow_halt" ? "snowflake" : "pause"} className="w-3.5 h-3.5" />
                  <span>All Express Deliveries Paused</span>
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  Pickup Open
                </span>
              </div>
            ) : (
              <div
                className="flex items-center justify-between px-3.5 py-2 rounded-xl text-xs font-semibold"
                style={{
                  background: "rgba(16,185,129,0.12)",
                  border: "1px solid rgba(16,185,129,0.35)",
                  color: "#34d399",
                  fontFamily: '"Space Grotesk", sans-serif',
                }}
              >
                <span className="flex items-center gap-1.5">
                  <SiteIcon name="truck" className="w-3.5 h-3.5" />
                  <span>Delivery (16km Srinagar Zone):</span>
                </span>
                <span className="text-[11px] font-black uppercase tracking-wider bg-emerald-500/25 px-2 py-0.5 rounded-full text-emerald-300">
                  FREE TIERS AVAILABLE
                </span>
              </div>
            )}

            {/* Subtotal */}
            <div className="flex justify-between items-center pt-0.5">
              <div>
                <p style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.2em", textTransform: "uppercase", color: C.outline, marginBottom: "2px" }}>
                  Product Total
                </p>
                <h3 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "1.65rem", fontWeight: 800, color: C.primary, letterSpacing: "-0.04em", lineHeight: 1 }}>
                  <RollingNumber value={total} prefix="₹" flashOnChange />
                </h3>
              </div>
              <div style={{ textAlign: "right" }}>
                <p style={{ fontFamily: '"Inter", sans-serif', fontSize: "9px", letterSpacing: "0.1em", textTransform: "uppercase", color: C.outline, marginBottom: "2px" }}>
                  Packaging
                </p>
                <p style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: "0.85rem", fontWeight: 700, color: "#34d399" }}>FREE Bio-Thermal</p>
              </div>
            </div>

            {/* Store Status Notification */}
            {deliveriesPaused ? (
              <div
                className="p-2.5 rounded-xl text-xs flex items-center gap-2.5"
                style={{
                  background: pauseMode === "snow_halt" ? "rgba(239,68,68,0.14)" : "rgba(245,158,11,0.14)",
                  border: pauseMode === "snow_halt" ? "1px solid rgba(248,113,113,0.4)" : "1px solid rgba(251,191,36,0.4)",
                  color: "#e2e8f0",
                  fontFamily: '"Manrope", sans-serif',
                }}
              >
                <SiteIcon name={pauseMode === "snow_halt" ? "snowflake" : "pause"} className="w-4 h-4 shrink-0" />
                <span className="leading-tight font-medium text-[11px]">
                  Online delivery checkout is paused right now. Visit our{" "}
                  <strong className="text-emerald-300">Malabagh Live Counter (9 AM – 8 PM)</strong> for walk-in pickup!
                </span>
              </div>
            ) : !storeStatus.isOpen && (isBadWeather || !canScheduleWhenClosed) ? (
              <div
                className="p-2.5 rounded-xl text-xs flex items-center gap-2.5"
                style={{
                  background: "rgba(245,158,11,0.14)",
                  border: "1px solid rgba(251,191,36,0.4)",
                  color: "#fde68a",
                  fontFamily: '"Manrope", sans-serif',
                }}
              >
                <SiteIcon name="rain" className="w-4 h-4 shrink-0" />
                <span className="leading-tight font-medium text-[11px]">
                  Advance scheduling is paused during inclement weather. Please check back during open hours (9 AM – 8 PM)!
                </span>
              </div>
            ) : !storeStatus.isOpen && (
              <div
                className="p-2.5 rounded-xl text-xs flex items-center gap-2.5"
                style={{
                  background: "rgba(58,173,204,0.15)",
                  border: "1px solid rgba(114,221,253,0.35)",
                  color: "#72ddfd",
                  fontFamily: '"Manrope", sans-serif',
                }}
              >
                <SiteIcon name="calendar" className="w-4 h-4 shrink-0" />
                <span className="leading-tight font-medium text-[11px]">
                  Farm operations paused · <strong>Pre-order for {storeStatus.nextOpenLabel || "tomorrow"} delivery</strong> &amp; select your time slot at checkout!
                </span>
              </div>
            )}

            {deliveriesPaused || (!storeStatus.isOpen && (isBadWeather || !canScheduleWhenClosed)) || aquariumStockKg === 0 ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled
                  className="flex items-center justify-center gap-2 w-full font-bold uppercase tracking-widest opacity-55 cursor-not-allowed"
                  style={{
                    height: "48px",
                    borderRadius: "12px",
                    background: "rgba(51,65,85,0.5)",
                    color: "#cbd5e1",
                    fontFamily: '"Space Grotesk", sans-serif',
                    fontSize: "0.78rem",
                    border: "1px solid rgba(148,163,184,0.3)",
                  }}
                >
                  {deliveriesPaused ? (
                    <span className="inline-flex items-center gap-2">
                      <SiteIcon name={pauseMode === "snow_halt" ? "snowflake" : "pause"} className="w-4 h-4" />
                      <span>{pauseMode === "snow_halt" ? "Online Checkout Paused (Snowfall)" : "Online Checkout Paused"}</span>
                    </span>
                  ) : aquariumStockKg === 0 ? (
                    <span>Sold Out for Today</span>
                  ) : (
                    <span>Advance Scheduling Paused</span>
                  )}
                </button>
                <a
                  href="https://maps.app.goo.gl/6FT5iLk5n8mbKSRU9"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={closeCart}
                  className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl font-bold uppercase tracking-wider text-[11px]"
                  style={{
                    fontFamily: '"Space Grotesk", sans-serif',
                    background: "rgba(16,185,129,0.14)",
                    border: "1px solid rgba(16,185,129,0.35)",
                    color: "#6ee7b7",
                    textDecoration: "none",
                  }}
                >
                  <SiteIcon name="mapPin" className="w-3.5 h-3.5" />
                  <span>Visit Malabagh Live Counter</span>
                </a>
              </div>
            ) : (
              <Link
                href="/checkout"
                onClick={closeCart}
                className="flex items-center justify-center gap-2 w-full font-bold uppercase tracking-widest transition-all active:scale-[0.98]"
                style={{
                  height: "48px",
                  borderRadius: "12px",
                  background: !storeStatus.isOpen ? "linear-gradient(135deg, #059669 0%, #10b981 100%)" : C.primaryCont,
                  color: !storeStatus.isOpen ? "#ffffff" : C.onPrimCont,
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "0.82rem",
                  textDecoration: "none",
                  boxShadow: !storeStatus.isOpen ? "0 0 24px rgba(16,185,129,0.4)" : "0 0 24px rgba(58,173,204,0.35)",
                }}
              >
                {!storeStatus.isOpen ? (
                  <span className="inline-flex items-center gap-2">
                    <SiteIcon name="calendar" className="w-4 h-4" />
                    <span>Schedule Delivery Slot</span>
                  </span>
                ) : (
                  "Proceed to Checkout"
                )}
                <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                </svg>
              </Link>
            )}
          </div>
        )}
      </aside>

      {/* Immersive Nutrition Game Explanation Flash Card */}
      <NutritionModal
        isOpen={showNutritionModal}
        onClose={() => setShowNutritionModal(false)}
        kg={totalTroutKg || 2}
        isGutted={true}
      />
    </>
  );
}
