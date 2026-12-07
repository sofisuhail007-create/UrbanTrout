/**
 * Dynamic real-time invoice cost breakdown builder:
 * Splits Cleaned/Gutted trout into Base Fish (e.g. ₹540/Kg) + Cleaning & Gutting Charges (₹40/Kg),
 * appends Delivery Charge rows when > 0, and reconciles custom total adjustments cleanly.
 */

export interface BreakdownInputItem {
  name: string;
  weightKg?: number;
  orderedWeightKg?: number;
  quantity?: number;
  unit?: string;
  pricePerKg?: number;
  price?: number;
  total?: number;
}

export interface InvoiceBreakdownLine {
  label: string;
  qtyDisplay: string;
  orderedQtyHint?: string;
  rateDisplay: string;
  amount: number;
  kind: "base" | "cleaning" | "delivery" | "adjustment";
}

export interface InvoiceBreakdownResult {
  lines: InvoiceBreakdownLine[];
  fishBaseTotal: number;
  cleaningTotal: number;
  deliveryFee: number;
  adjustmentAmount: number;
}

export function buildInvoiceCostBreakdown(
  items: BreakdownInputItem[] = [],
  deliveryFeeRaw?: number | null,
  grandTotalRaw?: number | null
): InvoiceBreakdownResult {
  const lines: InvoiceBreakdownLine[] = [];
  let fishBaseTotal = 0;
  let cleaningTotal = 0;

  for (const item of (items || []).slice(0, 4)) {
    const wt = Number(item.weightKg ?? item.quantity ?? 1);
    const rate = Number(item.pricePerKg ?? item.price ?? 580);
    const unit = item.unit || "Kg";
    const itemTotal = Number.isFinite(Number(item.total))
      ? Number(item.total)
      : Math.round(wt * rate);

    const nameStr = String(item.name || "Fresh Rainbow Trout").trim();
    const isWholeOrUnprocessed = /\b(?:whole|sabut)\b|non-?gutted/i.test(nameStr);
    const isCleanedProduct =
      !isWholeOrUnprocessed &&
      (/gutted|clean|fillet|cut|trout/i.test(nameStr) || rate === 580);
    const isPerKgUnit = /^kg/i.test(unit.trim());

    const orderedQtyHint =
      item.orderedWeightKg && Math.abs(item.orderedWeightKg - wt) >= 0.02
        ? `(Ord: ${item.orderedWeightKg})`
        : undefined;

    if (isCleanedProduct && isPerKgUnit && rate > 540 && rate <= 700 && wt > 0) {
      const cleaningPerKg = rate >= 580 ? 40 : Math.max(0, rate - 540);
      const basePerKg = rate - cleaningPerKg;
      const baseAmt = Math.round(wt * basePerKg);
      const cleanAmt = Math.max(0, itemTotal - baseAmt);

      fishBaseTotal += baseAmt;
      cleaningTotal += cleanAmt;

      lines.push({
        label: nameStr.replace(/\s*\(Cleaned[^)]*\)/i, "").trim() + " (Whole Harvest Base)",
        qtyDisplay: `${wt} ${unit}`,
        orderedQtyHint,
        rateDisplay: `₹${basePerKg}/Kg`,
        amount: baseAmt,
        kind: "base",
      });

      if (cleaningPerKg > 0 && cleanAmt > 0) {
        lines.push({
          label: "Hygienic Cleaning & Gutting Charges",
          qtyDisplay: `${wt} ${unit}`,
          rateDisplay: `₹${cleaningPerKg}/Kg`,
          amount: cleanAmt,
          kind: "cleaning",
        });
      }
    } else {
      fishBaseTotal += itemTotal;
      lines.push({
        label: nameStr,
        qtyDisplay: `${wt} ${unit}`,
        orderedQtyHint,
        rateDisplay: `₹${rate}`,
        amount: itemTotal,
        kind: "base",
      });
    }
  }

  const deliveryFee = Math.max(0, Number(deliveryFeeRaw || 0));
  if (deliveryFee > 0) {
    lines.push({
      label: "Express Cold-Chain Delivery Charges",
      qtyDisplay: "1 Trip",
      rateDisplay: `₹${deliveryFee}`,
      amount: deliveryFee,
      kind: "delivery",
    });
  }

  const lineSum = fishBaseTotal + cleaningTotal + deliveryFee;
  const grandTotal =
    grandTotalRaw !== undefined && grandTotalRaw !== null && Number.isFinite(Number(grandTotalRaw))
      ? Number(grandTotalRaw)
      : lineSum;

  const adjustmentAmount = Math.round(grandTotal - lineSum);
  if (Math.abs(adjustmentAmount) >= 1) {
    lines.push({
      label: adjustmentAmount < 0 ? "Deal Discount / Round-Off" : "Additional Service / Round-Off",
      qtyDisplay: "—",
      rateDisplay: "—",
      amount: adjustmentAmount,
      kind: "adjustment",
    });
  }

  return {
    lines,
    fishBaseTotal,
    cleaningTotal,
    deliveryFee,
    adjustmentAmount,
  };
}

export interface GuttedYieldSummary {
  liveWeightKg: number;
  baseRatePerKg: number;
  cleaningRatePerKg: number;
  effectiveRatePerKg: number;
  fishBaseTotal: number;
  cleaningTotal: number;
  combinedTotal: number;
  netMinKg: number;
  netMaxKg: number;
  netRangeLabel: string;
}

/** Splits a Cleaned & Gutted rate (₹580/kg = ₹540/kg live trout + ₹40/kg cleaning) and computes 15–20% visceral loss yield. */
export function computeGuttedYieldSummary(weightKg: number, ratePerKg: number = 580): GuttedYieldSummary {
  const kg = Math.max(0, Number(weightKg) || 0);
  const rate = Math.max(0, Number(ratePerKg) || 580);
  const cleaningRatePerKg = rate >= 580 ? 40 : Math.max(0, rate - 540);
  const baseRatePerKg = rate - cleaningRatePerKg;
  const fishBaseTotal = Math.round(kg * baseRatePerKg);
  const combinedTotal = Math.round(kg * rate);
  const cleaningTotal = Math.max(0, combinedTotal - fishBaseTotal);
  const netMinKg = Math.round(kg * 0.8 * 100) / 100;
  const netMaxKg = Math.round(kg * 0.85 * 100) / 100;
  const formatNet = (val: number) =>
    val < 1 ? `${Math.round(val * 1000)}g` : `${Number(val.toFixed(2))} Kg`;
  const netRangeLabel =
    netMinKg < 1 && netMaxKg < 1
      ? `${Math.round(netMinKg * 1000)}g–${Math.round(netMaxKg * 1000)}g`
      : `${formatNet(netMinKg)} – ${formatNet(netMaxKg)}`;

  return {
    liveWeightKg: kg,
    baseRatePerKg,
    cleaningRatePerKg,
    effectiveRatePerKg: rate,
    fishBaseTotal,
    cleaningTotal,
    combinedTotal,
    netMinKg,
    netMaxKg,
    netRangeLabel,
  };
}
