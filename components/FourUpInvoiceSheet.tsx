"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { generateFastQrDataUrl } from "@/lib/qrCode";
import {
  normalizeMapsUrlForQr,
  extractCoordsFromMapsUrl,
  parseOrderAddressMetadata,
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

const COPY_LABELS = [
  "TAX INVOICE • CUSTOMER COPY",
  "DELIVERY LABEL • RIDER COPY",
];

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
 * Half-A4 Invoice & Rider Dispatch Label Component (~202mm x 140mm)
 * Designed specifically for crisp monochrome laser printing on Canon MF244dw:
 * - Left 68%: Invoice, Rider Call/Address/Landmark, Weights & Payment Status, Gourmet Care
 * - Right 32%: Offline SVG QR Code for Customer's Latest GPS Pin + Prepaid Seal / COD UPI QR
 */
function HalfA4InvoiceSlip({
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

  const normalizedLocationUrl = normalizeMapsUrlForQr(data.locationUrl) || data.locationUrl || "";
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
  const deliveryLine = [
    localityClean,
    addressClean && addressClean.toLowerCase() !== localityClean.toLowerCase() ? addressClean : "",
  ]
    .filter(Boolean)
    .join(" — ") || "Srinagar (See GPS Pin / Call Customer)";

  const distLabel = data.distanceKm
    ? String(data.distanceKm).toLowerCase().includes("km")
      ? String(data.distanceKm)
      : `${data.distanceKm} km`
    : "";

  return (
    <div
      className={`relative bg-white text-black font-sans box-border flex flex-col justify-between overflow-hidden ${
        isBottomHalf ? "pt-3 pb-2 px-3" : "pt-2 pb-3 px-3"
      }`}
      style={{
        height: "144.5mm",
        maxHeight: "144.5mm",
        width: "100%",
        color: "#000000",
        backgroundColor: "#ffffff",
      }}
    >
      {/* ─── 1. HEADER BAR ─── */}
      <div className="flex items-center justify-between border-b-2 border-black pb-1.5 mb-1.5">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/urban-trout-seal.png"
            alt="Urban Trout"
            className="w-8 h-8 object-contain grayscale contrast-125 shrink-0"
          />
          <div>
            <h1 className="text-[14px] font-black tracking-tight leading-none text-black">
              URBAN TROUT AQUACULTURE
            </h1>
            <p className="text-[8.5px] text-black font-semibold leading-tight mt-0.5">
              Fresh Live Indoor RAS Trout Farm • Malabagh, Srinagar • 0% Ice Guarantee
            </p>
            <p className="text-[8px] text-slate-700 font-mono leading-tight">
              Support / Dispatch: +91 84910 06127 / +91 70066 04148
            </p>
          </div>
        </div>

        <div className="text-right">
          <span className="inline-block border border-black px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider bg-slate-100 text-black">
            {copyLabel || "TAX INVOICE & RIDER DISPATCH SLIP"}
          </span>
          <div className="flex items-center justify-end gap-2 mt-0.5 font-mono text-[9px]">
            <span className="font-black text-black">#{data.invoiceNumber || data.orderNumber}</span>
            <span className="text-slate-600">•</span>
            <span className="font-semibold text-black">{dateStr}, {timeStr}</span>
          </div>
        </div>
      </div>

      {/* ─── 2. TWO-COLUMN CORE: INVOICE & ADDRESS LEFT | GPS QR & PAYMENT RIGHT ─── */}
      <div className="grid grid-cols-[1fr_52mm] gap-2.5 flex-1 min-h-0">
        {/* LEFT COLUMN */}
        <div className="flex flex-col justify-between min-w-0">
          {/* Rider & Customer Label Box */}
          <div className="border-2 border-black rounded-md p-2 mb-1.5 bg-white">
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-300 pb-1 mb-1">
              <div className="min-w-0">
                <span className="text-[7.5px] font-black uppercase tracking-wider text-slate-600 block">
                  DELIVER TO CUSTOMER
                </span>
                <p className="text-[12px] font-black text-black leading-tight truncate">
                  {data.customerName || "Valued Customer"}
                </p>
              </div>
              <div className="text-right shrink-0">
                <span className="text-[7.5px] font-black uppercase tracking-wider text-slate-600 block">
                  CALL RIDER / CUSTOMER
                </span>
                <p className="text-[12px] font-black font-mono text-black leading-tight">
                  {formattedPhone}
                </p>
              </div>
            </div>

            <div className="text-[9px] leading-snug text-black space-y-0.5">
              <p className="font-semibold">
                <span className="font-black uppercase text-[8px] mr-1">ADDRESS:</span>
                {deliveryLine}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[8px] font-mono pt-0.5">
                {localityClean && (
                  <span>
                    <strong>AREA:</strong> {localityClean}
                    {distLabel ? ` (~${distLabel})` : ""}
                  </span>
                )}
                {data.deliverySlot && (
                  <span>
                    <strong>SLOT:</strong> {data.deliverySlot}
                  </span>
                )}
                {data.notes && (
                  <span className="font-sans font-bold text-black">
                    <strong>NOTE:</strong> {data.notes}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Itemized Table + Catch-Weight Math */}
          <div className="mb-1.5">
            <table className="w-full text-[8.5px] leading-tight border-collapse">
              <thead>
                <tr className="border-b-2 border-black text-black font-black bg-slate-100">
                  <th className="text-left py-1 px-1">Item Description</th>
                  <th className="text-center py-1 px-1">Ordered</th>
                  <th className="text-center py-1 px-1">Scale Wt</th>
                  <th className="text-right py-1 px-1">Rate</th>
                  <th className="text-right py-1 px-1">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300 font-mono">
                {(data.items || []).slice(0, 3).map((item, idx) => {
                  const actWt = item.weightKg ?? item.quantity ?? 1;
                  const ordWt = item.orderedWeightKg ?? actWt;
                  const rate = item.pricePerKg ?? item.price ?? 580;
                  return (
                    <tr key={idx}>
                      <td className="py-1 px-1 font-sans font-bold text-black truncate max-w-[58mm]">
                        {item.name}
                      </td>
                      <td className="py-1 px-1 text-center text-slate-700">
                        {ordWt} {item.unit || "Kg"}
                      </td>
                      <td className="py-1 px-1 text-center font-black text-black">
                        {actWt} {item.unit || "Kg"}
                      </td>
                      <td className="py-1 px-1 text-right">₹{rate}</td>
                      <td className="py-1 px-1 text-right font-black">
                        ₹{Number(item.total || 0).toLocaleString("en-IN")}
                      </td>
                    </tr>
                  );
                })}
                {(data.deliveryFee || 0) > 0 && (
                  <tr>
                    <td colSpan={4} className="py-0.5 px-1 font-sans text-right text-slate-700">
                      Express Delivery Charge
                    </td>
                    <td className="py-0.5 px-1 text-right font-bold">
                      ₹{Number(data.deliveryFee).toLocaleString("en-IN")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="flex items-center justify-between border-t-2 border-black pt-1 mt-0.5 font-mono text-[8.5px]">
              <div className="text-black">
                {hasWeightVariance ? (
                  <span>
                    <strong>Catch Reconciliation:</strong> Scale {actualWeight.toFixed(2)} Kg vs Ordered{" "}
                    {orderedWeight.toFixed(2)} Kg
                  </span>
                ) : (
                  <span>
                    <strong>Net Scale Weight:</strong>{" "}
                    {actualWeight > 0 ? `${actualWeight.toFixed(2)} Kg` : "Verified"} •{" "}
                    {(data.deliveryFee || 0) === 0 ? "Delivery FREE" : `Delivery ₹${data.deliveryFee}`}
                  </span>
                )}
              </div>
              <div className="text-right font-black text-[11px]">
                TOTAL: ₹{Number(data.grandTotal || 0).toLocaleString("en-IN")}
              </div>
            </div>
          </div>

          {/* Payment Status Strip */}
          {refundAmount > 0 ? (
            <div className="border-2 border-black rounded px-2 py-1 mb-1.5 bg-slate-100 text-black flex items-center justify-between text-[8.5px] font-black">
              <span>💵 CASH REFUND DUE: RETURN ₹{refundAmount.toLocaleString("en-IN")} AT HANDOVER</span>
              <span className="font-mono text-[8px]">Paid: ₹{paidAmount.toLocaleString("en-IN")}</span>
            </div>
          ) : remainingAmount > 0 ? (
            <div className="border-2 border-black rounded px-2 py-1 mb-1.5 bg-white text-black flex items-center justify-between text-[8.5px] font-black">
              <span>⚠️ COLLECT ON DELIVERY: ₹{remainingAmount.toLocaleString("en-IN")}</span>
              <span className="font-mono text-[8px]">
                {paidAmount > 0 ? `Adv Paid ₹${paidAmount.toLocaleString("en-IN")} • Cash / Scan QR` : "Cash or Scan UPI QR →"}
              </span>
            </div>
          ) : (
            <div className="border border-black rounded px-2 py-1 mb-1.5 bg-slate-100 text-black flex items-center justify-between text-[8px] font-black">
              <span>✓ PAID IN FULL ({data.paymentMethod || "PREPAID ONLINE"})</span>
              <span className="font-mono">₹{Number(data.grandTotal || 0).toLocaleString("en-IN")} • DO NOT COLLECT CASH</span>
            </div>
          )}

          {/* Compact Care + Visceral Weight Notice (Side-by-Side, zero overflow) */}
          <div className="grid grid-cols-2 gap-1.5 text-[7px] leading-tight">
            <div className="border border-slate-400 rounded p-1.5 bg-slate-50">
              <p className="font-black text-black mb-0.5">⚖️ Live Weight &amp; Cleaning Note</p>
              <p className="text-slate-800">
                Weighed live at harvest; hygienic descaling &amp; gutting removes viscera/gills (~12–18% dressing loss). 100% pan-ready steaks.
              </p>
            </div>
            <div className="border border-slate-400 rounded p-1.5 bg-white">
              <p className="font-black text-black mb-0.5">❄️ Storage &amp; Cooking Care</p>
              <p className="text-slate-800">
                Keep chilled (0–4°C), rinse cold water only, cook within 24–48h (6–8 mins). Do NOT wash warm or refreeze once thawed.
              </p>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: GPS LOCATION QR + PAYMENT/PREPAID SEAL */}
        <div className="flex flex-col justify-between border-l-2 border-dashed border-slate-400 pl-2.5">
          {/* Customer Latest GPS QR Block */}
          <div className="border-2 border-black rounded-md p-1.5 text-center bg-white flex flex-col items-center">
            <span className="inline-block w-full bg-black text-white text-[8px] font-black uppercase tracking-wider py-0.5 rounded-sm mb-1">
              📍 SCAN FOR GPS PIN
            </span>

            {locationQrUrl ? (
              <>
                <div className="w-[29mm] h-[29mm] border border-black p-0.5 bg-white flex items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={locationQrUrl}
                    alt="Customer GPS Location QR"
                    className="w-full h-full object-contain"
                  />
                </div>
                <p className="text-[7.5px] font-black text-black mt-1 leading-tight">
                  GOOGLE MAPS NAVIGATION
                </p>
                <p className="text-[7px] font-mono text-slate-700 leading-tight break-all max-w-full">
                  {coordsDisplay || "Latest Shared Pin"}
                </p>
              </>
            ) : (
              <div className="w-[29mm] h-[29mm] border border-dashed border-slate-500 bg-slate-50 flex flex-col items-center justify-center p-1 text-center">
                <span className="text-[9px] font-black text-black">NO GPS PIN</span>
                <span className="text-[7px] text-slate-700 mt-0.5 leading-tight">
                  Add pin in Edit Details or call customer
                </span>
              </div>
            )}
          </div>

          {/* Bottom Right: COD Payment QR / Refund Box / Verified Prepaid Seal */}
          {refundAmount > 0 ? (
            <div className="border-2 border-black rounded-md p-1.5 text-center bg-slate-100 mt-1.5">
              <span className="text-[8px] font-black block text-black">💵 REFUND AT DOORSTEP</span>
              <span className="text-[11px] font-mono font-black block text-black my-0.5">
                ₹{refundAmount.toLocaleString("en-IN")}
              </span>
              <span className="text-[7px] font-mono block text-slate-700">
                [ ] Cash   [ ] UPI Returned
              </span>
            </div>
          ) : remainingAmount > 0 ? (
            <div className="border-2 border-black rounded-md p-1.5 text-center bg-white mt-1.5 flex flex-col items-center">
              <span className="text-[7.5px] font-black uppercase text-black block mb-0.5">
                COLLECT VIA UPI • ₹{remainingAmount.toLocaleString("en-IN")}
              </span>
              <div className="w-[18mm] h-[18mm] border border-black p-0.5 bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={paymentQrUrl} alt="Locked Payment UPI QR" className="w-full h-full object-contain" />
              </div>
              <span className="text-[6.5px] font-mono text-slate-700 mt-0.5 truncate max-w-full">
                {upi}
              </span>
            </div>
          ) : (
            <div className="border-2 border-black rounded-md p-1.5 bg-slate-100 mt-1.5 text-center">
              <div className="flex items-center justify-center gap-1">
                <span className="text-[9px] font-black uppercase tracking-wider text-black">
                  ✓ VERIFIED PREPAID
                </span>
              </div>
              <p className="text-[7.5px] font-mono font-bold text-black mt-0.5">
                {data.paymentMethod || "Online / UPI"}
              </p>
              {data.paymentId && (
                <p className="text-[6.5px] font-mono text-slate-700 truncate">
                  {data.paymentId}
                </p>
              )}
              <p className="text-[6.5px] font-black uppercase border-t border-slate-400 pt-0.5 mt-0.5 text-black">
                Zero Cash Collection
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Canon MF244dw 2-Up Half-A4 Invoice & Rider Dispatch Sheet
 * - Supports Top Half Only (save ½ A4 paper to reinsert next time),
 *   Bottom Half Only (print on the remaining half of an A4 sheet),
 *   and Full Sheet (2 copies: Customer + Rider, or 2 distinct batch orders per page).
 * - Full inline edit drawer for customer name, phone, address, GPS pin (live QR), slot, notes & weights.
 */
export default function FourUpInvoiceSheet({
  invoices,
  onClose,
  showControls = true,
  onSaveSlipToOrder,
}: FourUpInvoiceSheetProps) {
  const [editableSlips, setEditableSlips] = useState<InvoiceSlipData[]>(() =>
    invoices.map(enrichInitialSlip)
  );
  const [layoutMode, setLayoutMode] = useState<TwoUpLayoutMode>(
    invoices.length === 1 ? "top_half" : "full_sheet"
  );
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [activeEditIdx, setActiveEditIdx] = useState<number>(0);
  const [savingOrder, setSavingOrder] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<string>("");
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  // Sync if caller passes different invoices
  useEffect(() => {
    setEditableSlips(invoices.map(enrichInitialSlip));
    setLayoutMode(invoices.length === 1 ? "top_half" : "full_sheet");
    setActiveEditIdx(0);
    setSaveMessage("");
  }, [invoices]);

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

  const updateSlipField = (idx: number, patch: Partial<InvoiceSlipData>) => {
    setEditableSlips((prev) =>
      prev.map((slip, i) => {
        if (i !== idx) return slip;
        const merged = { ...slip, ...patch };
        if (patch.locationUrl !== undefined) {
          const norm = normalizeMapsUrlForQr(patch.locationUrl);
          merged.locationLabel = extractCoordsFromMapsUrl(norm) || (norm ? "Custom Map Pin" : "");
        }
        return merged;
      })
    );
  };

  const updateSlipWeightOrMoney = (
    idx: number,
    fields: { totalWeight?: number; deliveryFee?: number; grandTotal?: number; paidAmount?: number; paymentStatus?: string }
  ) => {
    setEditableSlips((prev) =>
      prev.map((slip, i) => {
        if (i !== idx) return slip;
        const nextWeight = fields.totalWeight !== undefined ? fields.totalWeight : (slip.totalWeight || 0);
        const nextFee = fields.deliveryFee !== undefined ? fields.deliveryFee : (slip.deliveryFee || 0);
        let nextTotal = fields.grandTotal !== undefined ? fields.grandTotal : slip.grandTotal;
        let nextItems = slip.items;

        if (fields.totalWeight !== undefined && slip.items.length > 0) {
          const first = slip.items[0];
          const rate = first.pricePerKg ?? first.price ?? 580;
          const itemTotal = Math.round(nextWeight * rate);
          nextItems = [
            { ...first, weightKg: nextWeight, quantity: nextWeight, total: itemTotal },
            ...slip.items.slice(1),
          ];
          const otherItemsSum = slip.items.slice(1).reduce((s, it) => s + (it.total || 0), 0);
          if (fields.grandTotal === undefined) {
            nextTotal = itemTotal + otherItemsSum + nextFee;
          }
        } else if (fields.deliveryFee !== undefined && fields.grandTotal === undefined) {
          const itemsSum = slip.items.reduce((s, it) => s + (it.total || 0), 0);
          nextTotal = itemsSum + nextFee;
        }

        const nextPaid = fields.paidAmount !== undefined ? fields.paidAmount : (slip.paidAmount ?? 0);
        const refundAmount = nextPaid > nextTotal ? nextPaid - nextTotal : 0;
        const balanceAmount = nextTotal > nextPaid ? nextTotal - nextPaid : 0;
        const paymentStatus =
          fields.paymentStatus ??
          (refundAmount > 0 ? "REFUND DUE" : nextPaid >= nextTotal && nextTotal > 0 ? "PAID" : "PAYMENT DUE");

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
    try {
      await onSaveSlipToOrder(currentEditSlip);
      setSaveMessage("Saved to order & synced!");
      setTimeout(() => setSaveMessage(""), 3000);
    } catch (err: any) {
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
    if (layoutMode === "top_half") {
      pages.push([single, null]);
    } else if (layoutMode === "bottom_half") {
      pages.push([null, single]);
    } else {
      pages.push([single, single]);
    }
  } else {
    for (let i = 0; i < editableSlips.length; i += 2) {
      pages.push([editableSlips[i] || null, editableSlips[i + 1] || null]);
    }
  }

  const handlePrint = () => {
    window.print();
  };

  const renderPrintableSheets = (rootId: string) => (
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

            {/* 2-Row Half-A4 Grid */}
            <div className="grid grid-rows-2 h-full w-full box-border">
              {/* SLOT 1: TOP HALF */}
              <div style={{ height: "144.5mm", width: "100%" }}>
                {topSlip ? (
                  <HalfA4InvoiceSlip
                    data={topSlip}
                    isBottomHalf={false}
                    copyLabel={
                      editableSlips.length === 1 && layoutMode === "full_sheet"
                        ? COPY_LABELS[0]
                        : undefined
                    }
                  />
                ) : (
                  <div
                    className="bg-white pointer-events-none"
                    style={{ height: "100%", width: "100%", backgroundColor: "#ffffff" }}
                  />
                )}
              </div>

              {/* SLOT 2: BOTTOM HALF */}
              <div style={{ height: "144.5mm", width: "100%" }}>
                {bottomSlip ? (
                  <HalfA4InvoiceSlip
                    data={bottomSlip}
                    isBottomHalf={true}
                    copyLabel={
                      editableSlips.length === 1 && layoutMode === "full_sheet"
                        ? COPY_LABELS[1]
                        : undefined
                    }
                  />
                ) : (
                  <div
                    className="bg-white pointer-events-none"
                    style={{ height: "100%", width: "100%", backgroundColor: "#ffffff" }}
                  />
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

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
                  2 roomy slips per A4 • GPS Pin QR for rider • Inline editable before printing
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
                    title="Print 1 slip on Top Half only — cut along dashed line and insert blank remaining half next time!"
                  >
                    ✂️ Top Half (Save ½ A4)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("bottom_half")}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      layoutMode === "bottom_half"
                        ? "bg-cyan-500 text-slate-950 shadow-md"
                        : "text-slate-300 hover:text-white"
                    }`}
                    title="Keep Top Half completely blank and print on Bottom Half of an already top-used A4 sheet"
                  >
                    ⬇️ Bottom Half (2nd Use)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("full_sheet")}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      layoutMode === "full_sheet"
                        ? "bg-cyan-500 text-slate-950 shadow-md"
                        : "text-slate-300 hover:text-white"
                    }`}
                    title="Print Customer Copy on Top + Rider Copy on Bottom"
                  >
                    📄 2 Copies (Cust + Rider)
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
                    ✏️ Editing Slip Label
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
                    <span className="text-[11px] font-semibold text-emerald-400">{saveMessage}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEditableSlips(invoices.map(enrichInitialSlip));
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
                  <label className="text-[10px] text-slate-400 uppercase font-semibold flex items-center justify-between mb-1">
                    <span>📍 Customer GPS Link or Coords (QR Auto-Updates)</span>
                    {normalizeMapsUrlForQr(currentEditSlip.locationUrl) ? (
                      <span className="text-emerald-400">QR Ready ✓</span>
                    ) : (
                      <span className="text-amber-400">Paste Google Maps URL or lat, lng</span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={currentEditSlip.locationUrl || ""}
                    onChange={(e) => updateSlipField(activeEditIdx, { locationUrl: e.target.value })}
                    placeholder="https://www.google.com/maps/dir/?api=1&destination=34.1445,74.8245 or 34.1445, 74.8245"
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

                <div>
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Scale Wt (Kg) &amp; Del. Fee (₹)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      step="0.05"
                      value={currentEditSlip.totalWeight ?? ""}
                      onChange={(e) =>
                        updateSlipWeightOrMoney(activeEditIdx, {
                          totalWeight: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-1/2 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="number"
                      value={currentEditSlip.deliveryFee ?? 0}
                      onChange={(e) =>
                        updateSlipWeightOrMoney(activeEditIdx, {
                          deliveryFee: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-1/2 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                    Total (₹) &amp; Paid Advance (₹)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      value={currentEditSlip.grandTotal ?? 0}
                      onChange={(e) =>
                        updateSlipWeightOrMoney(activeEditIdx, {
                          grandTotal: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-1/2 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="number"
                      value={currentEditSlip.paidAmount ?? 0}
                      onChange={(e) =>
                        updateSlipWeightOrMoney(activeEditIdx, {
                          paidAmount: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-1/2 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:border-cyan-400 focus:outline-none"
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
        {renderPrintableSheets("two-up-sheet-root")}
      </div>

      {/* Clean body-level Print Portal for modal usage */}
      {showControls && portalTarget && createPortal(
        <div id="ut-two-up-print-portal" className="hidden print:block bg-white text-black">
          {renderPrintableSheets("two-up-print-portal-sheets")}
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
