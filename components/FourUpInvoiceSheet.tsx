"use client";

import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { generateFastQrDataUrl } from "@/lib/qrCode";
import { buildInvoiceCostBreakdown } from "@/lib/invoiceBreakdown";
import {
  normalizeMapsUrlForQr,
  extractCoordsFromMapsUrl,
  parseOrderAddressMetadata,
  isShortOrResolvableMapsUrl,
  extractRawMapsUrlToken,
} from "@/lib/slipLocation";

export interface InvoiceSlipData {
  id?: string;
  invoiceNumber: string;
  orderNumber?: string | number;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  customerLocality?: string;
  deliverySlot?: string;
  distanceKm?: string | number | null;
  locationUrl?: string;
  locationLabel?: string;
  createdAt?: number | string;
  items: Array<{
    name: string;
    weightKg?: number;
    orderedWeightKg?: number;
    quantity?: number;
    unit?: string;
    pricePerKg?: number;
    price?: number;
    total: number;
  }>;
  orderedWeight?: number;
  totalWeight?: number;
  subtotal?: number;
  deliveryFee?: number;
  grandTotal: number;
  paidAmount?: number;
  balanceAmount?: number;
  refundAmount?: number;
  paymentStatus?: string;
  paymentMethod?: string;
  paymentId?: string;
  notes?: string;
  upiId?: string;
  qrImageUrl?: string;
}

export type TwoUpLayoutMode = "top_half" | "bottom_half" | "full_sheet";

interface FourUpInvoiceSheetProps {
  invoices: InvoiceSlipData[];
  repeatSingle?: boolean;
  onClose?: () => void;
  showControls?: boolean;
  onSaveSlipToOrder?: (slip: InvoiceSlipData) => Promise<void> | void;
}

function cleanLocalityLabel(loc?: string): string {
  const s = String(loc || "").trim();
  if (!s || /^(?:srinagar|kashmir|area\s*pending|payment\s*only|counter\s*qr|manual\s*qr|express\s*delivery|pending|n\/?a|unknown)$/i.test(s)) {
    return "";
  }
  return s;
}

function enrichInitialSlip(slip: InvoiceSlipData): InvoiceSlipData {
  const parsed = parseOrderAddressMetadata(slip.customerAddress);
  const rawLocUrl = slip.locationUrl || parsed.gpsUrl || "";
  const normalizedUrl = normalizeMapsUrlForQr(rawLocUrl);
  const coordsLabel = extractCoordsFromMapsUrl(normalizedUrl);
  return {
    ...slip,
    customerAddress: parsed.cleanAddress || slip.customerAddress || "",
    deliverySlot: slip.deliverySlot || parsed.slotText || "",
    distanceKm: slip.distanceKm || parsed.distanceText || "",
    locationUrl: normalizedUrl || rawLocUrl,
    locationLabel: slip.locationLabel || coordsLabel || "",
    paymentId: slip.paymentId || parsed.paymentRefText || "",
  };
}

/**
 * Classic Urban Trout Invoice & Rider Dispatch Slip sized for Half-A4 (~202mm x 144.5mm).
 * Preserves the classic Tax Invoice header, meta grid, itemized table, payment banner,
 * Visceral Loss Notice, Gourmet Tips (Do's & Don'ts), and adds rider-readable phone/slot/notes
 * plus the Customer's Latest GPS Pin QR beside the Verified Prepaid Seal / Locked UPI QR.
 */
