"use client";

import { useState, useEffect } from "react";
import type { CustomerBalanceRecord } from "@/app/api/customer-balance/route";
import { adminFetch } from "@/lib/adminClient";
import {
  GlidingTabBar,
  HoldToConfirmButton,
  ProgressActionButton,
  RollingNumber,
  SharedModalSurface,
} from "@/components/ui/MotionPrimitives";

interface BalanceReminderModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: CustomerBalanceRecord | null;
  upiId?: string;
  onBalanceUpdated?: () => void;
  initialTab?: "remind" | "settle";
}

function formatSafeDate(dateStr?: string | null): string {
  if (!dateStr) return "Recently";
  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) {
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const [, y, m, day] = match;
    const fallback = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(day, 10));
    if (!isNaN(fallback.getTime())) {
      return fallback.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    }
  }
  return dateStr;
}

function playSuccessChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.frequency.setValueAtTime(659.25, now);
    gain1.gain.setValueAtTime(0.18, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.3);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.frequency.setValueAtTime(987.77, now + 0.15);
    gain2.gain.setValueAtTime(0.2, now + 0.15);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.15);
    osc2.stop(now + 0.6);
  } catch (_) {}
}

type NoticeState = {
  tone: "success" | "info" | "error";
  text: string;
} | null;

const PAYMENT_METHODS = [
  { id: "HDFC Bank Online", label: "HDFC Bank", sub: "SmartHub / UPI", icon: "account_balance" },
  { id: "Cash at Counter", label: "Cash", sub: "Counter Drawer", icon: "payments" },
  { id: "JK Bank Online", label: "JK Bank", sub: "mPay / Transfer", icon: "assured_workload" },
  { id: "Cashfree Online", label: "Cashfree", sub: "Online / Link", icon: "qr_code_2" },
] as const;

