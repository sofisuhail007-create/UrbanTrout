"use client";
import { useEffect, useState, useRef } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import FourUpInvoiceSheet, { InvoiceSlipData } from "@/components/FourUpInvoiceSheet";
import { numberToIndianWords } from "@/lib/numberWords";
import { downloadElementAsSinglePagePdf } from "@/lib/pdfGenerator";
import { generateFastQrDataUrl } from "@/lib/qrCode";
import { buildInvoiceCostBreakdown } from "@/lib/invoiceBreakdown";

interface DecodedInvoice {
  invoiceNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  items: Array<{
    name: string;
    weightKg: number;
    orderedWeightKg?: number;
    pricePerKg: number;
    total: number;
    standardRate?: number;
    standardTotal?: number;
    discountAmount?: number;
  }>;
  orderedWeight?: number;
  totalWeight: number;
  subtotal?: number;
  deliveryFee?: number;
  grandTotal: number;
  standardTotal?: number;
  discountAmount?: number;
  paidAmount?: number;
  balanceAmount?: number;
  refundAmount?: number;
  balanceStatus?: string;
  notes?: string;
  createdAt: number;
  isKhata?: boolean;
  isExpired: boolean;
  expiresInHours?: number;
  paymentStatus?: string;
  paymentMethod?: string;
  paymentMode?: string;
  paymentLinkUrl?: string;
  paymentLinkId?: string;
  paymentId?: string;
  qrImageUrl?: string;
  upiId?: string;
}

function mapInvoiceData(parsed: any, fallbackNum: string): DecodedInvoice {
  const createdTimestamp = parsed.ts || parsed.createdAt || Date.now();
  const elapsedMs = Date.now() - createdTimestamp;
  const grandTot = parsed.tot ?? parsed.grandTotal ?? 0;

  const isPaidOrSettled =
    parsed.paymentStatus === "PAID" ||
    parsed.balanceStatus === "settled" ||
    parsed.balanceStatus === "waived_final" ||
    (parsed.balanceAmount !== undefined && Number(parsed.balanceAmount) <= 0) ||
    (parsed.paidAmount !== undefined && grandTot > 0 && Number(parsed.paidAmount) >= grandTot);

  const isKhata =
    Boolean(parsed.isKhata) ||
    String(parsed.num || parsed.invoiceNumber || fallbackNum || "").toUpperCase().startsWith("VL-") ||
    String(parsed.notes || "").toLowerCase().includes("khata") ||
    String(parsed.notes || "").toLowerCase().includes("vending center");

  const maxAgeMs = 48 * 60 * 60 * 1000;
  // Khata credit ledger bills do NOT expire after 48h; they stay active until settled
  const isExpired = !isKhata && !isPaidOrSettled && elapsedMs > maxAgeMs;
  const remainingHours = isKhata ? 720 : Math.max(0, Math.ceil((maxAgeMs - elapsedMs) / (1000 * 60 * 60)));

  // If paid or settled, balance MUST be 0 and paidAmount defaults to grandTot
  let paid = parsed.paidAmount !== undefined ? Number(parsed.paidAmount) : undefined;
  let balance = parsed.balanceAmount !== undefined ? Number(parsed.balanceAmount) : undefined;

  if (isPaidOrSettled) {
    balance = 0;
    if (paid === undefined || paid < grandTot) {
      paid = grandTot;
    }
  } else {
    if (paid === undefined && balance !== undefined) {
      paid = Math.max(0, grandTot - balance);
    }
    if (balance === undefined) {
      balance = (paid !== undefined && grandTot > paid) ? grandTot - paid : grandTot;
    }
  }

  const refund = parsed.refundAmount !== undefined
    ? Number(parsed.refundAmount)
    : (paid !== undefined && paid > grandTot ? paid - grandTot : 0);

  const rawMethod = String(parsed.paymentMethod || "");
  const pLinkUrl = parsed.paymentLinkUrl || parsed.payUrl || parsed.payment_link_url || undefined;
  const pLinkId = parsed.paymentLinkId || parsed.payment_link_id || undefined;
  const pMode = parsed.paymentMode || (
    rawMethod.toLowerCase().includes("cashfree") ||
    rawMethod.toLowerCase().includes("razorpay") ||
    (pLinkUrl && (String(pLinkUrl).includes("cashfree") || String(pLinkUrl).includes("rzp")))
      ? "cashfree"
      : undefined
  );

  return {
    invoiceNumber: parsed.num || parsed.invoiceNumber || fallbackNum,
    customerName: parsed.name || parsed.customerName || "Valued Customer",
    customerPhone: parsed.phone || parsed.customerPhone || "N/A",
    customerAddress: parsed.address || parsed.customerAddress || "",
    items: (parsed.items || []).map((i: any) => ({
      name: i.n || i.name || "Himalayan Rainbow Trout",
      weightKg: i.w ?? i.weightKg ?? 1,
      orderedWeightKg: i.ow ?? i.orderedWeightKg ?? (i.w ?? i.weightKg ?? 1),
      pricePerKg: i.r ?? i.pricePerKg ?? 550,
      total: i.t ?? i.total ?? 550,
      standardRate: i.standardRate,
      standardTotal: i.standardTotal,
      discountAmount: i.discountAmount,
    })),
    orderedWeight: parsed.ow ?? parsed.orderedWeight,
    totalWeight: parsed.tw ?? parsed.totalWeight ?? 0,
    subtotal: parsed.subtotal ?? (grandTot - (parsed.deliveryFee || 0)),
    deliveryFee: parsed.deliveryFee ?? 0,
    grandTotal: grandTot,
    standardTotal: parsed.standardTotal,
    discountAmount: parsed.discountAmount,
    paidAmount: paid,
    balanceAmount: balance,
    refundAmount: refund,
    balanceStatus: parsed.balanceStatus || ((balance !== undefined && balance > 0) ? "pending" : (isPaidOrSettled ? "settled" : undefined)),
    notes: parsed.notes || "",
    createdAt: createdTimestamp,
    isKhata: Boolean(isKhata),
    isExpired,
    expiresInHours: remainingHours,
    paymentStatus: parsed.paymentStatus || (refund > 0 ? "REFUND DUE" : (isPaidOrSettled ? "PAID" : "PAYMENT DUE")),
    paymentMethod: parsed.paymentMethod || (pMode === "cashfree" ? "Cashfree Link (WhatsApp)" : "UPI"),
    paymentMode: pMode,
    paymentLinkUrl: pLinkUrl,
    paymentLinkId: pLinkId,
    paymentId: parsed.paymentId || undefined,
    qrImageUrl: parsed.qrImageUrl || undefined,
    upiId: parsed.upiId || parsed.jkBankDetails?.upiId,
  };
}

