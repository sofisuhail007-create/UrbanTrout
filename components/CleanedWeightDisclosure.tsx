"use client";

import { computeGuttedYieldSummary, type GuttedYieldSummary } from "@/lib/invoiceBreakdown";

interface CleanedWeightDisclosureProps {
  weightKg?: number;
  ratePerKg?: number;
  variant?: "badge" | "inline" | "card";
}

function WeightDisclaimerBanner({ summary }: { summary: GuttedYieldSummary }) {
  return (
    <div
      className="px-3 py-2 rounded-xl text-[11px] leading-snug"
      style={{
        background: "rgba(245, 158, 11, 0.1)",
        border: "1px solid rgba(251, 191, 36, 0.35)",
      }}
    >
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <span
          className="text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1"
          style={{ fontFamily: '"Space Grotesk", sans-serif' }}
        >
          <span>⚖️</span> Weight Disclaimer
        </span>
        <span className="text-[9.5px] font-mono font-bold text-amber-200 bg-amber-500/20 border border-amber-400/35 px-1.5 py-0.5 rounded">
          15%–20% Cleaning Loss
        </span>
      </div>
      <p className="text-[11px] text-amber-100/90 leading-snug m-0">
        Weighed live before cleaning · <strong className="text-white">{summary.liveWeightKg} Kg</strong> yields{" "}
        <strong className="text-amber-300">~{summary.netRangeLabel}</strong> pan-ready steaks
      </p>
    </div>
  );
}

/** Displays Weight Disclaimer badge or itemized ₹540/kg + ₹40/kg checkout split for Cleaned & Gutted trout. */
export default function CleanedWeightDisclosure({
  weightKg = 1,
  ratePerKg = 580,
  variant = "inline",
}: CleanedWeightDisclosureProps) {
  const s = computeGuttedYieldSummary(weightKg, ratePerKg);
  if (s.cleaningRatePerKg <= 0) return null;

  if (variant === "badge" || variant === "card") {
    return <WeightDisclaimerBanner summary={s} />;
  }

  return (
    <div
      className="p-3 rounded-xl space-y-2 text-xs"
      style={{
        background: "rgba(6, 21, 30, 0.85)",
        border: "1px solid rgba(114, 221, 253, 0.22)",
      }}
    >
      <div className="space-y-1">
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
      </div>
      <WeightDisclaimerBanner summary={s} />
    </div>
  );
}