function ClassicHalfA4InvoiceSlip({
  data,
  isBottomHalf,
  copyLabel,
}: {
  data: InvoiceSlipData;
  isBottomHalf: boolean;
  copyLabel?: string;
}) {
  const orderedWeight = data.orderedWeight || 0;
  const actualWeight =
    data.totalWeight ||
    (data.items || []).reduce((sum, i) => sum + (Number(i.weightKg ?? i.quantity) || 0), 0);
  const hasWeightVariance =
    orderedWeight > 0 && actualWeight > 0 && Math.abs(orderedWeight - actualWeight) >= 0.02;

  const paidAmount =
    data.paidAmount !== undefined
      ? data.paidAmount
      : data.paymentStatus === "PAID"
      ? data.grandTotal
      : 0;
  const refundAmount =
    data.refundAmount !== undefined
      ? data.refundAmount
      : paidAmount > data.grandTotal
      ? paidAmount - data.grandTotal
      : 0;
  const remainingAmount =
    data.balanceAmount !== undefined
      ? data.balanceAmount
      : data.grandTotal > paidAmount
      ? data.grandTotal - paidAmount
      : data.paymentStatus === "PAID"
      ? 0
      : data.grandTotal;
  const isPaid = (data.paymentStatus === "PAID" || paidAmount >= data.grandTotal) && refundAmount <= 0;

  const cleanPhone = String(data.customerPhone || "").replace(/\D/g, "").slice(-10);
  const formattedPhone = cleanPhone
    ? `+91 ${cleanPhone.slice(0, 5)} ${cleanPhone.slice(5)}`
    : data.customerPhone || "N/A";

  const upi = data.upiId || "Vyapar.178760132267@hdfcbank";
  const isHdfcVpa = upi.toLowerCase().includes("@hdfcbank");
  const terminalId = upi.includes("@")
    ? `TERM${upi.split("@")[0].replace(/^JKBMERC/, "")}`
    : "TERM00828895";
  const upiPayUri = isHdfcVpa
    ? `upi://pay?pa=${upi}&pn=Urban%20Trout%20Aquaculture&mc=8999&tr=STQU178760132267&am=${remainingAmount.toFixed(2)}&cu=INR&tn=Inv-${data.invoiceNumber || data.orderNumber}`
    : `upi://pay?pa=${upi}&pn=Urban%20Trout%20Aquaculture&tr=${terminalId}&am=${remainingAmount.toFixed(2)}&cu=INR&tn=Inv-${data.invoiceNumber || data.orderNumber}`;
  const paymentQrUrl = data.qrImageUrl || generateFastQrDataUrl(upiPayUri, { darkColor: "#000000", margin: 1 });

  const normalizedLocationUrl = normalizeMapsUrlForQr(data.locationUrl) || "";
  const locationQrUrl = normalizedLocationUrl
    ? generateFastQrDataUrl(normalizedLocationUrl, { darkColor: "#000000", margin: 1, errorCorrectionLevel: "M" })
    : "";
  const coordsDisplay = extractCoordsFromMapsUrl(normalizedLocationUrl) || data.locationLabel || "";

  const dateObj = data.createdAt ? new Date(data.createdAt) : new Date();
  const dateStr = dateObj.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  const timeStr = dateObj.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });

  const localityClean = cleanLocalityLabel(data.customerLocality);
  const addressClean = parseOrderAddressMetadata(data.customerAddress).cleanAddress || String(data.customerAddress || "").trim();
  const addressBaseNoDist = addressClean.replace(/\s*\(~?\s*\d+(?:\.\d+)?\s*km\)/gi, "").trim();
  const distLabel = data.distanceKm
    ? String(data.distanceKm).toLowerCase().includes("km")
      ? String(data.distanceKm)
      : `~${data.distanceKm} km`
    : "";

  const isSameAsLocality =
    localityClean &&
    (addressClean.toLowerCase() === localityClean.toLowerCase() ||
      addressBaseNoDist.toLowerCase() === localityClean.toLowerCase());

  const deliveryParts = [
    localityClean,
    addressClean && !isSameAsLocality ? addressClean : "",
  ].filter(Boolean);
  let deliveryDisplay = deliveryParts.join(" — ") || addressClean || "Srinagar";
  if (distLabel && !deliveryDisplay.toLowerCase().includes("km")) {
    deliveryDisplay += ` (${distLabel})`;
  }

  const breakdown = buildInvoiceCostBreakdown(data.items, data.deliveryFee, data.grandTotal);

  return (
    <div
      className={`relative flex flex-col justify-between bg-white text-black font-sans box-border overflow-hidden ${
        isBottomHalf ? "pt-3 pb-2 px-3.5" : "pt-2 pb-3 px-3.5"
      }`}
      style={{
        height: "144.5mm",
        maxHeight: "144.5mm",
        width: "100%",
        color: "#000000",
        backgroundColor: "#ffffff",
      }}
    >
      {/* ─── 1. CLASSIC HEADER ─── */}
      <div className="border-b-2 border-black pb-1.5 mb-1.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-[15px] font-black tracking-tight leading-none text-black">
              URBAN TROUT AQUACULTURE
            </h1>
            <p className="text-[9px] text-slate-800 font-semibold leading-tight mt-0.5">
              Fresh Live RAS Trout Farm • Malabagh, Srinagar
            </p>
            <p className="text-[8.5px] text-slate-700 font-mono leading-tight">
              Helpline / WhatsApp: +91 84910 06127 / +91 70066 04148
            </p>
          </div>
          <div className="text-right shrink-0">
            <span className="inline-block border border-black px-2 py-0.5 rounded text-[8.5px] font-black uppercase tracking-wider bg-slate-100">
              {copyLabel || "TAX INVOICE / DELIVERY SLIP"}
            </span>
            <p className="text-[10.5px] font-mono font-black mt-0.5 text-black">
              #{data.invoiceNumber || data.orderNumber}
            </p>
          </div>
        </div>
      </div>

      {/* ─── 2. CUSTOMER, RIDER ADDRESS & ORDER META (2 COLUMNS) ─── */}
      <div className="grid grid-cols-12 gap-2 text-[9px] leading-snug pb-1.5 mb-1.5 border-b border-dotted border-slate-400">
        <div className="col-span-7 space-y-0.5">
          <div className="flex items-baseline gap-2 flex-wrap">
            <span>
              <strong className="text-black">Customer:</strong>{" "}
              <span className="font-bold text-[10px] text-black">{data.customerName || "Valued Customer"}</span>
            </span>
            <span className="font-mono font-black text-[10.5px] text-black">
              • Ph: {formattedPhone}
            </span>
          </div>
          <p className="text-black leading-snug break-words">
            <strong>Delivery:</strong> {deliveryDisplay}
          </p>
          {(data.deliverySlot || data.notes) && (
            <p className="text-[8.5px] text-slate-900 leading-tight break-words">
              {data.deliverySlot && (
                <span>
                  <strong>Slot:</strong> {data.deliverySlot}
                </span>
              )}
              {data.deliverySlot && data.notes && " • "}
              {data.notes && (
                <span>
                  <strong>Rider Note:</strong> {data.notes}
                </span>
              )}
            </p>
          )}
        </div>

        <div className="col-span-5 text-right font-mono space-y-0.5">
          <p className="text-[8.5px]">
            <strong className="text-black">Date:</strong> {dateStr}, {timeStr}
          </p>
          <p className="text-[9px]">
            <strong className="text-black">Status:</strong>{" "}
            {refundAmount > 0 ? (
              <span className="font-black border border-black px-1.5 py-0.2 bg-slate-200 text-black">
                REFUND DUE (₹{refundAmount.toLocaleString("en-IN")})
              </span>
            ) : isPaid ? (
              <span className="font-black underline text-black">PAID IN FULL ✓</span>
            ) : (
              <span className="font-black border border-black px-1.5 py-0.2 bg-slate-100 text-black">
                PAYMENT DUE (₹{remainingAmount.toLocaleString("en-IN")})
              </span>
            )}
          </p>
          {data.paymentId && (
            <p className="text-[8px] text-slate-700 truncate">Ref: {data.paymentId}</p>
          )}
        </div>
      </div>

      {/* ─── 3. ITEMIZED COST BREAKDOWN TABLE (LIVE / REAL-TIME) ─── */}
      <div className="mb-1">
        <table className="w-full text-[8.8px] leading-tight">
          <thead>
            <tr className="border-b border-black text-black font-bold">
              <th className="text-left py-0.5">Cost Breakdown / Item Description</th>
              <th className="text-center py-0.5">Weight / Qty</th>
              <th className="text-right py-0.5">Rate</th>
              <th className="text-right py-0.5">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 font-mono">
            {breakdown.lines.map((line, idx) => (
              <tr key={idx} className={line.kind === "cleaning" || line.kind === "delivery" ? "bg-slate-50/70" : ""}>
                <td className="py-0.5 font-sans font-semibold text-black pr-2">
                  {line.kind === "cleaning" ? (
                    <span className="text-slate-800">+ {line.label}</span>
                  ) : line.kind === "delivery" ? (
                    <span className="text-slate-900">+ {line.label}</span>
                  ) : (
                    line.label
                  )}
                </td>
                <td className="py-0.5 text-center font-bold">
                  {line.qtyDisplay}
                  {line.orderedQtyHint && (
                    <span className="text-[7px] font-normal text-slate-600 ml-1">
                      {line.orderedQtyHint}
                    </span>
                  )}
                </td>
                <td className="py-0.5 text-right">{line.rateDisplay}</td>
                <td className="py-0.5 text-right font-bold">
                  {line.amount < 0 ? `-₹${Math.abs(line.amount).toLocaleString("en-IN")}` : `₹${line.amount.toLocaleString("en-IN")}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Total Summary Row */}
        <div className="border-t border-black pt-0.5 mt-0.5 font-mono text-[8.2px]">
          <div className="flex justify-between items-center font-black gap-2">
            <span>
              {hasWeightVariance ? (
                <span>
                  Scale Wt: <strong>{actualWeight.toFixed(2)} Kg</strong> (Ordered: {orderedWeight.toFixed(2)} Kg)
                </span>
              ) : actualWeight > 0 ? (
                `Harvest Wt: ${actualWeight.toFixed(2)} Kg`
              ) : (
                "NET PAYABLE"
              )}
              <span className="font-normal text-slate-700 ml-2">
                • Delivery: {breakdown.deliveryFee > 0 ? `₹${breakdown.deliveryFee}` : "FREE"}
              </span>
            </span>
            <span className="text-[10.8px] shrink-0">
              ACTUAL TOTAL: ₹{Number(data.grandTotal || 0).toLocaleString("en-IN")}
            </span>
          </div>

          {paidAmount > 0 && (
            <div className="flex justify-between text-[7.8px] text-slate-700 font-mono mt-0.5">
              <span>Advance Paid ({data.paymentMethod || "Online / UPI"}):</span>
              <span className="font-bold">₹{paidAmount.toLocaleString("en-IN")}</span>
            </div>
          )}
        </div>
      </div>

      {/* ─── 4. CATCH-WEIGHT RECONCILIATION & PAYMENT ACTION BANNER ─── */}
      {refundAmount > 0 ? (
        <div className="border border-black rounded px-2 py-1 mb-1.5 bg-slate-100 text-black leading-tight">
          <div className="flex items-center justify-between text-[8.5px] font-black">
            <span>💵 CASH REFUND DUE TO CUSTOMER:</span>
            <span className="text-[10.5px] font-mono underline font-black">₹{refundAmount.toLocaleString("en-IN")}</span>
          </div>
          <p className="text-[7.5px] mt-0.5 font-semibold">
            Client paid ₹{paidAmount.toLocaleString("en-IN")} • Actual net scale wt {actualWeight.toFixed(2)} Kg (₹{data.grandTotal.toLocaleString("en-IN")}) • 🛵 RIDER ACTION: Return ₹{refundAmount.toLocaleString("en-IN")} cash/UPI!
          </p>
        </div>
      ) : remainingAmount > 0 ? (
        <div className="border border-black rounded px-2 py-1 mb-1.5 bg-white text-black leading-tight">
          <div className="flex items-center justify-between text-[8.5px] font-black">
            <span>⚠️ PAYMENT DUE ON DELIVERY:</span>
            <span className="text-[10.5px] font-mono font-black">₹{remainingAmount.toLocaleString("en-IN")}</span>
          </div>
          <p className="text-[7.5px] mt-0.5">
            {paidAmount > 0
              ? `Advance Paid: ₹${paidAmount.toLocaleString("en-IN")} • Actual Total: ₹${data.grandTotal.toLocaleString("en-IN")} • Balance Due: ₹${remainingAmount.toLocaleString("en-IN")}`
              : "Order not prepaid • Collect Cash or ask customer to scan locked UPI QR below"}
          </p>
        </div>
      ) : (
        <div className="border border-black rounded px-2 py-1 mb-1.5 bg-slate-50 text-black text-[8.5px] leading-tight flex items-center justify-between">
          <span className="font-bold">✓ PAID IN FULL (PREPAID):</span>
          <span className="font-mono font-bold">₹{Number(data.grandTotal || 0).toLocaleString("en-IN")} • DO NOT COLLECT PAYMENT</span>
        </div>
      )}

      {/* ─── 5. VISCERAL LOSS EDUCATION NOTICE (USER MANDATE) ─── */}
      <div className="bg-slate-50 border border-slate-400 rounded px-2 py-1 mb-1.5 text-[8px] leading-snug">
        <p className="font-bold text-black">
          ⚖️ Net Weight &amp; Visceral Loss Notice (Cleaned &amp; Gutted Trout):
        </p>
        <p className="text-slate-800">
          Fresh trout is weighed whole at harvest. During hygienic cleaning &amp; gutting, internal viscera and gills are removed, naturally resulting in a <strong>~15% to 20%</strong> weight reduction. You receive 100% clean, prime, ready-to-cook meat with zero kitchen waste!
        </p>
      </div>

      {/* ─── 6. FRESH TROUT CULINARY TIPS & CARE ─── */}
      <div className="border border-slate-400 rounded px-2 py-1 mb-1.5 text-[7.8px] leading-tight">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="font-bold text-black">✅ DO&apos;S (Gourmet Tips):</p>
            <ul className="text-slate-800 list-disc pl-3 space-y-0.5">
              <li>Store in refrigerator (0°C–4°C) to lock in natural sweetness.</li>
              <li>Cook fresh within 24–48h for peak mountain flavour.</li>
              <li>Rinse gently in cold water; cooks tender &amp; fast (6–8 mins)!</li>
            </ul>
          </div>
          <div>
            <p className="font-bold text-black">❌ DON&apos;TS:</p>
            <ul className="text-slate-800 list-disc pl-3 space-y-0.5">
              <li>Do NOT wash with warm or hot water (keeps meat firm).</li>
              <li>Do NOT leave standing at room temperature.</li>
              <li>Do NOT refreeze once thawed (preserves flaky texture).</li>
            </ul>
          </div>
        </div>
      </div>

      {/* ─── 7. CLASSIC FOOTER + LATEST GPS PIN QR + PAYMENT SEAL / UPI QR ─── */}
      <div className="flex items-center justify-between gap-2 border-t-2 border-black pt-1.5 mt-0.5">
        <div className="text-[7.8px] text-slate-700 leading-tight min-w-0">
          <p className="font-black text-black text-[8.5px]">Urban Trout RAS Aquaculture Farm</p>
          <p>Near R. P. School Girls Wing, Malabagh, Srinagar</p>
          <p className="font-mono text-[7px] text-slate-600">
            Live mountain spring harvest • Best enjoyed fresh within 48 hours
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Customer Latest GPS Location QR */}
          {locationQrUrl ? (
            <div className="border border-black rounded px-1.5 py-0.5 bg-white flex items-center gap-1.5">
              <div className="w-[15.5mm] h-[15.5mm] border border-slate-400 p-0.5 bg-white shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={locationQrUrl} alt="Customer GPS Pin QR" className="w-full h-full object-contain" />
              </div>
              <div className="text-left leading-tight max-w-[26mm]">
                <span className="text-[7.5px] font-black block text-black uppercase">📍 GPS Pin QR</span>
                <span className="text-[6.5px] block text-slate-700">Scan for Maps</span>
                {coordsDisplay && (
                  <span className="text-[6px] font-mono block text-slate-700 truncate">
                    {coordsDisplay}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="border border-dashed border-slate-500 rounded px-2 py-1 bg-slate-50 text-center">
              <span className="text-[7px] font-black block text-black">NO GPS PIN</span>
              <span className="text-[6px] block text-slate-600">Add in Editor</span>
            </div>
          )}

          {/* Classic Payment Verification / COD UPI QR */}
          {refundAmount > 0 ? (
            <div className="border border-black px-2 py-1 rounded text-center bg-slate-100">
              <span className="text-[8px] font-black block">💵 CASH REFUND HANDOVER</span>
              <span className="text-[7px] font-mono block">Rider Handover: [ ] Cash  [ ] UPI</span>
              <span className="text-[7px] font-mono block font-bold">₹{refundAmount.toLocaleString("en-IN")} Returned</span>
            </div>
          ) : remainingAmount > 0 ? (
            <div className="border border-black rounded px-1.5 py-0.5 bg-white flex items-center gap-1.5">
              <div className="text-right text-[7px] font-mono leading-tight">
                <span className="font-black block text-black text-[7.5px]">LOCKED UPI QR</span>
                <span className="font-black block text-black text-[9px]">₹{remainingAmount.toLocaleString("en-IN")}</span>
                <span className="text-[6px] block text-slate-600 truncate max-w-[24mm]">{upi}</span>
                <span className="text-[5.5px] block text-slate-500">GPay / mPay / PhonePe</span>
              </div>
              <div className="w-[15.5mm] h-[15.5mm] border border-black p-0.5 bg-white shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={paymentQrUrl} alt="Locked UPI QR" className="w-full h-full object-contain" />
              </div>
            </div>
          ) : (
            <div className="border border-black px-2 py-1 rounded text-center bg-slate-100 flex items-center justify-between gap-1.5">
              <div className="text-left leading-tight">
                <span className="text-[8px] font-black uppercase tracking-wider block">
                  ✓ VERIFIED PREPAID
                </span>
                <span className="text-[6.5px] font-mono text-slate-700 block">
                  {data.paymentMethod || "Online / UPI"}
                </span>
                <span className="text-[6px] font-mono text-slate-600 block">
                  Do Not Collect Payment
                </span>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/urban-trout-seal.png"
                alt="Seal"
                className="w-9 h-9 object-contain mix-blend-multiply opacity-90 shrink-0"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Canon MF244dw 2-Up Half-A4 Invoice Sheet
 * - Classic Urban Trout Invoice UI sized neatly into Top Half / Bottom Half of an A4 page
 *   so an A4 sheet used once in Top Half can be reinserted for Bottom Half next time.
 * - Full inline editor + live Google Maps link/short-URL resolution to QR + Save to Order.
 */
export default function FourUpInvoiceSheet({
  invoices,
  onClose,
  showControls = true,
  onSaveSlipToOrder,
}: FourUpInvoiceSheetProps) {
  const invoicesKey = invoices
    .map((inv, idx) => `${inv.id || "row"}:${inv.invoiceNumber || inv.orderNumber || idx}`)
    .join("|");
  const prevInvoicesKeyRef = useRef<string>(invoicesKey);
  const latestInvoicesRef = useRef<InvoiceSlipData[]>(invoices);
  latestInvoicesRef.current = invoices;

  const buildDraftMap = (slips: InvoiceSlipData[]) => {
    const map: Record<number, { weight: string; fee: string; total: string; paid: string }> = {};
    slips.forEach((s, idx) => {
      const wt =
        s.totalWeight !== undefined
          ? s.totalWeight
          : (s.items || []).reduce((sum, it) => sum + (Number(it.weightKg ?? it.quantity) || 0), 0);
      const paid =
        s.paidAmount !== undefined
          ? s.paidAmount
          : s.paymentStatus === "PAID"
          ? s.grandTotal
          : 0;
      map[idx] = {
        weight: wt ? String(wt) : "",
        fee: s.deliveryFee !== undefined ? String(s.deliveryFee) : "0",
        total: s.grandTotal !== undefined ? String(s.grandTotal) : "0",
        paid: String(paid),
      };
    });
    return map;
  };

  const [editableSlips, setEditableSlips] = useState<InvoiceSlipData[]>(() =>
    invoices.map(enrichInitialSlip)
  );
  const [numDrafts, setNumDrafts] = useState<
    Record<number, { weight: string; fee: string; total: string; paid: string }>
  >(() => buildDraftMap(invoices.map(enrichInitialSlip)));
  const [layoutMode, setLayoutMode] = useState<TwoUpLayoutMode>(
    invoices.length === 1 ? "top_half" : "full_sheet"
  );
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [activeEditIdx, setActiveEditIdx] = useState<number>(0);
  const [savingOrder, setSavingOrder] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<string>("");
  const [saveError, setSaveError] = useState<boolean>(false);
  const [resolvingMaps, setResolvingMaps] = useState<boolean>(false);
  const [mapsResolveStatus, setMapsResolveStatus] = useState<string>("");
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const lastResolvedInputRef = useRef<string>("");
  const bottomHalfPreviewRef = useRef<HTMLDivElement | null>(null);

  // Sync ONLY when a genuinely different invoice or batch is opened (NEVER reset on parent 1-sec timer ticks!)
  useEffect(() => {
    if (prevInvoicesKeyRef.current === invoicesKey) return;
    prevInvoicesKeyRef.current = invoicesKey;
    const enriched = latestInvoicesRef.current.map(enrichInitialSlip);
    lastResolvedInputRef.current = "";
    setEditableSlips(enriched);
    setNumDrafts(buildDraftMap(enriched));
    setLayoutMode(enriched.length === 1 ? "top_half" : "full_sheet");
    setActiveEditIdx(0);
    setSaveMessage("");
    setMapsResolveStatus("");
  }, [invoicesKey]);

  // Mount a dedicated body print portal when inside a scrollable modal so Chrome never clips pages
  useEffect(() => {
    if (!showControls || typeof document === "undefined") return;
    setPortalTarget(document.body);
    document.body.classList.add("ut-slip-modal-open");
    return () => {
      document.body.classList.remove("ut-slip-modal-open");
    };
  }, [showControls]);

  const currentEditSlip = editableSlips[activeEditIdx] || editableSlips[0];

  // Auto-resolve short Google Maps URLs (maps.app.goo.gl, goo.gl/maps, /maps/place without query coords)
  useEffect(() => {
    const rawUrl = String(currentEditSlip?.locationUrl || "").trim();
    if (!rawUrl || !isShortOrResolvableMapsUrl(rawUrl)) {
      setResolvingMaps(false);
      setMapsResolveStatus("");
      return;
    }

    const token = extractRawMapsUrlToken(rawUrl);
    if (!token || lastResolvedInputRef.current === token) return;

    const timer = setTimeout(async () => {
      lastResolvedInputRef.current = token;
      setResolvingMaps(true);
      setMapsResolveStatus("Resolving Google Maps link…");
      try {
        const res = await fetch(`/api/resolve-maps-url?url=${encodeURIComponent(token)}`);
        const data = await res.json();
        if (data?.success && data?.lat && data?.lng) {
          const cleanNavUrl = `https://www.google.com/maps/dir/?api=1&destination=${data.lat},${data.lng}`;
          const coordText = `${Number(data.lat).toFixed(4)}, ${Number(data.lng).toFixed(4)}`;
          setEditableSlips((prev) =>
            prev.map((slip, idx) =>
              idx === activeEditIdx
                ? { ...slip, locationUrl: cleanNavUrl, locationLabel: coordText }
                : slip
            )
          );
          setMapsResolveStatus(`Resolved pin: ${coordText} ✓`);
        } else {
          setMapsResolveStatus("Could not extract exact pin — paste coordinates or full Maps URL");
        }
      } catch {
        setMapsResolveStatus("Could not reach Maps resolver — QR will use short link directly");
      } finally {
        setResolvingMaps(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [currentEditSlip?.locationUrl, activeEditIdx]);

  const updateSlipField = (idx: number, patch: Partial<InvoiceSlipData>) => {
    setEditableSlips((prev) =>
      prev.map((slip, i) => {
        if (i !== idx) return slip;
        const merged = { ...slip, ...patch };
        if (patch.locationUrl !== undefined) {
          const raw = String(patch.locationUrl || "");
          if (isShortOrResolvableMapsUrl(raw)) {
            // Keep editable raw text while async resolver fetches exact coordinates
            merged.locationUrl = raw;
            merged.locationLabel = "Google Maps Link";
          } else {
            const norm = normalizeMapsUrlForQr(raw);
            merged.locationUrl = norm || raw;
            merged.locationLabel = extractCoordsFromMapsUrl(norm) || (norm ? "Custom Map Pin" : "");
          }
        }
        return merged;
      })
    );
  };

  const updateNumericInput = (
    idx: number,
    key: "weight" | "fee" | "total" | "paid",
    rawStr: string
  ) => {
    const parsedNum = parseFloat(rawStr);
    const safeNum = Number.isFinite(parsedNum) ? parsedNum : 0;

    const targetSlip = editableSlips[idx];
    let autoUpdatedTotalStr: string | undefined;
    if (targetSlip) {
      const currentWeight =
        targetSlip.totalWeight !== undefined
          ? targetSlip.totalWeight
          : (targetSlip.items || []).reduce((sum, it) => sum + (Number(it.weightKg ?? it.quantity) || 0), 0);
      const currentFee = targetSlip.deliveryFee ?? 0;

      if (key === "weight" && targetSlip.items.length > 0) {
        const first = targetSlip.items[0];
        const rate = first.pricePerKg ?? first.price ?? 580;
        const itemTotal = Math.round(safeNum * rate);
        const otherItemsSum = targetSlip.items.slice(1).reduce((s, it) => s + (it.total || 0), 0);
        autoUpdatedTotalStr = String(itemTotal + otherItemsSum + currentFee);
      } else if (key === "fee") {
        const itemsSum = targetSlip.items.reduce((s, it) => s + (it.total || 0), 0);
        autoUpdatedTotalStr = String(itemsSum + safeNum);
      }
    }

    setNumDrafts((draftPrev) => {
      const cur = draftPrev[idx] || { weight: "", fee: "0", total: "0", paid: "0" };
      const updatedDraft = { ...cur, [key]: rawStr };
      if ((key === "weight" || key === "fee") && autoUpdatedTotalStr !== undefined) {
        updatedDraft.total = autoUpdatedTotalStr;
      }
      return { ...draftPrev, [idx]: updatedDraft };
    });

    setEditableSlips((prev) =>
      prev.map((slip, i) => {
        if (i !== idx) return slip;

        const currentWeight =
          slip.totalWeight !== undefined
            ? slip.totalWeight
            : (slip.items || []).reduce((sum, it) => sum + (Number(it.weightKg ?? it.quantity) || 0), 0);
        const currentFee = slip.deliveryFee ?? 0;
        const currentPaid =
          slip.paidAmount !== undefined
            ? slip.paidAmount
            : slip.paymentStatus === "PAID"
            ? slip.grandTotal
            : 0;

        const nextWeight = key === "weight" ? safeNum : currentWeight;
        const nextFee = key === "fee" ? safeNum : currentFee;
        let nextTotal = key === "total" ? safeNum : slip.grandTotal;
        let nextItems = slip.items;

        if (key === "weight" && slip.items.length > 0) {
          const first = slip.items[0];
          const rate = first.pricePerKg ?? first.price ?? 580;
          const itemTotal = Math.round(nextWeight * rate);
          nextItems = [
            { ...first, weightKg: nextWeight, quantity: nextWeight, total: itemTotal },
            ...slip.items.slice(1),
          ];
          const otherItemsSum = slip.items.slice(1).reduce((s, it) => s + (it.total || 0), 0);
          nextTotal = itemTotal + otherItemsSum + nextFee;
        } else if (key === "fee") {
          const itemsSum = slip.items.reduce((s, it) => s + (it.total || 0), 0);
          nextTotal = itemsSum + nextFee;
        }

        const nextPaid = key === "paid" ? safeNum : currentPaid;
        const refundAmount = nextPaid > nextTotal ? nextPaid - nextTotal : 0;
        const balanceAmount = nextTotal > nextPaid ? nextTotal - nextPaid : 0;
        const paymentStatus =
          refundAmount > 0 ? "REFUND DUE" : nextPaid >= nextTotal && nextTotal > 0 ? "PAID" : "PAYMENT DUE";

        return {
          ...slip,
          items: nextItems,
          totalWeight: nextWeight,
          deliveryFee: nextFee,
          grandTotal: nextTotal,
          paidAmount: nextPaid,
          balanceAmount,
          refundAmount,
          paymentStatus,
        };
      })
    );
  };

  const handleSaveToOrder = async () => {
    if (!onSaveSlipToOrder || !currentEditSlip) return;
    setSavingOrder(true);
    setSaveMessage("");
    setSaveError(false);
    try {
      let slipToSave = currentEditSlip;
      const rawLoc = String(currentEditSlip.locationUrl || "").trim();
      if (rawLoc && isShortOrResolvableMapsUrl(rawLoc)) {
        const token = extractRawMapsUrlToken(rawLoc);
        if (token) {
          try {
            const res = await fetch(`/api/resolve-maps-url?url=${encodeURIComponent(token)}`);
            const data = await res.json();
            if (data?.success && data?.lat && data?.lng) {
              const cleanNavUrl = `https://www.google.com/maps/dir/?api=1&destination=${data.lat},${data.lng}`;
              const coordText = `${Number(data.lat).toFixed(4)}, ${Number(data.lng).toFixed(4)}`;
              slipToSave = { ...currentEditSlip, locationUrl: cleanNavUrl, locationLabel: coordText };
              setEditableSlips((prev) =>
                prev.map((s, idx) => (idx === activeEditIdx ? slipToSave : s))
              );
              setMapsResolveStatus(`Resolved pin: ${coordText} ✓`);
            }
          } catch {
            // Keep original short Maps link if offline/timeout
          }
        }
      }

      await onSaveSlipToOrder(slipToSave);
      setSaveError(false);
      setSaveMessage("Saved to order & synced!");
      setTimeout(() => setSaveMessage(""), 4000);
    } catch (err: any) {
      setSaveError(true);
      setSaveMessage(err?.message || "Failed to save changes");
    } finally {
      setSavingOrder(false);
    }
  };

  // Build A4 sheet rows: each page has [topSlot | null, bottomSlot | null]
  type PageTuple = [InvoiceSlipData | null, InvoiceSlipData | null];
  const pages: PageTuple[] = [];

  if (editableSlips.length === 1) {
    const single = editableSlips[0];
    if (layoutMode === "bottom_half") {
      pages.push([null, single]);
    } else {
      pages.push([single, null]);
    }
  } else {
    for (let i = 0; i < editableSlips.length; i += 2) {
      pages.push([editableSlips[i] || null, editableSlips[i + 1] || null]);
    }
  }

  const handlePrint = () => {
    window.print();
  };

  const renderPrintableSheets = (rootId: string, isScreenPreview: boolean) => (
    <div id={rootId} className="space-y-6">
      {pages.map(([topSlip, bottomSlip], pageIdx) => {
        const showHorizontalCutLine = Boolean(topSlip); // When Bottom Half only, keep Top 50% 100% blank!
        return (
          <div
            key={pageIdx}
            className="a4-sheet-container mx-auto bg-white text-black shadow-2xl relative border border-slate-300"
            style={{
              width: "210mm",
              height: "297mm",
              maxHeight: "297mm",
              boxSizing: "border-box",
              padding: "4mm",
              backgroundColor: "#ffffff",
              pageBreakAfter: pageIdx < pages.length - 1 ? "always" : "auto",
              breakAfter: pageIdx < pages.length - 1 ? "page" : "auto",
            }}
          >
            {/* Horizontal center scissor cut line (148.5mm / 50% height) */}
            {showHorizontalCutLine && (
              <div
                className="absolute left-0 right-0 pointer-events-none z-10 border-t border-dashed border-slate-500"
                style={{ top: "50%" }}
              >
                <span className="absolute left-2 -top-2.5 text-[9px] text-slate-600 bg-white px-1 font-mono">
                  ✂ CUT HERE TO REUSE BLANK BOTTOM HALF ON NEXT PRINT
                </span>
                <span className="absolute right-2 -top-2.5 text-[9px] text-slate-600 bg-white px-1">
                  ✂
                </span>
              </div>
            )}

            {/* 2-Row Half-A4 Flex Column (Rock-solid 144.5mm + 144.5mm geometry in Chrome Print) */}
            <div className="flex flex-col w-full box-border" style={{ height: "289mm", width: "100%" }}>
              {/* SLOT 1: TOP HALF */}
              <div style={{ height: "144.5mm", minHeight: "144.5mm", maxHeight: "144.5mm", width: "100%", flexShrink: 0 }}>
                {topSlip ? (
                  <ClassicHalfA4InvoiceSlip
                    data={topSlip}
                    isBottomHalf={false}
                  />
                ) : (
                  <div
                    className="bg-white pointer-events-none flex items-center justify-center"
                    style={{ height: "144.5mm", width: "100%", backgroundColor: "#ffffff" }}
                  >
                    {isScreenPreview && (
                      <div className="print:hidden border-2 border-dashed border-slate-300 rounded-xl px-6 py-4 text-center text-slate-500 max-w-md">
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                          ⬆️ Top Half Kept 100% Blank (Zero Ink)
                        </p>
                        <p className="text-[11px] mt-1">
                          Already printed the top half of an uncut A4 sheet? Feed it back in — your new invoice prints on the <strong>Bottom Half</strong> below.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* SLOT 2: BOTTOM HALF */}
              <div
                ref={isScreenPreview && pageIdx === 0 ? bottomHalfPreviewRef : undefined}
                style={{ height: "144.5mm", minHeight: "144.5mm", maxHeight: "144.5mm", width: "100%", flexShrink: 0 }}
              >
                {bottomSlip ? (
                  <ClassicHalfA4InvoiceSlip
                    data={bottomSlip}
                    isBottomHalf={true}
                  />
                ) : (
                  <div
                    className="bg-white pointer-events-none flex items-center justify-center"
                    style={{ height: "144.5mm", width: "100%", backgroundColor: "#ffffff" }}
                  >
                    {isScreenPreview && (
                      <div className="print:hidden border border-dashed border-slate-300 rounded-xl px-5 py-3 text-center text-slate-400">
                        <p className="text-[11px] font-semibold">
                          ✂️ Blank ½ A4 Sheet Remaining (Zero Ink Printed Here)
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const previewLocationUrl = normalizeMapsUrlForQr(currentEditSlip?.locationUrl);

  return (
    <div className="space-y-4">
      {/* ─── OPERATOR PRINT & EDIT BAR (Hidden during printing) ─── */}
      {showControls && (
        <div className="print:hidden sticky top-2 z-30 rounded-2xl bg-slate-900/95 border border-slate-700/80 backdrop-blur-md shadow-2xl text-white overflow-hidden">
          <div className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-500/40 text-cyan-400 flex items-center justify-center font-bold">
                <span className="material-symbols-outlined text-xl">print</span>
              </div>
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <span>Canon MF244dw • 2-in-1 A4 Sheet</span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-mono font-semibold">
                    Half-A4 Reusable
                  </span>
                </h2>
                <p className="text-[11px] text-slate-400">
                  Classic invoice UI • 2 per A4 sheet • Customer GPS Pin QR • Inline editable
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {editableSlips.length === 1 && (
                <div className="inline-flex rounded-xl bg-slate-800 p-1 border border-slate-700 gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("top_half")}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      layoutMode === "top_half"
                        ? "bg-cyan-500 text-slate-950 shadow-md"
                        : "text-slate-300 hover:text-white"
                    }`}
                    title="Print 1 slip on Top Half only — cut along dashed line and reinsert the blank remaining half next time!"
                  >
                    ✂️ Top Half (Save ½ A4)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLayoutMode("bottom_half");
                      setTimeout(() => {
                        bottomHalfPreviewRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                      }, 60);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      layoutMode === "bottom_half"
                        ? "bg-cyan-500 text-slate-950 shadow-md"
                        : "text-slate-300 hover:text-white"
                    }`}
                    title="Keep Top Half completely blank and print on the Bottom Half of an already top-used uncut A4 sheet"
                  >
                    ⬇️ Bottom Half (2nd Use)
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setIsEditing((v) => !v)}
                className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                  isEditing
                    ? "bg-amber-500/20 border-amber-400/60 text-amber-200"
                    : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200"
                }`}
              >
                <span>✏️</span>
                <span>{isEditing ? "Hide Editor" : "Edit Details & GPS"}</span>
              </button>

              <button
                type="button"
                onClick={handlePrint}
                className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-lg shadow-cyan-500/25 active:scale-95 cursor-pointer"
              >
                <span className="material-symbols-outlined text-base">print</span>
                <span>Print A4 Sheet</span>
              </button>

              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
              )}
            </div>
          </div>

          {/* ─── INLINE EDITABLE SLIP & GPS DRAWER ─── */}
          {isEditing && currentEditSlip && (
            <div className="border-t border-slate-800 bg-slate-950/90 p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    ✏️ Editing Slip Details
                  </span>
                  {editableSlips.length > 1 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {editableSlips.map((s, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveEditIdx(idx)}
                          className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                            activeEditIdx === idx
                              ? "bg-cyan-500 text-slate-950 font-bold"
                              : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          #{idx + 1} ({s.customerName})
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {saveMessage && (
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                        saveError
                          ? "text-rose-300 bg-rose-500/15 border border-rose-500/40"
                          : "text-emerald-300 bg-emerald-500/15 border border-emerald-500/40"
                      }`}
                    >
                      {saveMessage}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      lastResolvedInputRef.current = "";
                      const resetSlips = invoices.map(enrichInitialSlip);
                      setEditableSlips(resetSlips);
                      setNumDrafts(buildDraftMap(resetSlips));
                      setMapsResolveStatus("");
                      setSaveMessage("Reset to original order data");
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium cursor-pointer"
                  >
                    ↺ Reset
                  </button>
                  {onSaveSlipToOrder && currentEditSlip.id && (
                    <button
                      type="button"
                      onClick={handleSaveToOrder}
                      disabled={savingOrder}
                      className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      {savingOrder ? "Saving..." : "💾 Save to Order"}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
                <div>
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Customer Name
                  </label>
                  <input
                    type="text"
                    value={currentEditSlip.customerName || ""}
                    onChange={(e) => updateSlipField(activeEditIdx, { customerName: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={currentEditSlip.customerPhone || ""}
                    onChange={(e) => updateSlipField(activeEditIdx, { customerPhone: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Locality / Area
                  </label>
                  <input
                    type="text"
                    value={currentEditSlip.customerLocality || ""}
                    onChange={(e) => updateSlipField(activeEditIdx, { customerLocality: e.target.value })}
                    placeholder="e.g. Lal Chowk"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Delivery Slot / Distance
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={currentEditSlip.deliverySlot || ""}
                      onChange={(e) => updateSlipField(activeEditIdx, { deliverySlot: e.target.value })}
                      placeholder="Slot (e.g. Today)"
                      className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={currentEditSlip.distanceKm ?? ""}
                      onChange={(e) => updateSlipField(activeEditIdx, { distanceKm: e.target.value })}
                      placeholder="km"
                      className="w-16 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Full Address / Landmark (for Rider)
                  </label>
                  <input
                    type="text"
                    value={currentEditSlip.customerAddress || ""}
                    onChange={(e) => updateSlipField(activeEditIdx, { customerAddress: e.target.value })}
                    placeholder="House, lane, near mosque / landmark..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[10px] text-slate-400 uppercase font-semibold flex items-center justify-between gap-2 mb-1">
                    <span>📍 Customer GPS Link or Coords (QR Auto-Updates)</span>
                    <span className="flex items-center gap-2">
                      {resolvingMaps ? (
                        <span className="text-cyan-300">Resolving link…</span>
                      ) : mapsResolveStatus ? (
                        <span className={mapsResolveStatus.includes("✓") ? "text-emerald-400" : "text-amber-300"}>
                          {mapsResolveStatus}
                        </span>
                      ) : previewLocationUrl ? (
                        <span className="text-emerald-400">QR Ready ✓</span>
                      ) : (
                        <span className="text-amber-400">Paste Google Maps URL or lat, lng</span>
                      )}
                      {previewLocationUrl && (
                        <a
                          href={previewLocationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-cyan-400 hover:underline normal-case"
                        >
                          Test Pin ↗
                        </a>
                      )}
                    </span>
                  </label>
                  <input
                    type="text"
                    value={currentEditSlip.locationUrl || ""}
                    onChange={(e) => updateSlipField(activeEditIdx, { locationUrl: e.target.value })}
                    placeholder="Paste maps.app.goo.gl/..., full Google Maps URL, or 34.1445, 74.8245"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono text-[11px] focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Rider Instructions / Order Notes
                  </label>
                  <input
                    type="text"
                    value={currentEditSlip.notes || ""}
                    onChange={(e) => updateSlipField(activeEditIdx, { notes: e.target.value })}
                    placeholder="e.g. Call 5 mins before gate, packed Pan-Ready Steaks..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                      Scale Wt (Kg)
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      value={numDrafts[activeEditIdx]?.weight ?? ""}
                      onChange={(e) => updateNumericInput(activeEditIdx, "weight", e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                      Del. Fee (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={numDrafts[activeEditIdx]?.fee ?? "0"}
                      onChange={(e) => updateNumericInput(activeEditIdx, "fee", e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                      Total (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={numDrafts[activeEditIdx]?.total ?? "0"}
                      onChange={(e) => updateNumericInput(activeEditIdx, "total", e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                      Paid Advance (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={numDrafts[activeEditIdx]?.paid ?? "0"}
                      onChange={(e) => updateNumericInput(activeEditIdx, "paid", e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── SCREEN PREVIEW (Hidden on print when Portal handles body-level A4 pages) ─── */}
      <div className={showControls && portalTarget ? "print:hidden overflow-x-auto pb-2" : ""}>
        {renderPrintableSheets("two-up-sheet-root", true)}
      </div>

      {/* Clean body-level Print Portal for modal usage */}
      {showControls && portalTarget && createPortal(
        <div id="ut-two-up-print-portal" className="hidden print:block bg-white text-black">
          {renderPrintableSheets("two-up-print-portal-sheets", false)}
        </div>,
        portalTarget
      )}

      {/* Global Print Media CSS injection for Canon MF244dw */}
      <style jsx global>{`
        @media print {
          html,
          body {
            background-color: #ffffff !important;
            color: #000000 !important;
            margin: 0 !important;
            padding: 0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }

          @page {
            size: A4 portrait !important;
            margin: 0mm !important;
          }

          body.ut-slip-modal-open > *:not(#ut-two-up-print-portal) {
            display: none !important;
          }

          body.ut-slip-modal-open #ut-two-up-print-portal {
            display: block !important;
            width: 210mm !important;
            margin: 0 !important;
            padding: 0 !important;
          }

          header,
          footer,
          nav,
          aside,
          .print\\:hidden,
          #header,
          #footer {
            display: none !important;
          }

          .a4-sheet-container {
            width: 210mm !important;
            height: 297mm !important;
            max-height: 297mm !important;
            box-shadow: none !important;
            border: none !important;
            margin: 0 !important;
            padding: 4mm !important;
            page-break-after: always !important;
            break-after: page !important;
          }

          #two-up-sheet-root,
          #two-up-print-portal-sheets {
            margin: 0 !important;
            padding: 0 !important;
          }
        }
      `}</style>
    </div>
  );
}
