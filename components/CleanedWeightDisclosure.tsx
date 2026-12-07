"use client";

import { computeGuttedYieldSummary } from "@/lib/invoiceBreakdown";

interface CleanedWeightDisclosureProps {
  weightKg?: number;
  ratePerKg?: number;
  variant?: "badge" | "inline" | "card";
}

/** Displays calm net yield note or itemized ₹540/kg + ₹40/kg checkout breakdown for Cleaned & Gutted trout. */
export default function CleanedWeightDisclosure({
  weightKg = 1,
  ratePerKg = 580,
  variant = "inline",
}: CleanedWeightDisclosureProps) {
  const s = computeGuttedYieldSummary(weightKg, ratePerKg);
  if (s.cleaningRatePerKg <= 0) return null;

  if (variant === "badge") {
    return (
      <p className="text-[11px] text-slate-300 leading-snug">
        ⚖️ <span className="text-cyan-200 font-medium">Weighed live before cleaning</span> · yields{" "}
        <strong className="text-white">~{s.netRangeLabel}</strong> pan-ready steaks
      </p>
    );
  }

  if (variant === "card") {
    return (
      <div
        className="p-3.5 rounded-2xl text-xs text-slate-300 leading-relaxed"
        style={{
          background: "rgba(16,33,44,0.85)",
          border: "1px solid rgba(114,221,253,0.25)",
        }}
      >
        ⚖️ <strong className="text-white">Weighed before cleaning:</strong> {s.liveWeightKg} Kg live trout (₹{s.baseRatePerKg}/kg) + cleaning (₹{s.cleaningRatePerKg}/kg) yields{" "}
        <strong className="text-cyan-200">~{s.netRangeLabel}</strong> of clean pan-ready steaks.
      </div>
    );
  }

  return (
    <div
      className="p-3 rounded-xl space-y-1.5 text-xs"
      style={{
        background: "rgba(6, 21, 30, 0.85)",
        border: "1px solid rgba(114, 221, 253, 0.22)",
      }}
    >
      <div className="flex items-center justify-between text-slate-300">
        <span>Live Trout ({s.liveWeightKg} Kg × ₹{s.baseRatePerKg}/kg):</span>
        <span className="font-mono font-semibold text-white">
          ₹{s.fishBaseTotal.toLocaleString("en-IN")}
        </span>
      </div>
      <div className="flex items-center justify-between text-slate-300">
        <span>Cleaning &amp; Chef-Cut ({s.liveWeightKg} Kg × ₹{s.cleaningRatePerKg}/kg):</span>
        <span className="font-mono font-semibold text-cyan-300">
          ₹{s.cleaningTotal.toLocaleString("en-IN")}
        </span>
      </div>
      <div className="pt-1.5 border-t border-slate-800 text-[11px] text-slate-300 leading-snug">
        ⚖️ Weighed before cleaning · yields <strong className="text-white">~{s.netRangeLabel}</strong> pan-ready steaks
      </div>
    </div>
  );
}