export default function BalanceReminderModal({
  isOpen,
  onClose,
  record,
  onBalanceUpdated,
  initialTab = "settle",
}: BalanceReminderModalProps) {
  const [activeTab, setActiveTab] = useState<"remind" | "settle">(initialTab);
  const [paymentLink, setPaymentLink] = useState("");
  const [paymentLinkId, setPaymentLinkId] = useState("");
  const [generatingLink, setGeneratingLink] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [expiringLink, setExpiringLink] = useState(false);
  const [gatewayPaid, setGatewayPaid] = useState(false);
  const [gatewayStatus, setGatewayStatus] = useState("created");

  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("HDFC Bank Online");
  const [settlementNote, setSettlementNote] = useState("");
  const [waiverReason, setWaiverReason] = useState("Uncollectible debt / Courtesy concession loss");
  const [settling, setSettling] = useState(false);
  const [isFinalSettlement, setIsFinalSettlement] = useState(false);
  const [partialPaidSuccess, setPartialPaidSuccess] = useState<{ remainingBalance: number } | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [msgCopied, setMsgCopied] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);

  useEffect(() => {
    if (isOpen && record) {
      setActiveTab(initialTab);
      const existingUrl = record.payment_link_url || record.razorpay_payment_link_url || "";
      const existingId = record.payment_link_id || record.razorpay_payment_link_id || "";
      setPaymentLink(existingUrl);
      setPaymentLinkId(existingId);
      setPaymentAmount(record.balance_amount.toString());
      setPaymentMode("HDFC Bank Online");
      setSettlementNote("");
      setWaiverReason("Uncollectible debt / Courtesy concession loss");
      setIsFinalSettlement(false);
      setPartialPaidSuccess(null);
      setGatewayPaid(false);
      setGatewayStatus(existingId ? "created" : "none");
      setNotice(null);

      if (initialTab === "remind" && !existingUrl && record.balance_amount > 0) {
        void handleGeneratePaymentLink(record);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, record, initialTab]);

  // Escape key close
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, onClose]);

  // Auto-generate Cashfree link when switching to remind tab without an active link
  useEffect(() => {
    if (isOpen && record && activeTab === "remind" && !paymentLink && !generatingLink && record.balance_amount > 0) {
      void handleGeneratePaymentLink(record);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Background polling every 4s when Payment Link is active
  useEffect(() => {
    if (!isOpen || activeTab !== "remind" || !paymentLinkId || gatewayPaid || !record) return;

    const timer = setInterval(async () => {
      try {
        const res = await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(paymentLinkId)}`);
        const data = await res.json();
        if (data?.success && (data.paid || data.status === "paid")) {
          clearInterval(timer);
          setGatewayPaid(true);
          setGatewayStatus("paid");
          playSuccessChime();

          await adminFetch("/api/customer-balance", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: record.id,
              action: "RECORD_PAYMENT",
              amountReceived: record.balance_amount,
              paymentMethod: "Cashfree Link (Verified)",
              settlementNote: `Paid in full via Cashfree Payment Link (${data.payment?.id || paymentLinkId})`,
            }),
          });

          setNotice({
            tone: "success",
            text: `Payment confirmed via Cashfree (Rs. ${(Number(record.balance_amount) || 0).toLocaleString("en-IN")}). Ledger updated.`,
          });
          if (onBalanceUpdated) onBalanceUpdated();
        } else if (data?.status) {
          setGatewayStatus(data.status);
        }
      } catch (_) {}
    }, 4000);

    return () => clearInterval(timer);
  }, [isOpen, activeTab, paymentLinkId, gatewayPaid, record, onBalanceUpdated]);

  const handleGeneratePaymentLink = async (currentRecord?: CustomerBalanceRecord) => {
    const rec = currentRecord || record;
    if (!rec || rec.balance_amount <= 0) return null;

    setGeneratingLink(true);
    setNotice(null);
    try {
      const cleanPhone = (rec.customer_phone || "").replace(/\D/g, "").slice(-10);
      const res = await adminFetch("/api/cashfree/payment-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Math.round(rec.balance_amount),
          customerName: rec.customer_name || "Customer",
          customerPhone: cleanPhone,
          orderRef: `BAL-${rec.id || rec.invoice_id}`,
          invoiceId: rec.invoice_id,
          description: `Urban Trout Balance Payment for Invoice #${rec.invoice_id}`,
        }),
      });

      const data = await res.json();
      const createdUrl = data?.branded_url || data?.short_url || data?.paymentLink?.short_url;
      const createdId = data?.id || data?.paymentLink?.id;
      if (data?.success && createdUrl) {
        setPaymentLink(createdUrl);
        setPaymentLinkId(createdId);
        setGatewayStatus("created");

        await adminFetch("/api/customer-balance", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: rec.id,
            action: "UPDATE_LINKS",
            paymentLinkId: createdId,
            paymentLinkUrl: createdUrl,
            razorpayPaymentLinkId: createdId,
            razorpayPaymentLinkUrl: createdUrl,
          }),
        });

        if (onBalanceUpdated) onBalanceUpdated();
        return createdUrl;
      } else {
        setNotice({ tone: "error", text: data?.error || "Failed to generate Cashfree Payment Link." });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to generate Cashfree Payment Link.";
      setNotice({ tone: "error", text: msg });
    } finally {
      setGeneratingLink(false);
    }
    return null;
  };

  if (!isOpen || !record) return null;

  const cleanPhone = (record.customer_phone || "").replace(/\D/g, "").slice(-10);
  const parsedPartialAmount = parseFloat(paymentAmount) || 0;
  const remainingAfterPartial = Math.max(0, record.balance_amount - parsedPartialAmount);

  const generateWhatsAppMessage = (directPayLink?: string) => {
    const link = directPayLink || paymentLink;
    const paySection = link
      ? `\n*Clear Balance Online (Instant 1-Tap UPI — GPay, PhonePe, Paytm, mPay):*\n${link}`
      : "";

    return `*AUTOMATED ACCOUNT STATEMENT / PAYMENT UPDATE*
_Urban Trout Aquaculture · Srinagar, Kashmir_

Dear *${record.customer_name}*,

This is an automated system-generated billing update regarding your recent order with Urban Trout.

*Statement Details:*
• *Order / Invoice Ref:* #${record.invoice_id}
• *Date:* ${formatSafeDate(record.created_at)}
• *View Statement / Invoice:* https://urbantrout.in/invoice/${record.invoice_id}
• *Order Items:* ${record.items_summary || "Fresh Rainbow Trout"}

*Payment Breakdown:*
• *Total Bill Amount:* Rs. ${(Number(record.total_amount) || 0).toLocaleString("en-IN")}
• *Amount Received:* Rs. ${(Number(record.paid_amount) || 0).toLocaleString("en-IN")}
• *Outstanding Balance Due:* *Rs. ${(Number(record.balance_amount) || 0).toLocaleString("en-IN")}*
${paySection}

━━━━━━━━━━━━━━━━━━━━
_Note: If you have already cleared this payment in cash or via recent transfer, please disregard this message or reply to this chat so our team can update your ledger._

Warm regards,
*Urban Trout Aquaculture, Srinagar*
Helpline: +91 84910 06127`;
  };

  const handleSendWhatsApp = async () => {
    const currentLink = paymentLink;
    const message = generateWhatsAppMessage(currentLink);
    const encoded = encodeURIComponent(message);
    const url = cleanPhone.length === 10
      ? `https://wa.me/91${cleanPhone}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;

    window.open(url, "_blank");

    try {
      await adminFetch("/api/customer-balance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "REMINDER_SENT",
          paymentLinkId: paymentLinkId,
          paymentLinkUrl: currentLink,
          razorpayPaymentLinkId: paymentLinkId,
          razorpayPaymentLinkUrl: currentLink,
        }),
      });
      setNotice({ tone: "success", text: "WhatsApp reminder opened and logged to ledger." });
      if (onBalanceUpdated) onBalanceUpdated();
    } catch (_) {}
  };

  const handleCheckStatusNow = async () => {
    if (!paymentLinkId) return;
    setCheckingStatus(true);
    setNotice(null);
    try {
      const res = await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(paymentLinkId)}`);
      const data = await res.json();
      if (!data?.success) {
        setNotice({ tone: "error", text: data?.error || "Status check failed." });
        return;
      }

      if (data.paid || data.status === "paid") {
        setGatewayPaid(true);
        setGatewayStatus("paid");
        playSuccessChime();

        await adminFetch("/api/customer-balance", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: record.id,
            action: "RECORD_PAYMENT",
            amountReceived: record.balance_amount,
            paymentMethod: "Cashfree Link (Verified)",
            settlementNote: `Paid in full via Cashfree Payment Link (${data.payment?.id || paymentLinkId})`,
          }),
        });

        setNotice({
          tone: "success",
          text: `Payment confirmed! Rs. ${(Number(record.balance_amount) || 0).toLocaleString("en-IN")} received from ${record.customer_name}.`,
        });
        if (onBalanceUpdated) onBalanceUpdated();
      } else {
        setGatewayStatus(data.status || "created");
        setNotice({
          tone: "info",
          text: `Not paid yet (Cashfree status: "${data.status || "pending"}").`,
        });
      }
    } catch (e: unknown) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Could not check status." });
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleExpirePaymentLink = async () => {
    if (!paymentLinkId) return;
    setExpiringLink(true);
    setNotice(null);
    try {
      await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(paymentLinkId)}`, {
        method: "DELETE",
      });

      await adminFetch("/api/customer-balance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "CANCEL_LINK",
        }),
      });

      setPaymentLink("");
      setPaymentLinkId("");
      setGatewayStatus("cancelled");
      setNotice({ tone: "info", text: "Cashfree payment link expired and removed." });
      if (onBalanceUpdated) onBalanceUpdated();
    } catch (e: unknown) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Failed to expire link." });
    } finally {
      setExpiringLink(false);
    }
  };

  const handleQuickSettleFull = async (fullAmount: number) => {
    if (!record || fullAmount <= 0) return;
    setSettling(true);
    setNotice(null);
    try {
      const res = await adminFetch("/api/customer-balance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "RECORD_PAYMENT",
          amountReceived: fullAmount,
          paymentMethod: paymentMode,
          settlementNote: `Paid in full (₹${fullAmount}) via ${paymentMode}`,
        }),
      });

      const data = await res.json();
      if (data?.success) {
        playSuccessChime();
        if (paymentLinkId) {
          try {
            await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(paymentLinkId)}`, {
              method: "DELETE",
            });
          } catch (_) {}
        }
        if (onBalanceUpdated) onBalanceUpdated();
        onClose();
      } else {
        setNotice({ tone: "error", text: data?.error || "Failed to settle payment." });
      }
    } catch (e: unknown) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Failed to settle payment." });
    } finally {
      setSettling(false);
    }
  };

  const handleRecordRepayment = async () => {
    const amount = Number(paymentAmount);
    if (isNaN(amount) || amount <= 0) {
      setNotice({ tone: "error", text: "Enter a valid amount greater than Rs. 0." });
      return;
    }

    const remainingDue = Math.max(0, record.balance_amount - amount);
    const isFinal = (isFinalSettlement && remainingDue > 0) || amount >= record.balance_amount;
    const concession = isFinalSettlement && remainingDue > 0 ? remainingDue : 0;

    setSettling(true);
    setNotice(null);
    try {
      const res = await adminFetch("/api/customer-balance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "RECORD_PAYMENT",
          amountReceived: amount,
          isFinalSettlement: isFinal,
          concessionAmount: concession,
          paymentMethod: paymentMode,
          settlementNote:
            settlementNote.trim() ||
            (isFinal && concession > 0
              ? `Final settlement: Received ₹${amount} via ${paymentMode}, waived remaining ₹${concession} as courtesy concession`
              : `Received ₹${amount} via ${paymentMode}`),
        }),
      });

      const data = await res.json();
      if (data?.success) {
        playSuccessChime();
        if (isFinal && paymentLinkId) {
          try {
            await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(paymentLinkId)}`, {
              method: "DELETE",
            });
          } catch (_) {}
        }

        if (onBalanceUpdated) onBalanceUpdated();

        if (isFinal) {
          onClose();
        } else {
          setPartialPaidSuccess({ remainingBalance: remainingDue });
          setPaymentAmount(remainingDue.toString());
          setSettlementNote("");
          setNotice({
            tone: "success",
            text: `Recorded Rs. ${amount.toLocaleString("en-IN")} via ${paymentMode}. Remaining: Rs. ${remainingDue.toLocaleString("en-IN")}.`,
          });
        }
      } else {
        setNotice({ tone: "error", text: data?.error || "Failed to record payment." });
      }
    } catch (e: unknown) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Failed to record payment." });
    } finally {
      setSettling(false);
    }
  };

  const handleSettleFinalWaiver = async () => {
    setSettling(true);
    setNotice(null);
    try {
      const res = await adminFetch("/api/customer-balance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "SETTLE_FINAL_WAIVER",
          settlementNote: waiverReason.trim() || "Courtesy concession loss (Paid ₹0)",
        }),
      });

      const data = await res.json();
      if (data?.success) {
        if (paymentLinkId) {
          try {
            await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(paymentLinkId)}`, {
              method: "DELETE",
            });
          } catch (_) {}
        }
        if (onBalanceUpdated) onBalanceUpdated();
        onClose();
      } else {
        setNotice({ tone: "error", text: data?.error || "Failed to forgive balance." });
      }
    } catch (e: unknown) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Failed to forgive balance." });
    } finally {
      setSettling(false);
    }
  };

  const statusBadge =
    record.status === "settled" || gatewayPaid
      ? { label: gatewayPaid ? "PAID" : "SETTLED", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35" }
      : record.status === "waived_final"
      ? { label: "WAIVED", cls: "bg-sky-500/15 text-sky-300 border-sky-500/35" }
      : { label: "PENDING", cls: "bg-amber-500/15 text-amber-300 border-amber-500/35" };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <SharedModalSurface
        originKey="khata-modal"
        role="dialog"
        aria-modal={true}
        className="w-full max-w-lg max-h-[86dvh] flex flex-col overflow-hidden bg-[#0A0B0D] border border-white/[0.1] rounded-2xl shadow-[0_24px_80px_rgba(0,0,0,0.88)]"
      >
        {/* 1. Compact Sticky Header */}
        <div className="shrink-0 px-4 py-3 bg-[#08090B] border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                activeTab === "settle"
                  ? "bg-emerald-500/12 border-emerald-500/30 text-emerald-400"
                  : "bg-cyan-500/12 border-cyan-500/30 text-cyan-400"
              }`}
            >
              <span className="material-symbols-outlined text-[19px]">
                {activeTab === "settle" ? "payments" : "link"}
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  className="font-bold text-white text-sm sm:text-[15px] leading-tight truncate max-w-[230px] sm:max-w-[270px]"
                  style={{ fontFamily: '"Space Grotesk", sans-serif' }}
                >
                  {record.customer_name}
                </h3>
                <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold font-mono uppercase border ${statusBadge.cls}`}>
                  {statusBadge.label}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-1 flex-wrap text-[11px] font-mono text-zinc-400">
                <span className="text-zinc-300">#{record.invoice_id}</span>
                <span className="text-zinc-600">·</span>
                <span>{cleanPhone ? `+91 ${cleanPhone}` : "No Phone"}</span>
                <a
                  href={`/invoice/${record.invoice_id}?download=true`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-cyan-500/15 text-zinc-300 hover:text-cyan-300 border border-white/[0.09] hover:border-cyan-500/35 text-[10px] font-semibold inline-flex items-center gap-1 transition-colors"
                  title="Download Official A4 Tax Invoice PDF"
                >
                  <span className="material-symbols-outlined text-[12px]">picture_as_pdf</span>
                  <span>PDF</span>
                </a>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-400 hover:text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* 2. Compact 3-Metric Ledger Strip */}
        <div className="shrink-0 px-4 py-2.5 bg-[#0D0F13] border-b border-white/[0.08] grid grid-cols-3 gap-2">
          <div className="px-2.5 py-1.5 rounded-lg bg-[#12141A] border border-white/[0.06] text-center">
            <span className="block text-[9.5px] uppercase tracking-wider text-zinc-500 font-semibold">Total Bill</span>
            <RollingNumber
              value={Number(record.total_amount) || 0}
              prefix="₹"
              className="text-xs sm:text-sm font-bold text-zinc-100 font-mono mt-0.5 block"
            />
          </div>
          <div className="px-2.5 py-1.5 rounded-lg bg-[#12141A] border border-emerald-500/20 text-center">
            <span className="block text-[9.5px] uppercase tracking-wider text-emerald-400/80 font-semibold">Paid So Far</span>
            <RollingNumber
              value={Number(record.paid_amount) || 0}
              prefix="₹"
              className="text-xs sm:text-sm font-bold text-emerald-300 font-mono mt-0.5 block"
            />
          </div>
          <div className="px-2.5 py-1.5 rounded-lg bg-cyan-950/25 border border-cyan-500/35 text-center">
            <span className="block text-[9.5px] uppercase tracking-wider text-cyan-400 font-semibold">Due Balance</span>
            <RollingNumber
              value={gatewayPaid ? 0 : Number(record.balance_amount) || 0}
              prefix="₹"
              flashOnChange
              className="text-xs sm:text-sm font-extrabold text-cyan-300 font-mono mt-0.5 block"
            />
          </div>
        </div>

        {/* 3. Gliding Pill Tab Bar */}
        <div className="shrink-0 px-4 py-2 bg-[#0A0B0D] border-b border-white/[0.08]">
          <GlidingTabBar
            value={activeTab}
            onChange={(next) => {
              setNotice(null);
              setActiveTab(next);
            }}
            size="sm"
            className="w-full flex"
            tabClassName="flex-1 justify-center"
            pillClassName={
              activeTab === "settle"
                ? "bg-emerald-500/20 border border-emerald-500/45 shadow-[0_2px_10px_rgba(16,185,129,0.2)]"
                : "bg-cyan-500/20 border border-cyan-500/45 shadow-[0_2px_10px_rgba(6,182,212,0.2)]"
            }
            options={[
              {
                id: "settle",
                label: "Settle Khata",
                icon: <span className="material-symbols-outlined text-[15px]">payments</span>,
              },
              {
                id: "remind",
                label: "Remind & Cashfree Link",
                icon: <span className="material-symbols-outlined text-[15px]">link</span>,
              },
            ]}
          />
        </div>

        {/* 4. Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-3">
          {notice && (
            <div
              className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                notice.tone === "success"
                  ? "bg-emerald-950/40 border-emerald-500/40 text-emerald-200"
                  : notice.tone === "error"
                  ? "bg-rose-950/40 border-rose-500/40 text-rose-200"
                  : "bg-cyan-950/40 border-cyan-500/40 text-cyan-200"
              }`}
            >
              <span className="font-mono leading-snug">{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-current/70 hover:text-current shrink-0 cursor-pointer"
                aria-label="Dismiss message"
              >
                <span className="material-symbols-outlined text-[15px]">close</span>
              </button>
            </div>
          )}

          {/* TAB: SETTLE KHATA */}
          {activeTab === "settle" && (
            <div className="space-y-3">
              {partialPaidSuccess ? (
                <div className="p-4 bg-[#101815] border border-emerald-500/40 rounded-xl space-y-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-[18px]">check_circle</span>
                    </div>
                    <div>
                      <p className="text-xs font-bold text-emerald-300">Part Payment Recorded</p>
                      <p className="text-[11px] text-zinc-400 font-mono">
                        Remaining due:{" "}
                        <span className="text-amber-300 font-bold">
                          ₹{partialPaidSuccess.remainingBalance.toLocaleString("en-IN")}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPartialPaidSuccess(null);
                        setActiveTab("remind");
                      }}
                      className="w-full py-2.5 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">send</span>
                      <span>
                        Send Cashfree Payment Link on WhatsApp (₹{partialPaidSuccess.remainingBalance.toLocaleString("en-IN")})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="w-full py-2 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>Done — Collect Remaining Later</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Card 1: 1-Click Full Settlement */}
                  <div className="p-3.5 rounded-xl bg-[#0E1513] border border-emerald-500/35 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-[18px]">bolt</span>
                        </div>
                        <div>
                          <h4 className="text-xs sm:text-sm font-bold text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                            1-Click Full Settlement
                          </h4>
                          <p className="text-[10.5px] text-zinc-400 font-mono">
                            Clear entire outstanding Khata balance
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-[9.5px] uppercase tracking-wider text-zinc-500 block font-mono">Due</span>
                        <span className="text-base sm:text-lg font-extrabold text-emerald-300 font-mono tabular-nums">
                          ₹{(Number(record.balance_amount) || 0).toLocaleString("en-IN")}
                        </span>
                      </div>
                    </div>

                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400 font-mono block mb-1.5">
                        Payment Received Via
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {PAYMENT_METHODS.map((m) => {
                          const selected = paymentMode === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setPaymentMode(m.id)}
                              className={`py-2 px-2 rounded-lg text-left transition-all cursor-pointer flex items-center gap-1.5 border ${
                                selected
                                  ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/70 shadow-sm"
                                  : "bg-[#12161A] text-zinc-400 border-white/[0.07] hover:text-zinc-200 hover:border-white/[0.14]"
                              }`}
                            >
                              <span className={`material-symbols-outlined text-[15px] shrink-0 ${selected ? "text-emerald-300" : "text-zinc-500"}`}>
                                {m.icon}
                              </span>
                              <div className="min-w-0">
                                <span className="block text-[11px] font-bold leading-tight truncate">{m.label}</span>
                                <span className="block text-[9px] opacity-75 font-mono truncate">{m.sub}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <ProgressActionButton
                      onClick={() => handleQuickSettleFull(record.balance_amount)}
                      phase={settling ? "loading" : "idle"}
                      loadingLabel="Settling Khata..."
                      successLabel="Settled!"
                      disabled={settling || record.balance_amount <= 0}
                      className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-bold text-xs sm:text-sm shadow-lg shadow-emerald-950/50 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[17px]">check_circle</span>
                      <span>
                        Mark ₹{(Number(record.balance_amount) || 0).toLocaleString("en-IN")} Paid in Full ({paymentMode.replace(" Online", "")})
                      </span>
                    </ProgressActionButton>
                  </div>

                  {/* Card 2: Partial Payment & Concession */}
                  <div className="p-3.5 rounded-xl bg-[#111317] border border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-bold text-zinc-300 uppercase tracking-wider font-mono">
                        Or Record Partial Payment
                      </span>
                      <span className="text-[10.5px] text-amber-400 font-mono font-semibold">
                        Max ₹{(Number(record.balance_amount) || 0).toLocaleString("en-IN")}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-zinc-400 font-semibold block mb-1">Amount Received (₹)</label>
                        <input
                          type="number"
                          value={paymentAmount}
                          onChange={(e) => setPaymentAmount(e.target.value)}
                          className="w-full bg-[#090B0E] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-white font-mono text-xs sm:text-sm focus:border-amber-400/70 focus:outline-none"
                          placeholder="e.g. 500"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-zinc-400 font-semibold block mb-1">Payment Method</label>
                        <select
                          value={paymentMode}
                          onChange={(e) => setPaymentMode(e.target.value)}
                          className="w-full bg-[#090B0E] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-white text-xs h-[34px] focus:border-amber-400/70 focus:outline-none"
                        >
                          <option value="HDFC Bank Online">HDFC Bank Online</option>
                          <option value="Cash at Counter">Cash at Counter</option>
                          <option value="JK Bank Online">JK Bank Online</option>
                          <option value="Cashfree Online">Cashfree Online</option>
                        </select>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={settlementNote}
                      onChange={(e) => setSettlementNote(e.target.value)}
                      placeholder="Optional note (e.g. Part cash handed over at counter)"
                      className="w-full bg-[#090B0E] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-white text-xs focus:border-amber-400/70 focus:outline-none"
                    />

                    {parsedPartialAmount > 0 && parsedPartialAmount < record.balance_amount && (
                      <div className="space-y-1.5">
                        <label
                          className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer select-none transition-colors ${
                            isFinalSettlement
                              ? "bg-emerald-950/45 border-emerald-500/50"
                              : "bg-[#0B0D10] border-white/[0.07] hover:border-white/[0.14]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isFinalSettlement}
                            onChange={(e) => setIsFinalSettlement(e.target.checked)}
                            className="mt-0.5 w-3.5 h-3.5 rounded accent-emerald-500 cursor-pointer"
                          />
                          <div className="text-[11px] leading-snug">
                            <span className={`font-bold ${isFinalSettlement ? "text-emerald-300" : "text-zinc-200"}`}>
                              Accept ₹{parsedPartialAmount.toLocaleString("en-IN")} as Final Settlement
                            </span>
                            <p className="text-zinc-400 font-mono text-[10px] mt-0.5">
                              Waive remaining ₹{remainingAfterPartial.toLocaleString("en-IN")} as round-off concession and close Khata.
                            </p>
                          </div>
                        </label>

                        {!isFinalSettlement && (
                          <p className="text-[10.5px] text-amber-300/90 font-mono px-1">
                            Remaining balance after payment: ₹{remainingAfterPartial.toLocaleString("en-IN")}
                          </p>
                        )}
                      </div>
                    )}

                    <ProgressActionButton
                      onClick={handleRecordRepayment}
                      phase={settling ? "loading" : "idle"}
                      loadingLabel="Recording..."
                      successLabel="Recorded"
                      disabled={settling}
                      className={`w-full py-2 px-3 rounded-xl font-bold text-xs cursor-pointer ${
                        isFinalSettlement
                          ? "bg-emerald-400 hover:bg-emerald-300 text-black"
                          : "bg-amber-400 hover:bg-amber-300 text-black"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[15px]">
                        {isFinalSettlement ? "handshake" : "add_card"}
                      </span>
                      <span>
                        {isFinalSettlement
                          ? `Settle Full: ₹${paymentAmount || 0} (Waive ₹${remainingAfterPartial.toLocaleString("en-IN")})`
                          : `Record ₹${paymentAmount || 0} Partial Payment`}
                      </span>
                    </ProgressActionButton>
                  </div>

                  {/* Card 3: Forgive Loss Waiver with Hold-to-Confirm */}
                  <details className="rounded-xl bg-rose-950/15 border border-rose-500/25 group">
                    <summary className="px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-rose-300 cursor-pointer select-none">
                      <span className="flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[15px] text-rose-400">warning</span>
                        Courtesy Loss / Bad Debt Waiver (Paid ₹0)
                      </span>
                      <span className="material-symbols-outlined text-[16px] text-zinc-400 group-open:rotate-180 transition-transform">
                        expand_more
                      </span>
                    </summary>
                    <div className="px-3.5 pb-3 pt-2 border-t border-rose-500/20 space-y-2">
                      <p className="text-[11px] text-zinc-300 font-mono leading-relaxed">
                        Forgives ₹{(Number(record.balance_amount) || 0).toLocaleString("en-IN")} as absorbed loss (records ₹0 received).
                      </p>
                      <input
                        type="text"
                        value={waiverReason}
                        onChange={(e) => setWaiverReason(e.target.value)}
                        placeholder="Reason for forgiving balance"
                        className="w-full bg-[#090B0E] border border-rose-500/25 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-rose-400/60 focus:outline-none"
                      />
                      <HoldToConfirmButton
                        onConfirm={handleSettleFinalWaiver}
                        disabled={settling}
                        holdMs={900}
                        holdingLabel="Keep holding to forgive loss..."
                        confirmedLabel="Loss Waived"
                        className="w-full py-2 px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold font-mono cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">gavel</span>
                        <span>Hold to Forgive ₹{(Number(record.balance_amount) || 0).toLocaleString("en-IN")} Loss</span>
                      </HoldToConfirmButton>
                    </div>
                  </details>
                </>
              )}
            </div>
          )}

          {/* TAB: REMIND & CASHFREE LINK */}
          {activeTab === "remind" && (
            <div className="space-y-3">
              {gatewayPaid ? (
                <div className="p-4 bg-[#0E1814] border border-emerald-500/45 rounded-xl text-center space-y-1.5">
                  <div className="w-9 h-9 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
                    <span className="material-symbols-outlined text-[20px]">check_circle</span>
                  </div>
                  <h4 className="text-sm font-bold text-white">Payment Received</h4>
                  <p className="text-xs text-emerald-300 font-mono">
                    ₹{(Number(record.balance_amount) || 0).toLocaleString("en-IN")} cleared via Cashfree Link &amp; synced.
                  </p>
                </div>
              ) : (
                <div className="p-3.5 bg-[#0E1217] border border-cyan-500/30 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                      <span className="text-[10.5px] uppercase tracking-wider font-bold text-cyan-300">
                        Cashfree 1-Tap Link
                      </span>
                    </div>
                    {paymentLinkId && (
                      <span className="text-[10px] font-mono text-zinc-400 bg-white/[0.04] border border-white/[0.08] px-2 py-0.5 rounded truncate max-w-[180px]">
                        {paymentLinkId}
                      </span>
                    )}
                  </div>

                  {generatingLink ? (
                    <div className="p-2.5 bg-[#090B0E] rounded-lg flex items-center justify-center gap-2 text-cyan-300 text-xs font-mono">
                      <div className="w-3.5 h-3.5 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
                      <span>Generating Cashfree Payment Link...</span>
                    </div>
                  ) : paymentLink ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 p-2 bg-[#090B0E] border border-white/[0.08] rounded-lg">
                        <span className="material-symbols-outlined text-[15px] text-cyan-400 shrink-0">link</span>
                        <input
                          type="text"
                          readOnly
                          value={paymentLink}
                          className="w-full bg-transparent text-cyan-300 font-mono text-xs focus:outline-none select-all"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(paymentLink);
                            setLinkCopied(true);
                            setTimeout(() => setLinkCopied(false), 2000);
                          }}
                          className="px-2 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/35 text-cyan-200 text-[10.5px] font-bold shrink-0 transition-colors cursor-pointer"
                        >
                          {linkCopied ? "Copied" : "Copy"}
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <ProgressActionButton
                          onClick={handleCheckStatusNow}
                          phase={checkingStatus ? "loading" : "idle"}
                          loadingLabel="Checking..."
                          successLabel="Checked"
                          disabled={checkingStatus}
                          className="flex-1 py-1.5 px-2.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 text-[11px] font-bold font-mono cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[14px]">sync</span>
                          <span>Check Status</span>
                        </ProgressActionButton>

                        <a
                          href={paymentLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="py-1.5 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 text-[11px] font-bold font-mono inline-flex items-center gap-1 transition-colors"
                        >
                          <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                          <span>Open</span>
                        </a>

                        <HoldToConfirmButton
                          onConfirm={handleExpirePaymentLink}
                          disabled={expiringLink}
                          holdMs={750}
                          holdingLabel="Expiring..."
                          confirmedLabel="Expired"
                          className="py-1.5 px-2.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-500/35 text-[11px] font-bold font-mono cursor-pointer"
                          title="Hold to cancel & expire Cashfree link"
                        >
                          <span className="material-symbols-outlined text-[13px]">link_off</span>
                          <span>Expire</span>
                        </HoldToConfirmButton>
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                        <span className="flex items-center gap-1.5 text-emerald-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Auto-polling Cashfree ({gatewayStatus})
                        </span>
                        <span>Locked: ₹{(Number(record.balance_amount) || 0).toLocaleString("en-IN")}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-1">
                      <ProgressActionButton
                        onClick={() => handleGeneratePaymentLink()}
                        phase={generatingLink ? "loading" : "idle"}
                        loadingLabel="Generating..."
                        className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-xs cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px]">add_link</span>
                        <span>Generate Cashfree Payment Link</span>
                      </ProgressActionButton>
                    </div>
                  )}
                </div>
              )}

              {/* WhatsApp Statement Preview */}
              <div className="bg-[#090B0E] border border-white/[0.08] rounded-xl p-3 text-zinc-300 text-[11px] font-mono whitespace-pre-wrap leading-relaxed max-h-36 overflow-y-auto">
                {generateWhatsAppMessage()}
              </div>

              <div className="flex items-center gap-2">
                <ProgressActionButton
                  onClick={handleSendWhatsApp}
                  disabled={!cleanPhone || generatingLink}
                  loadingLabel="Opening WhatsApp..."
                  successLabel="Sent!"
                  className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-bold text-xs shadow-lg shadow-emerald-950/50 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">send</span>
                  <span>Send on WhatsApp (+91 {cleanPhone || "N/A"})</span>
                </ProgressActionButton>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(generateWhatsAppMessage());
                    setMsgCopied(true);
                    setTimeout(() => setMsgCopied(false), 2000);
                  }}
                  className="py-2.5 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-zinc-200 text-xs font-semibold transition-colors cursor-pointer shrink-0"
                >
                  {msgCopied ? "Copied!" : "Copy Text"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 5. Pinned Compact Footer */}
        <div className="shrink-0 px-4 py-2.5 bg-[#08090B] border-t border-white/[0.08] flex items-center justify-between text-xs">
          <span className="text-zinc-500 font-mono text-[10.5px] truncate pr-2">
            {record.last_reminder_sent_at
              ? `Last reminded: ${formatSafeDate(record.last_reminder_sent_at)}`
              : "Urban Trout · Cashfree Khata Ledger"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 font-semibold text-xs transition-colors shrink-0 cursor-pointer"
          >
            Close
          </button>
        </div>
      </SharedModalSurface>
    </div>
  );
}
