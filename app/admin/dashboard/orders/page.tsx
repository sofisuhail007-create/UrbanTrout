"use client";
import { useEffect, useState, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import type { Order, OrderStatus } from "@/lib/supabase";
import { adminFetch } from "@/lib/adminClient";
import PaginationBar from "@/components/PaginationBar";
import FourUpInvoiceSheet, { InvoiceSlipData } from "@/components/FourUpInvoiceSheet";
import { generateFastQrDataUrl } from "@/lib/qrCode";
import {
  parseOrderAddressMetadata,
  resolveLatestCustomerMapsUrl,
  normalizeMapsUrlForQr,
  getDirectOrderMapsUrl,
} from "@/lib/slipLocation";
import {
  AdminSkeletonList,
  HoldToConfirmButton,
  ProgressActionButton,
  RollingNumber,
  SharedModalSurface,
  SkeletonHandoff,
  StackRecedeSurface,
} from "@/components/ui/MotionPrimitives";

function getOrderRefLabel(order: any): string {
  if (order?.customer_address) {
    const m = String(order.customer_address).match(/Ref:\s*#?(UT-[A-Za-z0-9_-]+)/i);
    if (m && m[1]) return m[1].startsWith("UT-") ? `#${m[1]}` : `#UT-${m[1]}`;
  }
  return `#UT-WA-${order?.order_number || ""}`;
}

function isOrderPaid(order: any): boolean {
  if (!order) return false;
  const primaryItem = (order.items?.[0] as any) || {};
  const total = Number(order.total) || 0;
  const rawPaidAmt =
    order.paid_amount !== undefined
      ? Number(order.paid_amount)
      : primaryItem.paidAmount !== undefined
      ? Number(primaryItem.paidAmount)
      : undefined;

  if (rawPaidAmt !== undefined && Number.isFinite(rawPaidAmt)) {
    if (rawPaidAmt <= 0 && primaryItem.paymentMode === "cod" && order.status !== "delivered") {
      return false;
    }
    if (total > 0 && rawPaidAmt >= total) return true;
  }

  if (order.payment_status === "PAID") return true;
  if (
    order.status === "confirmed" ||
    order.status === "processing" ||
    order.status === "out_for_delivery" ||
    order.status === "delivered"
  ) {
    return true;
  }

  if (primaryItem.paymentMode === "cod") return false;

  const addr = String(order.customer_address || "");
  if (/(?:Cash on Delivery|COD\s*\/\s*COLLECT|Pay on Delivery)/i.test(addr)) return false;

  return /(?:HDFC SmartHub:|HDFC-SMARTHUB-|Manual UPI:|MANUAL-PAY-|Cashfree:\s*[A-Za-z0-9_-]{4,}|Razorpay:\s*pay_|J&K Bank|JKBMERC|STQU178760132267|Verified UPI|\[PAID)/i.test(
    addr
  );
}

function getOrderDueAmount(order: any): number {
  const total = Number(order?.total || 0);
  const primaryItem = (order?.items?.[0] as any) || {};
  const paidAmt =
    order?.paid_amount !== undefined
      ? Number(order.paid_amount)
      : primaryItem.paidAmount !== undefined
      ? Number(primaryItem.paidAmount)
      : isOrderPaid(order)
      ? total
      : 0;
  return Math.max(0, total - (Number.isFinite(paidAmt) ? paidAmt : 0));
}

function orderToSlipData(order: Order, upi: string, allOrders: Order[] = []): InvoiceSlipData {
  let totalOrderedWeight = 0;
  let totalActualWeight = 0;

  const items = Array.isArray(order.items)
    ? order.items.map((i: any) => {
        const ordQty = typeof i.orderedWeight === "number" ? i.orderedWeight : (typeof i.orderedWeightKg === "number" ? i.orderedWeightKg : parseFloat(i.quantity) || 1);
        const actQty = typeof i.actualWeight === "number" ? i.actualWeight : (typeof i.weightKg === "number" ? i.weightKg : parseFloat(i.quantity) || 1);
        const rate = typeof i.price === "number" ? i.price : parseFloat(i.price) || 580;
        totalOrderedWeight += ordQty;
        totalActualWeight += actQty;
        return {
          name: i.name || "Fresh Rainbow Trout",
          quantity: actQty,
          weightKg: actQty,
          orderedWeightKg: ordQty,
          unit: i.unit || "Kg",
          price: rate,
          pricePerKg: rate,
          total: actQty * rate,
        };
      })
    : [];

  const isPaid = isOrderPaid(order);

  const paidAmount: number =
    (order as any).paid_amount !== undefined
      ? Number((order as any).paid_amount)
      : (order.items?.[0] as any)?.paidAmount !== undefined
      ? Number((order.items?.[0] as any).paidAmount)
      : (order.items?.[0] as any)?.originalTotal !== undefined
      ? Number((order.items?.[0] as any).originalTotal)
      : (isPaid ? Number(order.total) || 0 : 0);

  const grandTotal = Number(order.total) || 0;
  const refundAmount = paidAmount > grandTotal ? paidAmount - grandTotal : 0;
  const balanceAmount = grandTotal > paidAmount ? grandTotal - paidAmount : (isPaid ? 0 : grandTotal);

  const parsedAddr = parseOrderAddressMetadata(order.customer_address);
  const latestLoc = resolveLatestCustomerMapsUrl(order, allOrders);
  const scheduledInfo = getScheduledInfo(order);

  return {
    id: order.id,
    invoiceNumber: getOrderRefLabel(order).replace(/^#/, "") || String(order.order_number),
    orderNumber: order.order_number,
    customerName: order.customer_name || "Valued Customer",
    customerPhone: order.customer_phone || "",
    customerAddress: parsedAddr.cleanAddress || "",
    customerLocality: order.customer_locality || "",
    deliverySlot: scheduledInfo.text || parsedAddr.slotText || "",
    distanceKm: (order as any).distance_km || parsedAddr.distanceText || "",
    locationUrl: latestLoc.url,
    locationLabel: latestLoc.label,
    createdAt: order.created_at,
    items,
    orderedWeight: totalOrderedWeight > 0 ? totalOrderedWeight : totalActualWeight,
    totalWeight: totalActualWeight,
    subtotal: order.subtotal || grandTotal,
    deliveryFee: order.delivery_fee,
    grandTotal,
    paidAmount,
    balanceAmount,
    refundAmount,
    paymentStatus: isPaid ? (refundAmount > 0 ? "REFUND DUE" : "PAID") : "PAYMENT DUE",
    paymentMethod: !isPaid
      ? "Cash on Delivery"
      : /HDFC SmartHub|HDFC-SMARTHUB|STQU178760132267/i.test(order.customer_address || "")
      ? "HDFC SmartHub UPI"
      : /J&K Bank|mPay|JKBMERC/i.test(order.customer_address || "")
      ? "J&K Bank mPay"
      : /Manual UPI|MANUAL-PAY/i.test(order.customer_address || "")
      ? "Manual UPI Transfer"
      : "Cashfree Online / UPI",
    paymentId: parsedAddr.paymentRefText || "",
    notes: parsedAddr.notesText || (order as any).notes || "",
    upiId: upi,
  };
}

const STATUSES: { value: OrderStatus; label: string; color: string; icon: string }[] = [
  { value: "pending", label: "Awaiting Verification", color: "bg-amber-500/25 text-amber-200 border-amber-400/80 ring-1 ring-amber-400/30", icon: "⏳" },
  { value: "processing", label: "Confirmed", color: "bg-cyan-500/25 text-cyan-200 border-cyan-400/80 ring-1 ring-cyan-400/40 shadow-sm shadow-cyan-950/40", icon: "🐟" },
  { value: "out_for_delivery", label: "Out for Delivery", color: "bg-blue-500/25 text-blue-200 border-blue-400/80 ring-1 ring-blue-400/40 shadow-sm shadow-blue-950/40", icon: "🛵" },
  { value: "delivered", label: "Delivered", color: "bg-emerald-500/30 text-emerald-200 border-emerald-400/80 ring-1 ring-emerald-400/40 shadow-sm shadow-emerald-950/40", icon: "✅" },
  { value: "out_of_stock", label: "Out of Stock (Refund Due)", color: "bg-rose-500/25 text-rose-200 border-rose-400/80 ring-1 ring-rose-400/30", icon: "⚠️" },
  { value: "cancelled", label: "Cancelled", color: "bg-zinc-800 text-zinc-400 border-zinc-600 line-through", icon: "✕" },
];

function statusStyle(s: string) {
  if (s === "confirmed" || s === "processing") return "bg-cyan-500/25 text-cyan-200 border-cyan-400/80 ring-1 ring-cyan-400/40 shadow-sm";
  return STATUSES.find((x) => x.value === s)?.color ?? "bg-slate-700 text-slate-400 border-slate-600";
}
function statusLabel(s: string) {
  if (s === "confirmed") return "Confirmed";
  return STATUSES.find((x) => x.value === s)?.label ?? s;
}

function getOrderMapsUrl(order: any): string | null {
  const url = getDirectOrderMapsUrl(order);
  return url || null;
}

function getScheduledInfo(order: any): { isScheduled: boolean; date?: string; slot?: string; text?: string } {
  if (order.is_scheduled || order.scheduled_date || order.scheduled_slot) {
    const date = order.scheduled_date || "Scheduled";
    const slot = order.scheduled_slot || "";
    return {
      isScheduled: true,
      date,
      slot,
      text: slot ? `${date} (${slot})` : date,
    };
  }
  if (typeof order.customer_address === "string") {
    const match = order.customer_address.match(/\[SCHEDULED DELIVERY:\s*([^|]+)\s*\|\s*Slot:\s*([^\]]+)\]/i);
    if (match) {
      const date = match[1].trim();
      const slot = match[2].trim();
      return {
        isScheduled: true,
        date,
        slot,
        text: `${date} (${slot})`,
      };
    }
  }
  return { isScheduled: false };
}

function playSuccessChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch (_) {}
}

export interface DispatchCountdown {
  isScheduled: boolean;
  schedText?: string;
  diffMs: number;
  isOverdue: boolean;
  formatted: string;
  elapsedMins: number;
  percent: number;
  urgency: "overdue" | "critical" | "expedite" | "ontrack" | "scheduled" | "delivered";
}

function getDispatchCountdown(order: any, currentNow: number): DispatchCountdown {
  const sched = getScheduledInfo(order);
  const createdMs = new Date(order.created_at).getTime();
  const deadlineMs = createdMs + 120 * 60 * 1000; // 2 hour promise
  const diffMs = deadlineMs - currentNow;
  const elapsedMs = Math.max(0, currentNow - createdMs);
  const elapsedMins = Math.floor(elapsedMs / (60 * 1000));

  if (order.status === "delivered") {
    return {
      isScheduled: sched.isScheduled,
      schedText: sched.text,
      diffMs: 0,
      isOverdue: false,
      formatted: "00:00:00",
      elapsedMins,
      percent: 100,
      urgency: "delivered",
    };
  }

  // Prior / Scheduled orders do NOT falsely trigger the 2-hour overdue alarm
  if (sched.isScheduled && order.status !== "out_for_delivery") {
    return {
      isScheduled: true,
      schedText: sched.text || "Scheduled",
      diffMs,
      isOverdue: false,
      formatted: sched.text || "Scheduled",
      elapsedMins,
      percent: 0,
      urgency: "scheduled",
    };
  }

  const isOverdue = diffMs < 0;
  const absMs = Math.abs(diffMs);
  const hours = Math.floor(absMs / (1000 * 60 * 60));
  const mins = Math.floor((absMs % (1000 * 60 * 60)) / (1000 * 60));
  const secs = Math.floor((absMs % (1000 * 60)) / 1000);
  const formatted = `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  const percent = Math.min(100, Math.round((elapsedMs / (120 * 60 * 1000)) * 100));

  let urgency: DispatchCountdown["urgency"] = "ontrack";
  if (isOverdue) urgency = "overdue";
  else if (diffMs <= 30 * 60 * 1000) urgency = "critical";
  else if (diffMs <= 60 * 60 * 1000) urgency = "expedite";
  else urgency = "ontrack";

  return {
    isScheduled: sched.isScheduled,
    schedText: sched.text,
    diffMs,
    isOverdue,
    formatted,
    elapsedMins,
    percent,
    urgency,
  };
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"radar" | "table">("radar");
  const [includeDeliveredToday, setIncludeDeliveredToday] = useState<boolean>(false);
  const [now, setNow] = useState<number>(Date.now());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [printModalOrders, setPrintModalOrders] = useState<Order[] | null>(null);
  const [upiId, setUpiId] = useState<string>("Vyapar.178760132267@hdfcbank");
  const printModalSlips = useMemo(
    () => (printModalOrders ? printModalOrders.map((o) => orderToSlipData(o, upiId, orders)) : []),
    [printModalOrders, upiId, orders]
  );

  // Catch-Weight Scale Modal State
  const [scaleModalOrder, setScaleModalOrder] = useState<Order | null>(null);
  const [scaleActualWeight, setScaleActualWeight] = useState<string>("1.80");
  const [scaleAdvancePaid, setScaleAdvancePaid] = useState<string>("0");
  const [scalePaymentMode, setScalePaymentMode] = useState<"prepaid" | "cod">("prepaid");
  const [scaleSaving, setScaleSaving] = useState(false);

  // User Session & Staff Permissions (Owner vs Mohd Amin)
  const [isOwner, setIsOwner] = useState<boolean>(true);
  const [staffName, setStaffName] = useState<string>("");
  const [userEmail, setUserEmail] = useState<string>("");

  // Instant Locked QR Modal State (HDFC SmartHub Vyapar default)
  const HDFC_COUNTER_VPA = "Vyapar.178760132267@hdfcbank";
  const HDFC_MERCHANT_REF = "STQU178760132267";
  const [qrModalOrder, setQrModalOrder] = useState<Order | null>(null);
  const [qrAmount, setQrAmount] = useState<string>("0");
  const [qrMode, setQrMode] = useState<"hdfc" | "cashfree" | "direct_upi">("hdfc");
  const [qrLoading, setQrLoading] = useState<boolean>(false);
  const [posQrData, setPosQrData] = useState<{ qr_id: string; image_url: string; short_url?: string; amount: number } | null>(null);
  const [posQrPaid, setPosQrPaid] = useState<boolean>(false);
  const [posQrPayment, setPosQrPayment] = useState<any>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [markingPaid, setMarkingPaid] = useState<boolean>(false);

  // Copy Alert Text feedback state (no popup / tab)
  const [copiedAlertKey, setCopiedAlertKey] = useState<string | null>(null);

  // Schedule Delivery Modal State (for Prior / Advance Open Orders)
  const [scheduleModalOrder, setScheduleModalOrder] = useState<Order | null>(null);
  const [scheduleDateInput, setScheduleDateInput] = useState<string>(() => {
    const tmr = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return tmr.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  });
  const [scheduleSlotInput, setScheduleSlotInput] = useState<string>("Morning (9:00 AM – 11:00 AM)");
  const [savingSchedule, setSavingSchedule] = useState<boolean>(false);

  // Inline Contact Renaming State (Mohd Amin, Suhail, or staff)
  const [editingCustomerOrderId, setEditingCustomerOrderId] = useState<string | null>(null);
  const [editingCustomerName, setEditingCustomerName] = useState<string>("");
  const [isRenamingSaving, setIsRenamingSaving] = useState<boolean>(false);

  useEffect(() => {
    // 1. Immediate check from storage for zero layout shift
    try {
      const localEmail = (
        localStorage.getItem("ut_admin_email") ||
        sessionStorage.getItem("ut_admin_email") ||
        ""
      ).toLowerCase().trim();
      const localName = localStorage.getItem("ut_admin_name") || "";
      if (localEmail) {
        setUserEmail(localEmail);
        const owner = [
          "sofisuhail007@gmail.com",
          "info.urbantrout@gmail.com",
          "founder@urbantrout.in",
          "admin@urbantrout.in",
        ].includes(localEmail);
        setIsOwner(owner);
        setStaffName(localName || (owner ? "Suhail" : "Office Laptop (Vending Center)"));
      }
    } catch (_) {}

    // 2. Validate session via Supabase Auth
    supabase.auth.getSession().then(({ data: { session } }) => {
      const email = (
        session?.user?.email ||
        localStorage.getItem("ut_admin_email") ||
        sessionStorage.getItem("ut_admin_email") ||
        ""
      ).toLowerCase().trim();
      if (email) {
        setUserEmail(email);
        const owner = [
          "sofisuhail007@gmail.com",
          "info.urbantrout@gmail.com",
          "founder@urbantrout.in",
          "admin@urbantrout.in",
        ].includes(email);
        setIsOwner(owner);
        setStaffName(
          session?.user?.user_metadata?.full_name ||
          localStorage.getItem("ut_admin_name") ||
          (owner ? "Suhail" : "Office Laptop (Vending Center)")
        );
      }
    });

    fetchOrders();
    fetchUpi();

    // 1-second live ticking timer for countdowns
    const timer = setInterval(() => setNow(Date.now()), 1000);

    // 10-second silent background poller so incoming paid orders auto-pool
    const poller = setInterval(() => {
      fetchOrdersSilently();
    }, 10000);

    // Supabase Realtime subscription: auto-pool new orders & payment status instantly
    let channel: any = null;
    try {
      channel = supabase
        .channel("admin-orders-stream")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "orders" },
          (payload) => {
            fetchOrdersSilently();
            if (payload.eventType === "INSERT") {
              playSuccessChime();
            }
          }
        )
        .subscribe();
    } catch (err) {
      console.warn("Realtime stream setup:", err);
    }

    return () => {
      clearInterval(timer);
      clearInterval(poller);
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  async function fetchUpi() {
    try {
      const { data } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "upi_id")
        .maybeSingle();
      if (data?.value) setUpiId(data.value);
    } catch (err) {
      console.warn("Could not load store UPI ID:", err);
    }
  }

  async function fetchOrders() {
    setLoading(true);
    const { data } = await supabase.from("orders").select("*").order("created_at", { ascending: false });
    setOrders(data ?? []);
    setLoading(false);
  }

  async function fetchOrdersSilently() {
    try {
      const { data } = await supabase.from("orders").select("*").order("created_at", { ascending: false });
      if (data) setOrders(data);
    } catch (_) {}
  }

  // Helper: check if order was placed or updated today in IST (Asia/Kolkata)
  function isOrderTodayIST(timestamp?: string): boolean {
    if (!timestamp) return false;
    try {
      const d = new Date(timestamp);
      const dIST = d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const todayDateIST = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      return dIST === todayDateIST;
    } catch (_) {
      return false;
    }
  }

  function isOrderCompletedToday(o: any): boolean {
    return isOrderTodayIST(o.created_at) || isOrderTodayIST(o.delivered_at) || isOrderTodayIST(o.updated_at);
  }

  // Active Dispatch Queue (Pending, Processing, Confirmed, Out for Delivery)
  // Any OPEN order awaiting fulfillment stays on active 2-Hour Radar with live ticking timer
  // until explicitly marked as delivered or cancelled, regardless of order placement date.
  // Delivered orders are shown when "Delivered Today" is toggled.
  const activeDispatchOrders = useMemo(() => {
    return orders
      .filter((o) => {
        const isOpen =
          o.status === "processing" ||
          o.status === "out_for_delivery" ||
          o.status === "pending" ||
          (o.status as any) === "confirmed";

        // Any open order stays on radar until delivered or cancelled
        if (isOpen) return true;

        // If toggled to show today's delivered orders, include them
        if (includeDeliveredToday && o.status === "delivered" && isOrderCompletedToday(o)) {
          return true;
        }

        return false;
      })
      .sort((a, b) => {
        const aSched = getScheduledInfo(a).isScheduled ? 1 : 0;
        const bSched = getScheduledInfo(b).isScheduled ? 1 : 0;
        if (aSched !== bSched) return aSched - bSched;
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      });
  }, [orders, includeDeliveredToday]);

  const activeQueueCount = useMemo(() => {
    return orders.filter(
      (o) =>
        o.status === "processing" ||
        o.status === "out_for_delivery" ||
        o.status === "pending" ||
        (o.status as any) === "confirmed"
    ).length;
  }, [orders]);

  const scheduledQueueCount = useMemo(() => {
    return activeDispatchOrders.filter((o) => o.status !== "delivered" && getDispatchCountdown(o, now).urgency === "scheduled").length;
  }, [activeDispatchOrders, now]);

  const overdueCount = useMemo(() => {
    return activeDispatchOrders.filter((o) => o.status !== "delivered" && getDispatchCountdown(o, now).urgency === "overdue").length;
  }, [activeDispatchOrders, now]);

  const criticalCount = useMemo(() => {
    return activeDispatchOrders.filter((o) => o.status !== "delivered" && getDispatchCountdown(o, now).urgency === "critical").length;
  }, [activeDispatchOrders, now]);

  const onTheRoadCount = useMemo(() => {
    return activeDispatchOrders.filter((o) => o.status === "out_for_delivery").length;
  }, [activeDispatchOrders]);

  const deliveredTodayCount = useMemo(() => {
    return orders.filter((o) => o.status === "delivered" && isOrderCompletedToday(o)).length;
  }, [orders]);

  // Helper to cleanly extract customer greeting name (strips (Rainawari) or phone numbers)
  const getCleanCustomerGreetingName = (rawName?: string) => {
    if (!rawName) return "Valued Customer";
    const cleaned = rawName.replace(/\s*\([^)]*\)/g, "").replace(/\+?\d[\d\s-]{8,}/g, "").trim();
    return cleaned || "Valued Customer";
  };

  // Launch WhatsApp directly without passing through wa.me's 302 redirect (which corrupts emojis into \uFFFD replacement characters)
  const launchWhatsApp = (phone: string, text: string) => {
    const cleanPhone = String(phone || "").replace(/\D/g, "").slice(-10);
    if (!cleanPhone) return;
    const isMobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const encoded = encodeURIComponent(text);
    // On desktop, targeting web.whatsapp.com directly opens WhatsApp Web with emojis preserved and skips interstitial screen
    const url = isMobile
      ? `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encoded}`
      : `https://web.whatsapp.com/send?phone=91${cleanPhone}&text=${encoded}`;
    window.open(url, "_blank");
  };

  // Launch WhatsApp composer without fixed phone (for sending dispatch details to Tariq / Mohd. Amin / Rider / Group)
  const launchWhatsAppText = (text: string) => {
    const isMobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const encoded = encodeURIComponent(text);
    const url = isMobile
      ? `https://api.whatsapp.com/send?text=${encoded}`
      : `https://web.whatsapp.com/send?text=${encoded}`;
    window.open(url, "_blank");
  };

  const openScheduleModal = (order: Order) => {
    const existing = getScheduledInfo(order);
    const tomorrowIst = new Date(Date.now() + 24 * 60 * 60 * 1000).toLocaleDateString("en-CA", {
      timeZone: "Asia/Kolkata",
    });
    const parsedDate = existing.date && /^\d{4}-\d{2}-\d{2}$/.test(existing.date) ? existing.date : tomorrowIst;
    setScheduleDateInput(parsedDate);
    setScheduleSlotInput(existing.slot || "Morning (9:00 AM – 11:00 AM)");
    setScheduleModalOrder(order);
  };

  const saveOrderSchedule = async (clearSchedule: boolean = false) => {
    if (!scheduleModalOrder || savingSchedule) return;
    setSavingSchedule(true);
    try {
      const baseAddress = String(scheduleModalOrder.customer_address || "")
        .replace(/\|\s*\[SCHEDULED DELIVERY:[^\]]+\]/gi, "")
        .replace(/\[SCHEDULED DELIVERY:[^\]]+\]/gi, "")
        .replace(/\|\s*$/g, "")
        .trim();

      const updatedAddress = clearSchedule
        ? baseAddress
        : `${baseAddress ? `${baseAddress} | ` : ""}[SCHEDULED DELIVERY: ${scheduleDateInput} | Slot: ${scheduleSlotInput.trim() || "Morning"}]`;
      const updatedZone = clearSchedule ? "express_delivery" : "scheduled_delivery";

      const res = await adminFetch("/api/order-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: scheduleModalOrder.id,
          customer_address: updatedAddress,
          delivery_zone: updatedZone,
          notifyCustomer: false,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Failed to update delivery schedule");
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.id === scheduleModalOrder.id
            ? {
                ...o,
                customer_address: updatedAddress,
                delivery_zone: updatedZone,
                ...(clearSchedule ? { is_scheduled: false, scheduled_date: undefined, scheduled_slot: undefined } : {}),
              }
            : o
        )
      );
      setScheduleModalOrder(null);
    } catch (err: any) {
      alert(`Could not save schedule: ${err?.message || err}`);
    } finally {
      setSavingSchedule(false);
    }
  };

  const formatCustomerDispatchBlock = (order: Order, index?: number): string => {
    const primaryItem = (order.items?.[0] as any) || {};
    const actWt = primaryItem.actualWeight || primaryItem.weightKg || primaryItem.orderedWeight || primaryItem.quantity || 1;
    const itemsSummary = Array.isArray(order.items) && order.items.length > 0
      ? order.items
          .map((it: any) => {
            const w = it.actualWeight || it.weightKg || it.orderedWeight || it.quantity || 1;
            return `${Number(w).toFixed(2)} Kg ${it.name || "Rainbow Trout"}`;
          })
          .join(" + ")
      : `${Number(actWt).toFixed(2)} Kg Fresh Trout`;

    const cleanPhone = String(order.customer_phone || "").replace(/\D/g, "").slice(-10);
    const parsedAddr = parseOrderAddressMetadata(order.customer_address);
    const cleanAddr = String(parsedAddr.cleanAddress || "")
      .replace(/\[SCHEDULED DELIVERY:[^\]]+\]/gi, "")
      .trim();
    const mapsUrl = resolveLatestCustomerMapsUrl(order, orders)?.url || getOrderMapsUrl(order);
    const sched = getScheduledInfo(order);
    const dueAmt = getOrderDueAmount(order);

    const lines: string[] = [];
    const prefix = index !== undefined ? `*${index + 1}. ` : "*";
    lines.push(`${prefix}${order.customer_name || "Customer"}* (${getOrderRefLabel(order)})${sched.isScheduled ? ` · 📅 ${sched.text}` : " · ⚡ Express"}`);
    if (cleanPhone) lines.push(`📞 +91 ${cleanPhone}`);
    lines.push(`📍 *Area:* ${order.customer_locality || "Srinagar"}${cleanAddr && cleanAddr.toLowerCase() !== (order.customer_locality || "").toLowerCase() ? ` — ${cleanAddr}` : ""}`);
    if (mapsUrl) lines.push(`🗺️ *Location Pin:* ${mapsUrl}`);
    lines.push(`🐟 *Order:* ${itemsSummary}`);
    lines.push(
      dueAmt > 0
        ? `💵 *Payment:* COLLECT COD *₹${dueAmt.toLocaleString("en-IN")}* (Total ₹${Number(order.total || 0).toLocaleString("en-IN")})`
        : `✅ *Payment:* PAID (₹${Number(order.total || 0).toLocaleString("en-IN")})`
    );
    return lines.join("\n");
  };

  const buildAllOpenDeliveriesWhatsAppText = (targetList: Order[]): string => {
    const nowIst = new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
    const totalKg = targetList.reduce((sum, o) => {
      const w = Array.isArray(o.items)
        ? o.items.reduce((s: number, it: any) => s + (Number(it.actualWeight || it.weightKg || it.orderedWeight || it.quantity) || 0), 0)
        : 0;
      return sum + w;
    }, 0);
    const totalCod = targetList.reduce((sum, o) => sum + getOrderDueAmount(o), 0);

    const header = [
      `🛵 *URBAN TROUT — DELIVERY DISPATCH SHEET (${targetList.length} ${targetList.length === 1 ? "Order" : "Orders"})*`,
      `🕒 ${nowIst} · *Total Catch:* ${totalKg.toFixed(2)} Kg${totalCod > 0 ? ` · *Total COD:* ₹${totalCod.toLocaleString("en-IN")}` : " · All Prepaid ✓"}`,
      `━━━━━━━━━━━━━━━━━━━━`,
    ].join("\n");

    const body = targetList.map((o, i) => formatCustomerDispatchBlock(o, i)).join("\n\n");
    return `${header}\n\n${body}`;
  };

  // Professional Zomato/Blinkit-style 1-Tap WhatsApp alerts & Stage transitions
  const getHarvestAlertText = (order: Order) => {
    const name = getCleanCustomerGreetingName(order.customer_name);
    const orderRefDisplay = getOrderRefLabel(order);
    return `Hello ${name}! 🐟\n\nYour fresh trout order (${orderRefDisplay}) is now being prepared at Urban Trout Farm!\n\nOur farm team has initiated the live harvest from our oxygenated mountain spring tanks in Malabagh. Your trout is being cleaned and cut into fresh pan-ready steaks. Express delivery is on track within our 2-hour window! 🛵`;
  };

  const getDeliveryAlertText = (order: Order) => {
    const name = getCleanCustomerGreetingName(order.customer_name);
    const orderRefDisplay = getOrderRefLabel(order);
    const locality = (order.customer_locality && !/^(?:srinagar|kashmir|area\s*pending|payment\s*only|counter\s*qr|manual\s*qr|direct\s*payment|express\s*delivery|pending|unknown|n\/?a|none)$/i.test(order.customer_locality.trim()))
      ? `${order.customer_locality} (the location shared above)`
      : "the location shared above";
    return `Hello ${name}! 🛵\n\nYour fresh trout order (${orderRefDisplay}) is OUT FOR DELIVERY!\n\nYour package has been freshly packed in 100% food-grade biodegradable polythene packaging (zero ice) and is en route to ${locality}.\n\nOur Express Delivery Executive is on the road. Please keep your phone active and reachable for a prompt doorstep handover.\n\nThank you for choosing Urban Trout! 🐟`;
  };

  const getDeliveredAlertText = (order: Order) => {
    const name = getCleanCustomerGreetingName(order.customer_name);
    const orderRefDisplay = getOrderRefLabel(order);
    return `Hello ${name}! ✨\n\nYour fresh trout order (${orderRefDisplay}) has been successfully delivered! We hope you and your family love the farm-fresh taste.\n\nYour feedback is truly important to us and helps our local farm grow. If you enjoyed your order, we would be grateful if you could spare 15 seconds to leave a *5-star review* on Google — your review can even get *featured in the Testimonials section on urbantrout.in*! 🌟\n\nhttps://g.page/r/CTVKEpV62HMmECE/review\n\nBon Appétit! — Urban Trout Aquaculture 🐟`;
  };

  const getReviewRequestAlertText = (order: Order) => {
    const rawName = getCleanCustomerGreetingName(order.customer_name);
    const greetingName = rawName && rawName.toLowerCase() !== "there" ? rawName : "Customer";
    return `Assalamualaikum ${greetingName}! ✨\n\nWe hope you and your family loved the farm-fresh taste of your Urban Trout order.\n\nYour honest feedback means a lot to us and helps our local farm grow. If you enjoyed your experience, please spare just 15 seconds to leave a *5-star review* on Google — your review can even get *featured in the Testimonials section on urbantrout.in*! 🌟\n\nhttps://g.page/r/CTVKEpV62HMmECE/review\n\nJazakAllah Khair & Warm Regards,\nUrban Trout Aquaculture 🐟`;
  };

  // Copy alert text without opening WhatsApp / new tab (perfect on Mohd Amin's laptop)
  const copyAlertText = async (e: React.MouseEvent, text: string, alertKey: string) => {
    e.stopPropagation();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setCopiedAlertKey(alertKey);
      setTimeout(() => setCopiedAlertKey(null), 2500);
    } catch (err) {
      console.error("Failed to copy alert text:", err);
    }
  };

  // Inline Contact Renaming: instant local reactive update + DB persistence
  const startEditingContactName = (e: React.MouseEvent, order: Order) => {
    e.stopPropagation();
    setEditingCustomerOrderId(order.id);
    setEditingCustomerName(order.customer_name || "");
  };

  const cancelEditingContactName = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setEditingCustomerOrderId(null);
    setEditingCustomerName("");
  };

  const saveEditingContactName = async (e: React.MouseEvent | React.FormEvent, orderId: string) => {
    e.stopPropagation();
    if (e.preventDefault) e.preventDefault();
    const trimmed = editingCustomerName.trim();
    if (!trimmed) {
      cancelEditingContactName();
      return;
    }

    setIsRenamingSaving(true);
    // 1. Optimistic real-time UI update across state immediately
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, customer_name: trimmed } : o))
    );
    setEditingCustomerOrderId(null);

    // 2. Persist to Supabase backend via /api/order-status
    try {
      const res = await fetch("/api/order-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, customer_name: trimmed }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        console.warn("Failed to persist customer rename:", data?.error);
      }
    } catch (err) {
      console.error("Error saving customer contact name:", err);
    } finally {
      setIsRenamingSaving(false);
    }
  };

  // Can be called at any time from any state, with optional WhatsApp launch
  const handleStartHarvest = async (order: Order, sendWhatsApp: boolean = true) => {
    await updateStatus(order.id, "processing");
    playSuccessChime();
    if (!sendWhatsApp) return;
    const phone = String(order.customer_phone || "").replace(/\D/g, "").slice(-10);
    const msg = getHarvestAlertText(order);
    launchWhatsApp(phone, msg);
  };

  const handleOutForDelivery = async (order: Order, sendWhatsApp: boolean = true) => {
    await updateStatus(order.id, "out_for_delivery");
    playSuccessChime();
    if (!sendWhatsApp) return;
    const phone = String(order.customer_phone || "").replace(/\D/g, "").slice(-10);
    const msg = getDeliveryAlertText(order);
    launchWhatsApp(phone, msg);
  };

  const handleMarkDelivered = async (order: Order, sendWhatsApp: boolean = true) => {
    await updateStatus(order.id, "delivered");
    playSuccessChime();
    if (!sendWhatsApp) return;
    const phone = String(order.customer_phone || "").replace(/\D/g, "").slice(-10);
    const msg = getDeliveredAlertText(order);
    launchWhatsApp(phone, msg);
  };

  const handleSendReviewRequest = (order: Order) => {
    const phone = String(order.customer_phone || "").replace(/\D/g, "").slice(-10);
    const msg = getReviewRequestAlertText(order);
    launchWhatsApp(phone, msg);
  };

  const openScaleModal = (order: Order) => {
    const isPaid = isOrderPaid(order);
    const primaryItem = (order.items?.[0] as any) || { quantity: 1, price: 580 };
    const currentActWeight = primaryItem.actualWeight || primaryItem.weightKg || primaryItem.quantity || 1.0;
    const currentPaid = (order as any).paid_amount !== undefined
      ? (order as any).paid_amount
      : (primaryItem.paidAmount !== undefined
          ? primaryItem.paidAmount
          : (isPaid ? (primaryItem.originalTotal || order.total) : 0));

    setScaleModalOrder(order);
    setScaleActualWeight(String(currentActWeight));
    setScaleAdvancePaid(String(currentPaid));
    setScalePaymentMode(isPaid ? "prepaid" : "cod");
  };

  const saveScaleAdjustment = async (andPrint: boolean = false) => {
    if (!scaleModalOrder) return;
    setScaleSaving(true);
    try {
      const actWeight = parseFloat(scaleActualWeight) || 1.0;
      const advPaid = parseFloat(scaleAdvancePaid) || 0;
      const primaryItem = (scaleModalOrder.items?.[0] as any) || { name: "Fresh Rainbow Trout", price: 580, quantity: 1 };
      const originalOrdWeight = primaryItem.orderedWeight || primaryItem.orderedWeightKg || parseFloat(primaryItem.quantity) || actWeight;
      const rate = typeof primaryItem.price === "number" ? primaryItem.price : (parseFloat(primaryItem.price) || 580);
      const newSubtotal = Math.round(actWeight * rate);
      const deliveryFee = scaleModalOrder.delivery_fee || 0;
      const newTotal = newSubtotal + deliveryFee;

      const updatedItems = [
        {
          ...primaryItem,
          quantity: actWeight,
          actualWeight: actWeight,
          orderedWeight: originalOrdWeight,
          orderedWeightKg: originalOrdWeight,
          price: rate,
          total: newSubtotal,
          paidAmount: advPaid,
          originalTotal: advPaid > 0 ? advPaid : originalOrdWeight * rate,
        },
        ...(scaleModalOrder.items?.slice(1) || []),
      ];

      const newStatus = scalePaymentMode === "cod" ? "pending" : (scaleModalOrder.status === "pending" ? "processing" : scaleModalOrder.status);

      // Persist to Supabase via admin API
      await adminFetch("/api/order-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: scaleModalOrder.id,
          status: newStatus,
          items: updatedItems,
          subtotal: newSubtotal,
          total: newTotal,
        }),
      });

      const updatedOrderObj: Order = {
        ...scaleModalOrder,
        status: newStatus as OrderStatus,
        items: updatedItems as any,
        subtotal: newSubtotal,
        total: newTotal,
        paid_amount: advPaid,
      } as any;

      // Update in state
      setOrders((prev) => prev.map((o) => (o.id === scaleModalOrder.id ? updatedOrderObj : o)));

      setScaleModalOrder(null);

      if (andPrint) {
        setPrintModalOrders([updatedOrderObj]);
      }
    } catch (err: any) {
      console.error("Scale adjustment error:", err);
      alert(`Could not save weight adjustment: ${err?.message || err}`);
    } finally {
      setScaleSaving(false);
    }
  };

  const handleOpenOrderQr = (order: Order, overrideAmount?: number) => {
    const isPaid = isOrderPaid(order);
    const primaryItem = (order.items?.[0] as any) || {};
    const paidAmt = (order as any).paid_amount !== undefined
      ? Number((order as any).paid_amount)
      : (primaryItem.paidAmount !== undefined
      ? Number(primaryItem.paidAmount)
      : (isPaid ? Number(order.total) || 0 : 0));
    const grandTotal = Number(order.total) || 0;
    const balanceDue = overrideAmount !== undefined ? overrideAmount : Math.max(0, grandTotal - paidAmt);
    const initialAmount = balanceDue > 0 ? balanceDue : grandTotal;

    setQrModalOrder(order);
    setQrAmount(String(initialAmount));
    // Default to HDFC SmartHub Vyapar (Instant, Soundbox, 0% fee)
    setQrMode("hdfc");
    setQrError(null);
    setPosQrData(null);
    setPosQrPaid(false);
    setPosQrPayment(null);
    setCopiedLink(false);
  };

  const generateCashfreeQr = async (amt: number, ord: Order) => {
    if (amt <= 0) {
      setQrError("Amount must be greater than ₹0");
      return;
    }
    setQrLoading(true);
    setQrError(null);
    try {
      const res = await adminFetch("/api/cashfree/pos-qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: amt,
          customerName: ord.customer_name || "Customer",
          customerPhone: ord.customer_phone || "",
          orderRef: ord.order_number,
        }),
      });
      const data = await res.json();
      if (data.success && data.qr_id && data.image_url) {
        setPosQrData({
          qr_id: data.qr_id,
          image_url: data.image_url,
          short_url: data.short_url,
          amount: data.amount,
        });
      } else {
        setQrMode("hdfc");
        setQrError(data.error || "Cashfree Dynamic QR unavailable. Showing HDFC SmartHub Soundbox QR.");
      }
    } catch (err: any) {
      setQrMode("hdfc");
      setQrError("Connection issue. Showing HDFC SmartHub Soundbox QR.");
    } finally {
      setQrLoading(false);
    }
  };

  const handleCloseQrModal = () => {
    if (posQrData?.qr_id && !posQrPaid) {
      adminFetch(`/api/cashfree/pos-qr?qr_id=${encodeURIComponent(posQrData.qr_id)}`, { method: "DELETE" }).catch(() => {});
    }
    setQrModalOrder(null);
    setPosQrData(null);
    setPosQrPaid(false);
    setPosQrPayment(null);
    setQrError(null);
  };

  // Polling for Cashfree POS QR payment
  useEffect(() => {
    if (!qrModalOrder || !posQrData?.qr_id || posQrPaid || qrMode !== "cashfree") {
      return;
    }

    let isSubscribed = true;
    const interval = setInterval(async () => {
      try {
        const res = await adminFetch(`/api/cashfree/pos-qr?qr_id=${encodeURIComponent(posQrData.qr_id)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.success && data.paid && isSubscribed) {
          setPosQrPaid(true);
          setPosQrPayment(data.payment);
          playSuccessChime();

          try {
            const newStatus = qrModalOrder.status === "pending" ? "processing" : qrModalOrder.status;
            await adminFetch("/api/order-status", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderId: qrModalOrder.id,
                status: newStatus,
                paid_amount: posQrData.amount,
                payment_status: "PAID",
                notes: `Paid ₹${posQrData.amount} via Cashfree Dynamic QR (${data.payment?.id || ""})`,
              }),
            });
            setOrders((prev) =>
              prev.map((o) =>
                o.id === qrModalOrder.id
                  ? ({ ...o, status: newStatus as OrderStatus, paid_amount: posQrData.amount } as any)
                  : o
              )
            );
          } catch (updateErr) {
            console.error("Failed to update order status on QR payment:", updateErr);
          }
        }
      } catch (err) {
        console.warn("Error polling POS QR:", err);
      }
    }, 2500);

    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [qrModalOrder, posQrData?.qr_id, posQrPaid, qrMode]);

  const handleConfirmHdfcPaid = async () => {
    if (!qrModalOrder) return;
    setMarkingPaid(true);
    const amt = parseFloat(qrAmount) || Number(qrModalOrder.total) || 0;
    const newStatus = qrModalOrder.status === "pending" ? "processing" : qrModalOrder.status;
    try {
      await adminFetch("/api/order-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: qrModalOrder.id,
          status: newStatus,
          paid_amount: amt,
          payment_status: "PAID",
          notes: `Paid ₹${amt} via HDFC Bank SmartHub Soundbox (${HDFC_COUNTER_VPA})`,
        }),
      });
      playSuccessChime();
      setOrders((prev) =>
        prev.map((o) =>
          o.id === qrModalOrder.id
            ? ({ ...o, status: newStatus as OrderStatus, paid_amount: amt } as any)
            : o
        )
      );
      setPosQrPaid(true);
    } catch (err: any) {
      alert(`Could not mark order as paid: ${err?.message || err}`);
    } finally {
      setMarkingPaid(false);
    }
  };

  const handleConfirmDirectUpiPaid = async () => {
    if (!qrModalOrder) return;
    setMarkingPaid(true);
    const amt = parseFloat(qrAmount) || Number(qrModalOrder.total) || 0;
    const newStatus = qrModalOrder.status === "pending" ? "processing" : qrModalOrder.status;
    try {
      await adminFetch("/api/order-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: qrModalOrder.id,
          status: newStatus,
          paid_amount: amt,
          payment_status: "PAID",
          notes: `Paid ₹${amt} via Direct J&K Bank UPI (${upiId})`,
        }),
      });
      playSuccessChime();
      setOrders((prev) =>
        prev.map((o) =>
          o.id === qrModalOrder.id
            ? ({ ...o, status: newStatus as OrderStatus, paid_amount: amt } as any)
            : o
        )
      );
      setPosQrPaid(true);
    } catch (err: any) {
      alert(`Could not mark order as paid: ${err?.message || err}`);
    } finally {
      setMarkingPaid(false);
    }
  };

  const parsedQrAmount = parseFloat(qrAmount) || (qrModalOrder ? Number(qrModalOrder.total) : 0);
  const orderQrIstStamp = (() => {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).formatToParts(new Date());
      const map: Record<string, string> = {};
      parts.forEach((p) => { map[p.type] = p.value; });
      const period = (map.dayPeriod || "").toUpperCase().replace(/[^APMapm]/g, "");
      return `${map.day || "01"}${map.month || "Jan"} ${map.hour || "12"}.${map.minute || "00"}${period}`;
    } catch {
      return "";
    }
  })();
  const orderUpiNote = qrModalOrder
    ? `Order ${qrModalOrder.order_number} ${orderQrIstStamp}`.replace(/[^A-Za-z0-9 .-]/g, " ").trim().slice(0, 48)
    : "";

  // Dynamic HDFC SmartHub Vyapar Locked UPI URI & Fast QR
  const hdfcUpiUri = qrModalOrder
    ? `upi://pay?pa=${HDFC_COUNTER_VPA}&pn=Urban%20Trout%20Aquaculture&mc=8999&tr=${HDFC_MERCHANT_REF}&am=${parsedQrAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(orderUpiNote)}`
    : "";
  const hdfcUpiQrUrl = hdfcUpiUri
    ? generateFastQrDataUrl(hdfcUpiUri, { darkColor: "#000000", margin: 2 })
    : "";

  // Dynamic J&K Bank Soundbox Locked UPI URI & Fast QR
  const directUpiUri = qrModalOrder
    ? `upi://pay?pa=${upiId}&pn=Urban%20Trout%20Aquaculture&tr=TERM${String(qrModalOrder.order_number)}&am=${parsedQrAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(orderUpiNote)}`
    : "";
  const directUpiQrUrl = directUpiUri
    ? generateFastQrDataUrl(directUpiUri, { darkColor: "#000000", margin: 2 })
    : "";

  const handleShareQrOnWhatsApp = () => {
    if (!qrModalOrder) return;
    const cleanPhone = String(qrModalOrder.customer_phone || "").replace(/\D/g, "").slice(-10);
    const amountStr = `₹${parsedQrAmount.toLocaleString("en-IN")}`;
    const name = getCleanCustomerGreetingName(qrModalOrder.customer_name);

    let payLink = hdfcUpiUri;
    let bankNote = `HDFC Bank SmartHub UPI (Exact Amount Locked)`;
    if (qrMode === "direct_upi") {
      payLink = directUpiUri;
      bankNote = `J&K Bank UPI ID: ${upiId}`;
    } else if (qrMode === "cashfree") {
      payLink = posQrData?.short_url || `https://urbantrout.in/qr?am=${parsedQrAmount}&ord=${qrModalOrder.order_number}&locked=1`;
      bankNote = `Cashfree Auto-Verify Link`;
    }

    const msg = `Hi ${name}! 🐟\n\nYour Urban Trout Order #${qrModalOrder.order_number} is ready.\n\n*Amount Due: ${amountStr}* (Amount is locked in UPI)\n\nTap to pay with any UPI App (Google Pay / PhonePe / Paytm / PayZapp / mPay):\n${payLink}\n\n${bankNote}\n\nThank you for choosing Urban Trout!`;
    launchWhatsApp(cleanPhone, msg);
  };

  const toggleSelectOrder = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllPage = (pageOrders: Order[]) => {
    const pageIds = pageOrders.map((o) => o.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedOrderIds.has(id));
    if (allSelected) {
      setSelectedOrderIds((prev) => {
        const next = new Set(prev);
        pageIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedOrderIds((prev) => {
        const next = new Set(prev);
        pageIds.forEach((id) => next.add(id));
        return next;
      });
    }
  };

  async function updateStatus(id: string, status: OrderStatus) {
    setUpdating(id);
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status } : o)));
    try {
      await adminFetch("/api/order-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: id, status }),
      });
    } catch (err) {
      console.warn("Status update error:", err);
    } finally {
      setUpdating(null);
    }
  }

  async function handleDeleteOrder(id: string, orderNumber: number, skipConfirm = false) {
    if (
      !skipConfirm &&
      !window.confirm(`Are you sure you want to delete Order #${orderNumber}? This action cannot be undone.`)
    ) {
      return;
    }
    setOrders((prev) => prev.filter((o) => o.id !== id));
    try {
      const res = await adminFetch(`/api/order-status?orderId=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!json?.success) {
        throw new Error(json?.error || "Failed to delete order from server");
      }
    } catch (err: any) {
      console.error("Error deleting order:", err);
      alert(`Failed to delete order: ${err?.message || err}`);
      fetchOrders();
    }
  }

  // Orders pool for Staff (Mohd Amin): all active/open orders + today's completed/delivered orders
  const staffOrdersPool = useMemo(() => {
    return orders.filter(
      (o) =>
        o.status === "pending" ||
        o.status === "processing" ||
        (o.status as any) === "confirmed" ||
        o.status === "out_for_delivery" ||
        (o.status === "delivered" && isOrderCompletedToday(o))
    );
  }, [orders]);

  const filtered = useMemo(() => {
    const baseOrders = isOwner ? orders : staffOrdersPool;
    if (filter === "all") return baseOrders;
    if (filter === "processing") {
      return baseOrders.filter((o) => o.status === "processing" || (o.status as any) === "confirmed");
    }
    return baseOrders.filter((o) => o.status === filter);
  }, [isOwner, staffOrdersPool, orders, filter]);

  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    setCurrentPage(1);
  }, [filter]);

  const paginatedOrders = useMemo(() => {
    const start = (currentPage - 1) * 50;
    return filtered.slice(start, start + 50);
  }, [filtered, currentPage]);

  return (
    <>
    <StackRecedeSurface className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold text-white font-['Space_Grotesk']">
              Dispatch Command &amp; Orders
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-mono text-[11px] font-bold">
              ⚡ 2-Hour Express
            </span>
          </div>
          <p className="text-zinc-400 text-xs mt-0.5 font-mono flex items-center gap-2 flex-wrap">
            <span>
              {isOwner
                ? "Solo Operator Radar • Live ticking timers, harvest status & 1-tap route actions"
                : `Open & Completed Orders Dispatch Radar • ${staffName || "Office Laptop (Vending Center)"}`}
            </span>
            {!isOwner && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold">
                Active Staff
              </span>
            )}
          </p>
        </div>

        {/* View Switcher & 4-Up Print */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-[#111111] p-1 rounded-xl border border-zinc-800">
            <button
              type="button"
              onClick={() => setViewMode("radar")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold font-mono transition-all cursor-pointer ${
                viewMode === "radar"
                  ? "bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20 font-bold"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <span className="material-symbols-outlined text-sm">schedule</span>
              <span>2-Hour Radar ({activeDispatchOrders.length})</span>
              {criticalCount + overdueCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold font-mono transition-all cursor-pointer ${
                viewMode === "table"
                  ? "bg-zinc-200 text-zinc-950 shadow-sm font-bold"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <span className="material-symbols-outlined text-sm">table_rows</span>
              <span>{isOwner ? "All Orders Table" : "Today & Open Orders"} ({filtered.length})</span>
            </button>
            {viewMode === "radar" && (
              <button
                type="button"
                onClick={() => setIncludeDeliveredToday((prev) => !prev)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold font-mono transition-all cursor-pointer ${
                  includeDeliveredToday
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm"
                    : "text-zinc-400 hover:text-white"
                }`}
                title="Toggle display of orders delivered today on live radar"
              >
                <span className="material-symbols-outlined text-xs">
                  {includeDeliveredToday ? "check_circle" : "history"}
                </span>
                <span>Delivered ({deliveredTodayCount})</span>
              </button>
            )}
          </div>

          {/* 1-Click Send All Active Deliveries to WhatsApp (For Rider / Delivery Process) */}
          {(() => {
            const openForDispatch = orders.filter(
              (o) =>
                o.status === "processing" ||
                o.status === "out_for_delivery" ||
                o.status === "pending" ||
                (o.status as any) === "confirmed"
            );
            const targetList =
              selectedOrderIds.size > 0
                ? orders.filter((o) => selectedOrderIds.has(o.id))
                : openForDispatch;

            return (
              <div className="flex items-stretch rounded-lg overflow-hidden border border-emerald-500/50 bg-emerald-500/15">
                <button
                  type="button"
                  onClick={() => {
                    if (targetList.length === 0) {
                      alert("No open/selected delivery orders to send right now.");
                      return;
                    }
                    launchWhatsAppText(buildAllOpenDeliveriesWhatsAppText(targetList));
                  }}
                  className="px-3 py-1.5 hover:bg-emerald-500/25 text-emerald-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Send all open customer delivery details (Address, Pin, Phone, Weight, Paid/COD) to WhatsApp for dispatch"
                >
                  <span>📲</span>
                  <span>
                    {selectedOrderIds.size > 0
                      ? `Send Selected (${selectedOrderIds.size}) to WA`
                      : `Send All Deliveries (${openForDispatch.length}) to WA`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    if (targetList.length === 0) {
                      alert("No open/selected delivery orders to copy.");
                      return;
                    }
                    copyAlertText(e, buildAllOpenDeliveriesWhatsAppText(targetList), "all-dispatch-wa");
                  }}
                  className="px-2.5 border-l border-emerald-500/40 hover:bg-emerald-500/25 text-emerald-200 text-xs cursor-pointer flex items-center justify-center"
                  title="Copy all open delivery details to clipboard"
                >
                  {copiedAlertKey === "all-dispatch-wa" ? "✓" : "📋"}
                </button>
              </div>
            );
          })()}

          {/* Quick Active Deliveries 2-Up button */}
          <button
            type="button"
            onClick={() => {
              const active = orders.filter(
                (o) => o.status === "processing" || o.status === "out_for_delivery" || o.status === "pending"
              );
              if (active.length === 0) {
                alert("No active delivery orders currently pending or out for delivery.");
                return;
              }
              setPrintModalOrders(active);
            }}
            className="px-3 py-1.5 rounded-lg bg-[#161616] hover:bg-[#222222] border border-[#333333] text-zinc-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Print all active deliveries on Canon MF244dw (2 slips per A4 sheet)"
          >
            <span className="material-symbols-outlined text-xs">print</span>
            <span>Print Active (2-Up)</span>
          </button>

          {/* Batch Print Selected Button */}
          {selectedOrderIds.size > 0 && (
            <button
              type="button"
              onClick={() => {
                const selected = orders.filter((o) => selectedOrderIds.has(o.id));
                setPrintModalOrders(selected);
              }}
              className="px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm"
              title="Print selected orders on Canon MF244dw (2 slips per A4 sheet)"
            >
              <span className="material-symbols-outlined text-xs">print</span>
              <span>Print Selected ({selectedOrderIds.size})</span>
            </button>
          )}

          {selectedOrderIds.size > 0 && (
            <button
              type="button"
              onClick={() => setSelectedOrderIds(new Set())}
              className="px-2.5 py-1.5 rounded-lg bg-[#161616] hover:bg-[#222222] text-zinc-400 hover:text-zinc-200 text-xs font-medium border border-[#333333] transition-colors cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {viewMode === "radar" ? (
        <div className="space-y-4">
          {/* Dispatch Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-2xl bg-[#0e0e0e] border border-zinc-800/80 space-y-1">
              <span className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider block">Active in Queue</span>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-white">{activeQueueCount}</span>
                <span className="text-xs text-zinc-500 font-mono">
                  pending{scheduledQueueCount > 0 ? ` (${scheduledQueueCount} sched.)` : ""}
                </span>
              </div>
            </div>

            <div
              className={`p-3.5 rounded-2xl border transition-all space-y-1 ${
                criticalCount + overdueCount > 0
                  ? "bg-rose-950/20 border-rose-500/60 shadow-[0_0_15px_rgba(244,63,94,0.15)]"
                  : "bg-[#0e0e0e] border-zinc-800/80"
              }`}
            >
              <span className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                {criticalCount + overdueCount > 0 && <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />}
                Critical (&lt; 30m) / Overdue
              </span>
              <div className="flex items-baseline gap-2">
                <span className={`text-2xl font-bold font-mono ${criticalCount + overdueCount > 0 ? "text-rose-400 font-extrabold" : "text-zinc-300"}`}>
                  {criticalCount + overdueCount}
                </span>
                <span className="text-xs text-zinc-500 font-mono">urgent</span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-[#0e0e0e] border border-zinc-800/80 space-y-1">
              <span className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider block">Rider on Road</span>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-cyan-400">{onTheRoadCount}</span>
                <span className="text-xs text-zinc-500 font-mono">in transit</span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-[#0e0e0e] border border-zinc-800/80 space-y-1">
              <span className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider block">Express Promise</span>
              <div className="flex items-baseline gap-2">
                <span className="text-base sm:text-lg font-bold font-mono text-emerald-400">120 Mins</span>
                <span className="text-[10px] text-zinc-500 font-mono">Biodegradable Polythene (Zero Ice)</span>
              </div>
            </div>
          </div>

          {/* Radar Orders Queue */}
          {loading ? (
            <div className="text-center text-zinc-500 py-20 font-mono text-xs">Loading live dispatch queue...</div>
          ) : activeDispatchOrders.length === 0 ? (
            <div className="text-center text-zinc-400 py-16 px-4 bg-[#0a0a0a] rounded-2xl border border-zinc-800/80 space-y-3">
              <span className="text-4xl block">✨🐟</span>
              <h3 className="text-base font-bold text-white font-['Space_Grotesk']">All Caught Up! Zero Pending Deliveries</h3>
              <p className="text-xs text-zinc-500 max-w-md mx-auto font-mono">
                All customer orders have been harvested, steak-prepped, and delivered within the 2-hour window. New incoming WhatsApp and checkout orders will appear here automatically with live countdown timers.
              </p>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-mono font-medium transition-all cursor-pointer"
              >
                Browse All Order History
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {activeDispatchOrders.map((order) => {
                const countdown = getDispatchCountdown(order, now);
                const primaryItem = (order.items?.[0] as any) || {};
                const orderedWt = primaryItem.orderedWeight || primaryItem.orderedWeightKg || parseFloat(primaryItem.quantity) || 1.0;
                const scaleWt = primaryItem.actualWeight || primaryItem.weightKg || orderedWt;
                const mapsUrl = getOrderMapsUrl(order);
                const cleanPhone = String(order.customer_phone || "").replace(/\D/g, "").slice(-10);
                const isCardPaid = isOrderPaid(order);

                return (
                  <div
                    key={order.id}
                    className={`rounded-2xl border transition-all overflow-hidden flex flex-col justify-between ${
                      countdown.urgency === "delivered"
                        ? "bg-gradient-to-b from-emerald-950/20 via-[#0a0a0a] to-[#0a0a0a] border-emerald-500/50 shadow-sm"
                        : countdown.urgency === "scheduled"
                        ? "bg-gradient-to-b from-purple-950/25 via-[#0a0a0a] to-[#0a0a0a] border-purple-500/55 shadow-sm"
                        : countdown.urgency === "overdue"
                        ? "bg-gradient-to-b from-rose-950/30 via-[#0a0a0a] to-[#0a0a0a] border-rose-500/80 shadow-[0_0_25px_rgba(244,63,94,0.18)]"
                        : countdown.urgency === "critical"
                        ? "bg-gradient-to-b from-amber-950/25 via-[#0a0a0a] to-[#0a0a0a] border-amber-500/70 shadow-[0_0_15px_rgba(245,158,11,0.15)]"
                        : countdown.urgency === "expedite"
                        ? "bg-gradient-to-b from-yellow-950/20 via-[#0a0a0a] to-[#0a0a0a] border-yellow-500/50"
                        : "bg-gradient-to-b from-emerald-950/15 via-[#0a0a0a] to-[#0a0a0a] border-emerald-500/40"
                    }`}
                  >
                    {/* Urgency Ticker Header */}
                    <div
                      className={`px-4 py-2.5 flex items-center justify-between border-b ${
                        countdown.urgency === "delivered"
                          ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                          : countdown.urgency === "scheduled"
                          ? "bg-purple-500/15 border-purple-500/30 text-purple-200"
                          : countdown.urgency === "overdue"
                          ? "bg-rose-500/15 border-rose-500/30 text-rose-300"
                          : countdown.urgency === "critical"
                          ? "bg-amber-500/15 border-amber-500/30 text-amber-300"
                          : countdown.urgency === "expedite"
                          ? "bg-yellow-500/10 border-yellow-500/25 text-yellow-300"
                          : "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        {countdown.urgency === "delivered" ? (
                          <>
                            <span className="material-symbols-outlined text-sm text-emerald-400">check_circle</span>
                            <span className="text-xs font-mono font-bold uppercase tracking-wider text-emerald-300">
                              DELIVERED &amp; COMPLETED
                            </span>
                          </>
                        ) : countdown.urgency === "scheduled" ? (
                          <>
                            <span className="material-symbols-outlined text-sm text-purple-300">event</span>
                            <span className="text-xs font-mono font-bold uppercase tracking-wider text-purple-200">
                              📅 SCHEDULED: {countdown.schedText}
                            </span>
                          </>
                        ) : (
                          <>
                            <span
                              className={`w-2.5 h-2.5 rounded-full ${
                                countdown.urgency === "overdue" || countdown.urgency === "critical"
                                  ? "bg-rose-500 animate-ping"
                                  : "bg-emerald-400"
                              }`}
                            />
                            <span className="text-xs font-mono font-bold uppercase tracking-wider">
                              {countdown.isOverdue
                                ? `⚠️ OVERDUE BY ${countdown.formatted}`
                                : `${countdown.urgency === "critical" ? "🔥 CRITICAL" : countdown.urgency === "expedite" ? "⚡ EXPEDITE" : "🟢 ON TRACK"}: ${countdown.formatted} LEFT`}
                            </span>
                          </>
                        )}
                      </div>
                      <span className="text-[11px] font-mono opacity-80">
                        {countdown.urgency === "delivered"
                          ? `Completed in ${countdown.elapsedMins}m`
                          : countdown.urgency === "scheduled"
                          ? "Advance / Prior Order"
                          : `${countdown.elapsedMins}m / 120m elapsed`}
                      </span>
                    </div>

                    {/* Elapsed Progress Bar */}
                    <div className="w-full bg-zinc-900 h-1">
                      <div
                        className={`h-full transition-all duration-1000 ${
                          countdown.urgency === "delivered"
                            ? "bg-emerald-400"
                            : countdown.urgency === "scheduled"
                            ? "bg-purple-400"
                            : countdown.urgency === "overdue"
                            ? "bg-rose-500"
                            : countdown.urgency === "critical"
                            ? "bg-amber-500"
                            : countdown.urgency === "expedite"
                            ? "bg-yellow-400"
                            : "bg-emerald-400"
                        }`}
                        style={{ width: countdown.urgency === "delivered" ? "100%" : countdown.urgency === "scheduled" ? "100%" : `${countdown.percent}%` }}
                      />
                    </div>

                    {/* Card Body */}
                    <div className="p-4 sm:p-5 space-y-4 flex-1">
                      {/* Customer & Location */}
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono font-bold text-cyan-400">{getOrderRefLabel(order)}</span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border ${
                                order.status === "pending" && isCardPaid
                                  ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/70"
                                  : statusStyle(order.status)
                              }`}
                            >
                              {order.status === "pending" && isCardPaid ? "Paid · Queued" : statusLabel(order.status)}
                            </span>
                            {countdown.isScheduled && (
                              <button
                                type="button"
                                onClick={() => openScheduleModal(order)}
                                className="px-2 py-0.5 rounded-md bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-500/40 text-[10px] font-mono font-bold cursor-pointer transition-colors"
                                title="Edit scheduled delivery date & time slot"
                              >
                                📅 {countdown.schedText}
                              </button>
                            )}
                          </div>
                          {editingCustomerOrderId === order.id ? (
                            <div className="mt-1.5 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="text"
                                value={editingCustomerName}
                                onChange={(e) => setEditingCustomerName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") saveEditingContactName(e, order.id);
                                  if (e.key === "Escape") cancelEditingContactName();
                                }}
                                className="bg-black border border-cyan-500 rounded-lg px-2 py-1 text-sm text-white font-semibold focus:outline-none focus:ring-1 focus:ring-cyan-400 w-full max-w-[220px]"
                                autoFocus
                                placeholder="Customer name"
                              />
                              <button
                                type="button"
                                onClick={(e) => saveEditingContactName(e, order.id)}
                                disabled={isRenamingSaving}
                                className="p-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                                title="Save name"
                              >
                                <span className="material-symbols-outlined text-[16px] leading-none">check</span>
                              </button>
                              <button
                                type="button"
                                onClick={cancelEditingContactName}
                                className="p-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                                title="Cancel"
                              >
                                <span className="material-symbols-outlined text-[16px] leading-none">close</span>
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 mt-1 flex-wrap group">
                              <h3 className="text-base font-bold text-white">{order.customer_name}</h3>
                              {cleanPhone && (
                                <a
                                  href={`tel:${cleanPhone}`}
                                  className="text-xs font-mono font-medium text-cyan-300 bg-cyan-950/70 border border-cyan-700/50 hover:bg-cyan-900/80 px-2 py-0.5 rounded-md flex items-center gap-1 transition-colors"
                                  title="Call customer"
                                >
                                  <span>📞</span>
                                  <span>+91 {cleanPhone}</span>
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={(e) => startEditingContactName(e, order)}
                                className="opacity-60 group-hover:opacity-100 hover:text-cyan-400 text-zinc-400 p-0.5 rounded transition-all cursor-pointer"
                                title="Rename customer contact (real-time for alerts & receipts)"
                              >
                                <span className="material-symbols-outlined text-[15px] leading-none">edit</span>
                              </button>
                            </div>
                          )}
                          <div className="flex items-center gap-1.5 text-xs text-zinc-400 mt-0.5">
                            <span className="material-symbols-outlined text-xs text-cyan-400">location_on</span>
                            <span className="text-zinc-300 font-medium">{order.customer_locality || "Srinagar Locality"}</span>
                            {parseOrderAddressMetadata(order.customer_address).cleanAddress && (
                              <span className="text-zinc-500 truncate max-w-[200px]" title={order.customer_address}>
                                • {parseOrderAddressMetadata(order.customer_address).cleanAddress}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Total & Paid status */}
                        <div className="text-right">
                          <span className="text-base sm:text-lg font-bold font-mono text-cyan-300 block">
                            ₹{Number(order.total || 0).toLocaleString("en-IN")}
                          </span>
                          <span
                            className={`text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded font-bold inline-block mt-0.5 ${
                              isCardPaid
                                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                                : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                            }`}
                          >
                            {isCardPaid ? "✓ PAID" : "COD / COLLECT"}
                          </span>
                        </div>
                      </div>

                      {/* Items & Scale Weight details */}
                      <div className="p-3 rounded-xl bg-black/60 border border-zinc-800/80 text-xs space-y-1.5 font-mono">
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-300 font-semibold">{primaryItem.name || "Fresh Rainbow Trout"}</span>
                          <span className="text-cyan-400 font-bold">₹{primaryItem.price || 580}/Kg</span>
                        </div>
                        <div className="flex items-center justify-between text-zinc-400 text-[11px]">
                          <span>
                            Ordered Wt: <strong className="text-zinc-200">{Number(orderedWt).toFixed(2)} Kg</strong>
                          </span>
                          <span>
                            Scale Catch Wt:{" "}
                            <strong className={primaryItem.actualWeight ? "text-emerald-300" : "text-zinc-500"}>
                              {primaryItem.actualWeight ? `${Number(scaleWt).toFixed(2)} Kg` : "Awaiting Scale"}
                            </strong>
                          </span>
                        </div>
                      </div>

                      {/* 4-Stage Interactive Visual Pipeline (Silent Status Switcher) */}
                      <div className="space-y-1 font-mono">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span className="uppercase tracking-wider">Order Stage Toggle</span>
                          <span className="text-[10px] text-zinc-500">Tap to switch stage directly</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5 text-center font-mono text-[10px]">
                          <button
                            type="button"
                            onClick={() => updateStatus(order.id, "pending")}
                            className={`p-2 rounded-lg border transition-all cursor-pointer font-bold flex items-center justify-center gap-1 ${
                              order.status === "pending"
                                ? "bg-amber-500/25 text-amber-200 border-amber-500/60 ring-1 ring-amber-400/30 shadow-sm"
                                : "bg-zinc-900/60 text-zinc-400 border-zinc-800 hover:bg-zinc-800 hover:text-zinc-200"
                            }`}
                            title="Switch status to 1. Placed"
                          >
                            <span>📝</span>
                            <span className="truncate">1. Placed</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartHarvest(order, true)}
                            className={`p-2 rounded-lg border transition-all cursor-pointer font-bold flex items-center justify-center gap-1 ${
                              order.status === "processing" || (order.status as any) === "confirmed"
                                ? "bg-cyan-500/25 text-cyan-200 border-cyan-500/60 ring-1 ring-cyan-400/40 shadow-sm"
                                : "bg-zinc-900/60 text-zinc-400 border-zinc-800 hover:bg-zinc-800 hover:text-zinc-200"
                            }`}
                            title="Switch status to 2. Harvest & Steaks & Notify Customer"
                          >
                            <span>🐟</span>
                            <span className="truncate">2. Harvest</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOutForDelivery(order, true)}
                            className={`p-2 rounded-lg border transition-all cursor-pointer font-bold flex items-center justify-center gap-1 ${
                              order.status === "out_for_delivery"
                                ? "bg-blue-500/25 text-blue-200 border-blue-500/60 ring-1 ring-blue-400/40 shadow-sm"
                                : "bg-zinc-900/60 text-zinc-400 border-zinc-800 hover:bg-zinc-800 hover:text-zinc-200"
                            }`}
                            title="Switch status to 3. Loaded on Bike & Notify Customer"
                          >
                            <span>🛵</span>
                            <span className="truncate">3. On Bike</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMarkDelivered(order, true)}
                            className={`p-2 rounded-lg border transition-all cursor-pointer font-bold flex items-center justify-center gap-1 ${
                              order.status === "delivered"
                                ? "bg-emerald-500/25 text-emerald-200 border-emerald-500/60 ring-1 ring-emerald-400/40 shadow-sm"
                                : "bg-zinc-900/60 text-zinc-400 border-zinc-800 hover:bg-zinc-800 hover:text-zinc-200"
                            }`}
                            title="Switch status to 4. Delivered & Send Review WhatsApp"
                          >
                            <span>✓</span>
                            <span className="truncate">4. Delivered</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Card Actions Bottom */}
                    <div className="p-4 bg-zinc-950/80 border-t border-zinc-800/80 space-y-3">
                      {/* 1-Tap Customer WhatsApp Alerts (Independently triggerable anytime from any state) */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                          <span className="uppercase tracking-wider font-semibold flex items-center gap-1.5 text-zinc-300">
                            <span>⚡</span>
                            <span>1-Tap WhatsApp Alerts</span>
                          </span>
                          <span className="text-[10px] text-cyan-400">Tap to send • 📋 to copy text</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                          {/* Harvest Alert Split Button */}
                          <div
                            className={`flex items-stretch rounded-xl border transition-all overflow-hidden ${
                              order.status === "processing" || (order.status as any) === "confirmed"
                                ? "bg-cyan-500/25 text-cyan-200 border-cyan-400/80 ring-1 ring-cyan-400/30 shadow-sm"
                                : "bg-[#141414] hover:bg-zinc-800/80 text-zinc-300 border-zinc-700/80 hover:border-zinc-500"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleStartHarvest(order, true)}
                              className="flex-1 min-w-0 py-2 px-2 flex items-center justify-center gap-1.5 font-mono text-xs font-semibold transition-colors cursor-pointer"
                              title="Set status to Processing & send 'Live Harvest Initiated' WhatsApp message in new tab"
                            >
                              <span className="text-sm">🐟</span>
                              <span className="truncate">Harvest Alert</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => copyAlertText(e, getHarvestAlertText(order), `card-harvest-${order.id}`)}
                              className={`w-9 flex items-center justify-center border-l transition-colors cursor-pointer shrink-0 ${
                                order.status === "processing" || (order.status as any) === "confirmed"
                                  ? "border-cyan-400/40 hover:bg-cyan-500/30 text-cyan-200"
                                  : "border-zinc-700/80 hover:bg-zinc-700 text-zinc-400 hover:text-white"
                              }`}
                              title="Copy Harvest Alert text to clipboard without opening WhatsApp"
                            >
                              {copiedAlertKey === `card-harvest-${order.id}` ? (
                                <span className="text-emerald-400 font-bold text-xs">✓</span>
                              ) : (
                                <span className="text-xs">📋</span>
                              )}
                            </button>
                          </div>

                          {/* Out for Delivery Alert Split Button */}
                          <div
                            className={`flex items-stretch rounded-xl border transition-all overflow-hidden ${
                              order.status === "out_for_delivery"
                                ? "bg-blue-500/25 text-blue-200 border-blue-400/80 ring-1 ring-blue-400/30 shadow-sm"
                                : "bg-[#141414] hover:bg-zinc-800/80 text-zinc-300 border-zinc-700/80 hover:border-zinc-500"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleOutForDelivery(order, true)}
                              className="flex-1 min-w-0 py-2 px-2 flex items-center justify-center gap-1.5 font-mono text-xs font-semibold transition-colors cursor-pointer"
                              title="Set status to Out for Delivery & send 'Rider En Route' WhatsApp message in new tab"
                            >
                              <span className="text-sm">🛵</span>
                              <span className="truncate">Out for Delivery</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => copyAlertText(e, getDeliveryAlertText(order), `card-delivery-${order.id}`)}
                              className={`w-9 flex items-center justify-center border-l transition-colors cursor-pointer shrink-0 ${
                                order.status === "out_for_delivery"
                                  ? "border-blue-400/40 hover:bg-blue-500/30 text-blue-200"
                                  : "border-zinc-700/80 hover:bg-zinc-700 text-zinc-400 hover:text-white"
                              }`}
                              title="Copy Out for Delivery Alert text to clipboard without opening WhatsApp"
                            >
                              {copiedAlertKey === `card-delivery-${order.id}` ? (
                                <span className="text-emerald-400 font-bold text-xs">✓</span>
                              ) : (
                                <span className="text-xs">📋</span>
                              )}
                            </button>
                          </div>

                          {/* Delivered Alert Split Button */}
                          <div
                            className={`flex items-stretch rounded-xl border transition-all overflow-hidden ${
                              order.status === "delivered"
                                ? "bg-emerald-500/25 text-emerald-200 border-emerald-400/80 ring-1 ring-emerald-400/30 shadow-sm"
                                : "bg-emerald-600/80 hover:bg-emerald-500 text-slate-950 border-emerald-500"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleMarkDelivered(order, true)}
                              className={`flex-1 min-w-0 py-2 px-2 flex items-center justify-center gap-1.5 font-mono text-xs font-bold transition-colors cursor-pointer ${
                                order.status === "delivered" ? "text-emerald-200" : "text-slate-950"
                              }`}
                              title="Set status to Delivered & send Google Review WhatsApp message in new tab"
                            >
                              <span className="text-sm">✓</span>
                              <span className="truncate">Delivered Alert</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => copyAlertText(e, getDeliveredAlertText(order), `card-delivered-${order.id}`)}
                              className={`w-9 flex items-center justify-center border-l transition-colors cursor-pointer shrink-0 ${
                                order.status === "delivered"
                                  ? "border-emerald-400/40 hover:bg-emerald-500/30 text-emerald-200"
                                  : "border-emerald-700 hover:bg-emerald-700 text-slate-950"
                              }`}
                              title="Copy Delivered Alert & Google Review text to clipboard without opening WhatsApp"
                            >
                              {copiedAlertKey === `card-delivered-${order.id}` ? (
                                <span className="font-bold text-xs">✓</span>
                              ) : (
                                <span className="text-xs">📋</span>
                              )}
                            </button>
                          </div>

                          {/* Review Request Only Alert Split Button */}
                          <div className="flex items-stretch rounded-xl border transition-all overflow-hidden bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-400/50 shadow-sm">
                            <button
                              type="button"
                              onClick={() => handleSendReviewRequest(order)}
                              className="flex-1 min-w-0 py-2 px-2 flex items-center justify-center gap-1.5 font-mono text-xs font-semibold transition-colors cursor-pointer text-amber-200"
                              title="Send dedicated Google Review WhatsApp message (without changing order status)"
                            >
                              <span className="text-sm text-amber-300">★</span>
                              <span className="truncate">Review Request</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => copyAlertText(e, getReviewRequestAlertText(order), `card-review-${order.id}`)}
                              className="w-9 flex items-center justify-center border-l border-amber-400/35 hover:bg-amber-500/30 text-amber-200 transition-colors cursor-pointer shrink-0"
                              title="Copy Google Review request text to clipboard without opening WhatsApp"
                            >
                              {copiedAlertKey === `card-review-${order.id}` ? (
                                <span className="text-emerald-300 font-bold text-xs">✓</span>
                              ) : (
                                <span className="text-xs">📋</span>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Driver Quick Utilities */}
                      <div className="flex items-center gap-2 flex-wrap text-xs font-mono pt-1.5 border-t border-zinc-800/60">
                        <button
                          type="button"
                          onClick={() => openScaleModal(order)}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 flex items-center gap-1.5 transition-all cursor-pointer"
                          title="Enter exact weight from weighing scale"
                        >
                          <span>⚖️</span>
                          <span>Catch Wt</span>
                        </button>
                        {mapsUrl && (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 text-blue-400 border border-blue-500/30 flex items-center gap-1.5 transition-all"
                            title="Open Google Maps Turn-by-Turn Navigation"
                          >
                            <span>🗺️</span>
                            <span>Maps Route</span>
                          </a>
                        )}

                        {order.customer_phone && (
                          <a
                            href={`tel:${order.customer_phone}`}
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 flex items-center gap-1.5 transition-all"
                            title="Direct call customer"
                          >
                            <span>📞</span>
                            <span>Call</span>
                          </a>
                        )}

                        {cleanPhone && (
                          <button
                            type="button"
                            onClick={() => launchWhatsApp(cleanPhone, "")}
                            className="px-2.5 py-1.5 rounded-lg bg-green-500/15 hover:bg-green-500/25 text-green-400 border border-green-500/30 flex items-center gap-1.5 transition-all cursor-pointer"
                            title="Chat on WhatsApp"
                          >
                            <span>💬</span>
                            <span>Chat</span>
                          </button>
                        )}

                        {!isCardPaid && (
                          <button
                            type="button"
                            onClick={() => handleOpenOrderQr(order)}
                            className="px-2.5 py-1.5 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30 flex items-center gap-1.5 transition-all cursor-pointer"
                            title="Generate Locked UPI QR for customer"
                          >
                            <span>📱</span>
                            <span>Locked QR</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openScheduleModal(order)}
                          className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 transition-all cursor-pointer ${
                            countdown.isScheduled
                              ? "bg-purple-500/25 border-purple-400/70 text-purple-200 font-bold"
                              : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border-zinc-700"
                          }`}
                          title="Schedule delivery date & time window for prior/advance order"
                        >
                          <span>📅</span>
                          <span>{countdown.isScheduled ? "Reschedule" : "Schedule"}</span>
                        </button>

                        <div className="flex items-stretch rounded-lg overflow-hidden border border-cyan-500/40 bg-cyan-500/15">
                          <button
                            type="button"
                            onClick={() => launchWhatsAppText(formatCustomerDispatchBlock(order))}
                            className="px-2.5 py-1.5 hover:bg-cyan-500/25 text-cyan-200 flex items-center gap-1.5 transition-all cursor-pointer font-semibold"
                            title="Send this customer's full delivery details (Address, Pin, Phone, Weight, Paid/COD) to Rider / Delivery WhatsApp"
                          >
                            <span>🛵</span>
                            <span>Send Dispatch WA</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => copyAlertText(e, formatCustomerDispatchBlock(order), `dispatch-${order.id}`)}
                            className="px-2 border-l border-cyan-500/35 hover:bg-cyan-500/25 text-cyan-200 cursor-pointer"
                            title="Copy delivery dispatch details"
                          >
                            {copiedAlertKey === `dispatch-${order.id}` ? "✓" : "📋"}
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setPrintModalOrders([order])}
                          className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 flex items-center gap-1.5 transition-all cursor-pointer"
                          title="Print 4-Up Slip"
                        >
                          <span className="material-symbols-outlined text-xs">print</span>
                          <span>Slip</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Filter tabs */}
      <div className="flex gap-1.5 flex-wrap">
        {(isOwner
          ? [{ value: "all", label: "All" }, ...STATUSES]
          : [
              { value: "all", label: "All (Open + Today)" },
              { value: "confirmed", label: "Confirmed" },
              { value: "pending", label: "Awaiting Verification" },
              { value: "processing", label: "Harvesting" },
              { value: "out_for_delivery", label: "Out for Delivery" },
              { value: "delivered", label: "Delivered Today" },
            ]
        ).map((s) => {
          const count = s.value === "all"
            ? (isOwner ? orders.length : staffOrdersPool.length)
            : (isOwner ? orders : staffOrdersPool).filter((o) => {
                if (s.value === "confirmed") return (o.status as any) === "confirmed" || o.status === "processing";
                return o.status === s.value;
              }).length;
          return (
            <button
              key={s.value}
              onClick={() => setFilter(s.value)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                filter === s.value
                  ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm"
                  : "bg-[#0a0a0a] text-zinc-400 border-[#222222] hover:border-[#333333] hover:text-zinc-200"
              }`}
            >
              {s.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Select All on Page bar */}
      {filtered.length > 0 && (
        <div className="flex items-center justify-between pb-1 px-1 text-xs text-zinc-400">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={paginatedOrders.length > 0 && paginatedOrders.every((o) => selectedOrderIds.has(o.id))}
              onChange={() => toggleSelectAllPage(paginatedOrders)}
              className="w-4 h-4 rounded border-[#333333] bg-[#0a0a0a] text-zinc-200 focus:ring-zinc-600 cursor-pointer"
            />
            <span className="hover:text-zinc-200 transition-colors font-medium">
              Select all on page ({paginatedOrders.length})
            </span>
          </label>
          {selectedOrderIds.size > 0 && (
            <span className="text-zinc-300 font-mono text-[11px]">
              {selectedOrderIds.size} order{selectedOrderIds.size > 1 ? "s" : ""} selected for 4-up printing
            </span>
          )}
        </div>
      )}

      <SkeletonHandoff loading={loading} skeleton={<AdminSkeletonList rows={6} />}>
      {filtered.length === 0 ? (
        <div className="text-center text-zinc-400 py-20 bg-[#0a0a0a] rounded-xl border border-[#222222]">
          <span className="material-symbols-outlined text-4xl mb-3 block text-zinc-600">receipt_long</span>
          No orders found.
        </div>
      ) : (
        <>
          <div className="space-y-2">
            {paginatedOrders.map((order) => {
              const isRowPaid =
                (order as any).payment_status === "PAID" ||
                order.status === "processing" ||
                order.status === "out_for_delivery" ||
                order.status === "delivered" ||
                Number((order as any).paid_amount || 0) >= Number(order.total || 0);
              return (
              <div key={order.id} className="bg-[#0a0a0a] border border-[#222222] rounded-xl overflow-hidden hover:border-[#333333] transition-colors">
              {/* Row */}
              <div
                className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-[#161616]/30 transition-colors"
                onClick={() => setExpanded(expanded === order.id ? null : order.id)}
              >
                <input
                  type="checkbox"
                  checked={selectedOrderIds.has(order.id)}
                  onChange={() => {}}
                  onClick={(e) => toggleSelectOrder(order.id, e)}
                  className="w-4 h-4 rounded border-[#333333] bg-[#0a0a0a] text-zinc-200 focus:ring-zinc-600 cursor-pointer flex-shrink-0"
                  title="Select for batch 4-up printing"
                />
                <span className="text-zinc-400 text-xs font-mono font-medium flex-shrink-0" title={`Order #${order.order_number}`}>{getOrderRefLabel(order)}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    {editingCustomerOrderId === order.id ? (
                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="text"
                          value={editingCustomerName}
                          onChange={(e) => setEditingCustomerName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveEditingContactName(e, order.id);
                            if (e.key === "Escape") cancelEditingContactName();
                          }}
                          className="bg-black border border-cyan-500 rounded px-2 py-0.5 text-xs text-white font-medium focus:outline-none focus:ring-1 focus:ring-cyan-400 w-44"
                          autoFocus
                          placeholder="Customer name"
                        />
                        <button
                          type="button"
                          onClick={(e) => saveEditingContactName(e, order.id)}
                          disabled={isRenamingSaving}
                          className="p-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                          title="Save name"
                        >
                          <span className="material-symbols-outlined text-[14px] leading-none">check</span>
                        </button>
                        <button
                          type="button"
                          onClick={cancelEditingContactName}
                          className="p-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                          title="Cancel"
                        >
                          <span className="material-symbols-outlined text-[14px] leading-none">close</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 group/name flex-wrap">
                        <p className="text-sm font-medium text-white truncate">{order.customer_name}</p>
                        {order.customer_phone && (
                          <a
                            href={`tel:${order.customer_phone}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-xs font-mono font-medium text-cyan-300 bg-cyan-950/70 border border-cyan-700/50 hover:bg-cyan-900/80 px-1.5 py-0.5 rounded flex items-center gap-1 transition-colors"
                            title="Call customer"
                          >
                            <span>📞</span>
                            <span>+91 {String(order.customer_phone).replace(/\D/g, "").slice(-10)}</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={(e) => startEditingContactName(e, order)}
                          className="opacity-40 group-hover/name:opacity-100 hover:text-cyan-400 text-zinc-400 p-0.5 rounded transition-all cursor-pointer"
                          title="Rename contact name (real-time for alerts & receipts)"
                        >
                          <span className="material-symbols-outlined text-[13px] leading-none">edit</span>
                        </button>
                      </div>
                    )}
                    {(() => {
                      const item = order.items?.[0] as any;
                      if (!item?.actualWeight || !item?.orderedWeight) return null;
                      const variance = item.orderedWeight - item.actualWeight;
                      if (Math.abs(variance) < 0.02) return null;
                      if (variance > 0) {
                        const refund = Math.round(variance * (item.price || 580));
                        return (
                          <span
                            title={`Ordered ${item.orderedWeight} Kg, Scale Wt ${item.actualWeight} Kg. Refund of ₹${refund} due to customer.`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#161616] text-zinc-300 border border-[#333333] text-[10px] font-mono flex-shrink-0"
                          >
                            <span>Scale: {item.actualWeight.toFixed(2)} Kg (-₹{refund} Refund)</span>
                          </span>
                        );
                      } else {
                        const due = Math.round(Math.abs(variance) * (item.price || 580));
                        return (
                          <span
                            title={`Ordered ${item.orderedWeight} Kg, Scale Wt ${item.actualWeight} Kg. Extra ₹${due} due from customer.`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[10px] font-mono flex-shrink-0"
                          >
                            <span>Scale: {item.actualWeight.toFixed(2)} Kg (+₹{due} Due)</span>
                          </span>
                        );
                      }
                    })()}
                    {(() => {
                      const sched = getScheduledInfo(order);
                      if (!sched.isScheduled) return null;
                      return (
                        <span
                          title={`Scheduled Delivery: ${sched.text}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#161616] text-zinc-300 border border-[#333333] text-[10px] font-mono flex-shrink-0"
                        >
                          <span className="material-symbols-outlined text-[11px]">calendar_today</span>
                          <span className="truncate max-w-[130px] sm:max-w-none">{sched.text}</span>
                        </span>
                      );
                    })()}
                    {(() => {
                      const mapsUrl = getOrderMapsUrl(order);
                      if (!mapsUrl) return null;
                      return (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Google Maps Navigation"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#161616] text-zinc-300 hover:text-white border border-[#333333] text-[11px] font-medium transition-colors flex-shrink-0"
                        >
                          <span className="material-symbols-outlined text-xs">near_me</span>
                          <span>Map</span>
                        </a>
                      );
                    })()}
                  </div>
                  <p className="text-xs text-zinc-500 font-mono">+91 {order.customer_phone}</p>
                </div>
                <span className={`hidden sm:inline-flex text-[11px] px-2.5 py-0.5 rounded-full border font-mono uppercase font-medium ${statusStyle(order.status)}`}>
                  {statusLabel(order.status)}
                </span>
                <span className="text-sm font-semibold text-white font-mono tabular-nums">₹{order.total?.toLocaleString("en-IN")}</span>

                {/* 1-Tap Instant Locked QR Button right on every row (unpaid only) */}
                {!isRowPaid && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenOrderQr(order);
                    }}
                    className="px-2.5 py-1 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-xs font-medium transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
                    title="Instant Locked QR for doorstep COD collection"
                  >
                    <span className="material-symbols-outlined text-xs">qr_code_2</span>
                    <span>QR</span>
                  </button>
                )}

                {/* 1-Tap Weigh Button right on every row */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openScaleModal(order);
                  }}
                  className="px-2.5 py-1 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-xs font-medium transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
                  title="Weigh / Catch-Weight: Enter harvest scale weight"
                >
                  <span className="material-symbols-outlined text-xs">scale</span>
                  <span>Weigh</span>
                </button>

                {/* 1-Tap Canon Print Button right on every row */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPrintModalOrders([order]);
                  }}
                  className="px-2 py-1 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-xs font-medium transition-colors flex items-center gap-1 shrink-0 cursor-pointer hidden sm:flex"
                  title="Print 4-Up delivery slip on Canon MF244dw"
                >
                  <span className="material-symbols-outlined text-xs">print</span>
                  <span className="hidden md:inline">Print</span>
                </button>

                <span className="text-xs text-zinc-500 font-mono hidden md:block w-20 text-right">
                  {new Date(order.created_at).toLocaleDateString("en-IN")}
                </span>
                <span className="material-symbols-outlined text-zinc-500 text-base">
                  {expanded === order.id ? "expand_less" : "expand_more"}
                </span>
              </div>

              {/* Expanded */}
              {expanded === order.id && (
                <div className="border-t border-[#222222] px-4 py-4 bg-black/50 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-xs text-slate-600 uppercase tracking-widest mb-1">Delivery Address</p>
                      <p className="text-slate-300">{order.customer_address}</p>
                      <p className="text-slate-500 text-xs">{order.customer_locality} — {order.customer_pincode}</p>
                      {(() => {
                        const sched = getScheduledInfo(order);
                        if (!sched.isScheduled) return null;
                        return (
                          <div className="mt-2.5 p-2.5 rounded-lg bg-cyan-950/60 border border-cyan-500/40 text-xs text-cyan-200">
                            <span className="font-bold text-white block mb-0.5">📅 Scheduled Pre-Order Delivery</span>
                            <span>Date: <strong className="text-white">{sched.date}</strong></span>
                            {sched.slot && <span> | Slot: <strong className="text-emerald-400">{sched.slot}</strong></span>}
                          </div>
                        );
                      })()}
                      {(() => {
                        const mapsUrl = getOrderMapsUrl(order);
                        if (!mapsUrl) return null;
                        return (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 mt-2 px-3 py-1.5 bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 rounded-lg text-xs font-bold hover:bg-emerald-500/25 transition-colors"
                          >
                            <span className="material-symbols-outlined text-sm">near_me</span>
                            🗺️ 1-Tap Google Maps (Navigate)
                          </a>
                        );
                      })()}
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <p className="text-xs text-slate-600 uppercase tracking-widest">Items Ordered</p>
                        <button
                          type="button"
                          onClick={() => openScaleModal(order)}
                          className="text-[11px] text-cyan-400 hover:text-cyan-300 font-medium inline-flex items-center gap-1 hover:underline cursor-pointer"
                        >
                          <span>⚖️ Adjust Scale Weight</span>
                        </button>
                      </div>
                      {(order.items ?? []).map((item: any, i) => {
                        const hasVariance = item.actualWeight && item.orderedWeight && Math.abs(item.actualWeight - item.orderedWeight) >= 0.02;
                        return (
                          <div key={i} className="text-slate-300 text-xs sm:text-sm py-0.5">
                            <div className="flex items-center justify-between">
                              <span>
                                {item.name} × {item.quantity} {item.unit || "Kg"} — ₹{(item.price * item.quantity).toLocaleString("en-IN")}
                              </span>
                            </div>
                            {hasVariance && (
                              <p className="text-[11px] text-amber-400 font-mono mt-0.5">
                                Ordered: {item.orderedWeight} Kg → Harvest Scale: {item.actualWeight} Kg
                              </p>
                            )}
                          </div>
                        );
                      })}
                      <p className="text-slate-500 text-xs mt-1">
                        Delivery: {order.delivery_fee === 0 ? "Free" : `₹${order.delivery_fee}`} · Zone: {order.delivery_zone ?? "—"}
                      </p>
                    </div>
                  </div>

                  {/* Status updater */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs text-slate-400 uppercase tracking-widest font-mono flex items-center gap-1.5">
                        <span>⚡</span>
                        <span>Update Status (Auto-Prepares WhatsApp Notification)</span>
                      </p>
                      <span className="text-[10px] text-cyan-400 font-mono">1-Tap Customer WhatsApp Alert</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {STATUSES.map((s) => (
                        <button
                          key={s.value}
                          disabled={updating === order.id}
                          onClick={() => {
                            if (s.value === "delivered") {
                              handleMarkDelivered(order, true);
                            } else if (s.value === "out_for_delivery") {
                              handleOutForDelivery(order, true);
                            } else if (s.value === "processing" || (s.value as any) === "confirmed") {
                              handleStartHarvest(order, true);
                            } else {
                              updateStatus(order.id, s.value);
                            }
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all disabled:opacity-40 cursor-pointer flex items-center gap-1.5 ${
                            order.status === s.value || (s.value === "processing" && (order.status as any) === "confirmed")
                              ? s.color + " opacity-100 shadow-md font-extrabold"
                              : "bg-[#141414] text-zinc-400 border-zinc-800 hover:border-zinc-600 hover:text-zinc-200"
                          }`}
                          title={`Switch to ${s.label} & notify customer via WhatsApp`}
                        >
                          {s.icon && <span>{s.icon}</span>}
                          <span>{s.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Actions (1-Tap WhatsApp Alerts + Copy Alert Text + Weigh/Scale + Print 4-Up + Navigate + Delete) */}
                  <div className="space-y-3 pt-3 border-t border-[#222222]">
                    <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
                      {/* Harvest Alert Split Button */}
                      <div
                        className={`inline-flex items-stretch rounded-xl border transition-all overflow-hidden ${
                          order.status === "processing" || (order.status as any) === "confirmed"
                            ? "bg-cyan-500/25 text-cyan-200 border-cyan-400/80 shadow-sm"
                            : "bg-[#141414] hover:bg-zinc-800 text-zinc-300 border-zinc-700/90"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleStartHarvest(order, true)}
                          className="py-2 px-3 font-mono text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                          title="Set status to Processing & send 'Live Harvest Initiated' WhatsApp message in new tab"
                        >
                          <span>🐟</span>
                          <span>Harvest Alert</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => copyAlertText(e, getHarvestAlertText(order), `table-harvest-${order.id}`)}
                          className="px-2.5 flex items-center justify-center border-l border-zinc-700/80 bg-zinc-900/60 hover:bg-zinc-800 transition-colors cursor-pointer text-xs font-mono"
                          title="Copy Harvest Alert text to clipboard without opening WhatsApp"
                        >
                          {copiedAlertKey === `table-harvest-${order.id}` ? (
                            <span className="text-emerald-400 font-bold text-xs">✓</span>
                          ) : (
                            <span className="text-xs">📋</span>
                          )}
                        </button>
                      </div>

                      {/* Out for Delivery Alert Split Button */}
                      <div
                        className={`inline-flex items-stretch rounded-xl border transition-all overflow-hidden ${
                          order.status === "out_for_delivery"
                            ? "bg-blue-500/25 text-blue-200 border-blue-400/80 shadow-sm"
                            : "bg-[#141414] hover:bg-zinc-800 text-zinc-300 border-zinc-700/90"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleOutForDelivery(order, true)}
                          className="py-2 px-3 font-mono text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                          title="Set status to Out for Delivery & send 'Rider En Route' WhatsApp message in new tab"
                        >
                          <span>🛵</span>
                          <span>Out for Delivery</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => copyAlertText(e, getDeliveryAlertText(order), `table-delivery-${order.id}`)}
                          className="px-2.5 flex items-center justify-center border-l border-zinc-700/80 bg-zinc-900/60 hover:bg-zinc-800 transition-colors cursor-pointer text-xs font-mono"
                          title="Copy Out for Delivery Alert text to clipboard without opening WhatsApp"
                        >
                          {copiedAlertKey === `table-delivery-${order.id}` ? (
                            <span className="text-emerald-400 font-bold text-xs">✓</span>
                          ) : (
                            <span className="text-xs">📋</span>
                          )}
                        </button>
                      </div>

                      {/* Delivered Alert Split Button */}
                      <div
                        className={`inline-flex items-stretch rounded-xl border transition-all overflow-hidden ${
                          order.status === "delivered"
                            ? "bg-emerald-500/25 text-emerald-200 border-emerald-400/80 shadow-sm"
                            : "bg-emerald-600/80 hover:bg-emerald-500 text-slate-950 border-emerald-500"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleMarkDelivered(order, true)}
                          className={`py-2 px-3 font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                            order.status === "delivered" ? "text-emerald-200" : "text-slate-950"
                          }`}
                          title="Set status to Delivered & send Google Review WhatsApp message in new tab"
                        >
                          <span>✓</span>
                          <span>Delivered Alert</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => copyAlertText(e, getDeliveredAlertText(order), `table-delivered-${order.id}`)}
                          className={`px-2.5 flex items-center justify-center border-l transition-colors cursor-pointer text-xs font-mono ${
                            order.status === "delivered"
                              ? "border-emerald-400/40 hover:bg-emerald-500/30 text-emerald-200"
                              : "border-emerald-700 hover:bg-emerald-700 text-slate-950"
                          }`}
                          title="Copy Delivered Alert & Google Review text to clipboard without opening WhatsApp"
                        >
                          {copiedAlertKey === `table-delivered-${order.id}` ? (
                            <span className="font-bold text-xs">✓</span>
                          ) : (
                            <span className="text-xs">📋</span>
                          )}
                        </button>
                      </div>

                      {/* Review Request Only Alert Split Button */}
                      <div className="inline-flex items-stretch rounded-xl border transition-all overflow-hidden bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-400/50 shadow-sm">
                        <button
                          type="button"
                          onClick={() => handleSendReviewRequest(order)}
                          className="py-2 px-3 font-mono text-xs font-semibold flex items-center gap-1.5 cursor-pointer text-amber-200"
                          title="Send dedicated Google Review WhatsApp message (without changing order status)"
                        >
                          <span className="text-amber-300">★</span>
                          <span>Review Request</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => copyAlertText(e, getReviewRequestAlertText(order), `table-review-${order.id}`)}
                          className="px-2.5 flex items-center justify-center border-l border-amber-400/35 hover:bg-amber-500/30 text-amber-200 transition-colors cursor-pointer text-xs font-mono"
                          title="Copy Google Review request text to clipboard without opening WhatsApp"
                        >
                          {copiedAlertKey === `table-review-${order.id}` ? (
                            <span className="text-emerald-300 font-bold text-xs">✓</span>
                          ) : (
                            <span className="text-xs">📋</span>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
                      <div className="flex items-center gap-2 flex-wrap">
                      {!isRowPaid && (
                        <button
                          type="button"
                          onClick={() => handleOpenOrderQr(order)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-lg text-xs font-bold hover:bg-emerald-500/30 transition-colors shadow-sm cursor-pointer"
                          title="Generate instant amount-locked UPI QR (Cashfree or Direct Bank UPI) for doorstep collection"
                        >
                          <span className="material-symbols-outlined text-base">qr_code_scanner</span>
                          <span>⚡ Instant Locked QR</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openScaleModal(order)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-lg text-xs font-bold hover:bg-amber-500/30 transition-colors shadow-sm cursor-pointer"
                        title="Enter actual harvested scale weight & reconcile customer refund or balance due"
                      >
                        <span>⚖️</span>
                        <span>Weigh / Catch-Weight</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPrintModalOrders([order])}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 rounded-lg text-xs font-bold hover:bg-cyan-500/30 transition-colors shadow-sm cursor-pointer"
                        title="Print 4 slips on 1 A4 sheet using Canon MF244dw laser printer"
                      >
                        <span>🖨️</span>
                        <span>Print 4-Up Slip (Canon)</span>
                      </button>

                      {(() => {
                        const mapsUrl = getOrderMapsUrl(order);
                        if (!mapsUrl) return null;
                        return (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 px-3.5 py-2 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-lg text-xs font-bold hover:bg-emerald-500/30 transition-colors shadow-sm"
                          >
                            <span className="material-symbols-outlined text-base">near_me</span>
                            🗺️ 1-Tap Google Maps (Navigate)
                          </a>
                        );
                      })()}

                      {(() => {
                        const cleanPhone = String(order.customer_phone || "").replace(/\D/g, "").slice(-10);
                        const name = getCleanCustomerGreetingName(order.customer_name);
                        const text = `Hi ${name}! Your Urban Trout order #${order.order_number} update:`;
                        return (
                          <button
                            type="button"
                            onClick={() => launchWhatsApp(cleanPhone, text)}
                            className="inline-flex items-center gap-2 px-4 py-2 bg-green-500/15 text-green-400 border border-green-500/30 rounded-lg text-xs font-medium hover:bg-green-500/25 transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-base">chat</span>
                            WhatsApp Customer
                          </button>
                        );
                      })()}
                    </div>

                    {isOwner && (
                      <HoldToConfirmButton
                        onConfirm={() => handleDeleteOrder(order.id, order.order_number, true)}
                        holdingLabel={`Hold to delete #${order.order_number}...`}
                        confirmedLabel="Deleted"
                        holdMs={850}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/25 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-base">delete</span>
                        <span>Hold to Delete</span>
                      </HoldToConfirmButton>
                    )}
                  </div>
                </div>
              </div>
              )}
            </div>
              );
            })}
          </div>
        <PaginationBar
          currentPage={currentPage}
          totalItems={filtered.length}
          pageSize={50}
          onPageChange={setCurrentPage}
          itemLabel="orders"
          themeColor="cyan"
          className="mt-4 rounded-xl border border-[#222222]/80"
        />
      </>
    )}
    </SkeletonHandoff>
  </div>
)}
    </StackRecedeSurface>

      {/* ─── CATCH-WEIGHT RECONCILIATION MODAL ─── */}
      {scaleModalOrder && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !scaleSaving) setScaleModalOrder(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto overscroll-contain"
        >
          <div className="relative w-full max-w-lg bg-[#0a0a0a] border border-[#333333]/80 rounded-2xl shadow-2xl p-5 sm:p-6 text-white my-auto max-h-[90dvh] overflow-y-auto overscroll-contain">
            {/* Header */}
            <div className="flex items-start justify-between pb-4 border-b border-[#222222]">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xl">⚖️</span>
                  <h3 className="text-lg font-bold text-white">Catch-Weight Scale Adjustment</h3>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Order <span className="font-mono font-bold text-cyan-400">#{scaleModalOrder.order_number}</span> · {scaleModalOrder.customer_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScaleModalOrder(null)}
                disabled={scaleSaving}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            {/* Content */}
            <div className="py-4 space-y-4 text-sm">
              {(() => {
                const primaryItem = (scaleModalOrder.items?.[0] as any) || { name: "Fresh Rainbow Trout", price: 580, quantity: 1 };
                const originalOrdWeight = primaryItem.orderedWeight || primaryItem.orderedWeightKg || parseFloat(primaryItem.quantity) || 1.0;
                const rate = typeof primaryItem.price === "number" ? primaryItem.price : (parseFloat(primaryItem.price) || 580);
                const actWeight = parseFloat(scaleActualWeight) || 0;
                const deliveryFee = scaleModalOrder.delivery_fee || 0;
                const newSubtotal = Math.round(actWeight * rate);
                const newGrandTotal = newSubtotal + deliveryFee;
                const advPaid = parseFloat(scaleAdvancePaid) || 0;

                let refundAmount = 0;
                let balanceAmount = 0;

                if (scalePaymentMode === "prepaid") {
                  if (advPaid > newGrandTotal) {
                    refundAmount = advPaid - newGrandTotal;
                  } else if (newGrandTotal > advPaid) {
                    balanceAmount = newGrandTotal - advPaid;
                  }
                } else {
                  balanceAmount = newGrandTotal;
                }

                return (
                  <>
                    {/* Item and Ordered Weight Reference */}
                    <div className="p-3 rounded-xl bg-black/70 border border-[#222222] text-xs flex items-center justify-between">
                      <div>
                        <span className="text-slate-400 block">Product Ordered</span>
                        <strong className="text-white text-sm">{primaryItem.name}</strong>
                        <span className="text-slate-400 block mt-0.5">Rate: <strong className="text-cyan-400">₹{rate}/Kg</strong></span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block">Ordered Weight</span>
                        <strong className="text-cyan-300 font-mono text-base">{originalOrdWeight.toFixed(2)} Kg</strong>
                        <span className="text-slate-500 block text-[11px]">
                          Est. Total: ₹{(originalOrdWeight * rate + deliveryFee).toLocaleString("en-IN")}
                        </span>
                      </div>
                    </div>

                    {/* Actual Scale Weight Input */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                          <span>⚖️ Actual Scale Weight (Kg)</span>
                          <span className="text-[10px] text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/30">
                            Required from Weighing Scale
                          </span>
                        </label>
                        <span className="text-xs text-slate-400 font-mono font-bold">
                          {actWeight > 0 ? `${(actWeight * 1000).toFixed(0)} grams` : ""}
                        </span>
                      </div>

                      <div className="relative flex items-center">
                        <input
                          type="number"
                          step="0.01"
                          min="0.1"
                          max="50"
                          value={scaleActualWeight}
                          onChange={(e) => setScaleActualWeight(e.target.value)}
                          placeholder="e.g. 1.80"
                          className="w-full px-4 py-2.5 bg-black border border-[#333333] rounded-xl text-white font-mono text-lg font-bold focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                        />
                        <span className="absolute right-3.5 text-sm font-bold text-slate-400 pointer-events-none">Kg</span>
                      </div>

                      {/* Quick presets */}
                      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                        <span className="text-[11px] text-slate-500 mr-1">Presets:</span>
                        {["1.50", "1.75", "1.80", "1.85", "1.90", "2.00", "2.10", "2.20"].map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setScaleActualWeight(w)}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-all cursor-pointer ${
                              scaleActualWeight === w
                                ? "bg-cyan-500 text-slate-950 font-bold border-cyan-400"
                                : "bg-slate-800 text-slate-300 border-[#333333] hover:border-slate-500"
                            }`}
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Payment Mode Selection */}
                    <div>
                      <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                        Customer Payment Status
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setScalePaymentMode("prepaid");
                            if (advPaid === 0) {
                              setScaleAdvancePaid(String(Math.round(originalOrdWeight * rate + deliveryFee)));
                            }
                          }}
                          className={`p-2.5 rounded-xl border text-left text-xs transition-all cursor-pointer ${
                            scalePaymentMode === "prepaid"
                              ? "bg-emerald-500/15 border-emerald-500/60 text-emerald-200"
                              : "bg-black/60 border-[#222222] text-slate-400 hover:border-[#333333]"
                          }`}
                        >
                          <div className="font-bold flex items-center gap-1">
                            <span>💳</span>
                            <span>Prepaid in Advance</span>
                          </div>
                          <p className="text-[10px] text-slate-400 mt-0.5">Customer paid before harvest (Online / UPI)</p>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setScalePaymentMode("cod");
                            setScaleAdvancePaid("0");
                          }}
                          className={`p-2.5 rounded-xl border text-left text-xs transition-all cursor-pointer ${
                            scalePaymentMode === "cod"
                              ? "bg-amber-500/15 border-amber-500/60 text-amber-200"
                              : "bg-black/60 border-[#222222] text-slate-400 hover:border-[#333333]"
                          }`}
                        >
                          <div className="font-bold flex items-center gap-1">
                            <span>💵</span>
                            <span>Pay on Delivery (COD)</span>
                          </div>
                          <p className="text-[10px] text-slate-400 mt-0.5">Collect via Locked HDFC Bank QR on delivery</p>
                        </button>
                      </div>
                    </div>

                    {/* If Prepaid: Advance Amount Input */}
                    {scalePaymentMode === "prepaid" && (
                      <div className="p-3 rounded-xl bg-black/60 border border-[#222222] space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-semibold text-slate-300">
                            Advance Amount Received (₹)
                          </label>
                          <button
                            type="button"
                            onClick={() => setScaleAdvancePaid(String(Math.round(originalOrdWeight * rate + deliveryFee)))}
                            className="text-[10px] text-cyan-400 hover:underline cursor-pointer"
                          >
                            Reset to Original Total (₹{Math.round(originalOrdWeight * rate + deliveryFee)})
                          </button>
                        </div>
                        <div className="relative flex items-center">
                          <span className="absolute left-3 text-sm font-bold text-slate-400 pointer-events-none">₹</span>
                          <input
                            type="number"
                            step="1"
                            value={scaleAdvancePaid}
                            onChange={(e) => setScaleAdvancePaid(e.target.value)}
                            className="w-full pl-8 pr-4 py-2 bg-[#0a0a0a] border border-[#333333] rounded-lg text-white font-mono text-sm font-bold focus:border-cyan-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    {/* Real-time Calculation Summary Banner */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs px-2 py-1 text-slate-400">
                        <span>Actual Scale Value: {actWeight.toFixed(2)} Kg × ₹{rate}/Kg</span>
                        <span className="font-mono text-white font-semibold">₹{newSubtotal.toLocaleString("en-IN")}</span>
                      </div>
                      {deliveryFee > 0 && (
                        <div className="flex items-center justify-between text-xs px-2 py-0.5 text-slate-400">
                          <span>Delivery Fee:</span>
                          <span className="font-mono text-white font-semibold">₹{deliveryFee}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-xs px-2 py-1 border-t border-[#222222] text-slate-300 font-bold">
                        <span>Revised Net Bill Payable:</span>
                        <span className="font-mono text-cyan-300 text-sm">₹{newGrandTotal.toLocaleString("en-IN")}</span>
                      </div>

                      {/* OUTCOME 1: REFUND DUE */}
                      {scalePaymentMode === "prepaid" && refundAmount > 0 && (
                        <div className="p-3.5 rounded-xl bg-emerald-950/80 border-2 border-emerald-500 text-emerald-200">
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-bold text-xs uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                              <span>💵</span>
                              <span>Refund / Cash Back Due to Customer</span>
                            </span>
                            <span className="text-xl font-black font-mono text-emerald-300">
                              ₹{refundAmount.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <p className="text-[11px] text-emerald-200/90 leading-tight">
                            Customer paid for {originalOrdWeight.toFixed(2)} Kg (₹{advPaid}), but actual scale weight is {actWeight.toFixed(2)} Kg (₹{newGrandTotal}).
                          </p>
                          <div className="mt-2 pt-2 border-t border-emerald-500/30 text-[11px] font-semibold text-emerald-100 flex items-center gap-1.5">
                            <span>🛵</span>
                            <span>Printed on slip: <strong>"Rider instruction: Please return ₹{refundAmount} cash/UPI to customer"</strong></span>
                          </div>
                        </div>
                      )}

                      {/* OUTCOME 2: BALANCE DUE (PREPAID DEFICIT) */}
                      {scalePaymentMode === "prepaid" && balanceAmount > 0 && (
                        <div className="p-3.5 rounded-xl bg-amber-950/80 border-2 border-amber-500 text-amber-200">
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-bold text-xs uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                              <span>⚠️</span>
                              <span>Extra Balance Due from Customer</span>
                            </span>
                            <span className="text-xl font-black font-mono text-amber-300">
                              ₹{balanceAmount.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <p className="text-[11px] text-amber-200/90 leading-tight">
                            Customer paid ₹{advPaid}, but scale weight is {actWeight.toFixed(2)} Kg (Total ₹{newGrandTotal}).
                          </p>
                          <div className="mt-2 pt-2 border-t border-amber-500/30 text-[11px] font-semibold text-amber-100 flex items-center gap-1.5">
                            <span>📱</span>
                            <span>Printed on slip: <strong>Locked HDFC Bank QR for ₹{balanceAmount}</strong></span>
                          </div>
                        </div>
                      )}

                      {/* OUTCOME 3: PREPAID FULL MATCH */}
                      {scalePaymentMode === "prepaid" && refundAmount === 0 && balanceAmount === 0 && (
                        <div className="p-3 rounded-xl bg-blue-950/60 border border-blue-500/50 text-blue-200 text-xs flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span>✓</span>
                            <span>Exact match. Verified Paid in full (₹{newGrandTotal}).</span>
                          </div>
                          <span className="text-[11px] font-bold text-blue-300">No cash collection</span>
                        </div>
                      )}

                      {/* OUTCOME 4: COD / UNPAID */}
                      {scalePaymentMode === "cod" && (
                        <div className="p-3.5 rounded-xl bg-amber-950/80 border-2 border-amber-500 text-amber-200">
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-bold text-xs uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                              <span>⚠️</span>
                              <span>Full Amount Due on Delivery</span>
                            </span>
                            <span className="text-xl font-black font-mono text-amber-300">
                              ₹{balanceAmount.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <p className="text-[11px] text-amber-200/90 leading-tight">
                            Order is unpaid. 4-Up delivery bill will feature a <strong>Locked HDFC Bank Dynamic UPI QR</strong> pre-filled with ₹{balanceAmount}.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              const ord = scaleModalOrder;
                              setScaleModalOrder(null);
                              handleOpenOrderQr(ord, balanceAmount);
                            }}
                            className="w-full mt-2.5 py-1.5 px-3 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 text-emerald-300 border border-emerald-500/40 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm hover:scale-[1.01]"
                          >
                            <span className="material-symbols-outlined text-sm">qr_code_scanner</span>
                            <span>⚡ Collect ₹{balanceAmount} via Instant Locked QR</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Modal Actions */}
            <div className="pt-4 border-t border-[#222222] flex items-center justify-end gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setScaleModalOrder(null)}
                disabled={scaleSaving}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => saveScaleAdjustment(false)}
                disabled={scaleSaving}
                className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {scaleSaving ? "Saving..." : "Save Scale Weight"}
              </button>
              <button
                type="button"
                onClick={() => saveScaleAdjustment(true)}
                disabled={scaleSaving}
                className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-all shadow-md shadow-cyan-500/20 active:scale-95 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
              >
                <span>🖨️</span>
                <span>{scaleSaving ? "Saving..." : "Save & Print 2-Up Slip"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── 2-UP BATCH INVOICE MODAL (CANON MF244DW) ─── */}
      {printModalOrders && printModalOrders.length > 0 && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setPrintModalOrders(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="relative w-full max-w-5xl my-auto max-h-[92dvh] overflow-y-auto overscroll-contain">
            <FourUpInvoiceSheet
              invoices={printModalSlips}
              repeatSingle={printModalOrders.length === 1}
              onClose={() => setPrintModalOrders(null)}
              showControls={true}
              onSaveSlipToOrder={async (editedSlip) => {
                if (!editedSlip.id) return;
                const origOrder = orders.find((o) => o.id === editedSlip.id);
                const origAddrMeta = parseOrderAddressMetadata(origOrder?.customer_address);
                const normGps = normalizeMapsUrlForQr(editedSlip.locationUrl);
                const rebuiltParts = [
                  editedSlip.customerAddress?.trim() || origAddrMeta.cleanAddress || editedSlip.customerLocality || "Srinagar",
                ];
                if (origAddrMeta.rawRefBlock) {
                  rebuiltParts.push(origAddrMeta.rawRefBlock);
                } else if (editedSlip.invoiceNumber) {
                  const refToken = editedSlip.invoiceNumber.startsWith("UT-")
                    ? editedSlip.invoiceNumber
                    : `UT-${editedSlip.invoiceNumber}`;
                  rebuiltParts.push(`(Ref: #${refToken})`);
                }
                if (origAddrMeta.emailText) {
                  rebuiltParts.push(`(Email: ${origAddrMeta.emailText})`);
                }
                if (editedSlip.notes?.trim()) {
                  rebuiltParts.push(`| Notes: ${editedSlip.notes.trim()}`);
                }
                if (editedSlip.deliverySlot?.trim()) {
                  rebuiltParts.push(`| Slot: ${editedSlip.deliverySlot.trim()}`);
                }
                if (normGps) {
                  rebuiltParts.push(`| 📍 Exact GPS: ${normGps}`);
                }
                const nextCustomerAddress = rebuiltParts.filter(Boolean).join(" ").trim();
                const deliveryFeeNum = Number(editedSlip.deliveryFee ?? origOrder?.delivery_fee ?? 0) || 0;
                const grandTotalNum = Number(editedSlip.grandTotal ?? origOrder?.total ?? 0) || 0;
                const nextSubtotal = Math.max(0, grandTotalNum - deliveryFeeNum);

                const updatedItems = Array.isArray(origOrder?.items) && origOrder.items.length > 0
                  ? origOrder.items.map((it: any, i: number) =>
                      i === 0 && editedSlip.items[0]
                        ? {
                            ...it,
                            quantity: editedSlip.items[0].weightKg ?? it.quantity,
                            actualWeight: editedSlip.items[0].weightKg ?? it.actualWeight,
                            weightKg: editedSlip.items[0].weightKg ?? it.weightKg,
                            total: editedSlip.items[0].total ?? it.total,
                            paidAmount: editedSlip.paidAmount ?? it.paidAmount,
                          }
                        : it
                    )
                  : origOrder?.items;

                const res = await adminFetch("/api/order-status", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    orderId: editedSlip.id,
                    notifyCustomer: false,
                    customer_name: editedSlip.customerName,
                    customer_phone: editedSlip.customerPhone,
                    customer_locality: editedSlip.customerLocality || origOrder?.customer_locality || "",
                    customer_address: nextCustomerAddress,
                    delivery_fee: deliveryFeeNum,
                    subtotal: nextSubtotal,
                    total: grandTotalNum,
                    items: updatedItems,
                  }),
                });
                const payload = await res.json();
                if (!res.ok || !payload?.order) {
                  throw new Error(payload?.error || "Failed to update order");
                }
                setOrders((prev) =>
                  prev.map((o) => (o.id === editedSlip.id ? { ...o, ...payload.order } : o))
                );
                setPrintModalOrders((prev) =>
                  prev ? prev.map((o) => (o.id === editedSlip.id ? { ...o, ...payload.order } : o)) : prev
                );
              }}
            />
          </div>
        </div>
      )}

      {/* ─── INSTANT LOCKED UPI QR MODAL ─── */}
      {qrModalOrder && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !qrLoading) handleCloseQrModal();
          }}
          className="ut-backdrop-fade fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto overscroll-contain"
        >
          <SharedModalSurface
            originKey="orders-qr-modal"
            className="relative w-full max-w-md bg-[#0a0a0a] border border-[#333333]/80 rounded-2xl shadow-2xl p-5 sm:p-6 text-white my-auto max-h-[90dvh] overflow-y-auto overscroll-contain"
          >
            {/* Header */}
            <div className="flex items-start justify-between pb-3 border-b border-[#222222]">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xl">⚡</span>
                  <h3 className="text-lg font-bold text-white">Instant Locked UPI QR</h3>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Order <span className="font-mono font-bold text-cyan-400">#{qrModalOrder.order_number}</span> · {qrModalOrder.customer_name}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseQrModal}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                title="Close"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            {/* Mode Tabs */}
            <div className="grid grid-cols-3 gap-1.5 mt-4 p-1 bg-black/70 border border-[#222222] rounded-xl">
              <button
                type="button"
                onClick={() => setQrMode("hdfc")}
                className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                  qrMode === "hdfc"
                    ? "bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-md font-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <span>🏛️ HDFC</span>
                <span className="text-[9px] font-mono opacity-80">Default Soundbox</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setQrMode("cashfree");
                  if (!posQrData && !qrLoading) {
                    generateCashfreeQr(parsedQrAmount, qrModalOrder);
                  }
                }}
                className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                  qrMode === "cashfree"
                    ? "bg-cyan-500 text-slate-950 shadow-md font-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <span>⚡ Cashfree</span>
                <span className="text-[9px] font-mono opacity-80">Auto-Detect</span>
              </button>
              <button
                type="button"
                onClick={() => setQrMode("direct_upi")}
                className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                  qrMode === "direct_upi"
                    ? "bg-blue-600 text-white shadow-md font-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <span>🏦 J&amp;K Bank</span>
                <span className="text-[9px] font-mono opacity-80">0% Fee UPI</span>
              </button>
            </div>

            {/* Amount Banner */}
            <div className="mt-3.5 p-3 rounded-xl bg-black/90 border border-[#222222] flex items-center justify-between">
              <div>
                <span className="text-[11px] text-slate-400 block font-medium uppercase tracking-wider">Locked Pay Amount</span>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-xl font-black text-emerald-400 font-mono">
                    <RollingNumber value={parsedQrAmount} prefix="₹" />
                  </span>
                  <span className="text-[10px] bg-emerald-950/80 text-emerald-300 border border-emerald-800/60 px-1.5 py-0.5 rounded-full font-bold">
                    🔒 Locked
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={qrAmount}
                  onChange={(e) => setQrAmount(e.target.value)}
                  className="w-20 px-2 py-1 bg-slate-800 border border-[#333333] rounded-lg text-xs font-mono font-bold text-white text-right focus:outline-none focus:border-cyan-500"
                  placeholder="Amount"
                  title="Override collection amount if customer gives partial cash"
                />
                <button
                  type="button"
                  onClick={() => {
                    const newAmt = parseFloat(qrAmount);
                    if (newAmt > 0 && qrModalOrder) {
                      if (qrMode === "cashfree") {
                        generateCashfreeQr(newAmt, qrModalOrder);
                      }
                    }
                  }}
                  className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold cursor-pointer"
                  title="Update QR amount"
                >
                  Update
                </button>
              </div>
            </div>

            {/* QR Code Presentation Box */}
            <div className="mt-4 flex flex-col items-center justify-center p-4 bg-black rounded-2xl border border-[#222222]">
              {posQrPaid ? (
                <div className="py-8 flex flex-col items-center justify-center text-center animate-fadeIn space-y-3">
                  <div className="w-16 h-16 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center text-3xl text-emerald-400 shadow-lg shadow-emerald-500/20">
                    ✓
                  </div>
                  <div>
                    <h4 className="text-lg font-black text-emerald-400">Payment Received &amp; Verified!</h4>
                    <p className="text-xs text-slate-300 mt-1 font-mono">
                      ₹{parsedQrAmount.toLocaleString("en-IN")} Captured Successfully
                    </p>
                    {posQrPayment?.id && (
                      <p className="text-[10px] text-slate-500 font-mono mt-0.5">Ref: {posQrPayment.id}</p>
                    )}
                  </div>
                  <div className="p-2.5 bg-emerald-950/40 border border-emerald-500/30 rounded-xl text-xs text-emerald-200">
                    Order #{qrModalOrder.order_number} marked as Paid &amp; Verified in database.
                  </div>
                </div>
              ) : qrLoading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-3">
                  <div className="w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
                  <span className="text-xs text-slate-400">Generating dynamic locked QR...</span>
                </div>
              ) : (
                <>
                  <div className="p-2 bg-white rounded-xl shadow-lg shadow-black/40">
                    <img
                      src={
                        qrMode === "hdfc"
                          ? hdfcUpiQrUrl
                          : qrMode === "cashfree" && posQrData?.image_url
                          ? posQrData.image_url
                          : directUpiQrUrl
                      }
                      alt="Locked UPI QR"
                      className="w-56 h-56 object-contain block rounded"
                    />
                  </div>

                  {/* Mode-specific status indicator */}
                  {qrMode === "hdfc" ? (
                    <div className="mt-3 flex flex-col items-center gap-1 text-center">
                      <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-950/70 border border-emerald-500/40 text-xs text-emerald-300">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                        <span>HDFC SmartHub Soundbox · ₹{parsedQrAmount.toLocaleString("en-IN")} locked</span>
                      </div>
                      <span className="text-[10px] text-zinc-400 font-mono">
                        Direct to {HDFC_COUNTER_VPA} • Soundbox will speak
                      </span>
                    </div>
                  ) : qrMode === "cashfree" ? (
                    <div className="mt-3 flex items-center gap-2 px-3 py-1.5 rounded-full bg-cyan-950/70 border border-cyan-500/30 text-xs text-cyan-300">
                      <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping"></span>
                      <span>Waiting for customer scan... (Auto-detects)</span>
                    </div>
                  ) : (
                    <div className="mt-3 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-950/60 border border-blue-500/30 text-xs text-blue-300">
                      <span className="material-symbols-outlined text-sm">lock</span>
                      <span>Direct J&amp;K Bank · ₹{parsedQrAmount.toLocaleString("en-IN")} locked in app</span>
                    </div>
                  )}

                  {/* Supported Apps */}
                  <div className="mt-3 flex items-center justify-center gap-2 text-[10px] text-slate-400">
                    <span className="px-2 py-0.5 rounded bg-[#0a0a0a] border border-[#222222]">Google Pay</span>
                    <span className="px-2 py-0.5 rounded bg-[#0a0a0a] border border-[#222222]">PhonePe</span>
                    <span className="px-2 py-0.5 rounded bg-[#0a0a0a] border border-[#222222]">Paytm</span>
                    <span className="px-2 py-0.5 rounded bg-[#0a0a0a] border border-[#222222]">mPay</span>
                  </div>
                </>
              )}
            </div>

            {/* Error banner if any */}
            {qrError && (
              <p className="mt-2 text-xs text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2 leading-relaxed">
                ℹ️ {qrError}
              </p>
            )}

            {/* Action Buttons */}
            <div className="mt-4 pt-3 border-t border-[#222222] flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleShareQrOnWhatsApp}
                  className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-md hover:scale-[1.02] active:scale-95"
                >
                  <span className="material-symbols-outlined text-sm">send</span>
                  <span>WhatsApp Link</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const payUri = qrMode === "hdfc" ? hdfcUpiUri : qrMode === "direct_upi" ? directUpiUri : (posQrData?.image_url || hdfcUpiUri);
                    navigator.clipboard.writeText(payUri);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }}
                  className="py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-sm">
                    {copiedLink ? "check" : "content_copy"}
                  </span>
                  <span>{copiedLink ? "Copied!" : "Copy UPI Link"}</span>
                </button>
              </div>

              {/* Direct UPI manual confirmation button (HDFC or J&K Bank) */}
              {qrMode === "hdfc" && !posQrPaid && (
                <ProgressActionButton
                  onClick={handleConfirmHdfcPaid}
                  phase={markingPaid ? "loading" : "idle"}
                  loadingLabel="Updating Order..."
                  successLabel="Order Paid!"
                  disabled={markingPaid}
                  className="w-full py-2.5 px-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-500/20 active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <span>✓</span>
                  <span>{`HDFC Soundbox Spoke ₹${parsedQrAmount.toLocaleString("en-IN")} (Confirm & Mark Paid)`}</span>
                </ProgressActionButton>
              )}

              {qrMode === "direct_upi" && !posQrPaid && (
                <ProgressActionButton
                  onClick={handleConfirmDirectUpiPaid}
                  phase={markingPaid ? "loading" : "idle"}
                  loadingLabel="Updating Order..."
                  successLabel="Order Paid!"
                  disabled={markingPaid}
                  className="w-full py-2.5 px-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-black rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shadow-lg shadow-blue-500/20 active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <span>✓</span>
                  <span>{`J&K Soundbox Spoke ₹${parsedQrAmount.toLocaleString("en-IN")} (Confirm & Mark Paid)`}</span>
                </ProgressActionButton>
              )}

              {posQrPaid && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const ord = qrModalOrder;
                      handleCloseQrModal();
                      if (ord) setPrintModalOrders([ord]);
                    }}
                    className="py-2.5 px-3 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>🖨️</span>
                    <span>Print 4-Up Slip</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCloseQrModal}
                    className="py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition-all flex items-center justify-center cursor-pointer"
                  >
                    Done / Close
                  </button>
                </div>
              )}
            </div>
          </SharedModalSurface>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          SCHEDULE DELIVERY MODAL (For Advance / Prior Open Orders)
          ══════════════════════════════════════════════════════════ */}
      {scheduleModalOrder && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setScheduleModalOrder(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md"
        >
          <div className="w-full max-w-md bg-[#0a0a0a] border border-purple-500/50 rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl font-mono text-slate-200">
            <div className="flex items-start justify-between border-b border-zinc-800 pb-3">
              <div>
                <h3 className="text-base font-black text-white flex items-center gap-2 font-['Space_Grotesk']">
                  <span>📅</span>
                  <span>Schedule Delivery Window</span>
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  {getOrderRefLabel(scheduleModalOrder)} · {scheduleModalOrder.customer_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScheduleModalOrder(null)}
                className="p-1.5 rounded-xl bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            {/* Delivery Date */}
            <div className="space-y-2">
              <label className="text-[10px] uppercase font-bold text-purple-300 block">
                Scheduled Delivery Date
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {[0, 1, 2].map((offset) => {
                  const dStr = new Date(Date.now() + offset * 86400000).toLocaleDateString("en-CA", {
                    timeZone: "Asia/Kolkata",
                  });
                  const label = offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : "+2 Days";
                  return (
                    <button
                      key={offset}
                      type="button"
                      onClick={() => setScheduleDateInput(dStr)}
                      className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border cursor-pointer transition-all ${
                        scheduleDateInput === dStr
                          ? "bg-purple-500/30 border-purple-400 text-purple-100"
                          : "bg-black border-zinc-800 text-zinc-400 hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <input
                type="date"
                value={scheduleDateInput}
                onChange={(e) => setScheduleDateInput(e.target.value)}
                className="w-full px-3 py-2 bg-black border border-zinc-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-400"
              />
            </div>

            {/* Delivery Time Slot */}
            <div className="space-y-2">
              <label className="text-[10px] uppercase font-bold text-purple-300 block">
                Delivery Time Slot
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  "Morning (9:00 AM – 11:00 AM)",
                  "Midday (11:00 AM – 2:00 PM)",
                  "Afternoon (2:00 PM – 4:00 PM)",
                  "Evening (4:00 PM – 7:00 PM)",
                ].map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setScheduleSlotInput(slot)}
                    className={`py-1.5 px-2 rounded-xl text-[10px] font-bold border text-left cursor-pointer transition-all ${
                      scheduleSlotInput === slot
                        ? "bg-purple-500/30 border-purple-400 text-purple-100"
                        : "bg-black border-zinc-800 text-zinc-400 hover:text-white"
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={scheduleSlotInput}
                onChange={(e) => setScheduleSlotInput(e.target.value)}
                placeholder="e.g. Saturday 10:30 AM sharp"
                className="w-full px-3 py-2 bg-black border border-zinc-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-400"
              />
            </div>

            <div className="flex items-center gap-2 pt-2">
              {getScheduledInfo(scheduleModalOrder).isScheduled && (
                <button
                  type="button"
                  disabled={savingSchedule}
                  onClick={() => saveOrderSchedule(true)}
                  className="py-2.5 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold cursor-pointer transition-all"
                >
                  Clear Schedule
                </button>
              )}
              <button
                type="button"
                disabled={savingSchedule}
                onClick={() => saveOrderSchedule(false)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold uppercase tracking-wider cursor-pointer shadow-lg transition-all disabled:opacity-50"
              >
                {savingSchedule ? "Saving…" : "Save Scheduled Slot"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