export default function PublicInvoicePage() {
  const params = useParams();
  const rawParam = (params?.id as string) || "";
  const [invoice, setInvoice] = useState<DecodedInvoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [upiId, setUpiId] = useState("Vyapar.178760132267@hdfcbank");
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [viewMode, setViewMode] = useState<"standard" | "4up">("standard");
  const [requiresVerification, setRequiresVerification] = useState(false);
  const [verifyPhoneLast4, setVerifyPhoneLast4] = useState("");
  const [verifyError, setVerifyError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const autoPrintedRef = useRef(false);

  const loadInvoice = async (phoneLast4?: string) => {
    try {
      const cleanDigits = rawParam.replace(/\D/g, "");

      // 1. Fetch Store UPI ID
      const { data: upiData } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "upi_id")
        .single();
      if (upiData?.value) setUpiId(upiData.value);

      // Check if 4-up mode is requested via URL
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get("format") === "4up" || urlParams.get("mode") === "4up") {
        setViewMode("4up");
      }

      // 2. PRIMARY: Read invoice data from URL ?d= query param (100% reliable, zero DB)
      const encodedData = urlParams.get("d");
      if (encodedData) {
        try {
          const parsed = JSON.parse(decodeURIComponent(atob(encodedData)));
          setInvoice(mapInvoiceData(parsed, rawParam));
          setRequiresVerification(false);
          return;
        } catch (e) {
          console.warn("Could not decode ?d= param:", e);
        }
      }

      // 3. Primary Lookup: Fetch from authenticated /api/invoice server endpoint
      const tokenParam = urlParams.get("t");
      const { data: { session } } = await supabase.auth.getSession();
      const authHeaders: HeadersInit | undefined = session?.access_token
        ? { Authorization: `Bearer ${session.access_token}` }
        : undefined;

      const buildApiUrl = (targetId: string) => {
        const qs = new URLSearchParams({ id: targetId });
        if (tokenParam) qs.set("t", tokenParam);
        if (phoneLast4) qs.set("p", phoneLast4);
        return `/api/invoice?${qs.toString()}`;
      };

      let res = await fetch(buildApiUrl(rawParam), { headers: authHeaders });
      if (res.status === 404 && cleanDigits && cleanDigits !== rawParam) {
        res = await fetch(buildApiUrl(cleanDigits), { headers: authHeaders });
      }

      if (res.ok) {
        const json = await res.json();
        if (json?.success && json.invoice) {
          setInvoice(mapInvoiceData(json.invoice, json.invoice.invoiceNumber || rawParam));
          setRequiresVerification(false);
          setVerifyError("");
          return;
        }
      }

      if (res.status === 401) {
        const json = await res.json().catch(() => null);
        setRequiresVerification(true);
        setRateLimited(false);
        if (phoneLast4) {
          setVerifyError(json?.error || "Mobile digits did not match this invoice.");
        }
        return;
      }

      if (res.status === 429) {
        setRequiresVerification(true);
        setRateLimited(true);
        setVerifyError("Too many verification attempts. Please wait a minute and try again.");
        return;
      }

      // 3c. Fallback: Base64 decoding if legacy URL
      let decodedObj: any = null;
      try {
        const jsonStr = decodeURIComponent(atob(rawParam));
        decodedObj = JSON.parse(jsonStr);
      } catch {}

      if (decodedObj && (decodedObj.ts || decodedObj.tot)) {
        setInvoice(mapInvoiceData(decodedObj, "UT-INV-LIVE"));
        return;
      }
    } catch (err) {
      console.error("Invoice parse error:", err);
    } finally {
      setLoading(false);
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (rawParam) {
      loadInvoice();
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawParam]);

  const handleVerifyPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = verifyPhoneLast4.replace(/\D/g, "");
    if (digits.length < 4) {
      setVerifyError("Please enter the last 4 digits of your registered mobile number.");
      return;
    }
    setVerifyError("");
    setVerifying(true);
    await loadInvoice(digits);
  };

  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const handleDirectDownloadPdf = async () => {
    if (!invoice) return;
    setDownloadingPdf(true);
    try {
      const filename = `UrbanTrout-Invoice-${invoice.invoiceNumber || rawParam}.pdf`;
      await downloadElementAsSinglePagePdf("printable-invoice", filename);
    } finally {
      setDownloadingPdf(false);
    }
  };

  // Handle auto-download if ?download=true, ?pdf=true, or ?autoprint=true in URL
  useEffect(() => {
    if (!loading && invoice && !autoPrintedRef.current) {
      const urlParams = new URLSearchParams(window.location.search);
      if (
        urlParams.get("download") === "true" ||
        urlParams.get("pdf") === "true" ||
        urlParams.get("autoprint") === "true"
      ) {
        autoPrintedRef.current = true;
        const timer = setTimeout(() => {
          handleDirectDownloadPdf();
        }, 500);
        return () => clearTimeout(timer);
      } else if (urlParams.get("print") === "true") {
        autoPrintedRef.current = true;
        const timer = setTimeout(() => {
          window.print();
        }, 500);
        return () => clearTimeout(timer);
      }
    }
  }, [loading, invoice]);

  const copyUpi = () => {
    const activeUpi = invoice?.upiId || upiId;
    navigator.clipboard.writeText(activeUpi);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2500);
  };

  const copyInvoiceLink = () => {
    if (typeof window !== "undefined") {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const handleShareWhatsApp = () => {
    if (!invoice) return;
    const cleanPhone = invoice.customerPhone.replace(/\D/g, "").slice(-10);
    const origin = typeof window !== "undefined" ? window.location.origin : "https://urbantrout.in";
    const tokenParam =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("t") : null;
    const invoiceUrl = `${origin}/invoice/${invoice.invoiceNumber}${tokenParam ? `?t=${encodeURIComponent(tokenParam)}` : ""}`;

    const text = `*URBAN TROUT AQUACULTURE* — Official Tax Invoice\n` +
      `Invoice No: *#${invoice.invoiceNumber}*\n` +
      `Customer: ${invoice.customerName}\n` +
      `Total Weight: ${invoice.totalWeight.toFixed(2)} Kg\n` +
      `Total Bill: *₹${invoice.grandTotal.toLocaleString("en-IN")}*\n` +
      `Status: *${invoice.paymentStatus || "PAYMENT DUE"}*\n\n` +
      `*View & Download Invoice:* ${invoiceUrl}\n\n` +
      `Urban Trout Farm Helpline: +91 84910 06127`;

    const url = cleanPhone.length === 10
      ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank");
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#020d12] flex items-center justify-center p-4 text-center">
        <div className="space-y-3">
          <div className="w-10 h-10 border-2 border-cyan-400 border-t-transparent animate-spin rounded-full mx-auto" />
          <p className="text-cyan-400 text-sm font-semibold">Loading Tax Invoice…</p>
        </div>
      </div>
    );
  }

  // EXPIRED INVOICE STATE (48-Hour Validity Period Ended)
  if (invoice?.isExpired) {
    return (
      <div className="min-h-screen bg-[#020d12] flex items-center justify-center p-4 text-center">
        <div className="max-w-md bg-slate-900/90 border border-amber-500/30 rounded-3xl p-8 space-y-4 shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-3xl">timer_off</span>
          </div>
          <div>
            <h2 className="text-xl font-bold text-white mb-2" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
              Invoice Link Expired
            </h2>
            <p className="text-slate-400 text-xs leading-relaxed" style={{ fontFamily: '"Manrope", sans-serif' }}>
              This invoice link has exceeded its <strong>48-hour validity period</strong>. To request a fresh invoice or order farm-fresh trout, please contact our farm counter.
            </p>
          </div>

          <div className="pt-2 flex flex-col gap-2">
            <a
              href="tel:+918491006127"
              className="py-3 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase tracking-wider transition-all"
            >
              📞 Call Farm Helpline (+91 84910 06127)
            </a>
            <Link
              href="/"
              className="py-2.5 px-4 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs uppercase tracking-wider hover:bg-slate-700 transition-all"
            >
              Go to Homepage
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (requiresVerification && !invoice) {
    return (
      <div className="min-h-screen bg-[#020d12] flex items-center justify-center p-4 text-center">
        <div className="max-w-md w-full bg-slate-900/90 border border-cyan-500/30 rounded-3xl p-8 space-y-5 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-3xl">verified_user</span>
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-bold text-white">Verify to View Invoice</h2>
            <p className="text-slate-400 text-xs leading-relaxed">
              Enter the <strong>last 4 digits</strong> of the mobile number linked to invoice{" "}
              <code className="text-cyan-400">{rawParam}</code>.
            </p>
          </div>
          <form onSubmit={handleVerifyPhone} className="space-y-3">
            <input
              type="tel"
              inputMode="numeric"
              maxLength={4}
              value={verifyPhoneLast4}
              onChange={(e) => setVerifyPhoneLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
              placeholder="e.g. 6127"
              disabled={verifying || rateLimited}
              className="w-full text-center tracking-[0.4em] text-lg font-bold px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-400"
            />
            {verifyError && (
              <p className="text-xs text-rose-400 font-medium">{verifyError}</p>
            )}
            <button
              type="submit"
              disabled={verifying || rateLimited}
              className="w-full py-3 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-bold text-xs uppercase tracking-wider transition-all"
            >
              {verifying ? "Verifying…" : "Unlock Invoice"}
            </button>
          </form>
          <a
            href="tel:+918491006127"
            className="block text-[11px] text-slate-400 hover:text-cyan-400 transition-colors"
          >
            Need help? Call Farm Helpline (+91 84910 06127)
          </a>
        </div>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="min-h-screen bg-[#020d12] flex items-center justify-center p-4 text-center">
        <div className="max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-8 space-y-4 shadow-2xl">
          <span className="material-symbols-outlined text-4xl text-slate-500">receipt_long</span>
          <h2 className="text-xl font-bold text-white">Invoice Not Found</h2>
          <p className="text-slate-400 text-xs">
            We could not find an active invoice matching reference <code className="text-cyan-400">{rawParam}</code>.
          </p>
          <Link
            href="/"
            className="inline-block py-2.5 px-6 rounded-xl bg-cyan-500 text-slate-950 font-bold text-xs uppercase tracking-wider"
          >
            Go to Homepage
          </Link>
        </div>
      </div>
    );
  }

  const grandTotal = invoice.grandTotal;
  const isPaidInvoice =
    invoice.paymentStatus === "PAID" ||
    (invoice.balanceAmount !== undefined && invoice.balanceAmount <= 0 && (!invoice.refundAmount || invoice.refundAmount === 0));

  const remainingAmount = isPaidInvoice
    ? 0
    : ((invoice.balanceAmount !== undefined && invoice.balanceAmount > 0)
        ? invoice.balanceAmount
        : (invoice.paidAmount !== undefined ? Math.max(0, grandTotal - invoice.paidAmount) : grandTotal));

  const isGatewayCheckout =
    invoice.paymentMode === "cashfree" ||
    invoice.paymentMode === "razorpay" ||
    String(invoice.paymentMethod || "").toLowerCase().includes("cashfree") ||
    String(invoice.paymentMethod || "").toLowerCase().includes("razorpay") ||
    (Boolean(invoice.paymentLinkUrl) && (String(invoice.paymentLinkUrl).includes("cashfree") || String(invoice.paymentLinkUrl).includes("urbantrout.in/p") || String(invoice.paymentLinkUrl).includes("rzp")));

  const rawInvoiceUpi = invoice.upiId;
  // For unpaid / balance-due invoices, always prefer the store's active HDFC default over legacy J&K Bank fallback
  const activeUpiId =
    !isPaidInvoice && (!rawInvoiceUpi || rawInvoiceUpi.toLowerCase().includes("@jkb"))
      ? upiId
      : (rawInvoiceUpi || upiId);
  const isHdfcUpi = activeUpiId.toLowerCase().includes("@hdfcbank");
  const terminalId = activeUpiId.includes("@")
    ? `TERM${activeUpiId.split("@")[0].replace(/^JKBMERC/, "")}`
    : "TERM00828895";
  const upiQueryParams = isHdfcUpi
    ? `pa=${activeUpiId}&pn=Urban%20Trout%20Aquaculture&mc=8999&tr=STQU178760132267&am=${remainingAmount.toFixed(2)}&cu=INR&tn=Invoice-${invoice.invoiceNumber}`
    : `pa=${activeUpiId}&pn=Urban%20Trout%20Aquaculture&tr=${terminalId}&am=${remainingAmount.toFixed(2)}&cu=INR&tn=Invoice-${invoice.invoiceNumber}`;
  const upiPayUri = `upi://pay?${upiQueryParams}`;
  const upiQrCodeUrl = generateFastQrDataUrl(upiPayUri, { darkColor: "#020d12", margin: 2 });

  // 4-in-1 Sheet Mode (Canon MF244dw Laser Printer Optimized)
  if (viewMode === "4up") {
    return (
      <div className="min-h-screen bg-[#020d12] py-6 px-3 sm:px-6">
        <div className="max-w-4xl mx-auto space-y-4">
          <div className="flex items-center justify-between print:hidden">
            <Link href="/" className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/headerfooterlogo.png" alt="Urban Trout" className="h-6 w-auto object-contain" />
            </Link>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setViewMode("standard")}
                className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition-colors cursor-pointer"
              >
                ← Full Page A4 View
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="py-2 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-lg shadow-cyan-500/20 cursor-pointer active:scale-95"
              >
                <span className="material-symbols-outlined text-base">print</span>
                Print A4 Sheet (2-Up)
              </button>
            </div>
          </div>

          <FourUpInvoiceSheet
            invoices={[
              {
                invoiceNumber: invoice.invoiceNumber,
                customerName: invoice.customerName,
                customerPhone: invoice.customerPhone,
                customerAddress: invoice.customerAddress,
                createdAt: invoice.createdAt,
                items: invoice.items,
                orderedWeight: invoice.orderedWeight,
                totalWeight: invoice.totalWeight,
                subtotal: invoice.subtotal,
                deliveryFee: invoice.deliveryFee,
                grandTotal: invoice.grandTotal,
                paidAmount: invoice.paidAmount,
                balanceAmount: invoice.balanceAmount,
                refundAmount: invoice.refundAmount,
                paymentStatus: invoice.paymentStatus,
                paymentMethod: invoice.paymentMethod,
                paymentId: invoice.paymentId,
                notes: invoice.notes,
                upiId: activeUpiId,
                qrImageUrl: invoice.qrImageUrl,
              },
            ]}
            repeatSingle={true}
            onClose={() => setViewMode("standard")}
            showControls={false}
          />
        </div>
      </div>
    );
  }

  // ─── STANDARD EXECUTIVE A4 TAX INVOICE VIEW ───
  return (
    <div className="invoice-page-wrapper min-h-screen bg-[#020d12] py-6 px-3 sm:px-6">
      <div className="invoice-max-width max-w-3xl mx-auto space-y-4">
        {/* Top Customer Action Bar (Hidden in Print) */}
        <div className="flex items-center justify-between gap-2.5 flex-wrap print:hidden">
          {invoice.isKhata ? (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-400 text-xs font-semibold">
              <span className="material-symbols-outlined text-[15px]">menu_book</span>
              <span>
                Customer Khata Ledger Bill &bull; {invoice.balanceAmount && invoice.balanceAmount > 0 ? `Balance Due: ₹${invoice.balanceAmount.toLocaleString("en-IN")}` : "Settled / Paid in Full"}
              </span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-400 text-xs font-semibold">
              <span className="material-symbols-outlined text-[15px]">schedule</span>
              <span>Live Tax Invoice &bull; Expires in ~{invoice.expiresInHours || 48} Hours</span>
            </div>
          )}

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={handleDirectDownloadPdf}
              disabled={downloadingPdf}
              className="py-2 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-bold text-xs font-mono flex items-center gap-1.5 cursor-pointer transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50"
              title="Direct Download Official 1-Page A4 PDF"
            >
              <span className="material-symbols-outlined text-[16px]">
                {downloadingPdf ? "hourglass_top" : "download"}
              </span>
              <span>{downloadingPdf ? "Generating A4 PDF..." : "Download A4 PDF"}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-bold text-xs font-mono flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
              title="Print Invoice"
            >
              <span className="material-symbols-outlined text-[16px]">print</span>
              <span>Print</span>
            </button>
          </div>
        </div>

        {/* ─── PRINTABLE A4 INVOICE SHEET ─── */}
        <div
          id="printable-invoice"
          className="bg-white text-slate-950 rounded-2xl p-4 sm:p-5 shadow-2xl border border-slate-200 font-sans space-y-2.5"
        >
          {/* 1. Official Header */}
          <div className="a4-header-row flex flex-col sm:flex-row items-start justify-between gap-3 pb-3 border-b-2 border-slate-900">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/headerfooterlogo.png"
                alt="Urban Trout Aquaculture"
                className="h-10 w-auto object-contain shrink-0"
              />
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-black text-slate-950 tracking-tight leading-tight" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                  URBAN TROUT AQUACULTURE
                </h1>
                <p className="text-[10.5px] text-slate-600 font-semibold tracking-wide uppercase mt-0.5">
                  High-Altitude Mountain Spring RAS Facility · Srinagar, Kashmir
                </p>
                <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                  Malabagh / Naseem Bagh, Srinagar, J&amp;K — 190006 · Helpline: +91 84910 06127
                </p>
              </div>
            </div>

            <div className="a4-header-meta text-left sm:text-right shrink-0">
              <span className="inline-block px-2.5 py-0.5 rounded bg-slate-900 text-white text-[10.5px] font-black uppercase tracking-widest font-mono">
                {invoice.isKhata ? "TAX INVOICE · KHATA BILL" : "TAX INVOICE"}
              </span>
              <p className="text-[10.5px] font-mono font-bold text-slate-700 mt-1">
                GSTIN: <span className="font-normal text-slate-600">Exempt (0% Farm Produce)</span>
              </p>
              <p className="text-[10px] text-slate-600 font-mono">
                State: <strong>Jammu &amp; Kashmir (Code: 01)</strong>
              </p>
              <p className="text-[9.5px] text-slate-500 font-mono">Original for Recipient</p>
            </div>
          </div>

          {/* 2. Metadata Grid */}
          <div className="a4-grid-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono print-avoid-break">
            {/* Customer Details Box */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block font-sans">
                BILLED TO / CUSTOMER
              </span>
              <p className="text-sm font-bold text-slate-900 font-sans">
                {invoice.customerName}
              </p>
              <p className="text-slate-700">
                <strong>Phone:</strong> {invoice.customerPhone ? (invoice.customerPhone.startsWith("+91") ? invoice.customerPhone : `+91 ${invoice.customerPhone}`) : "N/A"}
              </p>
              {invoice.customerAddress && (
                <p className="text-slate-600 leading-snug pt-0.5">
                  <strong>Delivery:</strong> {invoice.customerAddress}
                </p>
              )}
            </div>

            {/* Invoice & Status Box */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block font-sans">
                  INVOICE &amp; PAYMENT DETAILS
                </span>
                <span
                  className={`px-2 py-0.5 rounded font-black text-[10px] uppercase tracking-wide font-mono ${
                    isPaidInvoice
                      ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                      : invoice.refundAmount && invoice.refundAmount > 0
                      ? "bg-blue-100 text-blue-800 border border-blue-300"
                      : "bg-amber-100 text-amber-900 border border-amber-300"
                  }`}
                >
                  {isPaidInvoice ? "PAID" : (invoice.paymentStatus || "PAYMENT DUE")}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Invoice Number:</span>
                <span className="font-bold text-slate-900">{invoice.invoiceNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Date &amp; Time:</span>
                <span className="font-semibold text-slate-800">
                  {new Date(invoice.createdAt).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Place of Supply:</span>
                <span className="font-semibold text-slate-800">Jammu &amp; Kashmir (01)</span>
              </div>
              {invoice.paymentMethod && (
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Method:</span>
                  <span className="font-semibold">{invoice.paymentMethod}</span>
                </div>
              )}
              {invoice.paymentId && (
                <div className="flex justify-between text-[10px] text-slate-500">
                  <span>Txn Ref:</span>
                  <span className="font-mono truncate max-w-[150px]">{invoice.paymentId}</span>
                </div>
              )}
              {isGatewayCheckout && invoice.paymentLinkId && (
                <div className="flex justify-between text-[10px] text-slate-500">
                  <span>Payment Link Ref:</span>
                  <span className="font-mono text-cyan-800 font-semibold">{invoice.paymentLinkId}</span>
                </div>
              )}

              {/* ─── PROMINENT OFFICIAL INVOICE PAYMENT STAMP ─── */}
              <div className="pt-2 border-t border-slate-200/90 flex items-center justify-center">
                {isPaidInvoice ? (
                  <div className="w-full py-2 px-3 border-2 border-dashed border-emerald-600 bg-emerald-50 rounded-xl text-center transform rotate-[-1deg] shadow-sm">
                    <div className="text-sm sm:text-base font-black text-emerald-800 tracking-wider flex items-center justify-center gap-1.5 font-mono">
                      <span className="text-lg text-emerald-600">✓</span>
                      <span>PAID IN FULL</span>
                    </div>
                    <p className="text-[9.5px] uppercase tracking-wider font-bold text-emerald-700 font-sans mt-0.5">
                      Urban Trout Aquaculture · Zero Balance
                    </p>
                  </div>
                ) : invoice.refundAmount && invoice.refundAmount > 0 ? (
                  <div className="w-full py-2 px-3 border-2 border-dashed border-blue-600 bg-blue-50 rounded-xl text-center transform rotate-[-1deg] shadow-sm">
                    <div className="text-sm sm:text-base font-black text-blue-800 tracking-wider flex items-center justify-center gap-1.5 font-mono">
                      <span className="text-lg text-blue-600">💵</span>
                      <span>REFUND DUE TO CUSTOMER</span>
                    </div>
                    <p className="text-[9.5px] uppercase tracking-wider font-bold text-blue-700 font-sans mt-0.5">
                      Amount: ₹{invoice.refundAmount.toLocaleString("en-IN")} via Cash/UPI Handover
                    </p>
                  </div>
                ) : (
                  <div className="w-full py-2 px-3 border-2 border-dashed border-amber-500 bg-amber-50 rounded-xl text-center transform rotate-[-1deg] shadow-sm">
                    <div className="text-sm sm:text-base font-black text-amber-900 tracking-wider flex items-center justify-center gap-1.5 font-mono">
                      <span className="text-lg text-amber-600">⚠️</span>
                      <span>PAYMENT PENDING</span>
                    </div>
                    <p className="text-[9.5px] uppercase tracking-wider font-bold text-amber-800 font-sans mt-0.5">
                      Payable Amount: ₹{remainingAmount.toLocaleString("en-IN")}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 3. Itemized Harvest Table */}
          <div className="border border-slate-300 rounded-xl overflow-hidden print-avoid-break">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 font-bold text-slate-800 text-[11px] uppercase tracking-wider">
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">Item Description</th>
                  <th className="py-2.5 px-2.5 text-center">HSN/SAC</th>
                  <th className="py-2.5 px-3 text-center">Harvest Weight</th>
                  <th className="py-2.5 px-3 text-right">Rate / Kg</th>
                  <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono">
                {buildInvoiceCostBreakdown(invoice.items, invoice.deliveryFee, grandTotal).lines.map((line, idx) => (
                  <tr key={idx} className={line.kind === "cleaning" || line.kind === "delivery" ? "bg-slate-50/70" : "hover:bg-slate-50/50"}>
                    <td className="py-2 px-3 text-slate-500 font-sans">{idx + 1}</td>
                    <td className="py-2 px-3 font-sans">
                      <div className={`font-bold ${line.kind === "cleaning" || line.kind === "delivery" ? "text-slate-700" : "text-slate-900"}`}>
                        {line.kind === "cleaning" || line.kind === "delivery" ? `+ ${line.label}` : line.label}
                      </div>
                      {line.orderedQtyHint && (
                        <div className="text-[10.5px] text-slate-500 font-mono">
                          Ordered: {line.orderedQtyHint}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-center text-slate-600 font-mono text-[11px]">
                      {line.kind === "delivery" ? "9968" : "03021100"}
                    </td>
                    <td className="py-2 px-3 text-center font-bold text-slate-900">
                      {line.qtyDisplay}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-800">
                      {line.rateDisplay}
                    </td>
                    <td className="py-2 px-3 text-right font-black text-slate-950">
                      {line.amount < 0 ? `-₹${Math.abs(line.amount).toLocaleString("en-IN")}` : `₹${line.amount.toLocaleString("en-IN")}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 4. Accounting & Financial Reconciliation Summary */}
          <div className="a4-flex-row flex flex-col sm:flex-row justify-between gap-3 pt-0.5 print-avoid-break">
            {/* Left: Notes / Delivery Instructions */}
            <div className="a4-notes-box text-xs text-slate-600 max-w-sm space-y-1">
              {invoice.notes && (
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="font-bold text-slate-800 font-sans block text-[11px]">Note / Memo:</span>
                  <p className="font-mono text-slate-700 mt-0.5">{invoice.notes}</p>
                </div>
              )}
              <p className="text-[11px] text-slate-500 leading-tight">
                * Live harvest pricing is calculated strictly against actual calibrated precision scale weight.
              </p>
            </div>

            {/* Right: Numbers Summary */}
            <div className="a4-totals-box w-full sm:w-72 space-y-1 font-mono text-xs text-right">
              {invoice.totalWeight > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Total Harvest Weight:</span>
                  <span className="font-bold text-slate-900">{invoice.totalWeight.toFixed(2)} Kg</span>
                </div>
              )}

              {invoice.subtotal !== undefined && invoice.deliveryFee !== undefined && invoice.deliveryFee > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Harvest Subtotal:</span>
                  <span>₹{invoice.subtotal.toLocaleString("en-IN")}</span>
                </div>
              )}

              {invoice.deliveryFee !== undefined && invoice.deliveryFee > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Charges:</span>
                  <span>₹{invoice.deliveryFee.toLocaleString("en-IN")}</span>
                </div>
              )}

              {invoice.discountAmount !== undefined && invoice.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>Special Deal Discount:</span>
                  <span>-₹{invoice.discountAmount.toLocaleString("en-IN")}</span>
                </div>
              )}

              <div className="flex justify-between text-base font-black text-slate-950 pt-2 border-t-2 border-slate-900">
                <span>TOTAL PAYABLE:</span>
                <span className="text-xl">₹{grandTotal.toLocaleString("en-IN")}</span>
              </div>

              {/* Advance & Balance / Refund Outcome */}
              {isPaidInvoice ? (
                <div className="space-y-1.5 pt-2 text-left">
                  <div className="flex justify-between text-xs text-slate-600 font-mono">
                    <span>Amount Paid:</span>
                    <span className="font-bold text-slate-900">₹{(invoice.paidAmount ?? grandTotal).toLocaleString("en-IN")}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-emerald-50 border-2 border-emerald-500 text-emerald-950 font-black text-center text-xs flex items-center justify-center gap-1.5 shadow-sm">
                    <span className="text-emerald-700 text-sm">✓</span>
                    <span>OFFICIALLY PAID IN FULL · ZERO BALANCE</span>
                  </div>
                </div>
              ) : invoice.refundAmount !== undefined && invoice.refundAmount > 0 ? (
                <div className="space-y-1 pt-2 text-left">
                  <div className="flex justify-between text-xs text-slate-600 font-mono">
                    <span>Advance Received:</span>
                    <span>₹{invoice.paidAmount?.toLocaleString("en-IN")}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-emerald-50 border-2 border-emerald-500 text-emerald-950 font-black">
                    <div className="flex justify-between text-sm">
                      <span>💵 CASH REFUND DUE:</span>
                      <span>₹{invoice.refundAmount.toLocaleString("en-IN")}</span>
                    </div>
                    <p className="text-[10.5px] font-sans font-medium text-emerald-800 mt-1 leading-tight">
                      Handover Note: Our Express Dispatch Partner will return ₹{invoice.refundAmount} via UPI or cash upon in-person receipt at your shared GPS location.
                    </p>
                  </div>
                </div>
              ) : remainingAmount > 0 ? (
                <div className="space-y-1 pt-2 text-left">
                  {invoice.paidAmount !== undefined && invoice.paidAmount > 0 && (
                    <div className="flex justify-between text-xs text-slate-600 font-mono">
                      <span>Amount Paid / Advance:</span>
                      <span>₹{invoice.paidAmount.toLocaleString("en-IN")}</span>
                    </div>
                  )}
                  <div className="p-2.5 rounded-xl bg-amber-50 border-2 border-amber-400 text-amber-950 font-black">
                    <div className="flex justify-between text-sm">
                      <span>⚠️ REMAINING BALANCE:</span>
                      <span>₹{remainingAmount.toLocaleString("en-IN")}</span>
                    </div>
                    <p className="text-[10.5px] font-sans font-medium text-amber-800 mt-1 leading-tight">
                      {isGatewayCheckout
                        ? "Please complete payment using the secure Cashfree payment link below."
                        : "Please scan the UPI QR code below or pay cash upon handover."}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-center font-bold text-xs">
                  ✓ Settled as Agreed Final Payment (Nil Balance)
                </div>
              )}
            </div>
          </div>

          {/* 4b. Amount Chargeable in Words & Statutory GST Schedule Analysis */}
          <div className="space-y-2.5 print-avoid-break">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono">
              <span className="text-slate-500 uppercase tracking-wider text-[10px] block font-sans font-bold">
                Amount Chargeable (in words):
              </span>
              <span className="font-bold text-slate-900 text-xs">
                INR {numberToIndianWords(grandTotal)}
              </span>
            </div>

            {/* GST Tax Breakdown Table (Standard Aquaculture Exemption Box) */}
            <div className="border border-slate-300 rounded-xl overflow-hidden text-xs">
              <div className="bg-slate-100 px-3 py-1.5 border-b border-slate-300 flex flex-wrap items-center justify-between gap-1 font-bold text-slate-800 text-[10.5px] uppercase tracking-wider">
                <span>Tax Breakdown &amp; GST Exemption (Chapter 3)</span>
                <span className="text-[10px] text-slate-600 font-mono normal-case">
                  Place of Supply: <strong>Jammu &amp; Kashmir (State Code: 01)</strong>
                </span>
              </div>
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[10px] uppercase">
                  <tr>
                    <th className="py-1.5 px-3">HSN/SAC</th>
                    <th className="py-1.5 px-3 text-right">Taxable Value</th>
                    <th className="py-1.5 px-3 text-center">CGST (0%)</th>
                    <th className="py-1.5 px-3 text-center">SGST (0%)</th>
                    <th className="py-1.5 px-3 text-right">Total Tax Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2 px-3 font-bold text-slate-900">03021100</td>
                    <td className="py-2 px-3 text-right">₹{grandTotal.toLocaleString("en-IN")}</td>
                    <td className="py-2 px-3 text-center">₹0.00</td>
                    <td className="py-2 px-3 text-center">₹0.00</td>
                    <td className="py-2 px-3 text-right font-black text-emerald-800">NIL</td>
                  </tr>
                </tbody>
              </table>
              <div className="bg-slate-50/90 px-3 py-1.5 border-t border-slate-200 text-[10px] text-slate-600 font-mono flex flex-wrap items-center justify-between gap-2">
                <span>Tax Amount (in words): <strong>INR NIL</strong></span>
                <span className="italic text-slate-500">
                  * Exempt commodity under GST Notification No. 2/2017-Central Tax (Rate), Chapter 3 (Live &amp; Fresh Fish).
                </span>
              </div>
            </div>
          </div>

          {/* 5. Payment QR Code & Settlement (Print-Friendly) */}
          {!isPaidInvoice && (!invoice.refundAmount || invoice.refundAmount === 0) && remainingAmount > 0 && (
            isGatewayCheckout ? (
              <div className="a4-flex-row p-3 rounded-xl bg-gradient-to-br from-slate-50 to-cyan-50/40 border-2 border-cyan-500/40 print-avoid-break flex flex-col sm:flex-row items-center justify-between gap-3 shadow-sm">
                <div className="flex items-center gap-3.5">
                  <div className="a4-qr-box w-24 h-24 sm:w-28 sm:h-28 bg-white border border-slate-300 rounded-xl p-1 shrink-0 flex items-center justify-center shadow-sm">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        invoice.qrImageUrl ||
                        (invoice.paymentLinkUrl
                          ? generateFastQrDataUrl(invoice.paymentLinkUrl, { darkColor: "#020d12", margin: 2 })
                          : upiQrCodeUrl)
                      }
                      alt="Scan to Pay via Cashfree"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="inline-block px-2 py-0.5 rounded bg-cyan-100 text-cyan-900 text-[10px] font-bold uppercase tracking-wider">
                      Cashfree Verified Checkout
                    </div>
                    <h3 className="text-sm font-black text-slate-900">
                      Pay Online via Cashfree Gateway
                    </h3>
                    <p className="text-xs font-mono font-bold text-slate-800">
                      Amount Due: ₹{remainingAmount.toLocaleString("en-IN")}
                    </p>
                    <p className="text-[10.5px] text-slate-600 font-sans leading-tight">
                      Accepts <strong>Google Pay, PhonePe, Paytm, BHIM, J&amp;K Bank mPay</strong> &amp; all UPI Apps (0% card surcharge).
                    </p>
                    <p className="text-[10px] text-emerald-700 font-medium font-sans flex items-center gap-1">
                      <span>🔒</span>
                      <span>100% Secure 256-Bit SSL Encrypted · Instant Auto-Receipt</span>
                    </p>
                  </div>
                </div>

                {/* 1-Tap Pay Online Button */}
                {(() => {
                  const safePayUrl =
                    invoice.paymentLinkUrl && /^https:\/\/(?:payments\.cashfree\.com|cashfree\.com|urbantrout\.in)\//i.test(invoice.paymentLinkUrl)
                      ? invoice.paymentLinkUrl
                      : "#";
                  return (
                    <div className="print:hidden pdf-hide w-full sm:w-auto shrink-0 flex flex-col items-center sm:items-end gap-2">
                      <a
                        href={safePayUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full sm:w-auto px-5 py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-cyan-600/30 transition-all active:scale-95 cursor-pointer"
                      >
                        <span>💳</span>
                        <span>PAY NOW VIA CASHFREE (₹{remainingAmount.toLocaleString("en-IN")})</span>
                        <span>→</span>
                      </a>
                      {safePayUrl !== "#" && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(safePayUrl);
                            setCopiedLink(true);
                            setTimeout(() => setCopiedLink(false), 2000);
                          }}
                      className="px-2.5 py-1 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 text-[10px] font-bold cursor-pointer transition-colors"
                    >
                      {copiedLink ? "Payment Link Copied! ✓" : "Copy Payment Link"}
                    </button>
                  )}
                </div>
                  );
                })()}
              </div>
            ) : (
              <div className="a4-flex-row p-3 rounded-xl bg-slate-50 border border-slate-300 print-avoid-break flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="a4-qr-box w-24 h-24 sm:w-28 sm:h-28 bg-white border border-slate-300 rounded-xl p-1 shrink-0 flex items-center justify-center shadow-sm">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={invoice.qrImageUrl || upiQrCodeUrl}
                      alt="Scan UPI QR to Pay"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="inline-block px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold uppercase tracking-wider">
                      {isHdfcUpi ? "HDFC Bank SmartHub · Instant Settlement" : "Instant Bank Settlement"}
                    </div>
                    <h3 className="text-sm font-black text-slate-900">
                      Scan with any UPI App to Pay
                    </h3>
                    <p className="text-xs font-mono font-bold text-slate-700">
                      Amount: ₹{remainingAmount.toLocaleString("en-IN")}
                    </p>
                    <p className="text-[11px] font-mono text-slate-600 flex items-center gap-1.5">
                      <span>UPI ID: {activeUpiId}</span>
                      <button
                        type="button"
                        onClick={copyUpi}
                        className="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 text-[10px] font-bold print:hidden cursor-pointer"
                      >
                        {copiedUpi ? "Copied! ✓" : "Copy"}
                      </button>
                    </p>
                    <p className="text-[10px] text-slate-500 font-sans">
                      Supports Google Pay, PhonePe, Paytm, BHIM, HDFC PayZapp, and all UPI Apps.
                    </p>
                  </div>
                </div>

                {/* 1-Tap UPI App Buttons (Hidden in Print) */}
                <div className="print:hidden pdf-hide w-full sm:w-auto shrink-0 space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block text-center sm:text-left">
                    1-Tap Pay on Phone:
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <a
                      href={`phonepe://pay?${upiQueryParams}`}
                      className="px-2.5 py-1.5 rounded-lg bg-[#5f259f] hover:bg-[#4d1e82] text-white text-[11px] font-bold flex items-center justify-center gap-1 transition-all active:scale-95"
                    >
                      <span>PhonePe</span>
                    </a>
                    <a
                      href={`tez://upi/pay?${upiQueryParams}`}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1a73e8] hover:bg-[#1558b0] text-white text-[11px] font-bold flex items-center justify-center gap-1 transition-all active:scale-95"
                    >
                      <span>Google Pay</span>
                    </a>
                    <a
                      href={`paytmmp://pay?${upiQueryParams}`}
                      className="px-2.5 py-1.5 rounded-lg bg-[#00BAF2] hover:bg-[#0096c4] text-white text-[11px] font-bold flex items-center justify-center gap-1 transition-all active:scale-95"
                    >
                      <span>Paytm</span>
                    </a>
                    <a
                      href={`upi://pay?${upiQueryParams}`}
                      className="px-2.5 py-1.5 rounded-lg bg-[#FF6600] hover:bg-[#cc5200] text-white text-[11px] font-bold flex items-center justify-center gap-1 transition-all active:scale-95"
                    >
                      <span>BHIM / All</span>
                    </a>
                  </div>
                </div>
              </div>
            )
          )}

          {/* 6. Regulatory Disclosures: Visceral Loss Notice & Care Tips */}
          <div className="a4-grid-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px] leading-snug print-avoid-break">
            {/* Visceral Loss Notice */}
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-0.5">
              <div className="font-bold text-slate-900 text-[11px] flex items-center gap-1">
                <span>⚖️</span>
                <span>Net Weight &amp; Visceral Loss Disclosure</span>
              </div>
              <p className="text-slate-600 text-[10px] leading-relaxed">
                Live trout is weighed whole at harvest. During hygienic gutting, gills and entrails are carefully removed, resulting in a standard natural loss of <strong>15% to 20%</strong> in weight. You receive 100% wholesome, clean, ready-to-cook mountain trout!
              </p>
            </div>

            {/* Culinary Care */}
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-0.5">
              <div className="font-bold text-slate-900 text-[11px] flex items-center gap-1">
                <span>🐟</span>
                <span>Culinary &amp; Freshness Care</span>
              </div>
              <p className="text-slate-600 text-[10px] leading-relaxed">
                Keep refrigerated (0°C–4°C) and best cooked fresh within 24–48 hours. Rinse gently in cold water. Trout cooks quickly (6–8 mins gentle heat) to preserve natural mountain sweetness and rich omega-3 oils.
              </p>
            </div>
          </div>

          {/* 6b. Statutory Declaration & Authorized Signatory Block (Commercial Standard) */}
          <div className="a4-grid-2 grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5 print-avoid-break">
            {/* Left: Bank Account / Gateway Details */}
            {isGatewayCheckout ? (
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[10.5px] font-mono space-y-0.5">
                <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider block font-sans">
                  PAYMENT GATEWAY (CASHFREE SECURE)
                </span>
                <div className="flex justify-between text-slate-700">
                  <span>Platform:</span>
                  <strong className="text-slate-900">Cashfree Payments India Pvt Ltd</strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Supported Modes:</span>
                  <span className="text-slate-900">100% UPI (GPay, PhonePe, Paytm, mPay, BHIM)</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Security Standard:</span>
                  <strong className="text-emerald-700 font-bold">PCI-DSS Level 1 · 256-Bit SSL</strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Auto-Settlement:</span>
                  <span className="text-slate-900">Instant Verification &amp; Receipt</span>
                </div>
                {invoice.paymentLinkId && (
                  <div className="flex justify-between text-slate-700">
                    <span>Link ID:</span>
                    <strong className="text-cyan-800 font-bold font-mono">{invoice.paymentLinkId}</strong>
                  </div>
                )}
              </div>
            ) : isHdfcUpi ? (
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[10.5px] font-mono space-y-0.5">
                <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider block font-sans">
                  BANK DETAILS (HDFC BANK SMARTHUB VYAPAR)
                </span>
                <div className="flex justify-between text-slate-700">
                  <span>Bank:</span>
                  <strong className="text-slate-900">HDFC Bank Ltd</strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Branch:</span>
                  <span className="text-slate-900">Srinagar, J&amp;K</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>A/C Name:</span>
                  <span className="text-slate-900">Urban Trout Aquaculture</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Settlement:</span>
                  <strong className="text-emerald-700 font-bold">Instant Verified UPI</strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>UPI ID:</span>
                  <strong className="text-cyan-700 font-bold">{activeUpiId}</strong>
                </div>
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[10.5px] font-mono space-y-0.5">
                <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider block font-sans">
                  BANK DETAILS (FOR RTGS / NEFT / IMPS)
                </span>
                <div className="flex justify-between text-slate-700">
                  <span>Bank:</span>
                  <strong className="text-slate-900">The Jammu &amp; Kashmir Bank Ltd</strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Branch:</span>
                  <span className="text-slate-900">Malabagh, Srinagar</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>A/C Name:</span>
                  <span className="text-slate-900">Urban Trout Aquaculture</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>IFSC Code:</span>
                  <strong className="font-bold text-slate-900">JAKA0MALBAG</strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>UPI ID:</span>
                  <strong className="text-cyan-700 font-bold">{activeUpiId}</strong>
                </div>
              </div>
            )}

            {/* Right: Statutory Declaration & Signatory Seal */}
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between text-[10.5px] font-mono space-y-1">
              <div>
                <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-wider block font-sans">
                  DECLARATION
                </span>
                <p className="text-slate-600 text-[9.5px] italic leading-tight mt-0.5 font-sans">
                  &ldquo;We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.&rdquo;
                </p>
              </div>

              <div className="text-right pt-1 border-t border-slate-200 flex flex-col items-end">
                <span className="text-[9.5px] font-bold text-slate-700 uppercase tracking-wider block font-sans">
                  for URBAN TROUT AQUACULTURE
                </span>
                <div className="relative my-0 flex justify-end">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/urban-trout-seal.png"
                    alt="Urban Trout Aquaculture Authorized Signatory Seal"
                    className="w-20 h-20 object-contain -my-2.5 opacity-95 mix-blend-multiply pointer-events-none select-none"
                  />
                </div>
                <span className="text-[9.5px] text-slate-500 font-mono border-t border-slate-400 pt-0.5 inline-block">
                  Authorized Signatory
                </span>
              </div>
            </div>
          </div>

          {/* 7. Sign-off & Support Footer */}
          <div className="a4-footer-row pt-2 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left text-[10px] text-slate-500 font-mono print-avoid-break">
            <div>
              <p className="font-bold text-slate-700 font-sans">Thank you for supporting sustainable Kashmiri aquaculture!</p>
              <p>For inquiries, bulk orders, or chef support: +91 84910 06127 · info.urbantrout@gmail.com</p>
            </div>
            <div className="text-right shrink-0">
              <p className="font-bold text-slate-800">Urban Trout Aquaculture</p>
              <p className="text-[9.5px] text-slate-400">Computer Generated Official Tax Invoice</p>
            </div>
          </div>
        </div>
      </div>

      {/* Deterministic A4 Single-Sheet Capture & Print Media CSS */}
      <style jsx global>{`
        /* Force exact A4 two-column desktop layout during PDF export regardless of screen width or foreignObject */
        #printable-invoice.ut-pdf-capture {
          width: 794px !important;
          max-width: 794px !important;
          min-width: 794px !important;
          padding: 16px 22px !important;
          border-radius: 0 !important;
          border: none !important;
          box-shadow: none !important;
          margin: 0 !important;
        }
        #printable-invoice.ut-pdf-capture > * + * {
          margin-top: 8px !important;
        }
        #printable-invoice.ut-pdf-capture .pdf-hide {
          display: none !important;
        }
        #printable-invoice.ut-pdf-capture .a4-header-row {
          flex-direction: row !important;
          align-items: flex-start !important;
          justify-content: space-between !important;
        }
        #printable-invoice.ut-pdf-capture .a4-header-meta {
          text-align: right !important;
        }
        #printable-invoice.ut-pdf-capture .a4-grid-2 {
          display: grid !important;
          grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
        }
        #printable-invoice.ut-pdf-capture .a4-flex-row {
          flex-direction: row !important;
          align-items: flex-start !important;
          justify-content: space-between !important;
        }
        #printable-invoice.ut-pdf-capture .a4-notes-box {
          flex: 1 1 0% !important;
          max-width: 400px !important;
        }
        #printable-invoice.ut-pdf-capture .a4-totals-box {
          width: 290px !important;
          flex-shrink: 0 !important;
        }
        #printable-invoice.ut-pdf-capture .a4-qr-box {
          width: 96px !important;
          height: 96px !important;
        }
        #printable-invoice.ut-pdf-capture .a4-footer-row {
          flex-direction: row !important;
          text-align: left !important;
        }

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
            margin: 4mm 6mm !important;
          }

          /* Hide all chrome and navigational elements */
          header,
          footer,
          nav,
          aside,
          .print\\:hidden,
          #header,
          #footer {
            display: none !important;
          }

          .invoice-page-wrapper {
            background-color: #ffffff !important;
            padding: 0 !important;
            margin: 0 !important;
            min-height: auto !important;
            width: 100% !important;
          }

          .invoice-max-width {
            max-width: 100% !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }

          #printable-invoice {
            max-width: 100% !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 3mm 4mm !important;
            border: none !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            color: #000000 !important;
            page-break-after: avoid !important;
            break-after: avoid !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }

          .print-avoid-break {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
        }
      `}</style>
    </div>
  );
}
