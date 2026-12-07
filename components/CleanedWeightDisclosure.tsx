"use client";

import { computeGuttedYieldSummary } from "@/lib/invoiceBreakdown";

interface CleanedWeightDisclosureProps {
  weightKg?: number;
  ratePerKg?: number;
  variant?: "badge" | "inline" | "card";
}

/** Displays live-weight billing split (₹540/kg fish + ₹40/kg cleaning) and 15–20% visceral loss pan-ready yield. */
export default function CleanedWeightDisclosure({
  weightKg = 1,
  ratePerKg = 580,
  variant = "inline",
}: CleanedWeightDisclosureProps) {
  const s = computeGuttedYieldSummary(weightKg, ratePerKg);
  if (s.cleaningRatePerKg <= 0) return null;

  if (variant === "badge") {
    return (
      <div
        className="rounded-xl px-3 py-2 text-[11px] leading-snug"
        style={{
          background: "rgba(6, 182, 212, 0.08)",
          border: "1px solid rgba(114, 221, 253, 0.25)",
          color: "#cbd5e1",
        }}
      >
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold text-cyan-200">
          <span>⚖️ ₹{s.baseRatePerKg}/kg Whole Live + ₹{s.cleaningRatePerKg}/kg Cleaning</span>
        </div>
        <p className="text-[10.5px] text-slate-300 mt-0.5 leading-snug">
          Billed on live harvest weight · yields{" "}
          <strong className="text-white">~{s.netRangeLabel}</strong> pan-ready steaks per{" "}
          {s.liveWeightKg === 1 ? "1 Kg" : `${s.liveWeightKg} Kg`} (15%–20% natural visceral loss).
        </p>
      </div>
    );
  }

  if (variant === "card") {
    return (
      <div
        className="p-4 rounded-2xl space-y-2.5"
        style={{
          background: "linear-gradient(135deg, rgba(16,33,44,0.92) 0%, rgba(10,27,38,0.88) 100%)",
          border: "1px solid rgba(114,221,253,0.3)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300 font-['Space_Grotesk'] flex items-center gap-1.5">
            <span>⚖️</span> Transparent Fixed Pricing &amp; Net Weight
          </span>
          <span className="text-[10px] font-mono font-bold text-amber-300 bg-amber-950/60 border border-amber-500/30 px-2 py-0.5 rounded-full">
            15%–20% Cleaning Loss
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Whole Live Weight</span>
            <strong className="text-sm text-white font-['Space_Grotesk']">₹{s.baseRatePerKg} / kg</strong>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
            <span className="text-[10px] text-slate-400 uppercase font-mono block">Cleaning Charges</span>
            <strong className="text-sm text-cyan-300 font-['Space_Grotesk']">+ ₹{s.cleaningRatePerKg} / kg</strong>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          Fish is weighed <strong className="text-white">live whole at harvest</strong> (₹{s.baseRatePerKg}/kg) plus{" "}
          <strong className="text-cyan-300">₹{s.cleaningRatePerKg}/kg</strong> for hygienic descaling, gutting &amp; steak cutting (= ₹{s.effectiveRatePerKg}/kg). Because gills, scales &amp; viscera are removed,{" "}
          <strong className="text-white">{s.liveWeightKg} Kg live harvest</strong> yields{" "}
          <strong className="text-emerald-300">~{s.netRangeLabel} of clean, pan-ready steaks</strong>.
        </p>
      </div>
    );
  }

  return (
    <div
      className="p-3 rounded-xl space-y-1.5 text-xs"
      style={{
        background: "rgba(6, 21, 30, 0.85)",
        border: "1px solid rgba(114, 221, 253, 0.25)",
      }}
    >
      <div className="flex items-center justify-between text-slate-300">
        <span>
          Live Whole Harvest ({s.liveWeightKg} Kg × ₹{s.baseRatePerKg}/kg):
        </span>
        <span className="font-mono font-semibold text-white">
          ₹{s.fishBaseTotal.toLocaleString("en-IN")}
        </span>
      </div>
      <div className="flex items-center justify-between text-slate-300">
        <span>
          Cleaning, Descaling &amp; Chef-Cut ({s.liveWeightKg} Kg × ₹{s.cleaningRatePerKg}/kg):
        </span>
        <span className="font-mono font-semibold text-cyan-300">
          ₹{s.cleaningTotal.toLocaleString("en-IN")}
        </span>
      </div>
      <div className="pt-1.5 border-t border-slate-800 text-[11px] text-slate-300 leading-snug">
        ⚖️ <strong className="text-white">Est. Pan-Ready Yield: ~{s.netRangeLabel}</strong>{" "}
        <span className="text-slate-400">
          (after 15%–20% natural removal of gills, scales &amp; viscera)
        </span>
      </div>
    </div>
  );
}
