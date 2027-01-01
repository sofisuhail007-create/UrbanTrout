"use client";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/adminClient";
import type { InventoryItem } from "@/lib/supabase";
import DealCalculatorTab from "./DealCalculatorTab";
import CustomerBalancesTab from "./CustomerBalancesTab";
import BalanceReminderModal from "./BalanceReminderModal";
import PaginationBar from "@/components/PaginationBar";
import CustomerAutocompleteInput, { DbCustomer } from "./CustomerAutocompleteInput";
import FourUpInvoiceSheet, { InvoiceSlipData } from "@/components/FourUpInvoiceSheet";
import CatchWeightWorkspaceTab from "./CatchWeightWorkspaceTab";
import { generateFastQrDataUrl } from "@/lib/qrCode";
import { buildInvoiceCostBreakdown } from "@/lib/invoiceBreakdown";
import {
  AdminSkeletonList,
  GlidingTabBar,
  HoldToConfirmButton,
  ProgressActionButton,
  RollingNumber,
  SharedModalSurface,
  SkeletonHandoff,
  StackRecedeSurface,
  captureSharedOrigin,
} from "@/components/ui/MotionPrimitives";

export interface RemoteBillItem {
  id: string;
  productId: string;
  name: string;
  weightKg: number;
  weightInput?: string;
  baseRate: number;
  baseRateInput?: string;
  dealRate: number;
  dealRateInput?: string;
  total: number;
  standardTotal: number;
  discountAmount: number;
}

interface BillItem {
  id: string;
  name: string;
  pricePerKg: number;
  weightKg: number;
  total: number;
  unit: string;
}

const DEFAULT_PRODUCTS = [
  { id: "gutted-trout", name: "Premium Gutted Rainbow Trout (Cleaned)", pricePerKg: 590, unit: "Kg" },
  { id: "whole-trout", name: "Whole Rainbow Trout", pricePerKg: 550, unit: "Kg" },
];

const POS_CACHE_KEY = "urban_trout_pos_products_v3";

function getInitialProducts() {
  if (typeof window !== "undefined") {
    try {
      const cached = localStorage.getItem(POS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
  }
  return DEFAULT_PRODUCTS;
}

export default function POSBillingPage() {
  const [products, setProducts] = useState<typeof DEFAULT_PRODUCTS>(() => getInitialProducts());
  const [selectedProductId, setSelectedProductId] = useState<string>("gutted-trout");
  const [currentWeight, setCurrentWeight] = useState<string>("");

  const [billItems, setBillItems] = useState<BillItem[]>(() => {
    const prods = getInitialProducts();
    const defaultProd = prods.find((p) => p.id === "gutted-trout") || prods[0] || DEFAULT_PRODUCTS[0];
    return [
      {
        id: defaultProd.id,
        name: defaultProd.name,
        pricePerKg: defaultProd.pricePerKg,
        weightKg: 0,
        total: 0,
        unit: "Kg",
      },
    ];
  });

  // POS Input Mode: "scale" (Harvest Weight), "custom_amount" (Direct ₹ QR), or "discount" (Rate/Kg Discount)
  const [posInputMode, setPosInputMode] = useState<"scale" | "custom_amount" | "discount">("scale");
  const [customAmount, setCustomAmount] = useState<string>("");
  const [customNote, setCustomNote] = useState<string>("");
  const [discountRateInput, setDiscountRateInput] = useState<string>("");
  const [discountLimitNotice, setDiscountLimitNotice] = useState<string | null>(null);
  const [isOwnerAdmin, setIsOwnerAdmin] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const em = (localStorage.getItem("ut_admin_email") || sessionStorage.getItem("ut_admin_email") || "").toLowerCase().trim();
      return em === "sofisuhail007@gmail.com" || em === "info.urbantrout@gmail.com";
    }
    return false;
  });

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const em = (session?.user?.email || localStorage.getItem("ut_admin_email") || "").toLowerCase().trim();
      setIsOwnerAdmin(em === "sofisuhail007@gmail.com" || em === "info.urbantrout@gmail.com");
    }).catch(() => {});
  }, []);

  // Customer Details
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"HdfcUpi" | "CashfreeQR" | "JkBankSoundbox" | "WhatsAppLink">("HdfcUpi");
  const [upiId, setUpiId] = useState("Vyapar.178760132267@hdfcbank");
  const [soundboxPaid, setSoundboxPaid] = useState(false);
  const [soundboxQrGenerated, setSoundboxQrGenerated] = useState(false);
  const [lastSoundboxAmount, setLastSoundboxAmount] = useState<number>(0);

  // HDFC Counter SmartHub Vyapar Soundbox UPI State
  const HDFC_COUNTER_VPA = "Vyapar.178760132267@hdfcbank";
  const HDFC_MERCHANT_REF = "STQU178760132267";
  const [hdfcPaid, setHdfcPaid] = useState(false);
  const [hdfcQrGenerated, setHdfcQrGenerated] = useState(false);
  const [lastHdfcAmount, setLastHdfcAmount] = useState<number>(0);

  const [showInlineQr, setShowInlineQr] = useState(false);
  const [qrTimestampMs, setQrTimestampMs] = useState<number>(() => Date.now());
  const qrCardCaptureRef = useRef<HTMLDivElement | null>(null);
  const [copyingQrImage, setCopyingQrImage] = useState(false);
  const [copiedQrImage, setCopiedQrImage] = useState(false);
  const [qrCopyNotice, setQrCopyNotice] = useState<string | null>(null);

  // Cashfree 1-Tap Payment Link State (Counter)
  const [cfQrId, setCfQrId] = useState<string | null>(null);
  const [cfQrImageUrl, setCfQrImageUrl] = useState<string | null>(null);
  const [cfPosShortUrl, setCfPosShortUrl] = useState<string | null>(null);
  const [cfPosCopied, setCfPosCopied] = useState<boolean>(false);
  const [cfQrLoading, setCfQrLoading] = useState(false);
  const [cfQrError, setCfQrError] = useState<string | null>(null);
  const [cfPaid, setCfPaid] = useState(false);
  const [cfPaymentDetails, setCfPaymentDetails] = useState<any>(null);
  const [lastGeneratedAmount, setLastGeneratedAmount] = useState<number>(0);

  // Cashfree WhatsApp Payment Link State (Home Delivery & Remote)
  const [cfLinkLoading, setCfLinkLoading] = useState(false);
  const [cfLinkData, setCfLinkData] = useState<{
    short_url: string;
    id: string;
    orderRef: string;
    amount: number;
    waMessage: string;
  } | null>(null);
  const [cfLinkCopied, setCfLinkCopied] = useState(false);
  const [cfLinkMsgCopied, setCfLinkMsgCopied] = useState(false);
  const [cfLinkError, setCfLinkError] = useState<string | null>(null);
  const [waMessageStyle, setWaMessageStyle] = useState<"executive" | "receipt" | "compact">("executive");
  const [showWaPreview, setShowWaPreview] = useState(false);

  // Counter Voice Announcements (Paytm/Soundbox style)
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [voiceLang, setVoiceLang] = useState<"en" | "en-short" | "hi">("en");
  const [voiceModalOpen, setVoiceModalOpen] = useState<boolean>(false);
  const [voiceTesting, setVoiceTesting] = useState<boolean>(false);

  // ─── DEDICATED REMOTE ORDERS & WHATSAPP PAYMENT TRACKER STATE ───
  const [activeTab, setActiveTab] = useState<"pos" | "catch_weight" | "remote_orders" | "deal_calculator" | "customer_balances">("pos");
  const [catchWeightPrintSlip, setCatchWeightPrintSlip] = useState<InvoiceSlipData | null>(null);
  const [catchWeightPrintOpen, setCatchWeightPrintOpen] = useState<boolean>(false);
  const [remoteOrders, setRemoteOrders] = useState<any[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteFilter, setRemoteFilter] = useState<"all" | "pending" | "paid" | "expired" | "catch_weight" | "whatsapp">("all");
  const [remoteSearch, setRemoteSearch] = useState("");
  const [checkingOrderId, setCheckingOrderId] = useState<string | null>(null);
  const [copiedTicketId, setCopiedTicketId] = useState<string | null>(null);
  const [copiedInvoiceId, setCopiedInvoiceId] = useState<string | null>(null);
  const [manualPayModal, setManualPayModal] = useState<any | null>(null);
  const [manualPayMode, setManualPayMode] = useState<string>("Cash on Delivery (Driver)");
  const [manualPayNote, setManualPayNote] = useState<string>("");
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);

  // ─── NEW REMOTE WHATSAPP BILL & EDIT CUSTOMER MODALS ───
  const [newRemoteModalOpen, setNewRemoteModalOpen] = useState(false);
  const [newRemoteInitialStatus, setNewRemoteInitialStatus] = useState<"PAYMENT DUE" | "PAID">("PAYMENT DUE");
  const [newRemoteCustomerName, setNewRemoteCustomerName] = useState("");
  const [newRemotePhone, setNewRemotePhone] = useState("");
  const [newRemoteEmail, setNewRemoteEmail] = useState("");
  const [newRemoteNotes, setNewRemoteNotes] = useState("");
  const [newRemoteProductId, setNewRemoteProductId] = useState<string>("gutted-trout");
  const [newRemoteWeight, setNewRemoteWeight] = useState<string>("2.0");
  const [newRemoteBaseRate, setNewRemoteBaseRate] = useState<string>("580");
  const [newRemoteDealRate, setNewRemoteDealRate] = useState<string>("560");
  const [newRemotePaymentMode, setNewRemotePaymentMode] = useState<"both" | "jk_bank" | "cashfree">("both");

  // Database Customers for Autocomplete & Prefill
  const [dbCustomers, setDbCustomers] = useState<DbCustomer[]>([]);
  const [loadingDbCustomers, setLoadingDbCustomers] = useState(false);

  useEffect(() => {
    setLoadingDbCustomers(true);
    adminFetch("/api/customers")
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.customers)) {
          setDbCustomers(d.customers);
        }
      })
      .catch((err) => console.warn("Error loading customers:", err))
      .finally(() => setLoadingDbCustomers(false));
  }, []);

  // Clubbed Multi-Product WhatsApp Remote Bill Items
  const [remoteBillItems, setRemoteBillItems] = useState<RemoteBillItem[]>([
    {
      id: "rem-1",
      productId: "gutted-trout",
      name: "Premium Gutted Rainbow Trout",
      weightKg: 2.0,
      weightInput: "2.0",
      baseRate: 580,
      baseRateInput: "580",
      dealRate: 560,
      dealRateInput: "560",
      total: 1120,
      standardTotal: 1160,
      discountAmount: 40,
    },
  ]);
  const [activeRemoteItemId, setActiveRemoteItemId] = useState<string>("rem-1");

  // Active remote item helper
  const activeRemoteItem = useMemo(() => {
    return (
      remoteBillItems.find((i) => i.id === activeRemoteItemId) ||
      remoteBillItems[0] || {
        id: "rem-1",
        productId: "gutted-trout",
        name: "Premium Gutted Rainbow Trout",
        weightKg: 2.0,
        weightInput: "2.0",
        baseRate: 580,
        baseRateInput: "580",
        dealRate: 560,
        dealRateInput: "560",
        total: 1120,
        standardTotal: 1160,
        discountAmount: 40,
      }
    );
  }, [remoteBillItems, activeRemoteItemId]);

  // Clean initial state on fresh load / refresh
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem("ut_pos_billing_active_draft_v1");
      } catch (_) {}
    }
  }, []);

  const handleOpenNewRemoteModal = () => {
    const defProd = products.find((p) => p.id === "gutted-trout") || products[0];
    const baseR = defProd?.pricePerKg || 580;
    const dealR = baseR > 20 ? baseR - 20 : baseR;
    const initialItem: RemoteBillItem = {
      id: "rem-1",
      productId: defProd?.id || "gutted-trout",
      name: defProd?.name || "Premium Gutted Rainbow Trout",
      weightKg: 2.0,
      weightInput: "2.0",
      baseRate: baseR,
      baseRateInput: String(baseR),
      dealRate: dealR,
      dealRateInput: String(dealR),
      total: Math.round(2.0 * dealR),
      standardTotal: Math.round(2.0 * baseR),
      discountAmount: Math.max(0, Math.round(2.0 * baseR) - Math.round(2.0 * dealR)),
    };
    setRemoteBillItems([initialItem]);
    setActiveRemoteItemId("rem-1");
    setNewRemoteGeneratedData(null);
    setNewRemoteCopied(false);
    setNewRemoteLinkCopied(false);
    setNewRemoteModalOpen(true);
  };

  const handleAddRemoteItem = (prodId?: string) => {
    const currentActiveProd =
      products.find((p) => p.id === activeRemoteItem.productId) ||
      products.find((p) => p.id === "gutted-trout") ||
      products[0];

    const targetProd = prodId
      ? products.find((p) => p.id === prodId) || currentActiveProd
      : currentActiveProd;

    const baseR = targetProd?.pricePerKg || 580;
    const dealR = baseR > 20 ? baseR - 20 : baseR;
    const defWeight = 1.0;
    const newId = `rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const newItem: RemoteBillItem = {
      id: newId,
      productId: targetProd?.id || "gutted-trout",
      name: targetProd?.name || "Premium Gutted Rainbow Trout",
      weightKg: defWeight,
      weightInput: "1.0",
      baseRate: baseR,
      baseRateInput: String(baseR),
      dealRate: dealR,
      dealRateInput: String(dealR),
      total: Math.round(defWeight * dealR),
      standardTotal: Math.round(defWeight * baseR),
      discountAmount: Math.max(0, Math.round(defWeight * baseR) - Math.round(defWeight * dealR)),
    };

    setRemoteBillItems((prev) => [...prev, newItem]);
    setActiveRemoteItemId(newId);
  };

  const handleRemoveRemoteItem = (id: string) => {
    if (remoteBillItems.length <= 1) return;
    const remaining = remoteBillItems.filter((i) => i.id !== id);
    setRemoteBillItems(remaining);
    if (remaining.length > 0) {
      setActiveRemoteItemId(remaining[0].id);
    }
  };

  const handleUpdateActiveRemoteItem = (updates: Partial<RemoteBillItem>) => {
    setRemoteBillItems((prev) =>
      prev.map((item) => {
        if (item.id !== activeRemoteItemId && item.id !== activeRemoteItem.id) return item;
        const merged = { ...item, ...updates };

        let w = merged.weightInput !== undefined ? (parseFloat(merged.weightInput) || 0) : Number(merged.weightKg);
        if (isNaN(w)) w = 0;

        let b = merged.baseRateInput !== undefined ? (parseFloat(merged.baseRateInput) || 0) : Number(merged.baseRate);
        if (isNaN(b)) b = 0;

        let d = merged.dealRateInput !== undefined ? (parseFloat(merged.dealRateInput) || 0) : Number(merged.dealRate);
        if (isNaN(d)) d = b;

        const effectiveDealRate = d > 0 ? d : b;
        const stdTot = Math.round(w * b);
        const dealTot = Math.round(w * effectiveDealRate);
        const disc = Math.max(0, stdTot - dealTot);

        return {
          ...merged,
          weightKg: w,
          baseRate: b,
          dealRate: d,
          total: dealTot,
          standardTotal: stdTot,
          discountAmount: disc,
        };
      })
    );
  };
  const [jkBankAccountNumber, setJkBankAccountNumber] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("ut_jk_bank_account_number") || "0724010100000499";
    }
    return "0724010100000499";
  });
  const [jkBankIfsc, setJkBankIfsc] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("ut_jk_bank_ifsc") || "JAKA0MALBAG";
    }
    return "JAKA0MALBAG";
  });
  const [jkBankAccountName, setJkBankAccountName] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("ut_jk_bank_account_name") || "Urban Trout Aquaculture";
    }
    return "Urban Trout Aquaculture";
  });
  const [jkBankBranch, setJkBankBranch] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("ut_jk_bank_branch") || "Malabagh, Srinagar";
    }
    return "Malabagh, Srinagar";
  });
  const [showJkBankConfig, setShowJkBankConfig] = useState(false);
  const [newRemoteGenerating, setNewRemoteGenerating] = useState(false);
  const [newRemoteGeneratedData, setNewRemoteGeneratedData] = useState<{
    billNum: string;
    payUrl: string;
    invoiceUrl: string;
    message: string;
    total: number;
    phone: string;
    email: string;
    mode: "both" | "jk_bank" | "cashfree";
  } | null>(null);
  const [newRemoteCopied, setNewRemoteCopied] = useState(false);
  const [newRemoteLinkCopied, setNewRemoteLinkCopied] = useState(false);
  const [newRemoteUpiCopied, setNewRemoteUpiCopied] = useState(false);

  // Edit Customer Modal State
  const [editCustomerModal, setEditCustomerModal] = useState<any | null>(null);
  const [editCustomerName, setEditCustomerName] = useState("");
  const [editCustomerPhone, setEditCustomerPhone] = useState("");
  const [editCustomerAddress, setEditCustomerAddress] = useState("");
  const [editCustomerSaving, setEditCustomerSaving] = useState(false);

  // ─── GOOGLE REVIEW COLLECTOR STATE ───
  const [googleReviewUrl, setGoogleReviewUrl] = useState("https://g.page/r/CTVKEpV62HMmECE/review");
  const [reviewSentIds, setReviewSentIds] = useState<Set<string>>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = JSON.parse(localStorage.getItem("ut_review_sent_ids") || "[]");
        return new Set(stored);
      } catch { return new Set(); }
    }
    return new Set();
  });

  // ─── PAYMENT REMINDER STATE ───
  const [reminderSentIds, setReminderSentIds] = useState<Set<string>>(new Set());

  // Customer Khata & Balance Tracking State
  const [amountPaidInput, setAmountPaidInput] = useState<string>("");
  const [balanceAction, setBalanceAction] = useState<"none" | "record_balance" | "settle_final">("none");
  const [refreshBalancesTrigger, setRefreshBalancesTrigger] = useState<number>(0);
  const [activeBalanceModalRecord, setActiveBalanceModalRecord] = useState<any>(null);
  const [isBalanceModalOpen, setIsBalanceModalOpen] = useState(false);
  const [pendingKhataCount, setPendingKhataCount] = useState<number>(0);

  // Fetch pending Khata balance count for tab badge
  useEffect(() => {
    adminFetch("/api/customer-balance?status=pending")
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d?.summary) {
          setPendingKhataCount(d.summary.pendingRecordsCount || 0);
        }
      })
      .catch(() => {});
  }, [refreshBalancesTrigger, activeTab]);

  // Listen to URL query params (e.g. ?tab=customer_balances)
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get("tab");
      if (tab === "customer_balances" || tab === "balances" || tab === "khata") {
        setActiveTab("customer_balances");
      } else if (tab === "remote_orders" || tab === "invoices" || tab === "invoice" || tab === "all_invoices") {
        setActiveTab("remote_orders");
        fetchRemoteOrders();
      } else if (tab === "deal_calculator") {
        setActiveTab("deal_calculator");
      }
    }
  }, []);

  // ─── Auto-reset to Counter POS Billing on 5-Minute Inactivity ───
  useEffect(() => {
    const handleInactivityReset = () => {
      setActiveTab("pos");
      if (typeof window !== "undefined" && window.location.search) {
        window.history.replaceState(null, "", "/admin/dashboard/billing");
      }
      setNewRemoteModalOpen(false);
      setVoiceModalOpen(false);
      setIsBalanceModalOpen(false);
      setInvoiceModalOpen(false);
      setFourUpModalOpen(false);
      setEnlargeQrModal(false);
    };

    window.addEventListener("ut_reset_to_pos_billing", handleInactivityReset);
    return () => {
      window.removeEventListener("ut_reset_to_pos_billing", handleInactivityReset);
    };
  }, []);

  // Safety timer: If user is on Deal Desk / Khata / Remote sub-tabs, snap back after 5 minutes of inactivity
  useEffect(() => {
    if (activeTab === "pos") return;
    const INACTIVITY_MS = 5 * 60 * 1000;
    let timer = setTimeout(() => {
      setActiveTab("pos");
      if (typeof window !== "undefined" && window.location.search) {
        window.history.replaceState(null, "", "/admin/dashboard/billing");
      }
      setNewRemoteModalOpen(false);
      setIsBalanceModalOpen(false);
    }, INACTIVITY_MS);

    let lastActive = Date.now();
    const onActivity = () => {
      const now = Date.now();
      if (now - lastActive < 10000) return; // Throttle to 10s to avoid high-frequency main thread churn
      lastActive = now;
      clearTimeout(timer);
      timer = setTimeout(() => {
        setActiveTab("pos");
        if (typeof window !== "undefined" && window.location.search) {
          window.history.replaceState(null, "", "/admin/dashboard/billing");
        }
        setNewRemoteModalOpen(false);
        setIsBalanceModalOpen(false);
      }, INACTIVITY_MS);
    };

    const events = ["mousedown", "keydown", "touchstart", "click"] as const;
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));

    return () => {
      clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
    };
  }, [activeTab]);

  // Load voice preferences from localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const savedVoice = localStorage.getItem("ut_pos_voice_enabled");
        if (savedVoice !== null) setVoiceEnabled(savedVoice === "true");
        const savedLang = localStorage.getItem("ut_pos_voice_lang") as any;
        if (savedLang) setVoiceLang(savedLang);
      } catch (_) {}
    }
  }, []);

  // State flags
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [fourUpModalOpen, setFourUpModalOpen] = useState(false);
  const [enlargeQrModal, setEnlargeQrModal] = useState(false);
  const [generatedInvoice, setGeneratedInvoice] = useState<any>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);

  // Load Inventory prices and UPI settings from Supabase
  useEffect(() => {
    async function loadData() {
      try {
        const { data: settingsData } = await supabase
          .from("app_settings")
          .select("key, value");
        if (settingsData && settingsData.length > 0) {
          const map: Record<string, string> = {};
          settingsData.forEach((row: any) => { map[row.key] = row.value; });
          if (map.upi_id) setUpiId(map.upi_id);
          if (map.jk_bank_account_number !== undefined && map.jk_bank_account_number !== "") {
            setJkBankAccountNumber(map.jk_bank_account_number);
          }
          if (map.jk_bank_ifsc) setJkBankIfsc(map.jk_bank_ifsc);
          if (map.jk_bank_account_name) setJkBankAccountName(map.jk_bank_account_name);
          if (map.jk_bank_branch) setJkBankBranch(map.jk_bank_branch);
        }

        const { data: invData } = await supabase.from("inventory").select("*");
        if (invData && invData.length > 0) {
          const mapped = invData.map((item: InventoryItem) => ({
            id: item.product_id || item.id,
            name: item.product_name,
            pricePerKg: item.price_per_kg,
            unit: "Kg",
          }));
          // Keep consistent ordering: gutted-trout first, then whole-trout, then others
          mapped.sort((a, b) => (a.id === "gutted-trout" ? -1 : 1));
          setProducts(mapped);
          try {
            localStorage.setItem(POS_CACHE_KEY, JSON.stringify(mapped));
          } catch {}

          // Synchronize prices to active bill items without wiping user's inputs
          setBillItems((prev) =>
            prev.map((item) => {
              const match = mapped.find((p) => p.id === item.id || item.id.startsWith(p.id));
              if (match && match.pricePerKg !== item.pricePerKg) {
                return {
                  ...item,
                  pricePerKg: match.pricePerKg,
                  name: match.name,
                  total: Math.round(item.weightKg * match.pricePerKg),
                };
              }
              return item;
            })
          );
        }
      } catch (err) {
        console.warn("Could not load inventory prices:", err);
      }

      // Load Google Review URL from app_settings
      try {
        const { data: reviewData } = await supabase
          .from("app_settings")
          .select("value")
          .eq("key", "google_review_url")
          .single();
        if (reviewData?.value && reviewData.value.startsWith("http")) {
          setGoogleReviewUrl(reviewData.value);
        }
      } catch (_) {}
    }
    loadData();
  }, []);

  // Listen for Escape key to close modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setInvoiceModalOpen(false);
        setEnlargeQrModal(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const activeProduct = products.find((p) => p.id === selectedProductId || selectedProductId?.startsWith(p.id)) || products[0];
  const activeBillItem = billItems.find((i) => i.id === selectedProductId || i.id.startsWith(selectedProductId)) || billItems[0];

  const isGuttedProduct = useCallback((prod?: { id?: string; name?: string } | null) => {
    if (!prod) return false;
    const idLower = (prod.id || "").toLowerCase();
    const nameLower = (prod.name || "").toLowerCase();
    if (idLower.includes("whole") || nameLower.includes("whole") || nameLower.includes("non gutted") || nameLower.includes("non-gutted")) {
      return false;
    }
    return idLower.includes("gutted") || nameLower.includes("gutted");
  }, []);

  const getMinAllowedRatePerKg = useCallback(
    (stdRate: number, prod = activeProduct) => {
      if (!isGuttedProduct(prod)) return stdRate; // Zero discount for Non-Gutted / Whole Trout
      if (isOwnerAdmin) return 0;
      return stdRate >= 560 ? 560 : Math.max(0, stdRate - 20);
    },
    [isOwnerAdmin, activeProduct, isGuttedProduct]
  );

  // Sync discountRateInput cleanly when switching focused item
  useEffect(() => {
    if (!activeBillItem || !activeProduct) return;
    if (activeBillItem.pricePerKg < activeProduct.pricePerKg) {
      setDiscountRateInput(String(activeBillItem.pricePerKg));
    } else {
      setDiscountRateInput("");
    }
    setDiscountLimitNotice(null);
  }, [selectedProductId]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyCounterDiscountRate = (rawVal: string, clampInput = false) => {
    const stdRate = activeProduct?.pricePerKg || 580;
    const guttedAllowed = isGuttedProduct(activeProduct);
    const minRate = getMinAllowedRatePerKg(stdRate, activeProduct);
    setDiscountRateInput(rawVal);

    if (!guttedAllowed) {
      setDiscountLimitNotice("Discounts apply only to Gutted Trout (Whole / Non-Gutted is fixed at ₹" + stdRate + "/Kg).");
      setDiscountRateInput("");
      setBillItems((prev) =>
        prev.map((item) =>
          item.id === selectedProductId || (prev.length === 1 && item.id.startsWith(activeProduct.id))
            ? { ...item, pricePerKg: stdRate, total: Math.round(item.weightKg * stdRate) }
            : item
        )
      );
      return;
    }

    if (rawVal.trim() === "") {
      setDiscountLimitNotice(null);
      setBillItems((prev) =>
        prev.map((item) =>
          item.id === selectedProductId || (prev.length === 1 && item.id.startsWith(activeProduct.id))
            ? { ...item, pricePerKg: stdRate, total: Math.round(item.weightKg * stdRate) }
            : item
        )
      );
      return;
    }

    const parsed = parseFloat(rawVal);
    if (isNaN(parsed)) return;

    const minDigits = String(minRate).length;
    const isTooLow = !isOwnerAdmin && parsed < minRate;

    if (isTooLow) {
      setDiscountLimitNotice(`Worker limit: minimum rate allowed is ₹${minRate}/Kg.`);
      const clampedRate = minRate;
      if (clampInput || rawVal.length >= minDigits) {
        setDiscountRateInput(String(clampedRate));
      }
      setBillItems((prev) =>
        prev.map((item) =>
          item.id === selectedProductId || (prev.length === 1 && item.id.startsWith(activeProduct.id))
            ? { ...item, pricePerKg: clampedRate, total: Math.round(item.weightKg * clampedRate) }
            : item
        )
      );
      return;
    }

    setDiscountLimitNotice(null);
    const boundedRate = Math.min(stdRate, Math.max(0, parsed));
    if (clampInput && boundedRate !== parsed) {
      setDiscountRateInput(String(boundedRate));
    }
    setBillItems((prev) =>
      prev.map((item) =>
        item.id === selectedProductId || (prev.length === 1 && item.id.startsWith(activeProduct.id))
          ? { ...item, pricePerKg: boundedRate, total: Math.round(item.weightKg * boundedRate) }
          : item
      )
    );
  };

  // ─── REAL-TIME AUTO-UPDATE LOGIC (On Keystroke) ──────────────
  const updateActiveWeight = (newWeightStr: string, prodId = selectedProductId) => {
    setCurrentWeight(newWeightStr);
    const prod = products.find((p) => p.id === prodId || prodId.startsWith(p.id)) || activeProduct;
    const existingRate = billItems.find((i) => i.id === prodId || i.id.startsWith(prodId))?.pricePerKg;
    const effectiveRate = existingRate && existingRate > 0 ? existingRate : prod.pricePerKg;
    const w = parseFloat(newWeightStr);

    if (isNaN(w) || w <= 0) {
      setBillItems((prev) =>
        prev.map((item) => (item.id === prodId ? { ...item, weightKg: 0, total: 0 } : item))
      );
      return;
    }

    const lineTotal = Math.round(w * effectiveRate);
    setBillItems((prev) => {
      if (prev.length === 0) {
        return [
          {
            id: prod.id,
            name: prod.name,
            pricePerKg: prod.pricePerKg,
            weightKg: w,
            total: lineTotal,
            unit: "Kg",
          },
        ];
      }

      if (prev.length === 1 && prev[0].id !== prodId) {
        return [
          {
            id: prod.id,
            name: prod.name,
            pricePerKg: prod.pricePerKg,
            weightKg: w,
            total: lineTotal,
            unit: "Kg",
          },
        ];
      }

      const exists = prev.some((item) => item.id === prodId);
      if (exists) {
        return prev.map((item) =>
          item.id === prodId
            ? { ...item, name: prod.name, pricePerKg: item.pricePerKg || prod.pricePerKg, weightKg: w, total: Math.round(w * (item.pricePerKg || prod.pricePerKg)) }
            : item
        );
      }

      return [
        ...prev,
        {
          id: prod.id,
          name: prod.name,
          pricePerKg: prod.pricePerKg,
          weightKg: w,
          total: lineTotal,
          unit: "Kg",
        },
      ];
    });
  };

  const handleSelectProduct = (prodId: string) => {
    setSelectedProductId(prodId);
    const prod = products.find((p) => p.id === prodId) || products[0];
    const w = parseFloat(currentWeight) || 1.0;
    setDiscountLimitNotice(null);
    if (!isGuttedProduct(prod)) {
      setDiscountRateInput("");
    }

    setBillItems((prev) => {
      if (prev.length === 0) {
        return [
          {
            id: prod.id,
            name: prod.name,
            pricePerKg: prod.pricePerKg,
            weightKg: w,
            total: Math.round(w * prod.pricePerKg),
            unit: "Kg",
          },
        ];
      }

      // If only 1 item in the bill, SWITCH that item cleanly to the selected product!
      if (prev.length === 1) {
        const currentW = prev[0].weightKg > 0 ? prev[0].weightKg : w;
        return [
          {
            id: prod.id,
            name: prod.name,
            pricePerKg: prod.pricePerKg,
            weightKg: currentW,
            total: Math.round(currentW * prod.pricePerKg),
            unit: "Kg",
          },
        ];
      }

      // If multiple items are in the bill, switch focus to this product's weight
      const existing = prev.find((item) => item.id === prodId || item.id.startsWith(prodId));
      if (existing) {
        const currentStd = prod.pricePerKg;
        const effectivePrice = !isGuttedProduct(prod)
          ? currentStd
          : existing.pricePerKg > 0 && existing.pricePerKg <= currentStd
          ? existing.pricePerKg
          : currentStd;
        setCurrentWeight(existing.weightKg.toString());
        if (effectivePrice < currentStd) {
          setDiscountRateInput(String(effectivePrice));
        } else {
          setDiscountRateInput("");
        }
        return prev.map((item) =>
          item.id === existing.id
            ? { ...item, pricePerKg: effectivePrice, total: Math.round(item.weightKg * effectivePrice) }
            : item
        );
      }

      return prev;
    });
  };

  const handleAddProductItem = (prodId?: string) => {
    const currentActiveProd =
      products.find((p) => p.id === selectedProductId || selectedProductId?.startsWith(p.id)) ||
      products.find((p) => p.id === "gutted-trout") ||
      products[0];

    const targetProd = prodId
      ? products.find((p) => p.id === prodId) || currentActiveProd
      : currentActiveProd;

    const uniqueId = billItems.some((i) => i.id === targetProd.id)
      ? `${targetProd.id}-${Date.now()}`
      : targetProd.id;

    const defaultWeight = 1.0;
    const lineTotal = Math.round(defaultWeight * targetProd.pricePerKg);

    const newItem: BillItem = {
      id: uniqueId,
      name: targetProd.name,
      pricePerKg: targetProd.pricePerKg,
      weightKg: defaultWeight,
      total: lineTotal,
      unit: "Kg",
    };

    setBillItems((prev) => [...prev, newItem]);
    setSelectedProductId(uniqueId);
    setCurrentWeight(defaultWeight.toString());
  };

  const handleQuickWeight = (val: number, isAdd = false) => {
    let w = parseFloat(currentWeight) || 0;
    if (isAdd) {
      w = Math.round((w + val) * 100) / 100;
    } else {
      w = val;
    }
    updateActiveWeight(w.toString());
  };

  const handleRemoveItem = (id: string) => {
    const remaining = billItems.filter((i) => i.id !== id);
    setBillItems(remaining);
    if (remaining.length > 0) {
      setSelectedProductId(remaining[0].id);
      setCurrentWeight(remaining[0].weightKg > 0 ? remaining[0].weightKg.toString() : "");
    } else {
      setCurrentWeight("");
    }
  };

  // Live Totals
  const isCustomAmountMode = posInputMode === "custom_amount";
  const customParsedAmount = parseFloat(customAmount) || 0;
  const grandTotal = isCustomAmountMode
    ? customParsedAmount
    : billItems.reduce((sum, item) => sum + item.total, 0);
  const totalWeight = isCustomAmountMode
    ? 0
    : billItems.reduce((sum, item) => sum + item.weightKg, 0);

  const getItemDiscountMeta = (item: { id?: string; name?: string; weightKg: number; pricePerKg: number; total: number }) => {
    const matchedProd = products.find(
      (p) => item.id === p.id || (item.id && item.id.startsWith(p.id))
    );
    const stdRate = matchedProd?.pricePerKg || item.pricePerKg;
    const perKgOff = Math.max(0, stdRate - item.pricePerKg);
    const stdTotal = Math.round(item.weightKg * stdRate);
    const saved = Math.max(0, stdTotal - item.total);
    return { stdRate, perKgOff, stdTotal, saved };
  };

  const standardBillTotal = isCustomAmountMode
    ? customParsedAmount
    : billItems.reduce((sum, item) => sum + getItemDiscountMeta(item).stdTotal, 0);
  const totalDiscountSaved = isCustomAmountMode ? 0 : Math.max(0, standardBillTotal - grandTotal);
  const discountPctSaved =
    standardBillTotal > 0 && totalDiscountSaved > 0
      ? Number(((totalDiscountSaved / standardBillTotal) * 100).toFixed(1))
      : 0;

  // Refresh UPI timestamp snapshot whenever bill totals, items, or QR popup opens
  useEffect(() => {
    setQrTimestampMs(Date.now());
  }, [grandTotal, totalWeight, posInputMode, enlargeQrModal, showInlineQr]);

  const qrIstStamp = useMemo(() => {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).formatToParts(new Date(qrTimestampMs));
      const map: Record<string, string> = {};
      parts.forEach((p) => { map[p.type] = p.value; });
      const period = (map.dayPeriod || "").toUpperCase().replace(/[^APMapm]/g, "");
      return `${map.day || "01"}${map.month || "Jan"} ${map.hour || "12"}.${map.minute || "00"}${period}`;
    } catch {
      return "Live";
    }
  }, [qrTimestampMs]);

  // Concise NPCI-safe transaction note (<=48 chars, alphanumeric + spaces/dots/hyphens) for Bank & GPay/PhonePe statements
  const posUpiNote = useMemo(() => {
    const cleanText = (s: string) => s.replace(/[^A-Za-z0-9 .-]/g, " ").replace(/\s+/g, " ").trim();
    const shortCust = cleanText(customerName).split(" ")[0]?.slice(0, 10) || "";
    if (grandTotal <= 0) return cleanText(`UT POS ${qrIstStamp}`).slice(0, 48);
    if (isCustomAmountMode) {
      const raw = shortCust
        ? `UT ${shortCust} QR Rs${Math.round(grandTotal)} ${qrIstStamp}`
        : `UT DirectQR Rs${Math.round(grandTotal)} ${qrIstStamp}`;
      return cleanText(raw).slice(0, 48);
    }
    const itemTag =
      billItems.length === 1
        ? billItems[0].name.toLowerCase().includes("gutted")
          ? "Gutted"
          : billItems[0].name.toLowerCase().includes("whole")
          ? "Whole"
          : "Trout"
        : `${billItems.length}Items`;
    const wtPart = `${totalWeight.toFixed(2)}Kg`;
    const raw = shortCust
      ? `UT ${shortCust} ${wtPart} ${itemTag} ${qrIstStamp}`
      : `UT ${wtPart} ${itemTag} Rs${Math.round(grandTotal)} ${qrIstStamp}`;
    return cleanText(raw).slice(0, 48);
  }, [customerName, grandTotal, isCustomAmountMode, billItems, totalWeight, qrIstStamp]);

  // Derive terminal ID from UPI merchant ID (e.g. JKBMERC00828895@jkb -> TERM00828895)
  const terminalId = upiId.includes("@")
    ? `TERM${upiId.split("@")[0].replace(/^JKBMERC/, "")}`
    : "TERM00828895";

  // Dynamic J&K Bank Soundbox UPI URI & High-Res QR Code
  const upiPayUri = grandTotal > 0
    ? `upi://pay?pa=${upiId}&pn=Urban%20Trout%20Aquaculture&tr=${terminalId}&am=${grandTotal}&cu=INR&tn=${encodeURIComponent(posUpiNote)}`
    : `upi://pay?pa=${upiId}&pn=JKBANK%20MERCHANT&mc=&tr=${terminalId}&tn=${encodeURIComponent(posUpiNote)}&am=&mam=&cu=INR&refUrl=https://jkbank.com/`;
  const upiQrCodeUrl = useMemo(
    () => generateFastQrDataUrl(upiPayUri, { darkColor: "#020d12", margin: 2 }),
    [upiPayUri]
  );

  // Dynamic HDFC Bank SmartHub Vyapar Soundbox Locked UPI URI & High-Res QR Code
  const hdfcUpiPayUri = grandTotal > 0
    ? `upi://pay?pa=${HDFC_COUNTER_VPA}&pn=Urban%20Trout%20Aquaculture&mc=8999&tr=${HDFC_MERCHANT_REF}&am=${grandTotal}&cu=INR&tn=${encodeURIComponent(posUpiNote)}`
    : `upi://pay?pa=${HDFC_COUNTER_VPA}&pn=Urban%20Trout%20Aquaculture&mc=8999&tr=${HDFC_MERCHANT_REF}&cu=INR&tn=${encodeURIComponent(posUpiNote)}`;
  const hdfcQrCodeUrl = useMemo(
    () => generateFastQrDataUrl(hdfcUpiPayUri, { darkColor: "#020d12", margin: 2 }),
    [hdfcUpiPayUri]
  );

  const renderCounterQrSlipBlob = async (): Promise<Blob> => {
    const W = 1120;
    const H = 640;
    const DPR = 2;
    const canvas = document.createElement("canvas");
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.scale(DPR, DPR);

    const rr = (x: number, y: number, w: number, h: number, r: number) => {
      const rad = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.arcTo(x + w, y, x + w, y + h, rad);
      ctx.arcTo(x + w, y + h, x, y + h, rad);
      ctx.arcTo(x, y + h, x, y, rad);
      ctx.arcTo(x, y, x + w, y, rad);
      ctx.closePath();
    };

    const fillRR = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lw = 1) => {
      rr(x, y, w, h, r);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    };

    // Card backdrop — Urban Trout Deep Glacial Abyss palette
    ctx.fillStyle = "#020b11";
    ctx.fillRect(0, 0, W, H);
    fillRR(12, 12, W - 24, H - 24, 24, "#04121c", "rgba(34,211,238,0.28)", 1.5);

    // Header band
    ctx.save();
    rr(12, 12, W - 24, 88, 24);
    ctx.clip();
    ctx.fillStyle = "#020d15";
    ctx.fillRect(12, 12, W - 24, 88);
    ctx.restore();
    ctx.strokeStyle = "rgba(34,211,238,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(12, 100);
    ctx.lineTo(W - 12, 100);
    ctx.stroke();

    // Load & draw official Urban Trout horizontal logo (/headerfooterlogo.png)
    await new Promise<void>((resolve) => {
      const logoImg = new Image();
      const timeout = window.setTimeout(() => resolve(), 900);
      logoImg.onload = () => {
        window.clearTimeout(timeout);
        const lh = 46;
        const lw = logoImg.naturalHeight > 0 ? Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * lh) : 184;
        ctx.drawImage(logoImg, 36, 33, lw, lh);
        resolve();
      };
      logoImg.onerror = () => {
        window.clearTimeout(timeout);
        ctx.textAlign = "left";
        ctx.fillStyle = "#38bdf8";
        ctx.font = "900 22px system-ui, -apple-system, sans-serif";
        ctx.fillText("URBAN TROUT AQUACULTURE", 36, 62);
        resolve();
      };
      logoImg.src = "/headerfooterlogo.png";
    });

    const modeBadge =
      paymentMethod === "HdfcUpi"
        ? "HDFC SMARTHUB VYAPAR • SOUNDBOX"
        : paymentMethod === "JkBankSoundbox"
        ? `INSTANT UPI QR • ${terminalId}`
        : "CASHFREE INSTANT UPI";
    ctx.font = "700 11px monospace";
    const badgeW = ctx.measureText(modeBadge).width + 24;
    fillRR(W - 36 - badgeW, 30, badgeW, 24, 12, "rgba(16,185,129,0.14)", "rgba(52,211,153,0.45)");
    ctx.fillStyle = "#6ee7b7";
    ctx.textAlign = "center";
    ctx.fillText(modeBadge, W - 36 - badgeW / 2, 46);

    ctx.textAlign = "right";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 12px monospace";
    ctx.fillText(`Malabagh, Srinagar • ${qrIstStamp} IST`, W - 36, 78);
    ctx.textAlign = "left";

    // LEFT COLUMN: Total Payable Hero Box (x=36..640)
    const LX = 36;
    const LW = 604;
    fillRR(LX, 120, LW, 122, 20, "#020e17", "rgba(52,211,153,0.35)", 1.5);

    ctx.fillStyle = "#7dd3fc";
    ctx.font = "700 11.5px monospace";
    ctx.fillText("TOTAL PAYABLE AMOUNT", LX + 24, 148);

    ctx.textAlign = "right";
    ctx.fillStyle = "#34d399";
    ctx.font = "600 12px monospace";
    ctx.fillText("● Locked to counter scale", LX + LW - 24, 148);

    ctx.textAlign = "left";
    const payableText = `₹${grandTotal.toLocaleString("en-IN")}.00`;
    ctx.fillStyle = "#34d399";
    ctx.font = "900 44px monospace";
    ctx.fillText(payableText, LX + 24, 210);

    if (totalDiscountSaved > 0) {
      const pWidth = ctx.measureText(payableText).width;
      const origText = `₹${standardBillTotal.toLocaleString("en-IN")}`;
      ctx.fillStyle = "#64748b";
      ctx.font = "700 22px monospace";
      const ox = LX + 24 + pWidth + 14;
      ctx.fillText(origText, ox, 208);
      const ow = ctx.measureText(origText).width;
      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ox - 2, 200);
      ctx.lineTo(ox + ow + 2, 200);
      ctx.stroke();

      const savText = `You Saved ₹${totalDiscountSaved.toLocaleString("en-IN")} (${discountPctSaved}% Off)`;
      ctx.font = "700 13px monospace";
      const sw = ctx.measureText(savText).width + 24;
      fillRR(LX + LW - 22 - sw, 180, sw, 32, 16, "rgba(245,158,11,0.2)", "rgba(251,191,36,0.55)", 1.2);
      ctx.fillStyle = "#fde68a";
      ctx.textAlign = "center";
      ctx.fillText(savText, LX + LW - 22 - sw / 2, 201);
      ctx.textAlign = "left";
    }

    // LEFT COLUMN: Catch / Item Card (y=260..542)
    fillRR(LX, 260, LW, 282, 20, "#030f18", "rgba(34,211,238,0.18)", 1.5);

    if (!isCustomAmountMode && billItems.length === 1) {
      const single = billItems[0];
      const nl = (single.name || "").toLowerCase();
      const isGutted = nl.includes("gutted");
      const isWhole = nl.includes("whole");
      const title = isGutted ? "Premium Gutted Rainbow Trout" : isWhole ? "Whole Rainbow Trout" : single.name;
      const sub = isGutted ? "Hygienically gutted • Gills & entrails cleaned" : isWhole ? "Live harvested whole fresh trout" : "Farm-fresh aquaculture trout";
      const { stdRate, perKgOff, stdTotal, saved } = getItemDiscountMeta(single);

      ctx.fillStyle = "#ffffff";
      ctx.font = "800 20px system-ui, -apple-system, sans-serif";
      ctx.fillText(title, LX + 22, 294);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 13px monospace";
      ctx.fillText(sub, LX + 22, 316);

      const tagLabel = isGutted ? "GUTTED" : isWhole ? "WHOLE" : "FRESH";
      fillRR(LX + LW - 102, 276, 80, 28, 8, "rgba(16,185,129,0.16)", "rgba(16,185,129,0.4)");
      ctx.fillStyle = "#6ee7b7";
      ctx.font = "700 12px monospace";
      ctx.textAlign = "center";
      ctx.fillText(tagLabel, LX + LW - 62, 294);
      ctx.textAlign = "left";

      ctx.strokeStyle = "rgba(34,211,238,0.14)";
      ctx.beginPath();
      ctx.moveTo(LX + 22, 332);
      ctx.lineTo(LX + LW - 22, 332);
      ctx.stroke();

      // 3 Metric Tiles
      const tileW = (LW - 44 - 24) / 3;
      const tileY = 346;
      const tileH = 96;
      const tiles = [
        { k: "TYPE", v: isGutted ? "Gutted" : isWhole ? "Whole" : "Trout", s: isGutted ? "100% Meat" : "Harvested", hi: false },
        { k: "WEIGHT", v: `${single.weightKg.toFixed(2)} Kg`, s: "Scale Net", hi: false },
        {
          k: perKgOff > 0 ? "DEAL RATE" : "RATE GIVEN",
          v: `₹${single.pricePerKg}/Kg`,
          s: perKgOff > 0 ? `Std ₹${stdRate} • -₹${perKgOff}/Kg Off` : "Standard Rate",
          hi: perKgOff > 0,
        },
      ];
      tiles.forEach((t, i) => {
        const tx = LX + 22 + i * (tileW + 12);
        fillRR(
          tx,
          tileY,
          tileW,
          tileH,
          14,
          t.hi ? "rgba(120,53,15,0.24)" : "#061724",
          t.hi ? "rgba(245,158,11,0.45)" : "rgba(56,189,248,0.18)",
          1.2
        );
        ctx.textAlign = "center";
        ctx.fillStyle = t.hi ? "#fcd34d" : "#94a3b8";
        ctx.font = "700 11px monospace";
        ctx.fillText(t.k, tx + tileW / 2, tileY + 24);
        ctx.fillStyle = i === 2 ? "#34d399" : "#ffffff";
        ctx.font = "900 20px monospace";
        ctx.fillText(t.v, tx + tileW / 2, tileY + 56);
        ctx.fillStyle = t.hi ? "#fcd34d" : "#64748b";
        ctx.font = "600 11px monospace";
        ctx.fillText(t.s, tx + tileW / 2, tileY + 80);
      });

      // Calculation footer box
      fillRR(LX + 22, 456, LW - 44, saved > 0 ? 70 : 48, 12, "#061724", "rgba(56,189,248,0.16)");
      ctx.textAlign = "left";
      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 13px monospace";
      ctx.fillText("Calculation:", LX + 38, 485);

      ctx.textAlign = "right";
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "700 14px monospace";
      const calcText =
        saved > 0
          ? `${single.weightKg.toFixed(2)} Kg × ₹${single.pricePerKg}/Kg = ₹${single.total.toLocaleString("en-IN")} (Std ₹${stdTotal.toLocaleString("en-IN")})`
          : `${single.weightKg.toFixed(2)} Kg × ₹${single.pricePerKg}/Kg = ₹${single.total.toLocaleString("en-IN")}`;
      ctx.fillText(calcText, LX + LW - 38, 485);

      if (saved > 0) {
        ctx.textAlign = "left";
        ctx.fillStyle = "#fcd34d";
        ctx.font = "700 13px monospace";
        ctx.fillText(`Special Counter Discount (-₹${perKgOff}/Kg)`, LX + 38, 512);
        ctx.textAlign = "right";
        ctx.fillStyle = "#6ee7b7";
        ctx.fillText(`Saved ₹${saved.toLocaleString("en-IN")}`, LX + LW - 38, 512);
      }
      ctx.textAlign = "left";
    } else if (!isCustomAmountMode && billItems.length > 1) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 17px monospace";
      ctx.fillText(`CATCH ITEMS BREAKDOWN (${billItems.length}) • ${totalWeight.toFixed(2)} Kg`, LX + 22, 294);
      billItems.slice(0, 4).forEach((item, idx) => {
        const iy = 314 + idx * 50;
        fillRR(LX + 22, iy, LW - 44, 42, 10, "#061724", "rgba(56,189,248,0.16)");
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "700 13px monospace";
        ctx.fillText(`${item.name.slice(0, 26)} (${item.weightKg.toFixed(2)} Kg @ ₹${item.pricePerKg})`, LX + 34, iy + 26);
        ctx.textAlign = "right";
        ctx.fillStyle = "#34d399";
        ctx.fillText(`₹${item.total.toLocaleString("en-IN")}`, LX + LW - 34, iy + 26);
        ctx.textAlign = "left";
      });
    } else {
      ctx.fillStyle = "#7dd3fc";
      ctx.font = "700 12px monospace";
      ctx.fillText("DIRECT PAYMENT BILL", LX + 24, 304);
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 22px system-ui, -apple-system, sans-serif";
      ctx.fillText(customNote.trim() || "Counter Direct QR Payment", LX + 24, 344);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 14px monospace";
      ctx.fillText("Exact amount locked directly on UPI QR.", LX + 24, 380);
    }

    if (customerName.trim()) {
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "600 13px monospace";
      ctx.fillText(
        `Customer: ${customerName.trim()}${customerPhone.trim() ? ` · ${customerPhone.trim()}` : ""}`,
        LX + 4,
        566
      );
    }

    // RIGHT COLUMN: Branded White QR Plate (x=676..1084)
    const RX = 676;
    const RW = 408;
    const qrBoxW = 316;
    const qrBoxH = 344;
    const qrX = RX + (RW - qrBoxW) / 2;
    const qrY = 114;
    fillRR(qrX, qrY, qrBoxW, qrBoxH, 26, "#ffffff", "#22d3ee", 2.5);

    // Mini verified header bar above QR (clean clear space above QR matrix)
    ctx.textAlign = "center";
    ctx.fillStyle = "#0369a1";
    ctx.font = "800 11.5px monospace";
    ctx.fillText("URBAN TROUT • VERIFIED UPI", qrX + qrBoxW / 2, qrY + 26);

    const qrSrc =
      paymentMethod === "HdfcUpi"
        ? hdfcQrCodeUrl
        : paymentMethod === "CashfreeQR"
        ? (cfPosShortUrl ? generateFastQrDataUrl(cfPosShortUrl, { darkColor: "#020d12", margin: 2 }) : hdfcQrCodeUrl)
        : upiQrCodeUrl;

    await new Promise<void>((resolve) => {
      const qrImg = new Image();
      const timeout = window.setTimeout(() => resolve(), 2500);
      qrImg.onload = () => {
        window.clearTimeout(timeout);
        ctx.drawImage(qrImg, qrX + 18, qrY + 34, qrBoxW - 36, qrBoxW - 36);
        resolve();
      };
      qrImg.onerror = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      qrImg.src = qrSrc;
    });

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 14px system-ui, -apple-system, sans-serif";
    ctx.fillText("Scan with Google Pay, PhonePe, Paytm or Any UPI App", RX + RW / 2, 486);

    const vpaLabel =
      paymentMethod === "HdfcUpi"
        ? HDFC_COUNTER_VPA
        : paymentMethod === "CashfreeQR"
        ? cfPosShortUrl || "Cashfree 1-Tap Link"
        : upiId;
    ctx.fillStyle = "#7dd3fc";
    ctx.font = "600 13px monospace";
    ctx.fillText(vpaLabel, RX + RW / 2, 512);

    if (paymentMethod !== "CashfreeQR") {
      const noteLine = `Note: ${posUpiNote}`;
      ctx.font = "600 11.5px monospace";
      const nw = Math.min(RW - 16, ctx.measureText(noteLine).width + 24);
      fillRR(RX + (RW - nw) / 2, 526, nw, 28, 8, "#020d15", "rgba(34,211,238,0.22)");
      ctx.fillStyle = "#a5f3fc";
      ctx.fillText(noteLine, RX + RW / 2, 545);
    }

    // Footer strip inside exported card
    ctx.textAlign = "left";
    ctx.fillStyle = "#64748b";
    ctx.font = "600 12px monospace";
    ctx.fillText("Urban Trout Aquaculture · Malabagh, Srinagar · +91 84910 06127 · urbantrout.in", 36, H - 30);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))),
        "image/png",
        1
      );
    });
  };

  const handleCopyQrAsImage = async (downloadOnly = false) => {
    setCopyingQrImage(true);
    setQrCopyNotice(null);
    try {
      const blob = await renderCounterQrSlipBlob();
      const stampSlug = qrIstStamp.replace(/\s+/g, "-").replace(/[^A-Za-z0-9.-]/g, "");
      const fileName = `UrbanTrout-QR-Rs${Math.round(grandTotal || 0)}-${stampSlug}.png`;

      const triggerDownload = (imgBlob: Blob) => {
        const url = URL.createObjectURL(imgBlob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };

      if (downloadOnly) {
        triggerDownload(blob);
        setQrCopyNotice("Saved PNG image!");
        setTimeout(() => setQrCopyNotice(null), 2800);
        return;
      }

      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
          await Promise.race([
            navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
            new Promise<never>((_, rej) => window.setTimeout(() => rej(new Error("Clipboard timeout")), 2500)),
          ]);
          setCopiedQrImage(true);
          setQrCopyNotice("Copied! Paste directly in WhatsApp (Ctrl+V)");
          setTimeout(() => {
            setCopiedQrImage(false);
            setQrCopyNotice(null);
          }, 3000);
          return;
        } catch (clipErr) {
          console.warn("Clipboard write failed, downloading PNG instead:", clipErr);
        }
      }

      triggerDownload(blob);
      setQrCopyNotice("Downloaded PNG image!");
      setTimeout(() => setQrCopyNotice(null), 3000);
    } catch (err) {
      console.warn("QR image render failed:", err);
      setQrCopyNotice("Could not generate QR image.");
    } finally {
      setCopyingQrImage(false);
    }
  };

  const copyUpi = () => {
    navigator.clipboard.writeText(upiId);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2500);
  };

  // Play a pleasant two-tone synthesized payment success chime
  const playSuccessChime = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      // Tone 1: E5 (659.25 Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.frequency.setValueAtTime(659.25, now);
      gain1.gain.setValueAtTime(0.18, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.3);

      // Tone 2: B5 (987.77 Hz)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.frequency.setValueAtTime(987.77, now + 0.12);
      gain2.gain.setValueAtTime(0.22, now + 0.12);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.12);
      osc2.stop(now + 0.55);
    } catch (_) {}
  };

  // ─── COUNTER VOICE ANNOUNCEMENT ENGINE (PAYTM/SOUNDBOX STYLE) ───
  const speakPaymentAnnouncement = (amt: number, method = "Cashfree", customer = "") => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (!voiceEnabled) return;

    const rounded = Math.round(amt);
    if (rounded <= 0) return;

    let text = "";
    const cleanCustomer = customer.trim();
    const hasCust = cleanCustomer && cleanCustomer !== "Walk-in Customer" && cleanCustomer !== "Valued Customer" && cleanCustomer !== "Customer";

    if (voiceLang === "hi") {
      text = `Urban Trout par ${rounded} rupaye prapt hue.`;
    } else if (voiceLang === "en-short") {
      text = `Payment of Rupees ${rounded} received.`;
    } else {
      // Default: English (Full Branded)
      if (hasCust) {
        text = `Payment of Rupees ${rounded} received from ${cleanCustomer} on Urban Trout.`;
      } else {
        text = `Payment of Rupees ${rounded} received successfully on Urban Trout.`;
      }
    }

    try {
      window.speechSynthesis.cancel();
    } catch (_) {}

    // Short delay so the two-tone chime finishes playing clearly first
    setTimeout(() => {
      try {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 0.92; // Measured, clear soundbox-style cadence
        utterance.pitch = 1.0;
        utterance.volume = 1.0;

        const voices = window.speechSynthesis.getVoices();
        if (voiceLang === "hi") {
          const hiVoice = voices.find((v) => v.lang.startsWith("hi") || v.lang.startsWith("ur"));
          if (hiVoice) utterance.voice = hiVoice;
        } else {
          const inVoice = voices.find((v) => v.lang === "en-IN" || v.lang === "en_IN")
            || voices.find((v) => v.lang.startsWith("en"));
          if (inVoice) utterance.voice = inVoice;
        }

        window.speechSynthesis.speak(utterance);
      } catch (err) {
        console.warn("Counter voice announcement error:", err);
      }
    }, 450);
  };

  const toggleVoice = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    if (typeof window !== "undefined") {
      localStorage.setItem("ut_pos_voice_enabled", String(next));
    }
  };

  const changeVoiceLang = (lang: "en" | "en-short" | "hi") => {
    setVoiceLang(lang);
    if (typeof window !== "undefined") {
      localStorage.setItem("ut_pos_voice_lang", lang);
    }
  };

  const testVoiceAnnouncement = () => {
    setVoiceTesting(true);
    playSuccessChime();
    speakPaymentAnnouncement(grandTotal > 0 ? grandTotal : 725, "Cashfree", customerName || "Suhail");
    setTimeout(() => setVoiceTesting(false), 3500);
  };

  // Generate dynamic Cashfree Single-Use 1-Tap Payment Link (Link-Only)
  const generateCashfreeQr = async (targetAmount: number, force = false) => {
    if (targetAmount <= 0) return;
    if (!force && targetAmount === lastGeneratedAmount && cfQrId && !cfPaid) return;

    setCfQrLoading(true);
    setCfQrError(null);
    setCfPaid(false);
    setCfPaymentDetails(null);

    try {
      const res = await adminFetch("/api/cashfree/pos-qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: targetAmount,
          customerName: customerName.trim() || "Walk-in Customer",
          customerPhone: customerPhone.trim() || "N/A",
          orderRef: Math.floor(1000 + Math.random() * 9000),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || "Could not generate Cashfree payment link");
      }

      setCfQrId(data.qr_id);
      setCfQrImageUrl(data.image_url);
      setCfPosShortUrl(data.short_url || data.pay_url || data.image_url);
      setLastGeneratedAmount(targetAmount);
    } catch (err: any) {
      console.error("Cashfree payment link generation failed:", err);
      setCfQrError(err.message || "Failed to generate Cashfree payment link");
    } finally {
      setCfQrLoading(false);
    }
  };

  // Invalidate active link if grandTotal changes so old amounts are not paid
  useEffect(() => {
    if (cfQrId && grandTotal !== lastGeneratedAmount) {
      setCfQrId(null);
      setCfQrImageUrl(null);
      setCfPosShortUrl(null);
      setCfPaid(false);
      setCfPaymentDetails(null);
    }
  }, [grandTotal, lastGeneratedAmount, cfQrId]);

  // Real-time polling for incoming Cashfree payment (both Counter QR and WhatsApp Payment Link)
  useEffect(() => {
    const isCfQr = paymentMethod === "CashfreeQR" && cfQrId;
    const isWpLink = paymentMethod === "WhatsAppLink" && cfLinkData?.id;
    if ((!isCfQr && !isWpLink) || cfPaid) return;

    let isSubscribed = true;

    const checkPayment = async () => {
      if (!isSubscribed || cfPaid) return;
      try {
        if (isCfQr && cfQrId) {
          const res = await adminFetch(`/api/cashfree/pos-qr?qr_id=${encodeURIComponent(cfQrId)}`);
          if (!res.ok) return;
          const data = await res.json();
          if (data.success && data.paid && data.payment && isSubscribed) {
            setCfPaid(true);
            setCfPaymentDetails(data.payment);
            playSuccessChime();
            speakPaymentAnnouncement(data.payment.amount, "Cashfree QR", customerName);

            // Send instant real-time Telegram alert
            adminFetch("/api/telegram-notify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                type: "cashfree_payment",
                data: {
                  paymentId: data.payment.id,
                  amount: data.payment.amount,
                  status: "captured",
                  method: data.payment.method,
                  vpa: data.payment.vpa,
                  customerName: customerName.trim() || "Walk-in Customer",
                  customerPhone: customerPhone.trim() || undefined,
                  description: `Counter POS Billing (${totalWeight.toFixed(2)} Kg)`,
                  channel: "Counter POS QR",
                },
              }),
            }).catch(() => {});
          }
        } else if (isWpLink && cfLinkData?.id) {
          const res = await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(cfLinkData.id)}`);
          if (!res.ok) return;
          const data = await res.json();
          if (data.success && data.paid && isSubscribed) {
            setCfPaid(true);
            setCfPaymentDetails({
              id: data.payment?.id || cfLinkData.id,
              amount: data.payment?.amount || cfLinkData.amount,
              method: "Cashfree Link",
              vpa: data.payment?.vpa || null,
            });
            playSuccessChime();
            speakPaymentAnnouncement(data.payment?.amount || cfLinkData.amount, "WhatsApp Link", customerName);
          }
        }
      } catch (err) {
        console.warn("Error polling payment status:", err);
      }
    };

    // Quick initial check after 600ms
    const initialTimer = setTimeout(checkPayment, 600);
    // Rapid polling interval every 1200ms (1.2 seconds)
    const pollInterval = setInterval(checkPayment, 1200);

    return () => {
      isSubscribed = false;
      clearTimeout(initialTimer);
      clearInterval(pollInterval);
    };
  }, [paymentMethod, cfQrId, cfLinkData, cfPaid, customerName, customerPhone, totalWeight]);

  // ─── GENERATE SHORT CLEAN INVOICE (e.g. /invoice/UT-INV-3986) ───
  const handleGenerateInvoice = async () => {
    if (isCustomAmountMode) {
      if (grandTotal <= 0) {
        alert("Please enter a valid amount greater than ₹0.");
        return;
      }
    } else if (billItems.length === 0 || grandTotal <= 0) {
      alert("Please enter a valid weight greater than 0 kg.");
      return;
    }

    const effectiveBillItems: BillItem[] = isCustomAmountMode
      ? [
          {
            id: "direct-amount",
            name: customNote.trim() || "Counter Direct Sale",
            pricePerKg: grandTotal,
            weightKg: 1.0,
            total: grandTotal,
            unit: "Item",
          },
        ]
      : billItems;

    const shortDigits = Math.floor(1000 + Math.random() * 9000).toString();
    const invoiceNumber = `UT-INV-${shortDigits}`;
    const cleanPhone = customerPhone.replace(/\D/g, "").slice(-10);

    // Partial Payment & Balance Calculations
    const enteredPaid = amountPaidInput !== "" ? parseFloat(amountPaidInput) : grandTotal;
    const paidAmount = isNaN(enteredPaid) || enteredPaid < 0 ? grandTotal : Math.min(grandTotal, enteredPaid);
    const hasRemainingBalance = paidAmount < grandTotal;

    let balanceAmount = 0;
    let balanceStatus: "settled" | "pending" | "waived_final" = "settled";

    if (hasRemainingBalance) {
      if (balanceAction === "settle_final") {
        balanceAmount = 0;
        balanceStatus = "waived_final";
      } else {
        balanceAmount = grandTotal - paidAmount;
        balanceStatus = "pending";
        if (!cleanPhone && !customerName.trim()) {
          alert("Please enter customer name or phone number so remaining balance can be tracked in Khata and reminders sent.");
          return;
        }
      }
    }

    const isCfPaid = (paymentMethod === "CashfreeQR" || paymentMethod === "WhatsAppLink") && cfPaid;
    const isSoundbox = paymentMethod === "JkBankSoundbox";
    const isHdfc = paymentMethod === "HdfcUpi";
    const paymentStatus = balanceStatus === "waived_final"
      ? "PAID (FINAL SETTLEMENT)"
      : balanceStatus === "pending"
      ? (paidAmount > 0 ? "PARTIALLY PAID" : "PAYMENT DUE")
      : (isCfPaid || isSoundbox || isHdfc || soundboxPaid || hdfcPaid) ? "PAID" : "PAYMENT DUE";

    const paymentMethodLabel = isHdfc
      ? "HDFC Bank (SmartHub Vyapar)"
      : isSoundbox
      ? "J&K Bank Soundbox UPI"
      : isCfPaid
      ? (paymentMethod === "WhatsAppLink" ? "Cashfree Link (Verified)" : "Cashfree UPI (Verified)")
      : paymentMethod === "CashfreeQR"
      ? "Cashfree 1-Tap Link"
      : "Cashfree Link (Home Delivery)";

    const finalNotes = balanceStatus === "waived_final"
      ? (customerNotes ? `${customerNotes} | Agreed cash settlement as final payment (₹${grandTotal - paidAmount} waived)` : `Agreed cash settlement as final payment (₹${grandTotal - paidAmount} waived)`)
      : customerNotes;

    const invoicePayload = {
      num: invoiceNumber,
      name: customerName.trim() || "Valued Customer",
      phone: cleanPhone || "N/A",
      items: effectiveBillItems.map((i) => ({ n: i.name, w: i.weightKg, r: i.pricePerKg, t: i.total })),
      tw: totalWeight,
      tot: grandTotal,
      paidAmount,
      balanceAmount,
      balanceStatus,
      notes: finalNotes,
      paymentMethod: paymentMethodLabel,
      paymentStatus,
      paymentId: cfPaymentDetails?.id || null,
      ts: Date.now(), // 48-Hour validity timestamp
    };

    // Save invoice to database for clean, permanent short URL (/invoice/UT-INV-XXXX?t=...)
    let savedInvoiceToken = "";
    try {
      const saveRes = await adminFetch("/api/invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId: shortDigits, data: invoicePayload }),
      });
      const saveJson = await saveRes.json().catch(() => null);
      if (saveJson?.token) {
        savedInvoiceToken = String(saveJson.token);
      }
    } catch (e) {
      console.warn("Could not save invoice to /api/invoice:", e);
    }

    const origin = typeof window !== "undefined" ? window.location.origin : "https://urbantrout.in";

    // Clean, signed public URL for WhatsApp sharing and customer viewing
    const tokenQuery = savedInvoiceToken ? `?t=${encodeURIComponent(savedInvoiceToken)}` : "";
    const invoicePublicUrl = `${origin}/invoice/${invoiceNumber}${tokenQuery}`;

    // Auto-record into Customer Khata & Balances Ledger if partial or waived
    if (hasRemainingBalance || balanceStatus === "waived_final") {
      try {
        await adminFetch("/api/customer-balance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            invoiceId: invoiceNumber,
            customerName: customerName.trim() || "Valued Customer",
            customerPhone: cleanPhone || "N/A",
            totalAmount: grandTotal,
            paidAmount,
            balanceAmount,
            status: balanceStatus,
            paymentMethod: paymentMethodLabel,
            settlementNote: balanceStatus === "waived_final"
              ? `Agreed cash settlement as final payment (₹${grandTotal - paidAmount} discount waived)`
              : `Balance due: ₹${balanceAmount}`,
            itemsSummary: billItems.map((b) => `${b.name} (${b.weightKg} Kg)`).join(", "),
          }),
        });
        setRefreshBalancesTrigger((prev) => prev + 1);
      } catch (e) {
        console.warn("Could not save to customer-balance API:", e);
      }
    }

    const invoiceData = {
      invoiceNumber,
      date: new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
      customerName: customerName.trim() || "Valued Customer",
      customerPhone: cleanPhone || "N/A",
      items: billItems,
      totalWeight,
      grandTotal,
      paidAmount,
      balanceAmount,
      balanceStatus,
      paymentMethod: paymentMethodLabel,
      paymentStatus,
      paymentId: cfPaymentDetails?.id || null,
      notes: finalNotes,
      upiId: paymentMethod === "HdfcUpi" ? HDFC_COUNTER_VPA : upiId,
      upiQrCodeUrl: paymentMethod === "CashfreeQR"
        ? ""
        : paymentMethod === "HdfcUpi"
        ? hdfcQrCodeUrl
        : upiQrCodeUrl,
      upiPayUri: paymentMethod === "HdfcUpi" ? hdfcUpiPayUri : upiPayUri,
      invoicePublicUrl,
    };

    setGeneratedInvoice(invoiceData);
    setInvoiceModalOpen(true);
  };


  // ─── ELEGANT, 100% UNICODE-SAFE WHATSAPP MESSAGE BUILDER (NO BROKEN GLYPHS) ───
  const createWhatsAppMessage = (
    items: BillItem[],
    invNum: string,
    totalWt: number,
    totAmt: number,
    name: string,
    linkUrl: string,
    notes?: string,
    style: "executive" | "receipt" | "compact" = "executive"
  ) => {
    const cName = name.trim() || "Customer";
    const wtText = totalWt < 0.01 ? `${totalWt} Kg` : `${totalWt.toFixed(2)} Kg`;
    const amtFormatted = totAmt.toLocaleString("en-IN");

    if (style === "receipt") {
      let itemLines = "";
      items.forEach((item) => {
        const itemWt = item.weightKg < 0.01 ? `${item.weightKg} Kg` : `${item.weightKg.toFixed(2)} Kg`;
        itemLines += `• ${item.name}\n  ${itemWt} @ Rs. ${item.pricePerKg}/Kg = Rs. ${item.total.toLocaleString("en-IN")}\n`;
      });

      return `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${cName}*, here is your harvest invoice:

\`\`\`
================================
     URBAN TROUT RECEIPT        
================================
Invoice : #${invNum}
Date    : ${new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}

Items:
${itemLines.trimEnd()}
--------------------------------
Total Weight : ${wtText}
Total Amount : Rs. ${amtFormatted}
================================
STATUS: Awaiting Remote Payment
\`\`\`

*Tap below to pay securely:*
${linkUrl}

_(Supports Google Pay, PhonePe, Paytm, J&K Bank mPay & All UPI Apps)_
${notes ? `\n> *Note:* ${notes}\n` : ""}
- Amount is locked to ensure exact billing.
- Order is confirmed automatically once paid.

*Farm Helpline:* +91 84910 06127
Naseem Bagh / Malabagh, Srinagar`;
    }

    if (style === "compact") {
      const mainItem = items.length === 1
        ? `${items[0].name} (${wtText})`
        : `${items.map((i) => i.name).join(", ")} (${wtText})`;

      return `*URBAN TROUT — FRESH TROUT DELIVERY*
_Srinagar, Kashmir_

Hi *${cName}*, your fresh harvest order is ready:

- *Invoice:* #${invNum}
- *Items:* ${mainItem}
- *Total Amount:* *Rs. ${amtFormatted}*
${notes ? `- *Delivery Note:* ${notes}\n` : ""}
*Click here to pay securely:*
${linkUrl}

_(Pay via Google Pay / PhonePe / Paytm / J&K Bank mPay / Any UPI App)_
Your payment confirms automatically without screenshots.

*Farm Helpline:* +91 84910 06127`;
    }

    // Default: Executive Minimalist (Most elegant, highest contrast, 100% clean to the eye)
    let itemLines = "";
    items.forEach((item) => {
      const itemWt = item.weightKg < 0.01 ? `${item.weightKg} Kg` : `${item.weightKg.toFixed(2)} Kg`;
      itemLines += `  • ${item.name}: ${itemWt} @ Rs. ${item.pricePerKg}/Kg = Rs. ${item.total.toLocaleString("en-IN")}\n`;
    });

    return `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${cName}*,
Thank you for your order! Your freshly harvested trout is packed and ready for dispatch.

*ORDER & INVOICE SUMMARY*
- *Invoice Ref:* #${invNum}
- *Items Ordered:*
${itemLines.trimEnd()}
- *Total Harvest Weight:* ${wtText}
- *Total Amount Payable:* *Rs. ${amtFormatted}*
${notes ? `- *Delivery Note:* ${notes}\n` : ""}
*TAP TO PAY SECURELY*
${linkUrl}

> *Amount Locked:* Rs. ${amtFormatted} (Exact billing)
> *Instant Confirmation:* Payment verifies automatically via Google Pay, PhonePe, Paytm, J&K Bank mPay, or any UPI app. No screenshot required.

*Urban Trout Farm Helpline:* +91 84910 06127
Naseem Bagh / Malabagh, Srinagar`;
  };

  // Re-generate WhatsApp message whenever the user switches message style
  useEffect(() => {
    if (cfLinkData?.short_url && cfLinkData?.orderRef) {
      const itemsForMsg: BillItem[] = isCustomAmountMode
        ? [
            {
              id: "direct-amount",
              name: customNote.trim() || "Counter Direct Sale",
              pricePerKg: grandTotal,
              weightKg: 1.0,
              total: grandTotal,
              unit: "Item",
            },
          ]
        : billItems;
      const updated = createWhatsAppMessage(
        itemsForMsg,
        cfLinkData.orderRef,
        totalWeight,
        grandTotal,
        customerName,
        cfLinkData.short_url,
        customerNotes,
        waMessageStyle
      );
      setCfLinkData((prev) => (prev ? { ...prev, waMessage: updated } : null));
    }
  }, [waMessageStyle]);

  // ─── 100% UNIVERSAL CLEAN WHATSAPP MESSAGE WITH OPTIONAL CASHFREE LINK ───
  const handleShareWhatsApp = async () => {
    if (!generatedInvoice) return;

    let itemLines = "";
    generatedInvoice.items.forEach((item: BillItem) => {
      const itemWt = item.weightKg < 0.01 ? `${item.weightKg} Kg` : `${item.weightKg.toFixed(2)} Kg`;
      itemLines += `  • ${item.name}: ${itemWt} @ Rs. ${item.pricePerKg}/Kg = Rs. ${item.total.toLocaleString("en-IN")}\n`;
    });

    let paymentLinkText = "";
    // If unpaid and customer needs to pay remotely, generate locked single-use Cashfree link
    if (generatedInvoice.paymentStatus !== "PAID" && generatedInvoice.grandTotal > 0) {
      try {
        const cleanPhone = customerPhone.replace(/\D/g, "").slice(-10);
        const plRes = await adminFetch("/api/cashfree/payment-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: generatedInvoice.grandTotal,
            customerName: generatedInvoice.customerName || "Customer",
            customerPhone: cleanPhone,
            orderRef: generatedInvoice.invoiceNumber,
            description: `${generatedInvoice.totalWeight.toFixed(2)} Kg Trout (#${generatedInvoice.invoiceNumber})`,
          }),
        });
        const plData = await plRes.json();
        const linkOut = plData?.branded_url || plData?.short_url || plData?.paymentLink?.short_url;
        if (linkOut) {
          paymentLinkText = `*Click below to pay securely:*\n${linkOut}\n\n`;
        }
      } catch (plErr) {
        console.warn("Could not generate inline payment link for WhatsApp:", plErr);
      }
    }

    const statusLine = generatedInvoice.paymentStatus === "PAID"
      ? `*Payment Status:* PAID (via ${generatedInvoice.paymentMethod}${generatedInvoice.paymentId ? `, Ref: ${generatedInvoice.paymentId}` : ""})\n\n`
      : `*Payment Status:* Payment Due\n${paymentLinkText ? paymentLinkText : `*Pay via UPI ID:* ${generatedInvoice.upiId}\n\n`}`;

    const wtText = generatedInvoice.totalWeight < 0.01 ? `${generatedInvoice.totalWeight} Kg` : `${generatedInvoice.totalWeight.toFixed(2)} Kg`;

    const msg = `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${generatedInvoice.customerName}*,
Thank you for choosing Urban Trout! Here is your harvest invoice:

*INVOICE DETAILS*
- *Invoice No:* ${generatedInvoice.invoiceNumber}
- *Date:* ${generatedInvoice.date}
- *Items Ordered:*
${itemLines.trimEnd()}
- *Total Harvest Weight:* ${wtText}
- *Total Amount Payable:* *Rs. ${generatedInvoice.grandTotal.toLocaleString("en-IN")}*

${statusLine}*View & Download Invoice:*
${generatedInvoice.invoicePublicUrl}

*Urban Trout Farm Helpline:* +91 84910 06127
Naseem Bagh / Malabagh, Srinagar`;

    const encoded = encodeURIComponent(msg);
    const phoneParam = customerPhone.replace(/\D/g, "").slice(-10);
    const url = phoneParam.length === 10 ? `https://wa.me/91${phoneParam}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
    window.open(url, "_blank");
  };

  // ─── 1-CLICK SEND LOCKED CASHFREE PAYMENT LINK ON WHATSAPP (HOME DELIVERY) ───
  const handleSendWhatsAppPaymentLink = async () => {
    if (isCustomAmountMode) {
      if (grandTotal <= 0) {
        alert("Please enter a valid amount greater than ₹0.");
        return;
      }
    } else if (billItems.length === 0 || grandTotal <= 0) {
      alert("Please add items to the bill with a valid weight.");
      return;
    }
    const cleanPhone = customerPhone.replace(/\D/g, "").slice(-10);
    if (!cleanPhone || cleanPhone.length !== 10) {
      alert("Please enter a valid 10-digit customer WhatsApp mobile number in Section 2.");
      return;
    }

    const effectiveBillItems: BillItem[] = isCustomAmountMode
      ? [
          {
            id: "direct-amount",
            name: customNote.trim() || "Counter Direct Sale",
            pricePerKg: grandTotal,
            weightKg: 1.0,
            total: grandTotal,
            unit: "Item",
          },
        ]
      : billItems;

    setCfLinkLoading(true);
    setCfLinkError(null);
    try {
      const shortDigits = Math.floor(1000 + Math.random() * 9000).toString();
      const invoiceNumber = `UT-INV-${shortDigits}`;
      const itemsSummary = effectiveBillItems
        .map((b) => (isCustomAmountMode ? b.name : `${b.weightKg} Kg ${b.name}`))
        .join(", ");

      const res = await adminFetch("/api/cashfree/payment-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: grandTotal,
          customerName: customerName.trim() || "Customer",
          customerPhone: cleanPhone,
          orderRef: invoiceNumber,
          invoiceId: invoiceNumber,
          description: itemsSummary,
          notes: {
            items_summary: itemsSummary,
            note: customerNotes ? `Delivery: ${customerNotes}` : (isCustomAmountMode ? "Direct QR Payment" : "POS Billing Home Delivery"),
          },
        }),
      });

      const data = await res.json();
      const short_url = data?.branded_url || data?.short_url || data?.paymentLink?.short_url;
      const id = data?.id || data?.paymentLink?.id;
      if (!data?.success || !short_url || !id) {
        throw new Error(data?.error || "Failed to generate Cashfree payment link");
      }

      const waMsg = createWhatsAppMessage(
        effectiveBillItems,
        invoiceNumber,
        totalWeight,
        grandTotal,
        customerName,
        short_url,
        customerNotes,
        waMessageStyle
      );

      setCfLinkData({
        short_url,
        id,
        orderRef: invoiceNumber,
        amount: grandTotal,
        waMessage: waMsg,
      });

      // Open WhatsApp chat in new window
      const encoded = encodeURIComponent(waMsg);
      window.open(`https://wa.me/91${cleanPhone}?text=${encoded}`, "_blank");

      // Auto-save Invoice to DB with status PAYMENT DUE
      const invoicePayload = {
        num: invoiceNumber,
        name: customerName.trim() || "Valued Customer",
        phone: cleanPhone,
        items: effectiveBillItems.map((i) => ({ n: i.name, w: i.weightKg, r: i.pricePerKg, t: i.total })),
        tw: totalWeight,
        tot: grandTotal,
        notes: customerNotes,
        paymentMethod: "Cashfree Link (Home Delivery)",
        paymentStatus: "PAYMENT DUE",
        paymentId: null,
        paymentLinkId: id,
        paymentLinkUrl: short_url,
        ts: Date.now(),
      };

      adminFetch("/api/invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId: shortDigits, data: invoicePayload }),
      }).catch(() => {});

      playSuccessChime();
    } catch (err: any) {
      setCfLinkError(err.message || "Failed to generate payment link.");
    } finally {
      setCfLinkLoading(false);
    }
  };

  const handleReset = () => {
    // If an active dynamic QR was on screen, expire/close it so nobody can pay for an abandoned bill
    if (cfQrId) {
      adminFetch(`/api/cashfree/pos-qr?qr_id=${encodeURIComponent(cfQrId)}`, { method: "DELETE" }).catch(() => {});
    }
    // If an active WhatsApp link was on screen, cancel/expire it
    if (cfLinkData?.id) {
      adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(cfLinkData.id)}`, { method: "DELETE" }).catch(() => {});
    }

    setCustomerName("");
    setCustomerPhone("");
    setCustomerNotes("");
    setCurrentWeight("");
    setCustomAmount("");
    setCustomNote("");
    setPosInputMode("scale");
    setCfQrId(null);
    setCfQrImageUrl(null);
    setCfPosShortUrl(null);
    setCfPosCopied(false);
    setCfPaid(false);
    setCfPaymentDetails(null);
    setLastGeneratedAmount(0);
    setCfQrError(null);
    setCfLinkData(null);
    setCfLinkCopied(false);
    setCfLinkMsgCopied(false);
    setCfLinkError(null);
    setSoundboxPaid(false);
    setSoundboxQrGenerated(false);
    setLastSoundboxAmount(0);
    setHdfcPaid(false);
    setHdfcQrGenerated(false);
    setLastHdfcAmount(0);
    setShowInlineQr(false);
    setEnlargeQrModal(false);
    const prods = getInitialProducts();
    const defaultProd = prods.find((p) => p.id === "gutted-trout") || prods[0] || DEFAULT_PRODUCTS[0];
    setSelectedProductId(defaultProd.id);
    setBillItems([
      {
        id: defaultProd.id,
        name: defaultProd.name,
        pricePerKg: defaultProd.pricePerKg,
        weightKg: 0,
        total: 0,
        unit: "Kg",
      },
    ]);
    try {
      localStorage.removeItem("ut_pos_billing_active_draft_v1");
    } catch (_) {}
  };

  // 1-Click Explicit Cancellation & Expiry of Counter Cashfree QR
  const handleCancelActiveQr = async () => {
    if (!cfQrId) return;
    try {
      await adminFetch(`/api/cashfree/pos-qr?qr_id=${encodeURIComponent(cfQrId)}`, { method: "DELETE" });
    } catch (_) {}
    setCfQrId(null);
    setCfQrImageUrl(null);
    setCfPosShortUrl(null);
    setCfPosCopied(false);
    setLastGeneratedAmount(0);
    setCfQrError(null);
    alert("Cashfree 1-Tap payment link closed & expired. Customer can no longer pay via this link.");
  };

  // 1-Click Explicit Cancellation & Expiry of Counter WhatsApp Link
  const handleCancelActiveWhatsAppLink = async () => {
    if (!cfLinkData) return;
    try {
      if (cfLinkData.id) {
        await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(cfLinkData.id)}`, { method: "DELETE" });
      }
      if (cfLinkData.orderRef) {
        await adminFetch(`/api/invoice?id=${encodeURIComponent(cfLinkData.orderRef)}`, { method: "DELETE" });
      }
    } catch (_) {}
    setCfLinkData(null);
    setCfLinkError(null);
    fetchRemoteOrders();
    alert("WhatsApp Payment Link cancelled & expired on Cashfree. Customer cannot pay on this link anymore.");
  };

  // ─── PUSH BARGAINED DEAL FROM DEAL DESK INTO ACTIVE POS BILL ───
  const handlePushDealToBill = (deal: {
    productId: string;
    productName: string;
    weightKg: number;
    dealRatePerKg: number;
    dealTotal: number;
    standardRatePerKg: number;
    discountAmount: number;
    customerName: string;
    customerPhone: string;
    items?: Array<{
      productId: string;
      productName: string;
      weightKg: number;
      dealRatePerKg: number;
      dealTotal: number;
      standardRatePerKg: number;
      discountAmount: number;
    }>;
  }) => {
    if (deal.customerName) setCustomerName(deal.customerName);
    if (deal.customerPhone) setCustomerPhone(deal.customerPhone);

    if (deal.items && deal.items.length > 0) {
      setBillItems(
        deal.items.map((it, idx) => ({
          id: `${it.productId}-deal-${Date.now().toString().slice(-4)}-${idx}`,
          name: it.productName,
          pricePerKg: it.dealRatePerKg,
          weightKg: it.weightKg,
          total: it.dealTotal,
          unit: "Kg",
        }))
      );
      setSelectedProductId(deal.items[0].productId);
      setCurrentWeight(String(deal.items[0].weightKg));
    } else {
      setSelectedProductId(deal.productId);
      setCurrentWeight(String(deal.weightKg));
      setBillItems([
        {
          id: `${deal.productId}-deal-${Date.now().toString().slice(-4)}`,
          name: deal.productName,
          pricePerKg: deal.dealRatePerKg,
          weightKg: deal.weightKg,
          total: deal.dealTotal,
          unit: "Kg",
        },
      ]);
    }

    setActiveTab("pos");
  };

  // Helper: Strictly identify WhatsApp / Cashfree link remote orders
  const isWhatsAppOrder = (o: any) => {
    const linkId = getOrderPaymentLinkId(o);
    const pMethod = String(getOrderPaymentMethod(o) || "").toLowerCase();
    const linkUrl = Boolean(o?.data?.paymentLinkUrl || o?.paymentLinkUrl);
    return Boolean(
      linkId ||
      linkUrl ||
      pMethod.includes("cashfree") ||
      pMethod.includes("razorpay") ||
      pMethod.includes("whatsapp") ||
      pMethod.includes("delivery") ||
      pMethod.includes("link") ||
      pMethod.includes("jk") ||
      pMethod.includes("jkb") ||
      pMethod.includes("mpay")
    );
  };

  // ─── FETCH & SYNC ALL INVOICES & REMOTE ORDERS ───
  const fetchRemoteOrders = async () => {
    setRemoteLoading(true);
    try {
      const res = await adminFetch("/api/invoice");
      const data = await res.json();
      if (data?.success && Array.isArray(data.invoices)) {
        setRemoteOrders(data.invoices);
      }
    } catch (e) {
      console.warn("Error fetching remote orders:", e);
    } finally {
      setRemoteLoading(false);
    }
  };

  // Load remote orders on mount
  useEffect(() => {
    fetchRemoteOrders();
  }, []);

  // Background auto-poller when viewing Invoices & Remote Orders tab (every 12s, active & visible tab only)
  useEffect(() => {
    if (activeTab !== "remote_orders") return;

    const interval = setInterval(async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      try {
        const res = await adminFetch("/api/invoice");
        const data = await res.json();
        if (data?.success && Array.isArray(data.invoices)) {
          setRemoteOrders((prevOrders) => {
            const newOrders = data.invoices;
            newOrders.forEach((newOrd: any) => {
              const oldOrd = prevOrders.find((p) => p.id === newOrd.id);
              if (
                oldOrd &&
                oldOrd.data?.paymentStatus !== "PAID" &&
                newOrd.data?.paymentStatus === "PAID"
              ) {
                // Customer paid remotely! Sound announcement
                playSuccessChime();
                speakPaymentAnnouncement(newOrd.data?.tot || newOrd.tot, "Invoice Link", newOrd.data?.name || newOrd.name);
              }
            });
            return newOrders;
          });
        }
      } catch (_) {}
    }, 12000);

    return () => clearInterval(interval);
  }, [activeTab]);

  // ─── CHECK STATUS FOR SPECIFIC REMOTE ORDER VIA CASHFREE ───
  const handleCheckRemoteOrderStatus = async (order: any) => {
    const linkId = order.data?.paymentLinkId;
    if (!linkId) {
      alert("This order does not have a linked Cashfree payment link ID.");
      return;
    }

    setCheckingOrderId(order.id);
    try {
      const res = await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(linkId)}`);
      const data = await res.json();
      if (!data?.success) {
        alert(`Status check failed: ${data?.error || "Unknown error"}`);
        return;
      }

      if (data.paid || data.status === "paid") {
        const paymentId = data.payment?.id || `cf_${Date.now()}`;

        // 1. Mark as PAID in Supabase invoices
        await adminFetch("/api/invoice", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            invoiceId: order.id,
            paymentStatus: "PAID",
            paymentId,
            paymentMethod: "Cashfree Link (Verified)",
          }),
        });

        // 2. Play chime and voice announcement (Vending log is maintained manually by staff)
        playSuccessChime();
        speakPaymentAnnouncement(order.data.tot, "WhatsApp Link", order.data.name);

        await fetchRemoteOrders();
        alert(`🎉 Payment Confirmed! ₹${Number(order.data.tot).toLocaleString("en-IN")} received from ${order.data.name}.`);
      } else {
        alert(`⏳ Customer has NOT paid yet (Cashfree link status: "${data.status}").`);
      }
    } catch (err: any) {
      alert(`Could not verify status: ${err.message}`);
    } finally {
      setCheckingOrderId(null);
    }
  };

  // ─── MARK ORDER PAID MANUALLY (CASH ON DELIVERY / BANK TRANSFER) ───
  const handleMarkManualPaid = async (order: any, mode: string, manualNotes?: string) => {
    try {
      const paymentId = `MANUAL-${Date.now().toString().slice(-6)}`;
      await adminFetch("/api/invoice", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: order.id,
          paymentStatus: "PAID",
          paymentId,
          paymentMethod: mode,
          notes: manualNotes
            ? `${order.data?.notes || ""} | ${manualNotes}`.trim()
            : order.data?.notes,
        }),
      });

      // Vending log is maintained manually by staff at the counter — do not auto-insert.
      playSuccessChime();
      speakPaymentAnnouncement(order.data?.tot, mode.includes("Cash") ? "Cash" : "Soundbox", order.data?.name);

      await fetchRemoteOrders();
      setManualPayModal(null);
    } catch (err: any) {
      alert(`Failed to update status: ${err.message}`);
    }
  };

  // ─── ROBUST GETTERS FOR REMOTE ORDER INVOICES ───
  const getOrderName = (o: any) => o?.data?.name ?? o?.name ?? "Valued Customer";
  const getOrderPhone = (o: any) => o?.data?.phone ?? o?.phone ?? "";
  const getOrderTotal = (o: any) => Number(o?.data?.tot ?? o?.tot ?? 0);
  const getOrderWeight = (o: any) => Number(o?.data?.tw ?? o?.tw ?? 0);
  const getOrderStatus = (o: any) => String(o?.data?.paymentStatus ?? o?.paymentStatus ?? "PAYMENT DUE").toUpperCase();
  const getOrderNum = (o: any) => o?.data?.num ?? o?.num ?? `UT-INV-${o?.id}`;
  const getOrderPaymentLinkId = (o: any) => o?.data?.paymentLinkId ?? o?.paymentLinkId ?? null;
  const getOrderItems = (o: any) => (Array.isArray(o?.data?.items) ? o.data.items : Array.isArray(o?.items) ? o.items : []);
  const getOrderNotes = (o: any) => o?.data?.notes ?? o?.notes ?? "";
  const getOrderPaymentMethod = (o: any) => o?.data?.paymentMethod ?? o?.paymentMethod ?? "";
  const getOrderPaymentId = (o: any) => o?.data?.paymentId ?? o?.paymentId ?? "";

  // ─── CANCEL / REMOVE REMOTE ORDER & EXPIRE LINK ───
  const handleDeleteRemoteOrder = async (order: any, skipConfirm = false) => {
    const invNum = getOrderNum(order);
    const cName = getOrderName(order);
    if (
      !skipConfirm &&
      !confirm(`Are you sure you want to cancel and remove Order #${invNum} (${cName})?\n\nThis will permanently expire the Cashfree payment link so the customer cannot pay again.`)
    ) {
      return;
    }

    setDeletingOrderId(order.id);
    // Optimistically remove from state immediately
    setRemoteOrders((prev) => prev.filter((o) => o.id !== order.id && getOrderNum(o) !== invNum));

    try {
      const res = await adminFetch(`/api/invoice?id=${encodeURIComponent(order.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!data?.success) {
        alert(`Could not delete order: ${data?.error || "Unknown error"}`);
      }
      await fetchRemoteOrders();
    } catch (err: any) {
      alert(`Could not delete order: ${err.message}`);
      await fetchRemoteOrders();
    } finally {
      setDeletingOrderId(null);
    }
  };

  // ─── COPY CLEAN PUBLIC INVOICE LINK (e.g. https://urbantrout.in/invoice/UT-INV-XXXX) ───
  const handleCopyInvoiceLink = (order: any) => {
    const invNum = getOrderNum(order);
    const origin = typeof window !== "undefined" && window.location.origin
      ? window.location.origin
      : "https://urbantrout.in";
    const invoiceUrl = `${origin}/invoice/${invNum}`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(invoiceUrl);
    }
    setCopiedInvoiceId(order.id);
    setTimeout(() => setCopiedInvoiceId(null), 2500);
  };

  // ─── EXPIRE INVOICE LINK EARLY (BEFORE 48 HOURS) ───
  const handleExpireInvoiceEarly = async (order: any, skipConfirm = false) => {
    const invNum = getOrderNum(order);
    const cName = getOrderName(order);
    if (
      !skipConfirm &&
      !confirm(`Expire invoice link #${invNum} (${cName}) early?\n\nCustomers attempting to view or pay via this link will immediately see the 'Invoice Link Expired' notice.`)
    ) {
      return;
    }

    try {
      await adminFetch("/api/invoice", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: order.id,
          isExpired: true,
        }),
      });

      setRemoteOrders((prev) =>
        prev.map((o) =>
          o.id === order.id ? { ...o, isExpired: true, data: { ...o.data, isExpired: true } } : o
        )
      );
      await fetchRemoteOrders();
    } catch (err: any) {
      alert(`Failed to expire invoice: ${err.message || err}`);
    }
  };

  // ─── REACTIVATE / UNEXPIRE INVOICE LINK (RESETS 48-HOUR TIMER) ───
  const handleReactivateInvoice = async (order: any) => {
    const invNum = getOrderNum(order);
    try {
      await adminFetch("/api/invoice", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: order.id,
          reactivate: true,
        }),
      });

      setRemoteOrders((prev) =>
        prev.map((o) =>
          o.id === order.id
            ? { ...o, isExpired: false, data: { ...o.data, isExpired: false, ts: Date.now() } }
            : o
        )
      );
      await fetchRemoteOrders();
      alert(`Invoice #${invNum} reactivated! The 48-hour validity timer has been reset.`);
    } catch (err: any) {
      alert(`Failed to reactivate invoice: ${err.message || err}`);
    }
  };

  // ─── 1-CLICK QUICK STATUS UPDATE (PAID / PAYMENT DUE / REFUND DUE) ───
  const handleQuickUpdateStatus = async (order: any, newStatus: "PAID" | "PAYMENT DUE" | "REFUND DUE") => {
    try {
      const isPaid = newStatus === "PAID";
      await adminFetch("/api/invoice", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: order.id,
          paymentStatus: newStatus,
          paymentMethod: isPaid ? (order.data?.paymentMethod || "Direct Settlement / Verified") : order.data?.paymentMethod,
        }),
      });

      if (isPaid) {
        playSuccessChime();
        speakPaymentAnnouncement(order.data?.tot || order.tot, "Verified", order.data?.name || order.name);
      }

      setRemoteOrders((prev) =>
        prev.map((o) => {
          if (o.id === order.id) {
            const tot = getOrderTotal(o);
            return {
              ...o,
              paymentStatus: newStatus,
              data: {
                ...o.data,
                paymentStatus: newStatus,
                paidAmount: isPaid ? tot : 0,
                balanceAmount: isPaid ? 0 : tot,
              },
            };
          }
          return o;
        })
      );
      await fetchRemoteOrders();
    } catch (err: any) {
      alert(`Failed to update status: ${err.message || err}`);
    }
  };

  // ─── 1-CLICK DISPATCH TICKET FOR DELIVERY BOY ───
  const handleDispatchToDeliveryBoy = (order: any) => {
    const isPaid = getOrderStatus(order) === "PAID";
    const items = getOrderItems(order);
    const itemsText =
      items.length > 0
        ? items.map((i: any) => `${i.w} Kg ${i.n}`).join(", ")
        : `${getOrderWeight(order) || 1.0} Kg Trout`;

    const invNum = getOrderNum(order);
    const cName = getOrderName(order);
    const phone = getOrderPhone(order);
    const notes = getOrderNotes(order);
    const tw = getOrderWeight(order);
    const tot = getOrderTotal(order);
    const mode = getOrderPaymentMethod(order);

    const ticket = `*URBAN TROUT - DELIVERY DISPATCH TICKET*
━━━━━━━━━━━━━━━━━━━━━━━
• *Order Ref:* #${invNum}
• *Customer:* ${cName}
• *Contact:* +91 ${phone || "N/A"}
• *Delivery Note / Address:* ${notes || "Standard Delivery"}
━━━━━━━━━━━━━━━━━━━━━━━
• *Items:* ${itemsText}
• *Total Weight:* ${tw ? tw.toFixed(2) : "1.00"} Kg
• *Billing Amount:* Rs. ${tot.toLocaleString("en-IN")}
• *Payment Status:* ${isPaid ? "[ALREADY PAID - DO NOT COLLECT CASH]" : "[PAYMENT DUE - COLLECT ON DELIVERY]"}
${mode ? `• *Channel:* ${mode}\n` : ""}━━━━━━━━━━━━━━━━━━━━━━━
*Farm Location:* Naseem Bagh / Malabagh, Srinagar
*Dispatch Time:* ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })}`;

    navigator.clipboard.writeText(ticket);
    setCopiedTicketId(order.id);
    setTimeout(() => setCopiedTicketId(null), 2500);

    const enc = encodeURIComponent(ticket);
    window.open(`https://wa.me/?text=${enc}`, "_blank");
  };

  // ─── SEND GOOGLE REVIEW REQUEST (WhatsApp) ───
  const handleSendReview = (order: any) => {
    const cName = getOrderName(order);
    const cleanPhone = String(getOrderPhone(order)).replace(/\D/g, "").slice(-10);
    const reviewUrl = googleReviewUrl || "https://g.page/r/CTVKEpV62HMmECE/review";

    const msg = `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${cName}*,

Thank you for choosing *Urban Trout*! We hope you loved your fresh trout. 🐟

Your feedback is truly important to us and helps our local farm grow. If you enjoyed our quality & service, we would be grateful for a quick *5-star review* on Google — your review can even get *featured in the Testimonials section on urbantrout.in*! 🌟

*Leave a 5-Star Review on Google:*
${reviewUrl}

Thank you for your support!
_Warm regards,_
*Urban Trout Team, Srinagar*`;

    // 1. Copy to clipboard
    try {
      navigator.clipboard.writeText(msg);
    } catch (_) {}

    // 2. Open WhatsApp with pre-filled message
    const enc = encodeURIComponent(msg);
    const url = cleanPhone.length === 10
      ? `https://wa.me/91${cleanPhone}?text=${enc}`
      : `https://wa.me/?text=${enc}`;
    window.open(url, "_blank");

    // Track as sent
    const newSent = new Set(reviewSentIds);
    newSent.add(order.id);
    setReviewSentIds(newSent);
    try {
      localStorage.setItem("ut_review_sent_ids", JSON.stringify([...newSent]));
    } catch (_) {}
  };

  // ─── SEND PAYMENT REMINDER (WhatsApp) ───
  const handleSendReminder = (order: any) => {
    const cName = getOrderName(order);
    const cleanPhone = String(getOrderPhone(order)).replace(/\D/g, "").slice(-10);
    const invNum = getOrderNum(order);
    const tot = getOrderTotal(order);
    const payUrl = order.data?.paymentLinkUrl || order.paymentLinkUrl || order.data?.invoiceUrl || "";
    const pMethod = String(getOrderPaymentMethod(order) || "").toLowerCase();
    const isJkBank = pMethod.includes("jk") || pMethod.includes("jkb");
    const jkData = order.data?.jkBankDetails || {};
    const orderUpi = jkData.upiId || order.data?.upiId || upiId;

    let paySection = "";
    if (isJkBank) {
      const accNum = jkData.accountNumber || jkBankAccountNumber || "0724010100000499";
      const ifsc = jkData.ifsc || jkBankIfsc || "JAKA0MALBAG";
      const cleanBillUrl = payUrl.split("?")[0];

      paySection = `*Payment Details (J&K Bank):*
• *UPI ID:* ${orderUpi}
• *A/C No:* ${accNum} (IFSC: ${ifsc})
${cleanBillUrl ? `• *View Bill & QR:* ${cleanBillUrl}\n` : ""}`;
    } else if (payUrl) {
      const cleanBillUrl = payUrl.split("?")[0];
      paySection = `*Pay Securely Online:*\n${cleanBillUrl}\n`;
    }

    const msg = `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${cName}*,
Gentle reminder regarding order *#${invNum}* (*Total: Rs. ${tot.toLocaleString("en-IN")}*).

${paySection}Please complete payment so we can dispatch your fresh harvest promptly.
Helpline: +91 84910 06127`;

    // 1. Copy to clipboard
    try {
      navigator.clipboard.writeText(msg);
    } catch (_) {}

    // 2. Open WhatsApp with pre-filled message
    const enc = encodeURIComponent(msg);
    const url = cleanPhone.length === 10
      ? `https://wa.me/91${cleanPhone}?text=${enc}`
      : `https://wa.me/?text=${enc}`;
    window.open(url, "_blank");

    // Mark as reminded
    setReminderSentIds((prev) => new Set([...prev, order.id]));
  };

  // ─── GENERATE NEW REMOTE WHATSAPP BILL & PAYMENT LINK ───
  const handleGenerateNewRemoteBill = async () => {
    if (!remoteBillItems || remoteBillItems.length === 0) {
      alert("Please add at least one item to the bill.");
      return;
    }

    const invalidItem = remoteBillItems.find((i) => (Number(i.weightKg) || 0) <= 0 || (Number(i.dealRate) || 0) <= 0);
    if (invalidItem) {
      alert(`Please enter a valid harvest weight and rate for "${invalidItem.name}".`);
      return;
    }

    const remoteTotalWeight = remoteBillItems.reduce((sum, i) => sum + (Number(i.weightKg) || 0), 0);
    const remoteStandardTotal = remoteBillItems.reduce((sum, i) => sum + (Number(i.standardTotal) || 0), 0);
    const remoteDealTotal = remoteBillItems.reduce((sum, i) => sum + (Number(i.total) || 0), 0);
    const remoteDiscountAmount = Math.max(0, remoteStandardTotal - remoteDealTotal);
    const remoteDiscountPercent = remoteStandardTotal > 0 ? (remoteDiscountAmount / remoteStandardTotal) * 100 : 0;

    if (remoteDealTotal <= 0) {
      alert("Total bill amount must be greater than zero.");
      return;
    }

    setNewRemoteGenerating(true);
    try {
      const billNum = `UT-REM-${Date.now().toString().slice(-5)}`;
      const cleanPhone = newRemotePhone.replace(/\D/g, "").slice(-10);
      const cleanName = newRemoteCustomerName.trim() || "Valued Customer";

      // Persist J&K Bank settings into localStorage
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("ut_jk_bank_account_number", jkBankAccountNumber);
          localStorage.setItem("ut_jk_bank_ifsc", jkBankIfsc);
          localStorage.setItem("ut_jk_bank_account_name", jkBankAccountName);
          localStorage.setItem("ut_jk_bank_branch", jkBankBranch);
        } catch (_) {}
      }

      const origin = typeof window !== "undefined" && window.location.origin
        ? window.location.origin
        : "https://urbantrout.in";

      let payUrl = "";
      let plId: string | null = null;

      // 1. Determine payment method description
      let pMethodLabel = "Cashfree Link (WhatsApp)";
      if (newRemotePaymentMode === "jk_bank") {
        pMethodLabel = "J&K Bank UPI (Instant WhatsApp)";
      } else if (newRemotePaymentMode === "both") {
        pMethodLabel = "J&K Bank + Cashfree Dual (WhatsApp)";
      }

      const itemsSummary = remoteBillItems
        .map((i) => `${i.weightKg.toFixed(2)} Kg ${i.name.split(" ")[0]} (@ ₹${i.dealRate}/Kg)`)
        .join(" + ");

      // 2. If Cashfree is needed ("cashfree" or "both" mode), create Cashfree payment link
      if (newRemotePaymentMode === "cashfree" || newRemotePaymentMode === "both") {
        const res = await adminFetch("/api/cashfree/payment-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: remoteDealTotal,
            customerName: cleanName,
            customerPhone: cleanPhone,
            customerEmail: newRemoteEmail.trim() || undefined,
            orderRef: billNum,
            invoiceId: billNum,
            description: itemsSummary,
            notes: {
              channel: newRemotePaymentMode === "both" ? "DUAL_WHATSAPP_DEAL" : "WHATSAPP_DEAL",
              items_summary: itemsSummary,
              note: newRemoteNotes || `Items: ${itemsSummary}`,
            },
          }),
        });

        const data = await res.json();
        const createdPayUrl = data?.branded_url || data?.short_url || data?.paymentLink?.short_url;
        const createdLinkId = data?.id || data?.paymentLink?.id;
        if (!data.success || !createdPayUrl) {
          throw new Error(data?.error || "Could not generate Cashfree payment link");
        }

        payUrl = createdPayUrl;
        plId = createdLinkId;
      }

      // 3. Build Invoice Payload for Supabase & Digital Public Invoice
      const invoicePayload: any = {
        num: billNum,
        name: cleanName,
        customerName: cleanName,
        phone: cleanPhone,
        customerPhone: cleanPhone,
        email: newRemoteEmail.trim(),
        items: remoteBillItems.map((item) => ({
          n: `${item.name} (Special Agreed Price)`,
          name: `${item.name} (Special Agreed Price)`,
          w: item.weightKg,
          weightKg: item.weightKg,
          r: item.dealRate,
          pricePerKg: item.dealRate,
          t: item.total,
          total: item.total,
          standardRate: item.baseRate,
          standardTotal: item.standardTotal,
          discountAmount: item.discountAmount,
        })),
        tw: remoteTotalWeight,
        totalWeight: remoteTotalWeight,
        tot: remoteDealTotal,
        grandTotal: remoteDealTotal,
        standardTotal: remoteStandardTotal,
        discountAmount: remoteDiscountAmount,
        notes: newRemoteNotes || `Items: ${itemsSummary}`,
        paymentMethod: pMethodLabel,
        paymentStatus: newRemoteInitialStatus,
        paidAmount: newRemoteInitialStatus === "PAID" ? remoteDealTotal : 0,
        balanceAmount: newRemoteInitialStatus === "PAID" ? 0 : remoteDealTotal,
        paymentId: newRemoteInitialStatus === "PAID" ? `MANUAL-${Date.now().toString().slice(-6)}` : null,
        paymentLinkId: plId,
        paymentLinkUrl: payUrl || undefined,
        paymentMode: newRemotePaymentMode,
        upiId: upiId,
        jkBankDetails: {
          accountNumber: jkBankAccountNumber.trim(),
          ifsc: jkBankIfsc.trim(),
          accountName: jkBankAccountName.trim(),
          branch: jkBankBranch.trim(),
          upiId: upiId.trim(),
        },
        ts: Date.now(),
        createdAt: new Date().toISOString(),
      };

      // Clean, short standalone digital invoice URL
      const invoiceUrl = `${origin}/invoice/${billNum}`;
      invoicePayload.invoiceUrl = invoiceUrl;

      // In J&K Bank mode, set payUrl to the clean invoice link
      if (!payUrl) {
        payUrl = invoiceUrl;
        invoicePayload.paymentLinkUrl = invoiceUrl;
      }

      const cleanDigits = billNum.replace(/\D/g, "");

      // 1. Save directly into Supabase 'invoices' table so the link is live immediately
      try {
        await supabase.from("invoices").upsert({
          id: cleanDigits || billNum,
          data: invoicePayload,
          expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
        }, { onConflict: "id" });
      } catch (dbErr) {
        console.warn("Direct Supabase invoice save error:", dbErr);
      }

      // 2. Also sync to /api/invoice
      try {
        await adminFetch("/api/invoice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invoiceId: billNum, data: invoicePayload }),
        });
      } catch (apiErr) {
        console.warn("API invoice sync error:", apiErr);
      }

      // 4. Build tailored, professional, concise WhatsApp template (100% emoji-free to prevent URL encoding corruption)
      let msg = "";
      const discountText = remoteDiscountAmount > 0 ? ` _(Saved Rs. ${remoteDiscountAmount.toLocaleString("en-IN")})_` : "";

      let itemsFormattedText = "";
      if (remoteBillItems.length === 1) {
        const it = remoteBillItems[0];
        itemsFormattedText = `• *Item:* ${it.weightKg.toFixed(2)} Kg ${it.name}\n• *Rate:* Rs. ${it.dealRate}/Kg *(Total: Rs. ${remoteDealTotal.toLocaleString("en-IN")})*${discountText}`;
      } else {
        itemsFormattedText = `*ORDER ITEMS (${remoteBillItems.length}):*\n` +
          remoteBillItems
            .map(
              (it, idx) =>
                `${idx + 1}. *${it.name}*\n   • ${it.weightKg.toFixed(2)} Kg @ Rs. ${it.dealRate}/Kg = *Rs. ${it.total.toLocaleString("en-IN")}*`
            )
            .join("\n") +
          `\n\n• *Total Quantity:* ${remoteTotalWeight.toFixed(2)} Kg\n• *Total Payable:* *Rs. ${remoteDealTotal.toLocaleString("en-IN")}*${discountText}`;
      }

      if (newRemotePaymentMode === "jk_bank") {
        msg = `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${cleanName}*,
Here is your order summary for *#${billNum}*:

${itemsFormattedText}

*PAYMENT DETAILS (J&K Bank)*
• *UPI ID:* ${upiId}
• *A/C No:* ${jkBankAccountNumber || "0724010100000499"}
• *IFSC:* ${jkBankIfsc || "JAKA0MALBAG"}
• *A/C Name:* ${jkBankAccountName || "Urban Trout Aquaculture"}

*View Bill & Scan QR:*
${invoiceUrl}

Please reply with confirmation once transferred.
Helpline: +91 84910 06127`;
      } else if (newRemotePaymentMode === "both") {
        msg = `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${cleanName}*,
Here is your order summary for *#${billNum}*:

${itemsFormattedText}

*1. J&K Bank (Direct Transfer):*
• *UPI ID:* ${upiId}
• *A/C No:* ${jkBankAccountNumber || "0724010100000499"} (IFSC: ${jkBankIfsc || "JAKA0MALBAG"})
• *A/C Name:* ${jkBankAccountName || "Urban Trout Aquaculture"}

*2. Online Gateway (All UPI Apps — GPay / PhonePe / Paytm / mPay):*
${payUrl}

*View Bill & Scan QR:*
${invoiceUrl}

Please reply with confirmation once paid.
Helpline: +91 84910 06127`;
      } else {
        msg = `*URBAN TROUT AQUACULTURE*
_Fresh Himalayan Rainbow Trout · Srinagar_

Dear *${cleanName}*,
Here is your order summary for *#${billNum}*:

${itemsFormattedText}

*Pay Online via 1-Tap UPI (GPay, PhonePe, Paytm, mPay):*
${payUrl}

*View Bill & Download PDF:*
${invoiceUrl}

Order is confirmed automatically upon payment.
Helpline: +91 84910 06127`;
      }

      setNewRemoteGeneratedData({
        billNum,
        payUrl,
        invoiceUrl,
        message: msg,
        total: remoteDealTotal,
        phone: cleanPhone,
        email: newRemoteEmail.trim(),
        mode: newRemotePaymentMode,
      });

      // Refresh orders list so card appears in background
      await fetchRemoteOrders();
    } catch (err: any) {
      alert("Error generating bill: " + (err.message || err));
    } finally {
      setNewRemoteGenerating(false);
    }
  };

  // ─── SAVE EDITED CUSTOMER DETAILS (NAME, PHONE, NOTES/ADDRESS) ───
  const handleSaveEditCustomer = async () => {
    if (!editCustomerModal) return;
    setEditCustomerSaving(true);
    try {
      const cleanPhone = editCustomerPhone.trim().replace(/\D/g, "").slice(-10);
      const cleanName = editCustomerName.trim() || "Valued Customer";

      const res = await adminFetch("/api/invoice", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: editCustomerModal.id,
          name: cleanName,
          customerName: cleanName,
          phone: cleanPhone,
          customerPhone: cleanPhone,
          address: editCustomerAddress.trim(),
          notes: editCustomerAddress.trim() || editCustomerModal.data?.notes,
        }),
      });

      const data = await res.json();
      if (!data?.success) {
        throw new Error(data?.error || "Failed to update customer details");
      }

      // Update local state in remoteOrders immediately
      setRemoteOrders((prev) =>
        prev.map((o) =>
          o.id === editCustomerModal.id
            ? {
                ...o,
                data: {
                  ...o.data,
                  name: cleanName,
                  customerName: cleanName,
                  phone: cleanPhone,
                  customerPhone: cleanPhone,
                  address: editCustomerAddress.trim(),
                  notes: editCustomerAddress.trim() || o.data?.notes,
                },
              }
            : o
        )
      );

      setEditCustomerModal(null);
    } catch (err: any) {
      alert("Could not update customer: " + (err.message || err));
    } finally {
      setEditCustomerSaving(false);
    }
  };


  // ─── EXPIRY CHECKER & KPI CALCULATIONS FOR INVOICES & REMOTE ORDERS ───
  const isOrderExpired = useCallback((o: any) => {
    if (o?.data?.isExpired || o?.isExpired) return true;
    const status = getOrderStatus(o);
    if (status === "PAID") return false;
    const ts = o?.data?.ts || (o?.created_at ? new Date(o.created_at).getTime() : 0);
    if (!ts) return false;
    return (Date.now() - ts) > 48 * 60 * 60 * 1000;
  }, []);

  const {
    pendingRemoteOrders,
    paidRemoteOrders,
    expiredRemoteOrders,
    pendingRemoteCount,
    pendingRemoteAmount,
    paidRemoteAmount,
    expiredRemoteCount,
  } = useMemo(() => {
    const pending = remoteOrders.filter((o) => getOrderStatus(o) !== "PAID" && !isOrderExpired(o));
    const paid = remoteOrders.filter((o) => getOrderStatus(o) === "PAID");
    const expired = remoteOrders.filter((o) => isOrderExpired(o));
    return {
      pendingRemoteOrders: pending,
      paidRemoteOrders: paid,
      expiredRemoteOrders: expired,
      pendingRemoteCount: pending.length,
      pendingRemoteAmount: pending.reduce((sum, o) => sum + getOrderTotal(o), 0),
      paidRemoteAmount: paid.reduce((sum, o) => sum + getOrderTotal(o), 0),
      expiredRemoteCount: expired.length,
    };
  }, [remoteOrders, isOrderExpired]);

  const filteredRemoteOrders = useMemo(() => {
    return remoteOrders.filter((o) => {
      const status = getOrderStatus(o);
      const isExp = isOrderExpired(o);
      const isWa = isWhatsAppOrder(o);
      const isCw = !isWa;

      if (remoteFilter === "pending" && (status === "PAID" || isExp)) return false;
      if (remoteFilter === "paid" && status !== "PAID") return false;
      if (remoteFilter === "expired" && !isExp) return false;
      if (remoteFilter === "whatsapp" && !isWa) return false;
      if (remoteFilter === "catch_weight" && !isCw) return false;

      if (remoteSearch.trim()) {
        const q = remoteSearch.toLowerCase();
        const name = getOrderName(o).toLowerCase();
        const phone = getOrderPhone(o).toLowerCase();
        const invNum = getOrderNum(o).toLowerCase();
        if (!name.includes(q) && !phone.includes(q) && !invNum.includes(q)) return false;
      }
      return true;
    });
  }, [remoteOrders, remoteFilter, remoteSearch]);

  const [remoteOrdersPage, setRemoteOrdersPage] = useState(1);

  useEffect(() => {
    setRemoteOrdersPage(1);
  }, [remoteFilter, remoteSearch]);

  const paginatedRemoteOrders = useMemo(() => {
    const start = (remoteOrdersPage - 1) * 50;
    return filteredRemoteOrders.slice(start, start + 50);
  }, [filteredRemoteOrders, remoteOrdersPage]);

  return (
    <>
    <StackRecedeSurface className="px-2.5 pt-1.5 pb-28 sm:px-4 sm:pt-2 sm:pb-8 max-w-7xl mx-auto space-y-2.5">

      {/* ─── MOBILE COMPACT TAB BAR (< sm) ─── */}
      <div className="grid grid-cols-5 gap-1 p-1 bg-[#0a0a0a] border border-[#222222] rounded-xl sm:hidden text-center">
        <button
          type="button"
          onClick={() => setActiveTab("pos")}
          className={`py-1.5 px-1 rounded-lg text-xs transition-colors flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            activeTab === "pos"
              ? "bg-[#161616] text-white font-medium border border-[#333333]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <span className="material-symbols-outlined text-base">point_of_sale</span>
          <span className="text-[9.5px] font-mono leading-none">Counter</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("catch_weight")}
          className={`py-1.5 px-1 rounded-lg text-xs transition-colors flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            activeTab === "catch_weight"
              ? "bg-[#161616] text-white font-medium border border-[#333333]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <span className="material-symbols-outlined text-base">scale</span>
          <span className="text-[9.5px] font-mono leading-none">Catch-Wt</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab("remote_orders");
            fetchRemoteOrders();
          }}
          className={`py-1.5 px-1 rounded-lg text-xs transition-colors flex flex-col items-center justify-center gap-0.5 relative cursor-pointer ${
            activeTab === "remote_orders"
              ? "bg-[#161616] text-white font-medium border border-[#333333]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <span className="material-symbols-outlined text-base">receipt_long</span>
          <span className="text-[9.5px] font-mono leading-none">Invoices</span>
          {pendingRemoteCount > 0 && (
            <span className="absolute top-1 right-2 w-1.5 h-1.5 rounded-full bg-amber-400" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("deal_calculator")}
          className={`py-1.5 px-1 rounded-lg text-xs transition-colors flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            activeTab === "deal_calculator"
              ? "bg-[#161616] text-white font-medium border border-[#333333]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <span className="material-symbols-outlined text-base">handshake</span>
          <span className="text-[9.5px] font-mono leading-none">Deal</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("customer_balances")}
          className={`py-1.5 px-1 rounded-lg text-xs transition-colors flex flex-col items-center justify-center gap-0.5 relative cursor-pointer ${
            activeTab === "customer_balances"
              ? "bg-[#161616] text-white font-medium border border-[#333333]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <span className="material-symbols-outlined text-base">account_balance_wallet</span>
          <span className="text-[9.5px] font-mono leading-none">Khata</span>
          {pendingKhataCount > 0 && (
            <span className="absolute top-1 right-2 w-1.5 h-1.5 rounded-full bg-amber-400" />
          )}
        </button>
      </div>

      {/* ─── DESKTOP / TABLET SPACIOUS 5-PILLAR HUB (Visible on sm and up) ─── */}
      <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-5 gap-2 p-1.5 bg-[#0a0a0a] border border-[#222222] rounded-xl">
        {/* Feature 1: Counter POS */}
        <button
          type="button"
          onClick={() => setActiveTab("pos")}
          className={`group relative flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
            activeTab === "pos"
              ? "bg-emerald-500/10 text-emerald-200 font-medium border-emerald-500/40 shadow-sm"
              : "bg-transparent hover:bg-[#161616]/40 border-transparent text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
              activeTab === "pos"
                ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-400"
                : "bg-[#0a0a0a]/60 border-[#222222]/60 text-emerald-400/70 group-hover:text-emerald-300"
            }`}
          >
            <span className="material-symbols-outlined text-lg text-emerald-400">point_of_sale</span>
          </div>
          <div className="min-w-0 flex-1">
            <span className={`text-xs sm:text-sm font-semibold truncate block ${activeTab === "pos" ? "text-zinc-100" : "text-zinc-300"}`}>
              Counter POS
            </span>
            <p className="text-[11px] text-zinc-500 truncate mt-0.5 font-mono">
              Live Scale &amp; Checkout
            </p>
          </div>
        </button>

        {/* Feature 2: WhatsApp Catch-Weight Desk */}
        <button
          type="button"
          onClick={() => setActiveTab("catch_weight")}
          className={`group relative flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
            activeTab === "catch_weight"
              ? "bg-cyan-500/10 text-cyan-200 font-medium border-cyan-500/40 shadow-sm"
              : "bg-transparent hover:bg-[#161616]/40 border-transparent text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
              activeTab === "catch_weight"
                ? "bg-cyan-500/20 border-cyan-500/50 text-cyan-400"
                : "bg-[#0a0a0a]/60 border-[#222222]/60 text-cyan-400/70 group-hover:text-cyan-300"
            }`}
          >
            <span className="material-symbols-outlined text-lg text-cyan-400">scale</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className={`text-xs sm:text-sm font-semibold truncate ${activeTab === "catch_weight" ? "text-cyan-200" : "text-zinc-300"}`}>
                Catch-Weight
              </span>
              <span className="px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 text-[9px] font-mono border border-cyan-500/40 shrink-0 font-bold">
                ADVANCE
              </span>
            </div>
            <p className="text-[11px] text-zinc-500 truncate mt-0.5 font-mono">
              WhatsApp &amp; Slips
            </p>
          </div>
        </button>

        {/* Feature 3: Remote Orders & Invoices */}
        <button
          type="button"
          onClick={() => {
            setActiveTab("remote_orders");
            fetchRemoteOrders();
          }}
          className={`group relative flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
            activeTab === "remote_orders"
              ? "bg-sky-500/10 text-sky-200 font-medium border-sky-500/40 shadow-sm"
              : "bg-transparent hover:bg-[#161616]/40 border-transparent text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
              activeTab === "remote_orders"
                ? "bg-sky-500/20 border-sky-500/50 text-sky-400"
                : "bg-[#0a0a0a]/60 border-[#222222]/60 text-sky-400/70 group-hover:text-sky-300"
            }`}
          >
            <span className="material-symbols-outlined text-lg text-sky-400">receipt_long</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className={`text-xs sm:text-sm font-semibold truncate ${activeTab === "remote_orders" ? "text-sky-200" : "text-zinc-300"}`}>
                All Invoices
              </span>
              {pendingRemoteCount > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-mono font-bold shrink-0">
                  {pendingRemoteCount} DUE
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 truncate mt-0.5 font-mono">
              Bills &amp; 48h Links
            </p>
          </div>
        </button>

        {/* Feature 4: Deal Desk & Locked QR (Owner Admin only to keep Worker Counter POS simple) */}
        {isOwnerAdmin && (
        <button
          type="button"
          onClick={() => setActiveTab("deal_calculator")}
          className={`group relative flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
            activeTab === "deal_calculator"
              ? "bg-amber-500/10 text-amber-200 font-medium border-amber-500/40 shadow-sm"
              : "bg-transparent hover:bg-[#161616]/40 border-transparent text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
              activeTab === "deal_calculator"
                ? "bg-amber-500/20 border-amber-500/50 text-amber-400"
                : "bg-[#0a0a0a]/60 border-[#222222]/60 text-amber-400/70 group-hover:text-amber-300"
            }`}
          >
            <span className="material-symbols-outlined text-lg text-amber-400">handshake</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className={`text-xs sm:text-sm font-semibold truncate ${activeTab === "deal_calculator" ? "text-amber-200" : "text-zinc-300"}`}>
                Deal Desk
              </span>
              <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[9px] font-mono border border-amber-500/40 shrink-0 font-bold">
                BARGAIN
              </span>
            </div>
            <p className="text-[11px] text-zinc-500 truncate mt-0.5 font-mono">
              Locked QR &amp; Rate
            </p>
          </div>
        </button>
        )}

        {/* Feature 5: Customer Khata & Balances */}
        <button
          type="button"
          onClick={() => setActiveTab("customer_balances")}
          className={`group relative flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
            activeTab === "customer_balances"
              ? "bg-purple-500/10 text-purple-200 font-medium border-purple-500/40 shadow-sm"
              : "bg-transparent hover:bg-[#161616]/40 border-transparent text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
              activeTab === "customer_balances"
                ? "bg-purple-500/20 border-purple-500/50 text-purple-400"
                : "bg-[#0a0a0a]/60 border-[#222222]/60 text-purple-400/70 group-hover:text-purple-300"
            }`}
          >
            <span className="material-symbols-outlined text-lg text-purple-400">account_balance_wallet</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className={`text-xs sm:text-sm font-semibold truncate ${activeTab === "customer_balances" ? "text-purple-200" : "text-zinc-300"}`}>
                Customer Khata
              </span>
              {pendingKhataCount > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[9px] font-mono font-bold shrink-0">
                  {pendingKhataCount} PENDING
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 truncate mt-0.5 font-mono">
              Credit Ledger
            </p>
          </div>
        </button>
      </div>


      {/* ─── MAIN 2-COLUMN GRID (COMPACT ABOVE-THE-FOLD) ─── */}
      <div className={activeTab === "pos" ? "block" : "hidden"}>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
        {/* LEFT COLUMN: Weight Input & Customer (7 Cols) */}
        <div className="lg:col-span-7 space-y-3">
          {/* Card 1: Product & Live Real-Time Weight Input OR Direct Amount Mode */}
          <div className="bg-[#0a0a0a] border border-[#222222] rounded-xl p-3 sm:p-4 space-y-3">
            {/* Mode Switcher: Harvest Weight vs Direct Amount QR vs Discount (₹/Kg) */}
            <GlidingTabBar<"scale" | "custom_amount" | "discount">
              size="sm"
              className="w-full grid grid-cols-3 !p-0.5 !bg-[#000000] !border-[#222222] !rounded-lg font-mono"
              pillClassName={
                posInputMode === "discount"
                  ? "bg-amber-500/20 border border-amber-500/50 shadow-[0_2px_12px_rgba(245,158,11,0.2)] transition-colors duration-300"
                  : posInputMode === "custom_amount"
                  ? "bg-cyan-500/20 border border-cyan-500/50 shadow-[0_2px_12px_rgba(6,182,212,0.22)] transition-colors duration-300"
                  : "bg-emerald-500/20 border border-emerald-500/50 shadow-[0_2px_12px_rgba(16,185,129,0.22)] transition-colors duration-300"
              }
              activeTextClassName={
                posInputMode === "discount"
                  ? "text-amber-200 font-semibold"
                  : posInputMode === "custom_amount"
                  ? "text-cyan-200 font-semibold"
                  : "text-emerald-200 font-semibold"
              }
              tabClassName="w-full justify-center py-1.5 px-2 !rounded-md"
              value={posInputMode}
              onChange={(mode) => {
                setPosInputMode(mode);
                if (mode === "custom_amount" && !customAmount) {
                  setCustomAmount("500");
                } else if (mode === "discount") {
                  setDiscountLimitNotice(null);
                  const curRate = activeBillItem?.pricePerKg || activeProduct.pricePerKg;
                  setDiscountRateInput(curRate < activeProduct.pricePerKg ? String(curRate) : "");
                }
              }}
              options={[
                {
                  id: "scale",
                  label: <span className="truncate">1. Harvest Weight</span>,
                  icon: <span className="material-symbols-outlined text-sm">scale</span>,
                },
                {
                  id: "custom_amount",
                  label: <span className="truncate">2. Direct Amount</span>,
                  icon: <span className="material-symbols-outlined text-sm">qr_code_2</span>,
                },
                {
                  id: "discount",
                  label: <span className="truncate">3. Discount</span>,
                  icon: <span className="material-symbols-outlined text-sm">sell</span>,
                },
              ]}
            />

            {posInputMode === "scale" ? (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="text-xs sm:text-sm font-semibold text-zinc-100 flex items-center gap-1.5 font-['Space_Grotesk']">
                    <span className="material-symbols-outlined text-zinc-400 text-base">scale</span>
                    Harvest Trout &amp; Weight
                  </h2>
                  <span className="text-[11px] text-zinc-300 font-mono font-semibold">₹{activeProduct.pricePerKg}/Kg</span>
                </div>

                {/* Product Selector Chips with direct + Icon */}
                <div className="grid grid-cols-2 gap-2">
                  {products.map((p) => {
                    const isInBill = billItems.some((i) => i.id === p.id || i.id.startsWith(p.id));
                    const itemInBill = billItems.find((i) => i.id === p.id || i.id.startsWith(p.id));
                    const isSelected = selectedProductId === p.id || selectedProductId?.startsWith(p.id);
                    return (
                      <div
                        key={p.id}
                        onClick={() => handleSelectProduct(p.id)}
                        className={`p-2.5 rounded-xl text-left transition-all cursor-pointer flex items-center justify-between gap-2 border ${
                          isSelected
                            ? p.name.toLowerCase().includes("gutted")
                              ? "bg-emerald-500/15 border-emerald-400 text-white shadow-md shadow-emerald-500/10"
                              : "bg-cyan-500/15 border-cyan-400 text-white shadow-md shadow-cyan-500/10"
                            : isInBill
                            ? "bg-[#161616] border-zinc-700 text-zinc-200"
                            : "bg-[#0a0a0a] border-[#222222] text-zinc-400 hover:border-[#333333] hover:text-zinc-200"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between">
                            <h4 className="font-semibold text-zinc-100 text-xs leading-tight truncate font-['Space_Grotesk']">
                              {p.name}
                            </h4>
                            <span className={`text-[9px] font-mono ${isSelected ? "text-amber-400 font-medium" : isInBill ? "text-zinc-300" : "text-zinc-600"}`}>
                              {isSelected ? "Active" : isInBill ? "Added" : ""}
                            </span>
                          </div>
                          <div className="flex items-center justify-between mt-1">
                            <p className="font-bold text-xs sm:text-sm font-mono text-cyan-400">₹{p.pricePerKg}/Kg</p>
                            {itemInBill && (
                              <span className="text-[10px] text-zinc-400 font-mono font-medium">
                                {itemInBill.weightKg} Kg
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Dedicated + Icon to add this product as an additional item */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddProductItem(p.id);
                          }}
                          title={`Add ${p.name.split(" ")[0]} to Bill`}
                          className="w-6 h-6 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 flex items-center justify-center font-bold text-sm transition-colors cursor-pointer flex-shrink-0"
                        >
                          +
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Instant Live Weight Input */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <label className="font-mono text-zinc-400 text-[10px] uppercase tracking-wider">
                      Harvested Weight ({activeProduct.name.split(" ")[0]})
                    </label>
                    <span className="text-zinc-400 font-mono text-[10px]">Live updating</span>
                  </div>

                  <div className="relative">
                    <input
                      type="number"
                      step="0.01"
                      min="0.1"
                      value={currentWeight}
                      onFocus={(e) => e.target.select()}
                      onWheel={(e) => (e.target as HTMLElement).blur()}
                      onChange={(e) => updateActiveWeight(e.target.value)}
                      placeholder="0.00"
                      className="w-full bg-black border border-[#262626] rounded-xl px-4 py-2 sm:py-2.5 text-2xl sm:text-3xl font-mono text-cyan-300 font-black focus:outline-none focus:border-cyan-400 tabular-nums"
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-500 font-mono text-xs sm:text-sm">
                      KG
                    </span>
                  </div>

                  {/* Quick Weight Adder Chips & Add Product Button */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#222222]/80">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-zinc-500 font-mono">Presets:</span>
                      {[0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 4.5, 5.0].map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => handleQuickWeight(w, false)}
                          className="px-2.5 py-1.5 rounded-md bg-[#161616] hover:bg-[#222222] active:bg-zinc-600 text-zinc-300 font-mono text-xs font-medium border border-[#333333] cursor-pointer min-w-[36px] text-center"
                        >
                          {w}k
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => handleQuickWeight(0.5, true)}
                        className="px-2.5 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 font-mono text-xs font-bold border border-cyan-500/40 cursor-pointer"
                      >
                        +0.5
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddProductItem()}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold font-mono transition-colors flex items-center gap-1.5 cursor-pointer ml-auto"
                      title="Add another item or trout variety to bill"
                    >
                      <span className="material-symbols-outlined text-sm">add</span>
                      Add Item
                    </button>
                  </div>

                  {/* Mobile-only Live Summary Strip with 1-Tap Channel Selector */}
                  <div className="lg:hidden p-2.5 rounded-xl bg-[#000000] border border-[#222222] font-mono mt-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-[9px] text-zinc-400 uppercase tracking-wider block">Live Payable</span>
                        <span className="text-lg font-black text-white">₹{grandTotal.toLocaleString("en-IN")}</span>
                      </div>
                      <div className="text-right">
                        <span className="text-[9px] text-zinc-400 block">{isCustomAmountMode ? "Direct QR" : `${totalWeight.toFixed(2)} Kg Trout`}</span>
                        <span className="text-[10px] text-emerald-400 font-bold">
                          {paymentMethod === "HdfcUpi" ? "HDFC SmartHub (Default)" : paymentMethod === "CashfreeQR" ? "Cashfree 1-Tap Link" : paymentMethod === "JkBankSoundbox" ? "J&K Bank Soundbox" : "WhatsApp Link"}
                        </span>
                      </div>
                    </div>
                    {/* 1-Tap Channel Pills for iPhone / Mobile */}
                    <div className="grid grid-cols-3 gap-1 pt-1 border-t border-[#222222]">
                      {[
                        { id: "HdfcUpi", label: "HDFC", sub: "SmartHub" },
                        { id: "CashfreeQR", label: "Cashfree", sub: "Auto" },
                        { id: "JkBankSoundbox", label: "J&K Bank", sub: "Soundbox" },
                      ].map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setPaymentMethod(ch.id as any)}
                          className={`py-1.5 px-1 rounded-lg text-center transition-all border text-[10px] cursor-pointer ${
                            paymentMethod === ch.id
                              ? ch.id === "HdfcUpi"
                                ? "bg-emerald-500/25 border-emerald-400 text-emerald-300 font-bold"
                                : ch.id === "CashfreeQR"
                                ? "bg-cyan-500/25 border-cyan-400 text-cyan-300 font-bold"
                                : "bg-blue-500/25 border-blue-400 text-blue-300 font-bold"
                              : "bg-[#111111] text-zinc-400 border-[#222222]"
                          }`}
                        >
                          <div className="font-semibold leading-tight truncate">{ch.label}</div>
                          <div className="text-[8px] opacity-70 leading-none truncate mt-0.5">{ch.sub}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              /* ─── RATE-PER-KG DISCOUNT INTERFACE (INTEGRATED IN COUNTER POS) ─── */
              posInputMode === "discount" ? (() => {
                const stdRate = activeProduct.pricePerKg || 580;
                const guttedAllowed = isGuttedProduct(activeProduct);
                const minRate = getMinAllowedRatePerKg(stdRate, activeProduct);
                const appliedRate = guttedAllowed ? (activeBillItem?.pricePerKg || stdRate) : stdRate;
                const activeWt = activeBillItem?.weightKg || parseFloat(currentWeight) || 0;
                const stdTotal = Math.round(activeWt * stdRate);
                const discTotal = Math.round(activeWt * appliedRate);
                const savedAmt = Math.max(0, stdTotal - discTotal);
                const perKgDrop = Math.max(0, stdRate - appliedRate);
                const guttedProd = products.find((p) => isGuttedProduct(p));
                const quickRates = guttedAllowed
                  ? [
                      stdRate,
                      ...(stdRate >= 575 ? [575] : []),
                      ...(stdRate >= 570 ? [570] : []),
                      ...(stdRate >= 560 ? [560] : [minRate]),
                      ...(isOwnerAdmin && stdRate > 550 ? [550] : []),
                    ].filter((r, i, arr) => r > 0 && arr.indexOf(r) === i)
                  : [stdRate];

                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h2 className="text-xs sm:text-sm font-bold text-amber-300 flex items-center gap-1.5" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                        <span className="material-symbols-outlined text-amber-400 text-base">sell</span>
                        Rate-Per-Kg Counter Discount
                      </h2>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${
                          !guttedAllowed
                            ? "bg-slate-800 border-slate-700 text-slate-300"
                            : "bg-amber-500/15 border-amber-500/40 text-amber-200"
                        }`}
                      >
                        {!guttedAllowed
                          ? "Fixed Price · No Discount on Non-Gutted"
                          : isOwnerAdmin
                          ? "Owner Mode · Any ₹/Kg"
                          : `Worker Limit: Min ₹${minRate}/Kg`}
                      </span>
                    </div>

                    {/* Product Selector */}
                    <div className="grid grid-cols-2 gap-2">
                      {products.map((p) => {
                        const isSelected = selectedProductId === p.id || selectedProductId?.startsWith(p.id);
                        const pIsGutted = isGuttedProduct(p);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleSelectProduct(p.id)}
                            className={`p-2 rounded-xl text-left border transition-all cursor-pointer ${
                              isSelected
                                ? "bg-emerald-500/15 border-emerald-400 text-white"
                                : "bg-[#0a0a0a] border-[#222222] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            <div className="text-xs font-semibold truncate">{p.name}</div>
                            <div className="flex items-center justify-between gap-1 mt-0.5">
                              <span className="text-[11px] font-mono text-cyan-400">Std: ₹{p.pricePerKg}/Kg</span>
                              <span className={`text-[9px] font-mono ${pIsGutted ? "text-amber-300" : "text-zinc-500"}`}>
                                {pIsGutted ? "Discountable" : "No Discount"}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Weight Quick Input */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 uppercase">
                        <span>Harvested Weight (Kg)</span>
                        <span className="text-zinc-500">{activeWt.toFixed(2)} Kg selected</span>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          step="0.01"
                          min="0.1"
                          value={currentWeight}
                          onFocus={(e) => e.target.select()}
                          onWheel={(e) => (e.target as HTMLElement).blur()}
                          onChange={(e) => updateActiveWeight(e.target.value)}
                          placeholder="0.00"
                          className="w-full bg-black border border-[#262626] rounded-xl px-4 py-2 text-xl font-mono text-cyan-300 font-black focus:outline-none focus:border-cyan-400 tabular-nums"
                        />
                        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-500 font-mono text-xs">KG</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 4.5, 5.0].map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => handleQuickWeight(w, false)}
                            className={`px-2 py-1 rounded-md font-mono text-xs border cursor-pointer ${
                              parseFloat(currentWeight) === w
                                ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold"
                                : "bg-[#161616] hover:bg-[#222222] text-zinc-300 border-[#333333]"
                            }`}
                          >
                            {w}k
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Negotiated Rate Per Kg Input ONLY (Locked for Non-Gutted / Whole Trout) */}
                    {!guttedAllowed ? (
                      <div className="p-3.5 bg-[#000000] rounded-xl border border-[#2a2a2a] space-y-2.5 font-mono">
                        <div className="flex items-start gap-2.5">
                          <span className="material-symbols-outlined text-slate-400 text-lg mt-0.5">lock</span>
                          <div className="space-y-1 flex-1">
                            <div className="text-xs font-bold text-slate-200">
                              No Discount on Non-Gutted / Whole Trout
                            </div>
                            <p className="text-[11px] text-zinc-400 leading-relaxed">
                              Whole Rainbow Trout is fixed at <strong className="text-cyan-300">₹{stdRate}/Kg</strong>. Discounts apply only to Gutted Trout.
                            </p>
                          </div>
                        </div>
                        {guttedProd && (
                          <button
                            type="button"
                            onClick={() => handleSelectProduct(guttedProd.id)}
                            className="w-full py-2 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-xs font-bold cursor-pointer transition-colors"
                          >
                            Switch to {guttedProd.name} (₹{guttedProd.pricePerKg}/Kg) →
                          </button>
                        )}
                      </div>
                    ) : (
                    <div className="p-3 bg-[#000000] rounded-xl border border-amber-500/35 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="uppercase tracking-wider font-bold text-amber-300 text-[10px] font-mono">
                          Discounted Rate Per Kg (₹ / Kg)
                        </label>
                        <span className="text-zinc-400 font-mono text-[10px]">
                          Std: ₹{stdRate}/Kg
                        </span>
                      </div>
                      <div className="relative flex items-center">
                        <span className="absolute left-3 text-xl font-bold font-mono text-amber-400 select-none">₹</span>
                        <input
                          type="number"
                          min={minRate}
                          max={stdRate}
                          step="1"
                          value={discountRateInput}
                          onFocus={(e) => e.target.select()}
                          onWheel={(e) => (e.target as HTMLElement).blur()}
                          onChange={(e) => applyCounterDiscountRate(e.target.value, false)}
                          onBlur={() => applyCounterDiscountRate(discountRateInput, true)}
                          placeholder={`e.g. ${minRate}`}
                          className="w-full bg-[#0a0a0a] border border-[#333333] rounded-xl pl-8 pr-16 py-2 text-2xl font-bold text-white font-mono tabular-nums focus:outline-none focus:border-amber-400 placeholder:text-zinc-600"
                        />
                        <span className="absolute right-3 text-xs font-mono text-zinc-400">/ KG</span>
                      </div>

                      {discountLimitNotice && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[11px] font-mono font-bold">
                          ⚠️ {discountLimitNotice}
                        </div>
                      )}

                      {/* Quick Rate/Kg Chips Only */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {quickRates.map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => applyCounterDiscountRate(String(r), true)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-all cursor-pointer ${
                                appliedRate === r
                                  ? r < stdRate
                                    ? "bg-amber-500/25 border-amber-400 text-amber-200"
                                    : "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                                  : "bg-[#111111] hover:bg-[#1a1a1a] border-[#2a2a2a] text-zinc-300"
                              }`}
                            >
                              {r === stdRate ? `Std ₹${r}/Kg` : `₹${r}/Kg`}
                            </button>
                          ))}
                        </div>
                        {appliedRate < stdRate && (
                          <button
                            type="button"
                            onClick={() => applyCounterDiscountRate(String(stdRate), true)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#161616] hover:bg-[#222222] text-zinc-300 border border-[#333333] text-[11px] font-mono cursor-pointer"
                          >
                            Reset to Std
                          </button>
                        )}
                      </div>
                    </div>
                    )}

                    {/* Live Standard vs Discounted Comparison */}
                    <div className="p-3 rounded-xl bg-[#000000] border border-[#222222] font-mono text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] text-zinc-400">
                            Original Bill: <span className={savedAmt > 0 ? "line-through text-zinc-500" : "text-zinc-200 font-bold"}>₹{stdTotal.toLocaleString("en-IN")}</span> ({activeWt.toFixed(2)} Kg × ₹{stdRate}/Kg)
                          </div>
                          <div className="text-sm font-black text-emerald-400 mt-0.5">
                            Payable: ₹{discTotal.toLocaleString("en-IN")} (@ ₹{appliedRate}/Kg)
                          </div>
                        </div>
                        <div className="text-right">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border inline-block ${
                              savedAmt > 0
                                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            }`}
                          >
                            {savedAmt > 0
                              ? `You Save ₹${savedAmt.toLocaleString("en-IN")} (-₹${perKgDrop}/Kg)`
                              : "Standard Rate ✓"}
                          </span>
                          <div className="text-[9.5px] text-zinc-500 mt-1">Right-side QR updated live</div>
                        </div>
                      </div>

                      {savedAmt > 0 && stdTotal > 0 && (
                        <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-[#1e1e1e] text-center">
                          <div className="px-2 py-1 rounded-lg bg-[#0c0d10] border border-white/[0.06]">
                            <span className="text-[9px] text-zinc-500 block uppercase">Discount Given</span>
                            <span className="text-xs font-bold text-amber-300">₹{perKgDrop}/Kg Off</span>
                          </div>
                          <div className="px-2 py-1 rounded-lg bg-[#0c0d10] border border-emerald-500/20">
                            <span className="text-[9px] text-zinc-500 block uppercase">Customer Saved</span>
                            <span className="text-xs font-bold text-emerald-300">₹{savedAmt.toLocaleString("en-IN")}</span>
                          </div>
                          <div className="px-2 py-1 rounded-lg bg-[#0c0d10] border border-amber-500/20">
                            <span className="text-[9px] text-zinc-500 block uppercase">Discount %</span>
                            <span className="text-xs font-bold text-amber-200">
                              {((savedAmt / stdTotal) * 100).toFixed(1)}% Off
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })() : (
              /* ─── DIRECT AMOUNT QR (NO KG) INTERFACE ─── */
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs sm:text-sm font-bold text-amber-300 flex items-center gap-1.5" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                    <span className="material-symbols-outlined text-amber-400 text-base">payments</span>
                    Enter Direct Payment Amount
                  </h2>
                  <span className="px-2 py-0.5 rounded-md bg-[#161616] border border-[#333333] text-zinc-300 text-[10px] font-mono">
                    Direct Amount QR
                  </span>
                </div>

                {/* Big Amount Input Field */}
                <div className="p-3 bg-[#000000] rounded-xl border border-[#222222] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <label className="uppercase tracking-wider font-medium text-zinc-400 text-[10px] font-mono">
                      Amount Customer Needs To Pay (₹)
                    </label>
                    <span className="text-zinc-500 font-mono text-[10px]">Updates QR Live</span>
                  </div>
                  <div className="relative flex items-center">
                    <span className="absolute left-3 text-2xl font-bold font-mono text-zinc-400 select-none">
                      ₹
                    </span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={customAmount}
                      onFocus={(e) => e.target.select()}
                      onWheel={(e) => (e.target as HTMLElement).blur()}
                      onChange={(e) => setCustomAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full bg-transparent pl-8 pr-3 py-1.5 text-2xl font-semibold text-white font-mono tabular-nums focus:outline-none placeholder:text-zinc-600"
                      autoFocus
                    />
                  </div>
                </div>

                {/* Quick Presets Grid */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] uppercase font-mono text-zinc-400">
                    <span>Quick Amount Presets</span>
                    <span className="text-zinc-500 font-normal">Click to set</span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[100, 200, 300, 500, 700, 1000, 1200, 1500, 2000, 2500].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setCustomAmount(amt.toString())}
                        className={`py-2 px-1 rounded-lg text-xs font-mono tabular-nums border transition-colors cursor-pointer text-center ${
                          parseFloat(customAmount) === amt
                            ? "bg-[#161616] border-zinc-600 text-white font-semibold"
                            : "bg-[#0a0a0a]/60 hover:bg-[#161616]/80 border-[#222222] text-zinc-300"
                        }`}
                      >
                        ₹{amt}
                      </button>
                    ))}
                  </div>

                  {/* Increment pills + Clear */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[#222222]/80">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-zinc-500 font-mono">Add:</span>
                      {[50, 100, 500, 1000].map((add) => (
                        <button
                          key={add}
                          type="button"
                          onClick={() => {
                            const cur = parseFloat(customAmount) || 0;
                            setCustomAmount((cur + add).toString());
                          }}
                          className="px-2 py-1 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-300 text-[11px] font-mono tabular-nums border border-[#333333] cursor-pointer transition-colors"
                        >
                          +₹{add}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setCustomAmount("")}
                      className="px-2.5 py-1 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-400 hover:text-rose-400 border border-[#333333] text-[11px] font-mono cursor-pointer transition-colors"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {/* Optional Custom Sale Note */}
                <div className="space-y-1">
                  <label className="block text-[10px] uppercase tracking-wider font-mono text-zinc-400">
                    Sale Description / Reason (Optional)
                  </label>
                  <input
                    type="text"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="e.g. Counter Fish Sale / Advance Payment"
                    className="w-full bg-[#000000] border border-[#222222] rounded-lg px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#555555] placeholder:text-zinc-600"
                  />
                </div>

                {/* Helper info notice */}
                <div className="p-2.5 rounded-lg bg-[#0a0a0a]/60 border border-[#222222] text-[11px] text-zinc-400 font-mono flex items-center gap-2">
                  <span className="material-symbols-outlined text-sm text-zinc-400">lock</span>
                  <span>J&amp;K Bank Soundbox &amp; Cashfree QR in right column locked to ₹{(parseFloat(customAmount) || 0).toLocaleString("en-IN")}. Customer can scan immediately.</span>
                </div>
              </div>
            ))}
          </div>
        </div>


        {/* RIGHT COLUMN: Live Bill Summary & Instant QR (5 Cols) */}
        <div className="lg:col-span-5 space-y-3">
          <div className="bg-[#0a0a0a] border border-[#222222] rounded-xl p-3 sm:p-4 space-y-2.5">
            {/* Header: Total Payable Bar */}
            <div className="flex items-center justify-between pb-2 border-b border-[#222222]/80">
              <div>
                <span className="text-[9px] uppercase font-mono tracking-wider text-zinc-500">Live Total</span>
                <div className="flex items-baseline gap-2 flex-wrap">
                  <h3 className="text-xl sm:text-2xl font-semibold text-white leading-tight font-['Space_Grotesk']">
                    Payable: <RollingNumber value={grandTotal} prefix="₹" flashOnChange className="font-mono text-white" />
                  </h3>
                  {totalDiscountSaved > 0 && (
                    <div className="flex items-center gap-1.5 font-mono">
                      <span className="text-xs text-zinc-500 line-through">
                        ₹{standardBillTotal.toLocaleString("en-IN")}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-bold">
                        Saved ₹{totalDiscountSaved.toLocaleString("en-IN")} ({discountPctSaved}%)
                      </span>
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPosInputMode(posInputMode === "discount" ? "scale" : "discount")}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                    posInputMode === "discount"
                      ? "bg-amber-500/20 border-amber-400 text-amber-200 font-bold"
                      : "bg-[#161616]/80 hover:bg-[#222222]/80 border-[#333333]/80 text-zinc-300"
                  }`}
                  title="Apply rate-per-kg discount inside Counter POS"
                >
                  <span className="material-symbols-outlined text-sm">sell</span>
                  <span>Discount</span>
                </button>
                <span className="px-2 py-1 rounded-md bg-[#161616] border border-[#333333] text-zinc-300 text-xs font-mono tabular-nums">
                  {isCustomAmountMode ? "Direct QR" : `${totalWeight.toFixed(2)} Kg`}
                </span>
              </div>
            </div>

            {/* ─── ITEMIZED PRODUCTS IN BILL OR DIRECT AMOUNT SUMMARY ─── */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] uppercase font-mono text-zinc-400 px-0.5">
                <span>{isCustomAmountMode ? "Payment Mode" : `Items in Bill (${billItems.length})`}</span>
                <span>{isCustomAmountMode ? "Direct QR Amount" : "Subtotal"}</span>
              </div>

              {isCustomAmountMode ? (
                <div className="p-2.5 rounded-lg bg-[#000000] border border-[#222222] flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 shrink-0" />
                      <span className="text-xs font-medium text-white truncate">
                        {customNote.trim() || "Counter Direct QR Payment"}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[#161616] text-zinc-300 text-[9px] font-mono shrink-0">
                        DIRECT QR
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 font-mono mt-0.5">
                      No Kg entered · Direct amount locked on QR
                    </div>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-white text-base sm:text-lg shrink-0">
                    ₹{grandTotal.toLocaleString("en-IN")}
                  </span>
                </div>
              ) : billItems.length === 0 ? (
                <div className="p-3 rounded-lg bg-[#000000] border border-dashed border-[#222222] text-center space-y-2">
                  <p className="text-xs text-zinc-400">No items added to bill yet.</p>
                  <div className="flex items-center justify-center gap-2">
                    {products.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleAddProductItem(p.id)}
                        className="px-2.5 py-1 rounded-md bg-[#161616] text-zinc-200 border border-[#333333] text-xs font-medium hover:bg-[#222222] cursor-pointer"
                      >
                        + Add {p.name.split(" ")[0]} (₹{p.pricePerKg}/kg)
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {billItems.map((item) => {
                    const isFocused = selectedProductId === item.id;
                    const { stdRate, perKgOff, stdTotal, saved } = getItemDiscountMeta(item);
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          setSelectedProductId(item.id);
                          setCurrentWeight(item.weightKg.toString());
                        }}
                        className={`p-2 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                          isFocused
                            ? "bg-cyan-500/15 border-cyan-400/80 text-white shadow-sm"
                            : "bg-[#000000] border-[#222222] hover:border-[#333333]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-medium text-white truncate">{item.name}</span>
                            {isFocused && (
                              <span className="px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 text-[9px] font-mono font-bold">
                                Selected
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 font-mono tabular-nums mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span>
                              <strong className="text-zinc-200 font-medium">{item.weightKg.toFixed(2)} Kg</strong> × ₹{item.pricePerKg}/Kg
                            </span>
                            {perKgOff > 0 && (
                              <span className="text-[10px] text-amber-300 font-bold">
                                (Std ₹{stdRate} · Save ₹{saved.toLocaleString("en-IN")})
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 flex-shrink-0">
                          <div className="text-right">
                            {saved > 0 && (
                              <span className="text-[10px] font-mono text-zinc-500 line-through block leading-none">
                                ₹{stdTotal.toLocaleString("en-IN")}
                              </span>
                            )}
                            <span className="font-mono tabular-nums font-semibold text-zinc-100 text-xs sm:text-sm">
                              ₹{item.total.toLocaleString("en-IN")}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveItem(item.id);
                            }}
                            title={`Remove ${item.name}`}
                            className="w-6 h-6 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-400 hover:text-rose-400 border border-[#333333] flex items-center justify-center font-bold text-xs transition-colors cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Payment Channel Selector */}
            <div className="grid grid-cols-3 gap-1.5 pt-0.5">
              {[
                { id: "HdfcUpi", label: "HDFC Bank", sub: "SmartHub Vyapar • Default" },
                { id: "CashfreeQR", label: "Cashfree Link", sub: "1-Tap Auto-Detect" },
                { id: "JkBankSoundbox", label: "J&K Bank", sub: "Soundbox • Voice" },
              ].map((channel) => {
                const isSel = paymentMethod === channel.id;
                return (
                  <button
                    key={channel.id}
                    type="button"
                    onClick={() => setPaymentMethod(channel.id as any)}
                    className={`py-2 px-1 rounded-xl text-center transition-all border cursor-pointer ${
                      isSel
                        ? channel.id === "HdfcUpi"
                          ? "bg-emerald-500/20 border-emerald-400 text-emerald-200 font-bold shadow-md shadow-emerald-500/10"
                          : channel.id === "CashfreeQR"
                          ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold shadow-md shadow-cyan-500/10"
                          : "bg-blue-500/20 border-blue-400 text-blue-200 font-bold shadow-md shadow-blue-500/10"
                        : "bg-black text-zinc-400 border-[#222222] hover:border-[#333333] hover:text-zinc-200"
                    }`}
                  >
                    <div className="text-[11px] font-medium leading-tight truncate">{channel.label}</div>
                    <span className="text-[9px] opacity-70 font-mono normal-case block mt-0.5 truncate">
                      {channel.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* ─── PAYMENT CHANNEL PANELS ─── */}

            {/* 1. HDFC Bank SmartHub Vyapar Soundbox Panel (Default) */}
            {paymentMethod === "HdfcUpi" && grandTotal > 0 && (
              <div className="p-3 rounded-xl bg-[#000000] border border-[#222222] flex flex-col items-center text-center space-y-2">
                {!hdfcQrGenerated ? (
                  <div className="w-full py-2.5 px-2 text-center space-y-3 animate-fadeIn">
                    <div className="flex items-center justify-between w-full pb-1.5 border-b border-[#222222] text-[10px] font-mono">
                      <span className="flex items-center gap-1.5 text-emerald-300 font-medium uppercase">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block"></span>
                        HDFC Bank (SmartHub Vyapar)
                      </span>
                      <span className="text-zinc-500 font-mono truncate max-w-[150px]">{HDFC_COUNTER_VPA}</span>
                    </div>

                    <div className="w-10 h-10 rounded-lg bg-[#0a0a0a] border border-[#222222] text-emerald-300 flex items-center justify-center mx-auto text-xl">
                      <span className="material-symbols-outlined text-xl">qr_code_2</span>
                    </div>

                    <div className="space-y-0.5">
                      <span className="text-[10px] uppercase font-mono tracking-wider text-zinc-500 block">
                        HDFC SmartHub Soundbox QR Ready
                      </span>
                      <div className="text-xl sm:text-2xl font-semibold text-white font-mono tabular-nums">
                        ₹{grandTotal.toLocaleString("en-IN")}.00
                      </div>
                      <p className="text-[11px] text-zinc-400 font-mono">
                        Direct locked payment to <code className="text-emerald-300 bg-slate-900 px-1 py-0.5 rounded">{HDFC_COUNTER_VPA}</code>
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setHdfcQrGenerated(true);
                        setLastHdfcAmount(grandTotal);
                        setEnlargeQrModal(true);
                      }}
                      className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 active:scale-[0.99] text-slate-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-emerald-500/20 font-['Space_Grotesk']"
                    >
                      <span className="material-symbols-outlined text-base">qr_code_scanner</span>
                      Generate HDFC QR (₹{grandTotal.toLocaleString("en-IN")})
                    </button>

                    <div className="p-2 rounded-lg bg-[#0a0a0a]/60 border border-[#222222]/80 text-[10px] text-zinc-400 leading-relaxed text-left flex items-start gap-1.5 w-full">
                      <span className="material-symbols-outlined text-xs text-zinc-400 mt-0.5">lock</span>
                      <span>
                        <strong className="text-zinc-300 font-medium">Customer Privacy Protected:</strong> Clicking opens the clean customer-facing QR popup. Direct locked amount rings on physical HDFC Soundbox.
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="w-full space-y-2.5 animate-fadeIn">
                    <div className="flex items-center justify-between w-full pb-1 border-b border-[#222222] text-[10px] font-mono">
                      <span className="flex items-center gap-1.5 text-emerald-300 font-medium uppercase">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block"></span>
                        HDFC SmartHub QR Ready
                      </span>
                      <span className="text-zinc-500 font-mono">{HDFC_COUNTER_VPA}</span>
                    </div>

                    <div className="space-y-0.5">
                      <span className="text-[10px] uppercase font-mono tracking-wider text-zinc-500">Locked Amount</span>
                      <div className="text-xl font-semibold text-white font-mono tabular-nums">
                        <RollingNumber value={grandTotal} prefix="₹" />
                      </div>
                      <div className="text-[10px] text-zinc-400 font-mono flex items-center justify-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                        <span>Ready for customer scan • SmartHub Soundbox</span>
                      </div>
                    </div>

                    <div className="w-full">
                      <button
                        type="button"
                        onClick={(e) => {
                          captureSharedOrigin(e, "billing-qr-modal");
                          setLastHdfcAmount(grandTotal);
                          setEnlargeQrModal(true);
                        }}
                        className="w-full py-2.5 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-sm font-['Space_Grotesk'] active:scale-[0.98]"
                      >
                        <span className="material-symbols-outlined text-base">fullscreen</span>
                        {grandTotal !== lastHdfcAmount ? "Update & Open QR" : "Open QR Popup"}
                      </button>
                    </div>

                    <div className="w-full pt-1 border-t border-[#222222]">
                      <button
                        type="button"
                        onClick={() => setShowInlineQr(!showInlineQr)}
                        className="text-[10px] text-zinc-400 hover:text-zinc-200 font-mono flex items-center justify-center gap-1 w-full py-1 cursor-pointer"
                      >
                        <span>{showInlineQr ? "Hide" : "Show"} inline QR on POS screen</span>
                      </button>

                      {showInlineQr && (
                        <div className="pt-2 space-y-2 animate-fadeIn flex flex-col items-center">
                          <div
                            onClick={() => setEnlargeQrModal(true)}
                            className="p-2 bg-white border border-[#333333] rounded-xl cursor-pointer hover:border-zinc-500 transition-colors group relative overflow-hidden"
                            title="Click to open popup for customer"
                          >
                            <img
                              src={hdfcQrCodeUrl}
                              alt="HDFC Counter QR"
                              className="w-32 h-32 rounded-lg object-contain"
                            />
                            <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity rounded-xl flex flex-col items-center justify-center text-white text-[11px] font-medium gap-1">
                              <span>Open Popup</span>
                            </div>
                          </div>

                          <div className="flex items-center justify-center gap-1.5 text-[10px] text-zinc-400 font-mono">
                            <span>{HDFC_COUNTER_VPA}</span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(HDFC_COUNTER_VPA);
                                setCopiedUpi(true);
                                setTimeout(() => setCopiedUpi(false), 2500);
                              }}
                              className="text-[9px] px-1.5 py-0.5 rounded bg-[#161616] text-zinc-300 hover:text-white cursor-pointer border border-[#333333]"
                            >
                              {copiedUpi ? "Copied" : "Copy"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2. Cashfree Dynamic QR & Link Panel */}
            {paymentMethod === "CashfreeQR" && grandTotal > 0 && (
              <div className="p-3 rounded-xl bg-[#000000] border border-[#222222] flex flex-col items-center text-center space-y-2">
                {cfPaid ? (
                  <div className="w-full py-4 px-3 rounded-lg bg-[#0a0a0a] border border-[#333333] text-center space-y-2 animate-fadeIn">
                    <div className="w-9 h-9 rounded-full bg-[#161616] border border-[#333333] text-emerald-400 flex items-center justify-center mx-auto text-lg font-bold">
                      ✓
                    </div>
                    <div>
                      <h4 className="text-base font-semibold text-white font-['Space_Grotesk']">
                        Payment Received: <span className="font-mono tabular-nums text-white">₹{cfPaymentDetails?.amount || grandTotal}</span>
                      </h4>
                      <p className="text-xs text-zinc-400 font-mono mt-0.5">
                        Ref: <strong className="text-zinc-200">{cfPaymentDetails?.id || "pay_verified"}</strong>
                      </p>
                      {cfPaymentDetails?.vpa && (
                        <p className="text-[10px] text-zinc-500 font-mono">
                          From: {cfPaymentDetails.vpa}
                        </p>
                      )}
                    </div>
                    <div className="p-1.5 rounded-md bg-[#161616]/80 border border-[#333333] text-[10px] text-zinc-300 font-mono flex items-center justify-center gap-1">
                      <span>Verified via Cashfree. Bill marked PAID.</span>
                    </div>
                  </div>
                ) : cfQrLoading ? (
                  <div className="py-10 flex flex-col items-center justify-center space-y-2 text-zinc-400">
                    <span className="material-symbols-outlined animate-spin text-xl">progress_activity</span>
                    <p className="text-xs font-mono">Generating Cashfree 1-Tap Link...</p>
                  </div>
                ) : cfQrError ? (
                  <div className="w-full p-3 rounded-lg bg-[#0a0a0a] border border-rose-800/50 text-center space-y-1.5">
                    <p className="text-xs text-rose-300">{cfQrError}</p>
                    <button
                      type="button"
                      onClick={() => generateCashfreeQr(grandTotal, true)}
                      className="px-3 py-1 bg-[#161616] hover:bg-[#222222] text-white rounded-md text-xs font-medium uppercase tracking-wider cursor-pointer border border-[#333333]"
                    >
                      Retry Link
                    </button>
                  </div>
                ) : cfPosShortUrl ? (
                  <div className="w-full space-y-2.5">
                    <div className="p-2.5 rounded-lg bg-[#0a0a0a] border border-cyan-500/30 space-y-2 text-left">
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="flex items-center gap-1.5 text-emerald-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block animate-pulse" />
                          Listening for payment...
                        </span>
                        <span className="text-white font-bold">₹{grandTotal.toLocaleString("en-IN")}</span>
                      </div>
                      <div className="p-2 rounded-md bg-black border border-[#222222] flex items-center justify-between gap-2">
                        <a
                          href={cfPosShortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-mono text-cyan-300 hover:underline truncate"
                        >
                          {cfPosShortUrl}
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(cfPosShortUrl);
                            setCfPosCopied(true);
                            setTimeout(() => setCfPosCopied(false), 2000);
                          }}
                          className="px-2 py-0.5 rounded bg-[#161616] hover:bg-[#222222] text-zinc-200 text-[10px] font-medium shrink-0 border border-[#333333] cursor-pointer"
                        >
                          {cfPosCopied ? "Copied" : "Copy"}
                        </button>
                      </div>
                      <p className="text-[10px] text-zinc-400">
                        Link-Only: Tap link to pay directly with Paytm, PhonePe, Google Pay, or J&amp;K Bank mPay (no QR scan needed).
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 w-full">
                      <button
                        type="button"
                        onClick={() => {
                          const clean = customerPhone.replace(/\D/g, "").slice(-10);
                          const msg = `Hi${customerName ? ` ${customerName.trim()}` : ""}! 🐟\nHere is your Urban Trout 1-Tap payment link for *₹${grandTotal.toLocaleString("en-IN")}*:\n${cfPosShortUrl}\n\nClick the link to pay directly via Paytm, PhonePe, Google Pay, or J&K Bank mPay!`;
                          const enc = encodeURIComponent(msg);
                          window.open(clean.length === 10 ? `https://wa.me/91${clean}?text=${enc}` : `https://wa.me/?text=${enc}`, "_blank");
                        }}
                        className="py-1.5 px-2 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[10px] font-medium uppercase cursor-pointer"
                      >
                        WhatsApp
                      </button>
                      <button
                        type="button"
                        onClick={() => generateCashfreeQr(grandTotal, true)}
                        className="py-1.5 px-2 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-300 border border-[#333333] text-[10px] font-medium uppercase cursor-pointer"
                      >
                        Refresh
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelActiveQr}
                        className="py-1.5 px-2 rounded-md bg-[#161616] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400 border border-[#333333] text-[10px] font-medium uppercase cursor-pointer"
                        title="Cancel and expire this payment link"
                      >
                        ✕ Expire
                      </button>
                    </div>
                  </div>
                ) : (
                  /* ─── READY STATE: ON-DEMAND BUTTON TO GENERATE 1-TAP LINK ─── */
                  <div className="w-full py-4 px-3 text-center space-y-2.5">
                    <div className="w-9 h-9 rounded-lg bg-[#0a0a0a] border border-[#222222] text-cyan-400 flex items-center justify-center mx-auto text-lg">
                      <span className="material-symbols-outlined text-lg">link</span>
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-semibold text-white font-['Space_Grotesk']">
                        Cashfree 1-Tap Payment Link
                      </h4>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        Amount locked to <strong className="text-zinc-200 font-mono tabular-nums text-xs sm:text-sm">₹{grandTotal.toLocaleString("en-IN")}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => generateCashfreeQr(grandTotal, true)}
                      disabled={grandTotal <= 0}
                      className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 active:scale-[0.99] disabled:opacity-50 text-slate-950 font-black uppercase tracking-wider text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-cyan-500/20 font-['Space_Grotesk']"
                    >
                      <span className="material-symbols-outlined text-base">bolt</span>
                      Generate 1-Tap Pay Link (₹{grandTotal.toLocaleString("en-IN")})
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 3. J&K Bank Soundbox Panel */}
            {paymentMethod === "JkBankSoundbox" && grandTotal > 0 && (
              <div className="p-3 rounded-xl bg-[#000000] border border-[#222222] flex flex-col items-center text-center space-y-2">
                {soundboxPaid ? (
                  <div className="w-full py-4 px-3 rounded-lg bg-[#0a0a0a] border border-[#333333] text-center space-y-2 animate-fadeIn">
                    <div className="w-9 h-9 rounded-full bg-[#161616] border border-[#333333] text-emerald-400 flex items-center justify-center mx-auto text-lg font-bold">
                      ✓
                    </div>
                    <div>
                      <h4 className="text-base font-semibold text-white font-['Space_Grotesk']">
                        Soundbox Payment Confirmed: <span className="font-mono tabular-nums text-white">₹{grandTotal.toLocaleString("en-IN")}</span>
                      </h4>
                      <p className="text-xs text-zinc-400 font-mono mt-0.5">
                        Voice announcement confirmed on counter soundbox
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSoundboxPaid(false);
                        setSoundboxQrGenerated(true);
                        setEnlargeQrModal(true);
                      }}
                      className="text-[10px] text-zinc-400 hover:text-white underline cursor-pointer pt-1"
                    >
                      Show QR Again
                    </button>
                  </div>
                ) : !soundboxQrGenerated ? (
                  /* ─── READY STATE: ON-DEMAND BUTTON TO GENERATE QR ─── */
                  <div className="w-full py-2.5 px-2 text-center space-y-3 animate-fadeIn">
                    <div className="flex items-center justify-between w-full pb-1.5 border-b border-[#222222] text-[10px] font-mono">
                      <span className="flex items-center gap-1.5 text-blue-300 font-medium uppercase">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-400 inline-block"></span>
                        J&amp;K Bank Soundbox
                      </span>
                      <span className="text-zinc-500">{terminalId} Active</span>
                    </div>

                    <div className="w-10 h-10 rounded-lg bg-[#0a0a0a] border border-[#222222] text-blue-300 flex items-center justify-center mx-auto text-xl">
                      <span className="material-symbols-outlined text-xl">qr_code_2</span>
                    </div>

                    <div className="space-y-0.5">
                      <span className="text-[10px] uppercase font-mono tracking-wider text-zinc-500 block">
                        J&amp;K Bank UPI Payment Ready
                      </span>
                      <div className="text-xl sm:text-2xl font-semibold text-white font-mono tabular-nums">
                        ₹{grandTotal.toLocaleString("en-IN")}.00
                      </div>
                      <p className="text-[11px] text-zinc-400 font-mono">
                        {isCustomAmountMode
                          ? (customNote || "Catch-Weight Direct Payment")
                          : billItems.length === 1
                          ? `${billItems[0].name.toLowerCase().includes("gutted") ? "Gutted Trout" : billItems[0].name.toLowerCase().includes("whole") ? "Whole Trout" : billItems[0].name} (${billItems[0].weightKg.toFixed(2)} Kg @ ₹${billItems[0].pricePerKg}/Kg)`
                          : `${billItems.length} Fish Catch Items • ${totalWeight.toFixed(2)} Kg`}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSoundboxQrGenerated(true);
                        setLastSoundboxAmount(grandTotal);
                        setEnlargeQrModal(true);
                      }}
                      className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 active:scale-[0.99] text-white font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-blue-500/20 font-['Space_Grotesk']"
                    >
                      <span className="material-symbols-outlined text-base">qr_code_scanner</span>
                      Generate J&amp;K Bank QR (₹{grandTotal.toLocaleString("en-IN")})
                    </button>
                  </div>
                ) : (
                  /* ─── ACTIVE STATE: QR HAS BEEN GENERATED ─── */
                  <div className="w-full space-y-2.5 animate-fadeIn">
                    <div className="flex items-center justify-between w-full pb-1 border-b border-[#222222] text-[10px] font-mono">
                      <span className="flex items-center gap-1.5 text-blue-300 font-medium uppercase">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-400 inline-block"></span>
                        J&amp;K Bank Soundbox QR Ready
                      </span>
                      <span className="text-zinc-500">{terminalId}</span>
                    </div>

                    <div className="space-y-0.5">
                      <span className="text-[10px] uppercase font-mono tracking-wider text-zinc-500">Locked Amount</span>
                      <div className="text-xl font-semibold text-white font-mono tabular-nums">
                        ₹{grandTotal.toLocaleString("en-IN")}
                      </div>
                      <div className="text-[10px] text-zinc-400 font-mono flex items-center justify-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-400 inline-block" />
                        <span>Listening for customer UPI payment</span>
                      </div>
                    </div>

                    <div className="w-full">
                      <button
                        type="button"
                        onClick={() => {
                          setLastSoundboxAmount(grandTotal);
                          setEnlargeQrModal(true);
                        }}
                        className="w-full py-2.5 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-sm font-['Space_Grotesk']"
                      >
                        <span className="material-symbols-outlined text-base">fullscreen</span>
                        {grandTotal !== lastSoundboxAmount ? "Update & Open QR" : "Open QR Popup"}
                      </button>
                    </div>

                    {/* Optional Collapsible Inline QR for Cashier Internal View */}
                    <div className="w-full pt-1 border-t border-[#222222]">
                      <button
                        type="button"
                        onClick={() => setShowInlineQr(!showInlineQr)}
                        className="text-[10px] text-zinc-400 hover:text-zinc-200 font-mono flex items-center justify-center gap-1 w-full py-1 cursor-pointer"
                      >
                        <span>{showInlineQr ? "Hide" : "Show"} inline QR on POS screen</span>
                      </button>

                      {showInlineQr && (
                        <div className="pt-2 space-y-2 animate-fadeIn flex flex-col items-center">
                          <div
                            onClick={() => setEnlargeQrModal(true)}
                            className="p-2 bg-white border border-[#333333] rounded-xl cursor-pointer hover:border-zinc-500 transition-colors group relative overflow-hidden"
                            title="Click to open popup for customer"
                          >
                            <img
                              src={upiQrCodeUrl}
                              alt="Counter UPI QR"
                              className="w-32 h-32 rounded-lg object-contain"
                            />
                            <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity rounded-xl flex flex-col items-center justify-center text-white text-[11px] font-medium gap-1">
                              <span>Open Popup</span>
                            </div>
                          </div>

                          <div className="flex items-center justify-center gap-1.5 text-[10px] text-zinc-400 font-mono">
                            <span>{upiId}</span>
                            <button
                              type="button"
                              onClick={copyUpi}
                              className="text-[9px] px-1.5 py-0.5 rounded bg-[#161616] text-zinc-300 hover:text-white cursor-pointer border border-[#333333]"
                            >
                              {copiedUpi ? "Copied" : "Copy"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. WhatsApp Payment Link Panel (Home Delivery / Remote Pay) */}
            {paymentMethod === "WhatsAppLink" && grandTotal > 0 && (
              <div className="p-3 rounded-xl bg-[#000000] border border-[#222222] flex flex-col items-center text-center space-y-2.5">
                {cfPaid ? (
                  <div className="w-full py-4 px-3 rounded-lg bg-[#0a0a0a] border border-[#333333] text-center space-y-2 animate-fadeIn">
                    <div className="w-9 h-9 rounded-full bg-[#161616] border border-[#333333] text-emerald-400 flex items-center justify-center mx-auto text-lg font-bold">
                      ✓
                    </div>
                    <div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#161616] text-zinc-300 font-mono uppercase tracking-wider">
                        Remote Payment Verified
                      </span>
                      <h4 className="text-base font-semibold text-white mt-1 font-['Space_Grotesk']">
                        Payment Received: <span className="font-mono tabular-nums text-white">₹{cfPaymentDetails?.amount || grandTotal}</span>
                      </h4>
                      <p className="text-xs text-zinc-400 font-mono mt-0.5">
                        Ref: <strong className="text-zinc-200">{cfPaymentDetails?.id || "pay_verified"}</strong>
                      </p>
                    </div>
                    <div className="p-1.5 rounded-md bg-[#161616]/80 border border-[#333333] text-[10px] text-zinc-300 font-mono flex items-center justify-center gap-1">
                      <span>Auto-captured via Cashfree. Bill marked PAID.</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleGenerateInvoice}
                      className="w-full py-2 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold uppercase tracking-wider cursor-pointer transition-colors mt-1"
                    >
                      View / Print Final Invoice
                    </button>
                  </div>
                ) : cfLinkLoading ? (
                  <div className="py-8 flex flex-col items-center justify-center space-y-2 text-zinc-400">
                    <span className="material-symbols-outlined animate-spin text-2xl">progress_activity</span>
                    <p className="text-xs font-mono text-zinc-200 font-medium">Creating Secure Cashfree Payment Link...</p>
                    <p className="text-[10px] text-zinc-500 font-mono">Locking amount ₹{grandTotal.toLocaleString("en-IN")} &amp; opening WhatsApp</p>
                  </div>
                ) : cfLinkError ? (
                  <div className="w-full p-3 rounded-lg bg-[#0a0a0a] border border-rose-800/50 text-center space-y-1.5">
                    <p className="text-xs text-rose-300">{cfLinkError}</p>
                    <button
                      type="button"
                      onClick={handleSendWhatsAppPaymentLink}
                      className="px-3 py-1 bg-[#161616] hover:bg-[#222222] text-white rounded-md text-xs font-medium uppercase tracking-wider cursor-pointer border border-[#333333]"
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <div className="w-full space-y-2.5">
                    {cfLinkData ? (
                      <div className="w-full space-y-2">
                        <div className="flex items-center justify-between pb-1 border-b border-[#222222] text-[10px] font-mono">
                          <span className="flex items-center gap-1.5 text-zinc-300 font-medium">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                            Listening for Customer Payment...
                          </span>
                          <span className="text-zinc-500 font-mono">Inv #{cfLinkData.orderRef}</span>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0a0a0a]/60 border border-[#222222] text-left space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400">Locked Amount:</span>
                            <span className="text-white font-mono tabular-nums font-semibold text-sm">₹{cfLinkData.amount.toLocaleString("en-IN")}</span>
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400">Customer Phone:</span>
                            <span className="text-zinc-200 font-mono">{customerPhone || "N/A"}</span>
                          </div>

                          <div className="p-2 rounded-md bg-[#000000] border border-[#222222] flex items-center justify-between gap-2">
                            <a
                              href={cfLinkData.short_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] font-mono text-zinc-300 hover:underline truncate"
                            >
                              {cfLinkData.short_url}
                            </a>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(cfLinkData.short_url);
                                setCfLinkCopied(true);
                                setTimeout(() => setCfLinkCopied(false), 2000);
                              }}
                              className="px-2 py-0.5 rounded bg-[#161616] hover:bg-[#222222] text-zinc-200 text-[10px] font-medium shrink-0 border border-[#333333] cursor-pointer"
                            >
                              {cfLinkCopied ? "Copied" : "Copy Link"}
                            </button>
                          </div>
                        </div>

                        {/* Dispatch Options */}
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const clean = customerPhone.replace(/\D/g, "").slice(-10);
                              const enc = encodeURIComponent(cfLinkData.waMessage);
                              window.open(clean.length === 10 ? `https://wa.me/91${clean}?text=${enc}` : `https://wa.me/?text=${enc}`, "_blank");
                            }}
                            className="py-1.5 px-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-[10px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1"
                            title="Open in WhatsApp app or default link"
                          >
                            <span>WhatsApp App</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const clean = customerPhone.replace(/\D/g, "").slice(-10);
                              const enc = encodeURIComponent(cfLinkData.waMessage);
                              window.open(`https://web.whatsapp.com/send?phone=91${clean}&text=${enc}`, "_blank");
                            }}
                            className="py-1.5 px-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-[10px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1"
                            title="Open directly in WhatsApp Web in browser"
                          >
                            <span>WhatsApp Web</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(cfLinkData.waMessage);
                              setCfLinkMsgCopied(true);
                              setTimeout(() => setCfLinkMsgCopied(false), 2000);
                            }}
                            className="py-1.5 px-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-[10px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1"
                          >
                            <span>{cfLinkMsgCopied ? "Copied" : "Copy Text"}</span>
                          </button>
                        </div>

                        <div className="p-2 rounded-md bg-[#0a0a0a]/60 border border-[#222222] text-[10px] text-zinc-400 font-mono text-center">
                          Polling Cashfree for payment status. Screen updates automatically.
                        </div>

                        {/* Fast Actions for Counter Operator */}
                        <div className="pt-2 border-t border-[#222222] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-1.5 bg-[#000000] p-2 rounded-lg border border-[#222222]">
                          <div className="text-[10px] text-zinc-400 font-mono">
                            Need to bill next walk-in customer?
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                        <HoldToConfirmButton
                          onConfirm={() => handleCancelActiveWhatsAppLink()}
                          holdingLabel="Hold to Cancel..."
                          confirmedLabel="Cancelled"
                          holdMs={800}
                          className="flex-1 sm:flex-initial px-2.5 py-1.5 rounded-md bg-[#161616] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400 border border-[#333333] text-[10px] font-medium font-mono transition-colors cursor-pointer flex items-center justify-center gap-1"
                          title="Hold to cancel this order and expire payment link"
                        >
                          <span>✕</span> Hold Cancel &amp; Expire
                        </HoldToConfirmButton>
                            <button
                              type="button"
                              onClick={() => {
                                handleReset();
                              }}
                              className="flex-1 sm:flex-initial px-2.5 py-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-[10px] font-medium font-mono transition-colors cursor-pointer flex items-center justify-center gap-1"
                              title="Reset counter register to bill next customer"
                            >
                              <span>Clear &amp; Bill Next</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab("remote_orders");
                                fetchRemoteOrders();
                              }}
                              className="flex-1 sm:flex-initial px-2.5 py-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-[10px] font-medium font-mono transition-colors cursor-pointer flex items-center justify-center gap-1"
                              title="Open Remote Orders tab to monitor customer payments"
                            >
                              <span>View Remote Orders →</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="p-2 rounded-lg bg-[#0a0a0a] border border-[#222222] flex items-center justify-between text-[11px]">
                          <span className="text-zinc-400 font-mono">WhatsApp Number:</span>
                          <span className="font-mono font-medium text-zinc-200">
                            {customerPhone.replace(/\D/g, "").slice(-10) ? `+91 ${customerPhone.replace(/\D/g, "").slice(-10)}` : "Enter phone in Section 2"}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={handleSendWhatsAppPaymentLink}
                          disabled={grandTotal <= 0 || cfLinkLoading}
                          className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 active:scale-[0.99] disabled:opacity-50 text-slate-950 font-black uppercase tracking-wider text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-cyan-500/20 font-['Space_Grotesk']"
                        >
                          <span className="material-symbols-outlined text-base">send</span>
                          Send WhatsApp Payment Link (₹{grandTotal.toLocaleString("en-IN")})
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Primary Action Button (Remote WhatsApp Link only) */}
            {paymentMethod === "WhatsAppLink" && !cfPaid && (
              <div className="pt-1">
                <ProgressActionButton
                  onClick={handleSendWhatsAppPaymentLink}
                  phase={cfLinkLoading ? "loading" : "idle"}
                  loadingLabel="Generating Link..."
                  successLabel="WhatsApp Link Ready!"
                  disabled={grandTotal <= 0 || cfLinkLoading}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 active:scale-[0.99] disabled:from-[#1a1a1a] disabled:to-[#1a1a1a] disabled:text-[#666666] disabled:border disabled:border-[#2a2a2a] disabled:cursor-not-allowed text-slate-950 font-black uppercase tracking-wider text-xs sm:text-sm transition-all shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-2 cursor-pointer font-['Space_Grotesk']"
                >
                  <span className="material-symbols-outlined text-base">send</span>
                  Send WhatsApp Payment Link (₹{grandTotal.toLocaleString("en-IN")})
                </ProgressActionButton>
              </div>
            )}
          </div>
        </div>

        {/* ─── STICKY MOBILE CHECKOUT BAR (QR CODE GENERATOR FIRST FOR IPHONE / MOBILE) ─── */}
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-[#000000]/95 backdrop-blur-lg border-t border-[#222222] px-3.5 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] lg:hidden shadow-2xl">
          <div className="max-w-md mx-auto flex items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[10px] text-zinc-400 font-mono flex items-center gap-1.5 leading-none mb-0.5">
                <span>{isCustomAmountMode ? "Direct QR" : `${totalWeight.toFixed(2)} Kg`}</span>
                <span>•</span>
                <span className="text-zinc-300 font-medium truncate">
                  {paymentMethod === "HdfcUpi" ? "HDFC Bank (SmartHub)" : paymentMethod === "CashfreeQR" ? "Cashfree Link" : paymentMethod === "JkBankSoundbox" ? "J&K Bank" : "WhatsApp"}
                </span>
              </div>
              <div className="text-base sm:text-lg font-bold text-white font-mono tabular-nums leading-tight">
                Payable: <RollingNumber value={grandTotal} prefix="₹" className="text-cyan-300 font-black" />
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-shrink-0">
              {paymentMethod === "WhatsAppLink" && !cfPaid ? (
                <button
                  type="button"
                  onClick={handleSendWhatsAppPaymentLink}
                  disabled={grandTotal <= 0 || cfLinkLoading}
                  className="py-2.5 px-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 active:scale-95 disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-600 disabled:cursor-not-allowed text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-lg shadow-emerald-500/25 transition-all cursor-pointer font-['Space_Grotesk']"
                >
                  <span className="material-symbols-outlined text-base">send</span>
                  <span>{cfLinkLoading ? "Wait..." : "Send Link"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (grandTotal <= 0) return;
                    if (paymentMethod === "HdfcUpi") {
                      setHdfcQrGenerated(true);
                      setLastHdfcAmount(grandTotal);
                      setEnlargeQrModal(true);
                    } else if (paymentMethod === "CashfreeQR") {
                      generateCashfreeQr(grandTotal, true);
                    } else if (paymentMethod === "JkBankSoundbox") {
                      setSoundboxQrGenerated(true);
                      setLastSoundboxAmount(grandTotal);
                      setEnlargeQrModal(true);
                    }
                  }}
                  disabled={grandTotal <= 0}
                  className="py-2.5 px-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 active:scale-95 disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-600 disabled:cursor-not-allowed text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-lg shadow-emerald-500/25 transition-all cursor-pointer font-['Space_Grotesk']"
                >
                  <span className="material-symbols-outlined text-base">qr_code_scanner</span>
                  <span>Generate QR</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      </div>


      {/* ─── DEDICATED REMOTE ORDERS & WHATSAPP PAYMENTS DASHBOARD ─── */}
      {activeTab === "remote_orders" && (
        <div className="space-y-4 animate-fadeIn">
          {/* Bridge Banner to Customer Khata & Balances */}
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-950/40 via-slate-900 to-slate-900 border border-amber-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-lg">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-amber-400 text-base">account_balance_wallet</span>
              </div>
              <div>
                <div className="text-xs font-bold text-amber-200 font-mono flex items-center gap-2">
                  <span>Looking for Customer Balance (Khata) QRs?</span>
                  {pendingKhataCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-mono border border-amber-500/40">
                      {pendingKhataCount} Pending
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                  Partial payments &amp; pending balance QRs (e.g. Farzana Javeed ₹179, Shakeel Sir ₹95) are tracked in <strong>Customer Khata &amp; Balances</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("customer_balances")}
              className="px-3 py-1.5 rounded-lg bg-[#0a0a0a] hover:bg-[#161616] text-zinc-200 border border-[#333333] text-xs font-medium font-mono transition-colors cursor-pointer flex items-center gap-1.5 shrink-0"
            >
              <span>📒 Open Khata &amp; Balances (Tab 4) &rarr;</span>
            </button>
          </div>

          {/* KPI Summary Bar */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            {/* 1. Total Remote Orders */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-[#0a0a0a] border border-[#222222] space-y-1 shadow-sm">
              <div className="flex items-center justify-between text-slate-400 text-xs font-mono">
                <span>Total Remote Orders</span>
                <span className="material-symbols-outlined text-sm text-cyan-400">local_shipping</span>
              </div>
              <div className="text-xl sm:text-2xl font-black text-cyan-400 font-mono">
                {remoteOrders.length}
              </div>
              <div className="text-[10px] text-slate-500 font-mono">
                WhatsApp &amp; Delivery Invoices
              </div>
            </div>

            {/* 2. Awaiting Customer Payment (Due) */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-[#0a0a0a] border border-[#222222] space-y-1 shadow-sm">
              <div className="flex items-center justify-between text-zinc-400 text-xs font-mono">
                <span className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block" />
                  Payment Due
                </span>
                <span className="material-symbols-outlined text-sm text-amber-400">pending</span>
              </div>
              <div className="text-xl sm:text-2xl font-semibold text-white font-mono tabular-nums">
                ₹{pendingRemoteAmount.toLocaleString("en-IN")}
              </div>
              <div className="text-[10px] text-zinc-500 font-mono">
                {pendingRemoteCount} {pendingRemoteCount === 1 ? "customer awaiting pay" : "customers awaiting pay"}
              </div>
            </div>

            {/* 3. Paid & Completed */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-[#0a0a0a] border border-[#222222] space-y-1 shadow-sm">
              <div className="flex items-center justify-between text-zinc-400 text-xs font-mono">
                <span className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                  Collected / Paid
                </span>
                <span className="material-symbols-outlined text-sm text-emerald-400">check_circle</span>
              </div>
              <div className="text-xl sm:text-2xl font-semibold text-white font-mono tabular-nums">
                ₹{paidRemoteAmount.toLocaleString("en-IN")}
              </div>
              <div className="text-[10px] text-zinc-500 font-mono">
                {paidRemoteOrders.length} orders settled
              </div>
            </div>

            {/* 4. Payment Verification Engine */}
            <div className="bg-[#0a0a0a]/85 border border-cyan-500/30 rounded-2xl p-3 sm:p-4 space-y-1 shadow-lg">
              <div className="flex items-center justify-between text-cyan-300 text-xs font-mono font-bold">
                <span>⚡ Payment Verification</span>
                <span className="material-symbols-outlined text-sm text-cyan-400">verified</span>
              </div>
              <div className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5 pt-1">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Live Status Poller
              </div>
              <div className="text-[10px] text-cyan-400/80 font-mono">
                Webhook + Instant Check
              </div>
            </div>
          </div>

          {/* Filter, Search & Actions Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 p-2 bg-[#0a0a0a] border border-[#222222] rounded-xl shadow-sm">
            {/* Filter Tabs */}
            <div className="flex items-center gap-1 bg-[#000000] p-1 rounded-lg border border-[#222222] text-xs font-mono overflow-x-auto">
              <button
                type="button"
                onClick={() => setRemoteFilter("all")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                  remoteFilter === "all"
                    ? "bg-[#161616] text-white shadow-sm font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                All ({remoteOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setRemoteFilter("pending")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  remoteFilter === "pending"
                    ? "bg-[#161616] text-white border border-[#333333] shadow-sm font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <span>⏳ Due ({pendingRemoteCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setRemoteFilter("paid")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  remoteFilter === "paid"
                    ? "bg-[#161616] text-white border border-[#333333] shadow-sm font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <span>✅ Paid ({paidRemoteOrders.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setRemoteFilter("expired")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  remoteFilter === "expired"
                    ? "bg-[#161616] text-white border border-[#333333] shadow-sm font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <span>⏱️ Expired ({expiredRemoteCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setRemoteFilter("whatsapp")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  remoteFilter === "whatsapp"
                    ? "bg-[#161616] text-white border border-[#333333] shadow-sm font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <span>💬 WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={() => setRemoteFilter("catch_weight")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  remoteFilter === "catch_weight"
                    ? "bg-[#161616] text-white border border-[#333333] shadow-sm font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <span>🐟 POS / Weight</span>
              </button>
            </div>

            {/* Search & Actions */}
            <div className="flex items-center gap-2 flex-1 sm:flex-initial">
              <div className="relative flex-1 sm:w-64">
                <span className="material-symbols-outlined text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 text-sm">
                  search
                </span>
                <input
                  type="text"
                  value={remoteSearch}
                  onChange={(e) => setRemoteSearch(e.target.value)}
                  placeholder="Search name, phone, inv #..."
                  className="w-full pl-8 pr-7 py-1.5 bg-[#000000] border border-[#222222] rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#555555] font-mono"
                />
                {remoteSearch && (
                  <button
                    type="button"
                    onClick={() => setRemoteSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 text-xs"
                  >
                    ✕
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={fetchRemoteOrders}
                disabled={remoteLoading}
                className="px-3 py-1.5 bg-[#0a0a0a] hover:bg-[#161616] text-zinc-300 border border-[#222222] rounded-lg text-xs font-medium font-mono transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                title="Refresh Remote Orders"
              >
                <span className={`material-symbols-outlined text-sm ${remoteLoading ? "animate-spin" : ""}`}>
                  refresh
                </span>
                <span className="hidden sm:inline">Refresh</span>
              </button>

              <button
                type="button"
                onClick={handleOpenNewRemoteModal}
                className="px-3 py-1.5 bg-white hover:bg-neutral-200 text-black font-semibold rounded-lg text-xs uppercase tracking-wider transition-all flex items-center gap-1 cursor-pointer shadow-sm shrink-0"
              >
                <span className="material-symbols-outlined text-sm">add</span>
                <span>Create Manual Invoice</span>
              </button>

              {isOwnerAdmin && (
                <button
                  type="button"
                  onClick={() => setActiveTab("deal_calculator")}
                  className="px-3 py-1.5 bg-[#0a0a0a] hover:bg-[#161616] border border-[#333333] text-zinc-200 font-medium rounded-lg text-xs uppercase tracking-wider transition-colors flex items-center gap-1 cursor-pointer shadow-sm shrink-0"
                  title="Customer asking for bargain/discount? Open Deal Desk"
                >
                  <span className="material-symbols-outlined text-sm">handshake</span>
                  <span>Deal Desk</span>
                </button>
              )}
            </div>
          </div>

          {/* Orders Cards Grid */}
          <SkeletonHandoff
            loading={remoteLoading && remoteOrders.length === 0}
            skeleton={<AdminSkeletonList rows={5} />}
          >
          {filteredRemoteOrders.length === 0 ? (
            <div className="bg-[#0a0a0a]/60 border border-[#222222] rounded-2xl p-8 sm:p-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-800/80 border border-[#333333] flex items-center justify-center mx-auto text-slate-500">
                <span className="material-symbols-outlined text-2xl">receipt_long</span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">No Remote Orders Found</h3>
                <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto font-mono">
                  {remoteSearch
                    ? `No orders matching "${remoteSearch}". Try a different search term.`
                    : remoteFilter === "pending"
                    ? "All customer WhatsApp payment links are paid up! Zero pending orders."
                    : "Generate a WhatsApp payment link from the Counter Billing screen to track remote orders here."}
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenNewRemoteModal}
                className="px-4 py-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 rounded-xl text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">add_shopping_cart</span>
                Create WhatsApp Order
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
                {paginatedRemoteOrders.map((order) => {
                const isPaid = getOrderStatus(order) === "PAID";
                const isExp = isOrderExpired(order);
                const invNum = getOrderNum(order);
                const cleanPhone = String(getOrderPhone(order)).replace(/\D/g, "").slice(-10);
                const totalAmt = getOrderTotal(order);
                const totalWt = getOrderWeight(order);
                const cName = getOrderName(order);
                const paymentLinkId = getOrderPaymentLinkId(order);
                const orderItems = getOrderItems(order);
                const orderNotes = getOrderNotes(order);
                const pMethod = getOrderPaymentMethod(order);
                const pId = getOrderPaymentId(order);
                const isChecking = checkingOrderId === order.id;
                const isDeleting = deletingOrderId === order.id;
                const isTicketCopied = copiedTicketId === order.id;

                return (
                  <div
                    key={order.id}
                    className="rounded-xl p-4 space-y-3 bg-[#0a0a0a] border border-[#222222] hover:border-[#333333] transition-colors shadow-sm flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      {/* Header Row: Invoice #, Date & Status */}
                      <div className="flex items-start justify-between gap-2 border-b border-[#222222] pb-2.5">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-sm text-white tracking-tight">
                              #{invNum}
                            </span>
                            {pMethod.toLowerCase().includes("dual") ? (
                              <span className="text-[9px] font-mono font-medium bg-[#161616] border border-[#333333] text-zinc-300 px-1.5 py-0.5 rounded-md">
                                ✨ Dual (J&amp;K + CF)
                              </span>
                            ) : pMethod.toLowerCase().includes("jk") || pMethod.toLowerCase().includes("jkb") ? (
                              <span className="text-[9px] font-mono font-medium bg-[#161616] border border-[#333333] text-zinc-300 px-1.5 py-0.5 rounded-md">
                                ⚡ J&amp;K Bank Instant
                              </span>
                            ) : (
                              <span className="text-[9px] font-mono text-zinc-400 bg-[#0a0a0a] px-1.5 py-0.5 rounded-md border border-[#222222]">
                                💳 Cashfree
                              </span>
                            )}
                            {paymentLinkId && (
                              <span
                                className="text-[9px] font-mono text-slate-500 bg-black px-1.5 py-0.5 rounded border border-[#222222] truncate max-w-[90px]"
                                title={paymentLinkId}
                              >
                                {paymentLinkId}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                            {order.data?.ts
                              ? new Date(order.data.ts).toLocaleDateString("en-IN", {
                                  day: "2-digit",
                                  month: "short",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: true,
                                })
                              : order.created_at
                              ? new Date(order.created_at).toLocaleDateString("en-IN", {
                                  day: "2-digit",
                                  month: "short",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: true,
                                })
                              : "Recent"}
                          </div>
                        </div>

                        <div className="text-right flex flex-col items-end gap-1">
                          {isPaid ? (
                            <span className="px-2 py-0.5 rounded-md bg-[#161616] border border-[#333333] text-emerald-400 font-medium text-[10px] uppercase tracking-wider flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              PAID ✓
                            </span>
                          ) : isExp ? (
                            <span className="px-2 py-0.5 rounded-md bg-[#161616] border border-[#333333] text-rose-400 font-medium text-[10px] uppercase tracking-wider flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                              EXPIRED ⏱️
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-[#161616] border border-[#333333] text-amber-400 font-medium text-[10px] uppercase tracking-wider flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                              PAYMENT DUE
                            </span>
                          )}
                          <span className="font-mono text-base font-semibold text-white tabular-nums">
                            ₹{totalAmt.toLocaleString("en-IN")}
                          </span>
                        </div>
                      </div>

                      {/* Customer Information Row */}
                      <div className="p-2.5 rounded-lg bg-[#000000] border border-[#222222]/80 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-medium text-white truncate" title={cName}>
                              👤 {cName || "Valued Customer"}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditCustomerModal(order);
                                setEditCustomerName(cName !== "Valued Customer" ? cName : "");
                                setEditCustomerPhone(cleanPhone !== "N/A" ? cleanPhone : "");
                                setEditCustomerAddress(order.data?.address || order.address || orderNotes || "");
                              }}
                              className="px-1.5 py-0.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-300 hover:text-white transition-colors text-[10px] font-mono flex items-center gap-0.5 cursor-pointer border border-[#333333] shrink-0"
                              title="Edit Customer Name, Phone, or Delivery Note"
                            >
                              <span className="material-symbols-outlined text-[11px]">edit</span>
                              <span>Edit</span>
                            </button>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {cleanPhone && (
                              <>
                                <a
                                  href={`tel:+91${cleanPhone}`}
                                  className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-all text-[10px] flex items-center gap-1"
                                  title="Call Customer"
                                >
                                  <span className="material-symbols-outlined text-xs">call</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => {
                                    window.open(`https://wa.me/91${cleanPhone}`, "_blank");
                                  }}
                                  className="p-1 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-300 border border-[#333333] transition-colors text-[10px] flex items-center gap-1 cursor-pointer"
                                  title="Open WhatsApp Chat"
                                >
                                  <span className="material-symbols-outlined text-xs">chat</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="text-[11px] font-mono text-slate-400 flex items-center justify-between">
                          <span>Phone:</span>
                          <span className="text-slate-200">{cleanPhone ? `+91 ${cleanPhone}` : "N/A"}</span>
                        </div>

                        {orderNotes && (
                          <div className="text-[10.5px] text-zinc-300 bg-[#0a0a0a] border border-[#222222] p-1.5 rounded-md font-mono">
                            📍 Note: {orderNotes}
                          </div>
                        )}
                      </div>

                      {/* Trout Items & Weight Summary */}
                      <div className="text-[11px] font-mono text-slate-300 space-y-1">
                        <div className="flex items-center justify-between text-slate-400">
                          <span>Harvest Weight:</span>
                          <span className="text-white font-semibold font-mono tabular-nums">
                            {totalWt < 0.01 ? `${totalWt} Kg` : `${totalWt.toFixed(2)} Kg`}
                          </span>
                        </div>
                        {orderItems && orderItems.length > 0 && (
                          <div className="text-[10px] text-slate-400 truncate">
                            {orderItems.map((i: any) => `${i.w ?? i.weightKg ?? ""}Kg ${i.n ?? i.name ?? ""}`).join(", ")}
                          </div>
                        )}
                        {isPaid && pMethod && (
                          <div className="text-[10px] text-emerald-400 font-bold">
                            Mode: {pMethod}{" "}
                            {pId ? `(${pId})` : ""}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Action Buttons Footer */}
                    <div className="pt-2 border-t border-[#222222] space-y-2 mt-2">
                      {isPaid ? (
                        /* PAID ACTIONS */
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <div className="flex-1 min-w-[100px] p-1.5 rounded-md bg-[#161616] border border-[#333333] text-[10px] text-emerald-400 font-mono text-center flex items-center justify-center gap-1 font-medium">
                              <span>✓</span> Paid in Full
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyInvoiceLink(order)}
                              className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer ${
                                copiedInvoiceId === order.id
                                  ? "bg-zinc-700 text-white border border-zinc-600"
                                  : "bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333]"
                              }`}
                              title="Copy clean public invoice link"
                            >
                              <span>{copiedInvoiceId === order.id ? "✓" : "🔗"}</span>
                              <span>{copiedInvoiceId === order.id ? "Copied!" : "Copy Link"}</span>
                            </button>
                            <a
                              href={`/invoice/${order.data?.num || invNum || order.id}?download=true`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-200 border border-[#333333] text-[10px] font-medium font-mono transition-colors flex items-center justify-center gap-1 cursor-pointer"
                              title="Direct Download Official 1-Page A4 Tax Invoice PDF"
                            >
                              <span>📥</span>
                              <span>PDF</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => handleQuickUpdateStatus(order, "PAYMENT DUE")}
                              className="px-2 py-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-300 border border-[#333333] text-[10px] font-medium font-mono transition-colors flex items-center justify-center gap-1 cursor-pointer"
                              title="Mark back to Payment Due"
                            >
                              <span>⏳ Mark Due</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRemoteOrder(order)}
                              disabled={isDeleting}
                              className="px-2 py-1.5 rounded-md bg-[#161616] hover:bg-[#222222] text-zinc-400 hover:text-rose-400 border border-[#333333] text-[10px] font-medium font-mono transition-colors flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                              title="Delete this order record"
                            >
                              <span>🗑️</span>
                              <span>{isDeleting ? "..." : "Delete"}</span>
                            </button>
                          </div>

                          {/* ⭐ Google Review Request Button */}
                          {(() => {
                            const hasSentReview = reviewSentIds.has(order.id);
                            return (
                              <button
                                type="button"
                                onClick={() => handleSendReview(order)}
                                className={`w-full py-1.5 px-2 rounded-lg text-[10.5px] font-medium font-mono transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                                  hasSentReview
                                    ? "bg-[#161616] border border-[#333333] text-zinc-400"
                                    : "bg-[#0a0a0a] hover:bg-[#161616] border border-[#222222] text-zinc-300"
                                }`}
                                title="Send customer a WhatsApp message asking for a Google review"
                              >
                                <span>⭐</span>
                                <span>{hasSentReview ? "✓ Review Requested" : "Request Google Review"}</span>
                              </button>
                            );
                          })()}
                        </div>
                      ) : isExp ? (
                        /* EXPIRED ACTIONS */
                        <div className="space-y-1.5">
                          <div className="p-1.5 rounded-xl bg-rose-950/30 border border-rose-500/30 text-[10px] text-rose-300 font-mono text-center flex items-center justify-center gap-1 font-semibold">
                            <span>⏳</span>
                            <span>Invoice Link Expired (Customer cannot pay)</span>
                          </div>
                          <div className="grid grid-cols-5 gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyInvoiceLink(order)}
                              className={`py-1.5 px-1 rounded-xl text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer ${
                                copiedInvoiceId === order.id
                                  ? "bg-emerald-500/30 text-emerald-200 border border-emerald-400"
                                  : "bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40"
                              }`}
                              title="Copy clean public invoice link"
                            >
                              <span>{copiedInvoiceId === order.id ? "✓" : "🔗"}</span>
                              <span>{copiedInvoiceId === order.id ? "Copied" : "Copy"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReactivateInvoice(order)}
                              className="py-1.5 px-1 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer"
                              title="Reactivate link and reset 48-hour timer"
                            >
                              <span>🔄</span>
                              <span>Reset</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickUpdateStatus(order, "PAID")}
                              className="py-1.5 px-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer"
                              title="Mark paid"
                            >
                              <span>💵</span>
                              <span>Paid</span>
                            </button>
                            <a
                              href={`/invoice/${order.data?.num || invNum || order.id}?download=true`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="py-1.5 px-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-[#333333] text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer"
                              title="Direct Download Official 1-Page A4 Tax Invoice PDF"
                            >
                              <span>📥</span>
                              <span>PDF</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => handleDeleteRemoteOrder(order)}
                              disabled={isDeleting}
                              className="py-1.5 px-1 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-200 border border-rose-500/40 text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                              title="Delete invoice record"
                            >
                              <span>🗑️</span>
                              <span>{isDeleting ? "..." : "Del"}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        /* PENDING ACTIONS */
                        (() => {
                          // Calculate order age for reminder badge
                          const orderTs = order.data?.ts || (order.created_at ? new Date(order.created_at).getTime() : 0);
                          const hoursOld = orderTs ? (Date.now() - orderTs) / 3600000 : 0;
                          const needsReminder = hoursOld >= 2;
                          const hasReminded = reminderSentIds.has(order.id);
                          return (
                            <div className="space-y-1.5">
                              {/* Primary Row: Copy Link, WhatsApp Reminder, PDF */}
                              <div className="grid grid-cols-3 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCopyInvoiceLink(order)}
                                  className={`py-1.5 px-2 rounded-xl text-[10.5px] font-bold font-mono transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm ${
                                    copiedInvoiceId === order.id
                                      ? "bg-emerald-500/30 text-emerald-200 border border-emerald-400"
                                      : "bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40"
                                  }`}
                                  title="Copy clean public customer invoice link"
                                >
                                  <span>{copiedInvoiceId === order.id ? "✓" : "🔗"}</span>
                                  <span>{copiedInvoiceId === order.id ? "Link Copied!" : "Copy Link"}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleSendReminder(order)}
                                  className={`py-1.5 px-1 rounded-xl text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer relative ${
                                    hasReminded
                                      ? "bg-slate-800 border border-[#333333] text-slate-400"
                                      : needsReminder
                                      ? "bg-green-600/30 hover:bg-green-600/40 text-green-200 border border-green-400/60 shadow-md shadow-green-900/30 animate-pulse"
                                      : "bg-green-600/20 hover:bg-green-600/30 text-green-300 border border-green-500/40"
                                  }`}
                                  title="Send WhatsApp payment reminder"
                                >
                                  {needsReminder && !hasReminded && (
                                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-green-400 border border-slate-900" />
                                  )}
                                  <span>💬</span>
                                  <span>{hasReminded ? "Reminded" : needsReminder ? "Remind!" : "WhatsApp"}</span>
                                </button>

                                <a
                                  href={`/invoice/${order.data?.num || invNum || order.id}?download=true`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="py-1.5 px-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-[#333333] text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer"
                                  title="Direct Download Official 1-Page A4 Tax Invoice PDF"
                                >
                                  <span>📥</span>
                                  <span>PDF</span>
                                </a>
                              </div>

                              {/* Quick J&K Bank Confirmation Button for J&K / Dual orders */}
                              {(pMethod.toLowerCase().includes("jk") || pMethod.toLowerCase().includes("jkb") || pMethod.toLowerCase().includes("dual")) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setManualPayModal(order);
                                    setManualPayMode("J&K Bank mPay / Direct Transfer");
                                    setManualPayNote("J&K Bank transfer confirmed");
                                  }}
                                  className="w-full py-1.5 px-2 rounded-xl bg-gradient-to-r from-emerald-600/25 to-teal-600/25 hover:from-emerald-600/35 hover:to-teal-600/35 text-emerald-200 border border-emerald-500/40 text-[10.5px] font-bold font-mono transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm active:scale-[0.99]"
                                  title="Customer transferred via J&K Bank mPay or UPI — Confirm & settle in 1 click"
                                >
                                  <span>⚡</span>
                                  <span>Confirm J&amp;K Bank Transfer Received</span>
                                </button>
                              )}

                              {/* Secondary Row: Status, Mark Paid, Expire Early, Delete */}
                              <div className="grid grid-cols-4 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCheckRemoteOrderStatus(order)}
                                  disabled={isChecking}
                                  className="py-1.5 px-1 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Poll Cashfree status directly"
                                >
                                  <span className={isChecking ? "animate-spin" : ""}>🔄</span>
                                  <span>{isChecking ? "..." : "Status"}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleQuickUpdateStatus(order, "PAID")}
                                  className="py-1.5 px-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer"
                                  title="Mark paid in 1 click"
                                >
                                  <span>💵</span>
                                  <span>Paid</span>
                                </button>

                                <HoldToConfirmButton
                                  onConfirm={() => handleExpireInvoiceEarly(order, true)}
                                  holdingLabel="Hold..."
                                  confirmedLabel="Expired"
                                  holdMs={800}
                                  progressColorClassName="bg-amber-500/35"
                                  barColorClassName="bg-amber-400"
                                  className="py-1.5 px-1 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer"
                                  title="Hold to expire invoice link immediately before 48 hours"
                                >
                                  <span>⏳</span>
                                  <span>Expire</span>
                                </HoldToConfirmButton>

                                <HoldToConfirmButton
                                  onConfirm={() => handleDeleteRemoteOrder(order, true)}
                                  holdingLabel="Hold..."
                                  confirmedLabel="Deleted"
                                  holdMs={850}
                                  disabled={isDeleting}
                                  className="py-1.5 px-1 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-200 border border-rose-500/40 hover:border-rose-400 text-[10px] font-bold font-mono transition-all flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Hold to cancel this order and expire the Cashfree payment link"
                                >
                                  <span className={isDeleting ? "animate-spin" : ""}>🗑️</span>
                                  <span>{isDeleting ? "..." : "Delete"}</span>
                                </HoldToConfirmButton>
                              </div>
                            </div>
                          );
                        })()
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
              <PaginationBar
                currentPage={remoteOrdersPage}
                totalItems={filteredRemoteOrders.length}
                pageSize={50}
                onPageChange={setRemoteOrdersPage}
                itemLabel="remote orders"
                themeColor="emerald"
              />
            </>
          )}
          </SkeletonHandoff>
        </div>
      )}

      {/* ─── DEDICATED WHATSAPP CATCH-WEIGHT & RECONCILIATION WORKSPACE ─── */}
      {activeTab === "catch_weight" && (
        <CatchWeightWorkspaceTab
          upiId={upiId}
          activeScaleWeight={currentWeight}
          onOpenFourUpPrint={(slip) => {
            setCatchWeightPrintSlip(slip);
            setCatchWeightPrintOpen(true);
          }}
          onSwitchTab={setActiveTab}
          customers={dbCustomers}
          loadingCustomers={loadingDbCustomers}
        />
      )}

      {/* ─── DEDICATED DEAL DESK & LOCKED-IN QR WORKSPACE ─── */}
      {activeTab === "deal_calculator" && (
        <DealCalculatorTab
          products={products}
          activeScaleWeight={currentWeight}
          upiId={upiId}
          isOwnerAdmin={isOwnerAdmin}
          speakPaymentAnnouncement={speakPaymentAnnouncement}
          playSuccessChime={playSuccessChime}
          onPushDealToBill={handlePushDealToBill}
          onSwitchTab={setActiveTab}
          customers={dbCustomers}
          loadingCustomers={loadingDbCustomers}
        />
      )}

      {/* ─── DEDICATED CUSTOMER KHATA & BALANCES LEDGER ─── */}
      {activeTab === "customer_balances" && (
        <CustomerBalancesTab
          upiId={upiId}
          onRefreshTrigger={refreshBalancesTrigger}
        />
      )}
    </StackRecedeSurface>

      {/* ─── MANUAL PAYMENT SETTLEMENT MODAL ─── */}
      {manualPayModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setManualPayModal(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm"
        >
          <div className="relative w-full max-w-md bg-[#0a0a0a] border border-[#222222] rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#222222] pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <span>💵</span> Mark Order as Paid
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Order #{manualPayModal.data?.num || manualPayModal.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualPayModal(null)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <span className="material-symbols-outlined text-sm">close</span>
              </button>
            </div>

            <div className="p-3 rounded-xl bg-black border border-[#222222] space-y-1 text-xs font-mono">
              <div className="flex justify-between text-slate-400">
                <span>Customer:</span>
                <span className="text-white font-bold">{manualPayModal.data?.name}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Phone:</span>
                <span className="text-slate-200">+{manualPayModal.data?.phone}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Amount Payable:</span>
                <span className="text-emerald-400 font-bold text-sm">
                  ₹{Number(manualPayModal.data?.tot || 0).toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-300 block">
                Settlement / Collection Method:
              </label>
              <div className="space-y-1.5">
                {[
                  { id: "J&K Bank mPay / Direct Transfer", label: "🏦 J&K Bank mPay / Direct Transfer (Instant Settlement)" },
                  { id: "Direct UPI / Bank Transfer", label: "⚡ Direct UPI / NEFT Transfer" },
                  { id: "Cash on Delivery (Driver)", label: "💵 Cash on Delivery (Collected by Driver)" },
                  { id: "Cash Paid at Counter", label: "🤝 Cash Paid at Counter" },
                ].map((m) => (
                  <label
                    key={m.id}
                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all text-xs font-mono ${
                      manualPayMode === m.id
                        ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                        : "bg-black border-[#222222] text-slate-400 hover:border-[#333333]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="settlementMode"
                      value={m.id}
                      checked={manualPayMode === m.id}
                      onChange={() => setManualPayMode(m.id)}
                      className="accent-emerald-500"
                    />
                    <span>{m.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-300 block">
                Settlement Note (Optional):
              </label>
              <input
                type="text"
                value={manualPayNote}
                onChange={(e) => setManualPayNote(e.target.value)}
                placeholder="e.g. Collected by Bilal, delivery completed"
                className="w-full px-3 py-2 bg-black border border-[#222222] rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
              />
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualPayModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white text-xs font-bold font-mono cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleMarkManualPaid(manualPayModal, manualPayMode, manualPayNote)}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold font-mono uppercase tracking-wider cursor-pointer shadow-lg shadow-emerald-500/20 flex items-center gap-1.5"
              >
                <span>✓</span> Confirm Payment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── PRINTABLE INVOICE / PDF MODAL (WITH FLOATING TOP ACTION BAR) ─── */}
      {invoiceModalOpen && generatedInvoice && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setInvoiceModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="relative w-full max-w-md sm:max-w-xl bg-white text-slate-900 rounded-2xl sm:rounded-3xl p-3 sm:p-7 shadow-2xl space-y-4 my-auto max-h-[90dvh] overflow-y-auto overscroll-contain">
            {/* ─── FLOATING TOP STICKY BAR: 1-CLICK SHARE & PRINT (NO SCROLLING NEEDED) ─── */}
            <div className="sticky -top-3 sm:-top-7 -mx-3 sm:-mx-7 px-3 sm:px-7 py-2.5 sm:py-3 bg-black text-white border-b border-[#222222] z-30 shadow-lg flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 print:hidden">
              <div className="flex items-center justify-between sm:justify-start gap-2">
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2.5 py-1 rounded-lg">
                  {generatedInvoice.invoiceNumber}
                </span>
                <span className="text-xs font-bold text-white font-mono sm:hidden">
                  ₹{generatedInvoice.grandTotal.toLocaleString("en-IN")}
                </span>
              </div>

              {/* Floating Quick Action Buttons */}
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleShareWhatsApp}
                  className="flex-1 sm:flex-initial py-2 px-2.5 sm:px-3.5 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] active:scale-95 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1 shadow-md transition-all cursor-pointer"
                >
                  <span>💬</span>
                  <span className="truncate">WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const origin = typeof window !== "undefined" ? window.location.origin : "https://urbantrout.in";
                    const url = `${origin}/invoice/${generatedInvoice.invoiceNumber}`;
                    if (typeof navigator !== "undefined" && navigator.clipboard) {
                      navigator.clipboard.writeText(url);
                    }
                    setCopiedInvoiceId(generatedInvoice.invoiceNumber);
                    setTimeout(() => setCopiedInvoiceId(null), 2500);
                  }}
                  className={`flex-1 sm:flex-initial py-2 px-2.5 sm:px-3.5 rounded-xl active:scale-95 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1 transition-all cursor-pointer shadow-sm ${
                    copiedInvoiceId === generatedInvoice.invoiceNumber
                      ? "bg-emerald-500/30 text-emerald-200 border border-emerald-400"
                      : "bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40"
                  }`}
                  title="Copy clean public invoice link"
                >
                  <span>{copiedInvoiceId === generatedInvoice.invoiceNumber ? "✓" : "🔗"}</span>
                  <span className="truncate">{copiedInvoiceId === generatedInvoice.invoiceNumber ? "Copied!" : "Copy Link"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const origin = typeof window !== "undefined" ? window.location.origin : "https://urbantrout.in";
                    const url = `${origin}/invoice/${generatedInvoice.invoiceNumber}?download=true`;
                    window.open(url, "_blank");
                  }}
                  className="flex-1 sm:flex-initial py-2 px-2.5 sm:px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1 border border-[#333333] transition-all cursor-pointer shadow-sm"
                  title="Direct Download Official 1-Page A4 Tax Invoice PDF"
                >
                  <span>📥</span>
                  <span className="truncate">Download PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setFourUpModalOpen(true)}
                  className="flex-1 sm:flex-initial py-2 px-2.5 sm:px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1 border border-[#333333] transition-all cursor-pointer"
                  title="Print 2 slips on 1 A4 sheet using Canon MF244dw laser printer (Half-A4 reusable)"
                >
                  <span>🖨️</span>
                  <span className="truncate">2-in-1 Sheet</span>
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 sm:flex-initial py-2 px-2.5 sm:px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1 border border-[#333333] transition-all cursor-pointer"
                >
                  <span>🖨️</span>
                  <span className="truncate">Print Full</span>
                </button>

                <button
                  type="button"
                  onClick={() => setInvoiceModalOpen(false)}
                  className="p-2 rounded-xl bg-[#0a0a0a] hover:bg-slate-800 text-slate-400 hover:text-white border border-[#222222] transition-all cursor-pointer flex items-center justify-center shrink-0"
                  title="Close Window"
                >
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              </div>
            </div>


            {/* ─── PRINTABLE / DOWNLOADABLE INVOICE CONTENT ─── */}
            <div id="printable-receipt" className="space-y-4 pt-1">
              {/* Receipt Header */}
              <div className="text-center pb-3 border-b border-dashed border-slate-300">
                <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                  URBAN TROUT AQUACULTURE
                </h2>
                <p className="text-[11px] text-slate-500 font-medium">Naseem Bagh / Malabagh, Srinagar, J&amp;K — 190006</p>
                <p className="text-[11px] text-slate-500 font-medium">Helpline: +91 84910 06127 | info.urbantrout@gmail.com</p>
                <div className="inline-block mt-2 px-3 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-extrabold uppercase tracking-widest">
                  TAX INVOICE &amp; PAYMENT REQUEST
                </div>
              </div>

              {/* Invoice Meta */}
              <div className="flex justify-between text-[11px] sm:text-xs text-slate-600 font-mono">
                <div>
                  <p><strong>Invoice:</strong> {generatedInvoice.invoiceNumber}</p>
                  <p><strong>Customer:</strong> {generatedInvoice.customerName}</p>
                  <p><strong>Phone:</strong> {generatedInvoice.customerPhone}</p>
                </div>
                <div className="text-right">
                  <p><strong>Date:</strong> {generatedInvoice.date}</p>
                  <p>
                    <strong>Status:</strong>{" "}
                    <span className={generatedInvoice.paymentStatus === "PAID" ? "text-emerald-700 font-bold uppercase" : "text-amber-700 font-bold uppercase"}>
                      {generatedInvoice.paymentStatus}
                    </span>
                  </p>
                  {generatedInvoice.paymentId && (
                    <p className="text-[10px] text-slate-500 font-mono">Ref: {generatedInvoice.paymentId}</p>
                  )}
                </div>
              </div>

              {/* Itemized Table */}
              <div className="border-t border-b border-dashed border-slate-300 py-2.5">
                <table className="w-full text-[11px] sm:text-xs text-left">
                  <thead>
                    <tr className="border-b font-bold text-slate-700">
                      <th className="py-1">Item Description</th>
                      <th className="py-1 text-center">Weight</th>
                      <th className="py-1 text-right">Rate</th>
                      <th className="py-1 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {buildInvoiceCostBreakdown(generatedInvoice.items, generatedInvoice.deliveryFee, generatedInvoice.grandTotal).lines.map((line, idx) => (
                      <tr key={idx} className={line.kind === "cleaning" || line.kind === "delivery" ? "bg-slate-50/70" : ""}>
                        <td className="py-1.5 pr-2 font-sans font-medium text-slate-800">
                          {line.kind === "cleaning" || line.kind === "delivery" ? `+ ${line.label}` : line.label}
                        </td>
                        <td className="py-1.5 text-center font-bold">{line.qtyDisplay}</td>
                        <td className="py-1.5 text-right">{line.rateDisplay}</td>
                        <td className="py-1.5 text-right font-bold">
                          {line.amount < 0 ? `-₹${Math.abs(line.amount).toLocaleString("en-IN")}` : `₹${line.amount.toLocaleString("en-IN")}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Grand Total Summary */}
              <div className="space-y-1 text-right">
                <div className="flex justify-between text-xs text-slate-600 font-mono">
                  <span>Total Harvest Weight:</span>
                  <span className="font-bold">{generatedInvoice.totalWeight.toFixed(2)} Kg</span>
                </div>
                <div className="flex justify-between text-sm sm:text-base font-black text-slate-900 font-mono pt-1.5 border-t">
                  <span>TOTAL BILL:</span>
                  <span className="text-base sm:text-xl text-slate-950">₹{generatedInvoice.grandTotal.toLocaleString("en-IN")}</span>
                </div>

                {generatedInvoice.paidAmount !== undefined && generatedInvoice.paidAmount < generatedInvoice.grandTotal && (
                  <div className="space-y-1.5 pt-1 text-left">
                    <div className="flex justify-between text-xs text-emerald-800 font-mono font-semibold">
                      <span>Amount Received / Advance:</span>
                      <span>₹{generatedInvoice.paidAmount.toLocaleString("en-IN")}</span>
                    </div>

                    {generatedInvoice.balanceAmount > 0 ? (
                      <div className="flex justify-between text-xs sm:text-sm text-amber-900 font-black font-mono bg-amber-50 p-2 rounded-xl border border-amber-200">
                        <span>REMAINING BALANCE DUE:</span>
                        <span>₹{generatedInvoice.balanceAmount.toLocaleString("en-IN")}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-emerald-800 font-bold bg-emerald-50 p-2 rounded-xl border border-emerald-200 text-center">
                        ✓ Settled as Agreed Final Payment (Discount/Waiver Applied - Nil Balance)
                      </div>
                    )}

                    {/* Fast Trigger for Balance WhatsApp Reminder & QR */}
                    {generatedInvoice.balanceAmount > 0 && (
                      <div className="pt-1 print:hidden">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveBalanceModalRecord({
                              id: generatedInvoice.invoiceNumber,
                              invoice_id: generatedInvoice.invoiceNumber,
                              customer_name: generatedInvoice.customerName,
                              customer_phone: generatedInvoice.customerPhone,
                              total_amount: generatedInvoice.grandTotal,
                              paid_amount: generatedInvoice.paidAmount || 0,
                              balance_amount: generatedInvoice.balanceAmount,
                              status: "pending",
                              created_at: new Date().toISOString(),
                              items_summary: generatedInvoice.items?.map((i: any) => i.name).join(", "),
                            });
                            setIsBalanceModalOpen(true);
                          }}
                          className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-sm">notifications_active</span>
                          Send Balance WhatsApp Reminder / Generate QR
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ─── EMBEDDED UPI QR CODE / PAID VERIFICATION BADGE ─── */}
              {generatedInvoice.paymentStatus === "PAID" ? (
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-1.5">
                  <div className="w-10 h-10 rounded-full bg-emerald-500 text-white flex items-center justify-center mx-auto text-xl font-bold shadow-sm">
                    ✓
                  </div>
                  <h4 className="text-sm font-extrabold text-emerald-900 tracking-wide uppercase">
                    Payment Received &amp; Verified
                  </h4>
                  <p className="text-xs text-emerald-800 font-mono font-medium">
                    Method: {generatedInvoice.paymentMethod} {generatedInvoice.paymentId ? `• Ref: ${generatedInvoice.paymentId}` : ""}
                  </p>
                  <p className="text-[10px] text-emerald-600">
                    Payment recorded on {generatedInvoice.date}
                  </p>
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-2.5">
                  <div className="flex justify-center">
                    <div className="w-44 h-44 sm:w-52 sm:h-52 bg-white border border-slate-300 rounded-2xl shadow-sm overflow-hidden inline-flex items-center justify-center">
                      <img
                        src={generatedInvoice.upiQrCodeUrl}
                        alt="Scan & Pay"
                        className="w-full h-full object-contain p-2"
                      />
                    </div>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                      Scan with Any UPI App (GPay / PhonePe / Paytm)
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                      {(generatedInvoice.paymentMethod?.includes("Cashfree") || generatedInvoice.paymentMethod?.includes("Razorpay")) ? "Cashfree Verified Gateway" : `UPI ID: ${generatedInvoice.upiId}`}
                    </p>
                  </div>
                </div>
              )}

              {/* ─── VISCERAL LOSS EDUCATION NOTICE (USER MANDATE) ─── */}
              <div className="bg-slate-50 border border-slate-300 rounded-xl p-3 text-[11px] text-slate-800 leading-relaxed space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-slate-900 text-xs">
                  <span>⚖️</span>
                  <span>Net Weight &amp; Visceral Loss Notice (Cleaned &amp; Gutted Trout)</span>
                </div>
                <p className="text-slate-600 text-[10px] leading-relaxed">
                  Fresh Himalayan Rainbow Trout is weighed whole at live harvest. During professional hygienic cleaning &amp; gutting, the entrails, gills, and internal viscera are thoroughly removed and washed. This results in a natural, standard visceral loss of <strong>15% to 20%</strong> in total weight. You receive 100% wholesome, clean, ready-to-cook meat with zero kitchen waste!
                </p>
              </div>

              {/* ─── FRESH TROUT CULINARY TIPS & CARE ─── */}
              <div className="border border-slate-300 rounded-xl p-3 text-[11px] text-slate-800 space-y-2">
                <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                  <span>🐟</span>
                  <span>Fresh Trout Culinary Tips &amp; Care</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px] leading-relaxed">
                  <div className="bg-emerald-50/70 p-2.5 rounded-lg border border-emerald-200/80">
                    <p className="font-bold text-emerald-900 mb-0.5">✅ DO&apos;S (Gourmet Tips):</p>
                    <ul className="text-slate-700 list-disc pl-3.5 space-y-0.5">
                      <li>Store in refrigerator (0°C–4°C) to lock in natural mountain sweetness.</li>
                      <li>Best cooked fresh within 24–48 hours for prime flavour.</li>
                      <li>Rinse gently under cold water before seasoning.</li>
                      <li>Cook lightly (6–8 mins) to preserve tenderness &amp; omega-3s.</li>
                    </ul>
                  </div>
                  <div className="bg-rose-50/70 p-2.5 rounded-lg border border-rose-200/80">
                    <p className="font-bold text-rose-900 mb-0.5">❌ DON&apos;TS:</p>
                    <ul className="text-slate-700 list-disc pl-3.5 space-y-0.5">
                      <li>Do NOT wash with warm or hot water (preserves firm texture).</li>
                      <li>Do NOT leave standing at room temperature.</li>
                      <li>Do NOT refreeze once thawed.</li>
                      <li>Do NOT overcook—gentle pan-fry or bake is best!</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Authorized Signatory Block */}
              <div className="pt-2 border-t border-slate-200 flex justify-between items-end">
                <div className="text-[10px] text-slate-500 font-mono">
                  <p className="font-semibold text-slate-700">Official Tax Invoice</p>
                  <p className="text-[9px] text-slate-400">Urban Trout RAS Aquaculture Farm</p>
                </div>
                <div className="text-right flex flex-col items-end">
                  <span className="text-[9px] font-bold text-slate-700 uppercase tracking-wider font-sans">
                    for URBAN TROUT AQUACULTURE
                  </span>
                  <div className="relative my-0.5 flex justify-end">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/urban-trout-seal.png"
                      alt="Authorized Signatory Seal"
                      className="w-16 h-16 sm:w-20 sm:h-20 object-contain -my-1 opacity-95 mix-blend-multiply pointer-events-none select-none"
                    />
                  </div>
                  <span className="text-[9px] text-slate-500 font-mono border-t border-slate-400 pt-0.5 inline-block">
                    Authorized Signatory
                  </span>
                </div>
              </div>

              {/* Footer Note */}
              <div className="text-center pt-2 text-[10px] sm:text-[11px] text-slate-500 leading-tight">
                <p className="font-semibold text-slate-700">Fresh Live RAS Tank Harvested Trout</p>
                <p className="mt-0.5">Live mountain spring harvest • Best enjoyed fresh within 48 hours.</p>
                <p className="font-mono text-[9px] text-slate-400 mt-1">Thank you for visiting Urban Trout Farm, Srinagar!</p>
              </div>
            </div>

            {/* Bottom Dismiss Button (Hidden in Print) */}
            <div className="pt-2 border-t print:hidden">
              <button
                type="button"
                onClick={() => setInvoiceModalOpen(false)}
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
              >
                Done &amp; Close Window
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── 4-UP INVOICE MODAL (CANON MF244DW) ─── */}
      {fourUpModalOpen && generatedInvoice && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setFourUpModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="relative w-full max-w-5xl my-4">
            <FourUpInvoiceSheet
              invoices={[
                {
                  invoiceNumber: generatedInvoice.invoiceNumber,
                  customerName: generatedInvoice.customerName,
                  customerPhone: generatedInvoice.customerPhone,
                  createdAt: generatedInvoice.date || Date.now(),
                  items: (generatedInvoice.items || []).map((i: any) => ({
                    name: i.name,
                    weightKg: i.weightKg,
                    quantity: i.weightKg,
                    pricePerKg: i.pricePerKg,
                    price: i.pricePerKg,
                    total: i.total,
                  })),
                  totalWeight: generatedInvoice.totalWeight,
                  grandTotal: generatedInvoice.grandTotal,
                  paidAmount: generatedInvoice.paidAmount,
                  balanceAmount: generatedInvoice.balanceAmount,
                  paymentStatus: generatedInvoice.paymentStatus,
                  paymentMethod: generatedInvoice.paymentMethod,
                  paymentId: generatedInvoice.paymentId,
                  notes: generatedInvoice.notes,
                  upiId: generatedInvoice.upiId || upiId,
                  qrImageUrl: generatedInvoice.upiQrCodeUrl,
                },
              ]}
              repeatSingle={true}
              onClose={() => setFourUpModalOpen(false)}
              showControls={true}
            />
          </div>
        </div>
      )}

      {/* ─── CATCH-WEIGHT 4-UP INVOICE MODAL (CANON MF244DW) ─── */}
      {catchWeightPrintOpen && catchWeightPrintSlip && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setCatchWeightPrintOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto"
        >
          <div className="relative w-full max-w-5xl my-4">
            <FourUpInvoiceSheet
              invoices={[catchWeightPrintSlip]}
              repeatSingle={true}
              onClose={() => setCatchWeightPrintOpen(false)}
              showControls={true}
            />
          </div>
        </div>
      )}

      {/* ─── FULLSCREEN / GIANT CUSTOMER QR MODAL ─── */}
      {enlargeQrModal && (
        <div
          onClick={() => setEnlargeQrModal(false)}
          className="ut-backdrop-fade fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 md:p-6 bg-black/90 backdrop-blur-md cursor-pointer overflow-y-auto overscroll-contain"
        >
          <SharedModalSurface
            originKey="billing-qr-modal"
            onClick={(e) => e.stopPropagation()}
            className="bg-[#04121c] border border-cyan-400/25 rounded-2xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden text-left shadow-[0_24px_80px_rgba(0,0,0,0.85),0_0_50px_rgba(34,211,238,0.08)] cursor-default"
          >
            {/* Shareable Capture Card Region (Header + Details + QR) */}
            <div ref={qrCardCaptureRef} className="flex-1 min-h-0 flex flex-col overflow-y-auto bg-gradient-to-b from-[#04121c] via-[#030f18] to-[#020c13]">
            {/* Sticky Branded Header */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 bg-[#020d15] border-b border-cyan-400/15 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 text-left min-w-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/headerfooterlogo.png"
                  alt="Urban Trout Aquaculture"
                  className="h-9 sm:h-10 w-auto object-contain shrink-0"
                />
                <div className="hidden sm:block h-7 w-px bg-cyan-400/15 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[9.5px] uppercase font-mono font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                      {paymentMethod === "HdfcUpi" ? "HDFC SmartHub Vyapar • Soundbox" : paymentMethod === "JkBankSoundbox" ? `Instant UPI QR • ${terminalId}` : "Cashfree Instant UPI"}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                    Fresh Himalayan Rainbow Trout • {qrIstStamp} IST
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setEnlargeQrModal(false)}
                title="Close (Esc)"
                className="pdf-exclude w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-slate-300 hover:text-white transition-colors flex items-center justify-center cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <div className="p-4 sm:p-6">

            {(soundboxPaid || cfPaid || hdfcPaid) ? (
              /* ─── PAYMENT CONFIRMED CELEBRATION VIEW INSIDE MODAL ─── */
              <div className="w-full py-6 px-4 rounded-3xl bg-gradient-to-b from-emerald-950/60 to-slate-950 border-2 border-emerald-500/50 text-center space-y-4 animate-fadeIn">
                <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 border-2 border-emerald-400 text-emerald-400 flex items-center justify-center mx-auto text-3xl font-black shadow-lg shadow-emerald-500/30">
                  ✓
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] uppercase font-mono font-bold tracking-widest text-emerald-400 block">
                    {cfPaid ? "Cashfree UPI Payment Confirmed" : hdfcPaid ? "HDFC SmartHub Vyapar Payment Confirmed" : "Soundbox Payment Confirmed"}
                  </span>
                  <h3 className="text-2xl sm:text-3xl font-black text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                    ₹{(cfPaymentDetails?.amount || grandTotal).toLocaleString("en-IN")}.00 PAID
                  </h3>
                  <p className="text-xs text-emerald-300 font-mono">
                    {cfPaid
                      ? `⚡ Verified via Cashfree • Ref: ${cfPaymentDetails?.id || "pay_verified"}`
                      : hdfcPaid
                      ? `⚡ Collected on HDFC SmartHub Vyapar Soundbox (${HDFC_COUNTER_VPA})`
                      : `🔊 Voice announcement confirmed on counter soundbox (${terminalId})`}
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-[#0a0a0a]/80 border border-[#222222] text-left max-w-md mx-auto space-y-2 font-mono text-xs">
                  <div className="flex justify-between text-slate-300">
                    <span>Catch Item:</span>
                    <span className="font-bold text-white">
                      {!isCustomAmountMode && billItems.length === 1
                        ? (billItems[0].name.toLowerCase().includes("gutted")
                            ? "Premium Gutted Rainbow Trout"
                            : billItems[0].name.toLowerCase().includes("whole")
                            ? "Whole Rainbow Trout"
                            : billItems[0].name)
                        : `${billItems.length} Fish Catch Items`}
                    </span>
                  </div>
                  {!isCustomAmountMode && (
                    <>
                      <div className="flex justify-between text-slate-300">
                        <span>Harvest Weight:</span>
                        <span className="font-bold text-white">{totalWeight.toFixed(2)} Kg</span>
                      </div>
                      {billItems.length === 1 && (
                        <div className="flex justify-between text-slate-300">
                          <span>Rate Given:</span>
                          <span className="font-bold text-emerald-400">₹{billItems[0].pricePerKg} / Kg</span>
                        </div>
                      )}
                      {totalDiscountSaved > 0 && (
                        <div className="flex justify-between text-amber-300 font-bold">
                          <span>Customer Saved:</span>
                          <span>₹{totalDiscountSaved.toLocaleString("en-IN")} ({discountPctSaved}% Off)</span>
                        </div>
                      )}
                    </>
                  )}
                  {customerName && (
                    <div className="flex justify-between text-slate-300 pt-1.5 border-t border-[#222222]">
                      <span>Billed To:</span>
                      <span className="font-bold text-white">{customerName} {customerPhone ? `(${customerPhone})` : ""}</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 pt-2 max-w-md mx-auto">
                  <button
                    type="button"
                    onClick={() => setEnlargeQrModal(false)}
                    className="flex-1 py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
                  >
                    Back to POS
                  </button>
                </div>
              </div>
            ) : (
              /* ─── ACTIVE PAYMENT PRESENTATION (SPACIOUS 12-COL SPLIT, QR FIRST ON MOBILE) ─── */
              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 text-left items-center">
                {/* ─── LEFT COLUMN (7 Cols): TOTAL PAYABLE & CLEAR DISCOUNT BREAKDOWN ─── */}
                <div className="md:col-span-7 space-y-3.5 order-2 md:order-1">
                  {/* Hero Amount Banner */}
                  <div className="rounded-2xl bg-gradient-to-br from-[#020e17] via-[#04141f] to-[#041c1a] border border-emerald-400/35 p-4 sm:p-5 space-y-2.5 shadow-lg shadow-black/40">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase font-mono font-bold tracking-widest text-sky-300/80">
                        Total Payable Amount
                      </span>
                      <div className="inline-flex items-center gap-1.5 text-[10px] text-emerald-300 font-mono">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        <span>Locked to counter scale</span>
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-3 flex-wrap">
                      <div className="flex items-baseline gap-2.5">
                        <div className="text-3xl sm:text-4xl font-black text-emerald-400 font-mono tracking-tight tabular-nums">
                          ₹{grandTotal.toLocaleString("en-IN")}.00
                        </div>
                        {totalDiscountSaved > 0 && (
                          <span className="text-base sm:text-lg font-bold text-slate-500 line-through font-mono tabular-nums">
                            ₹{standardBillTotal.toLocaleString("en-IN")}
                          </span>
                        )}
                      </div>

                      {totalDiscountSaved > 0 && (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/50 text-xs text-amber-200 font-mono font-bold">
                          <span className="material-symbols-outlined text-sm text-amber-300">sell</span>
                          <span>You Saved ₹{totalDiscountSaved.toLocaleString("en-IN")} ({discountPctSaved}% Off)</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Fish Item Breakdown Card */}
                  {!isCustomAmountMode && billItems.length > 0 ? (
                    billItems.length === 1 ? (
                      (() => {
                        const singleItem = billItems[0];
                        const nameLower = (singleItem.name || "").toLowerCase();
                        const idLower = (singleItem.id || "").toLowerCase();
                        const isGutted = nameLower.includes("gutted") || idLower.includes("gutted");
                        const isWhole = nameLower.includes("whole") || idLower.includes("whole");
                        const fishTypeName = isGutted
                          ? "Premium Gutted Rainbow Trout"
                          : isWhole
                          ? "Whole Rainbow Trout"
                          : singleItem.name;
                        const { stdRate, perKgOff, stdTotal, saved } = getItemDiscountMeta(singleItem);

                        return (
                          <div className="rounded-2xl bg-[#030f18]/90 border border-cyan-400/20 p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-cyan-400/15">
                              <div className="min-w-0">
                                <h4 className="text-sm sm:text-base font-bold text-white leading-tight truncate" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                                  {fishTypeName}
                                </h4>
                                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                                  {isGutted
                                    ? "Hygienically gutted • Gills & entrails cleaned"
                                    : isWhole
                                    ? "Live harvested whole fresh trout"
                                    : "Farm-fresh aquaculture trout"}
                                </p>
                              </div>
                              {isGutted ? (
                                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 text-[10px] font-bold uppercase font-mono tracking-wider shrink-0">
                                  Gutted
                                </span>
                              ) : isWhole ? (
                                <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/35 text-[10px] font-bold uppercase font-mono tracking-wider shrink-0">
                                  Whole
                                </span>
                              ) : (
                                <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 text-[10px] font-bold shrink-0">
                                  Fresh
                                </span>
                              )}
                            </div>

                            {/* 3 Clean Spacious Metric Tiles */}
                            <div className="grid grid-cols-3 gap-2.5 text-center">
                              <div className="p-2.5 rounded-xl bg-[#061724] border border-cyan-400/15">
                                <span className="text-[9.5px] uppercase font-mono text-slate-400 block">Type</span>
                                <span className="text-sm font-black text-slate-100 block mt-0.5">
                                  {isGutted ? "Gutted" : isWhole ? "Whole" : "Trout"}
                                </span>
                                <span className="text-[9.5px] text-slate-500 font-mono block mt-0.5">
                                  {isGutted ? "100% Meat" : "Harvested"}
                                </span>
                              </div>

                              <div className="p-2.5 rounded-xl bg-[#061724] border border-cyan-400/15">
                                <span className="text-[9.5px] uppercase font-mono text-slate-400 block">Weight</span>
                                <span className="text-sm font-black text-white font-mono tabular-nums block mt-0.5">
                                  {singleItem.weightKg.toFixed(2)} Kg
                                </span>
                                <span className="text-[9.5px] text-slate-500 font-mono block mt-0.5">Scale Net</span>
                              </div>

                              <div className={`p-2.5 rounded-xl border ${perKgOff > 0 ? "bg-amber-950/25 border-amber-500/40" : "bg-emerald-950/25 border-emerald-500/35"}`}>
                                <span className={`text-[9.5px] uppercase font-mono block ${perKgOff > 0 ? "text-amber-300" : "text-emerald-300"}`}>
                                  {perKgOff > 0 ? "Deal Rate" : "Rate Given"}
                                </span>
                                <div className="flex items-baseline justify-center gap-1 mt-0.5 whitespace-nowrap">
                                  {perKgOff > 0 && (
                                    <span className="text-[11px] font-normal text-slate-500 line-through font-mono">
                                      ₹{stdRate}
                                    </span>
                                  )}
                                  <span className="text-sm font-black text-emerald-400 font-mono tabular-nums">
                                    ₹{singleItem.pricePerKg}/Kg
                                  </span>
                                </div>
                                <span className={`text-[9.5px] font-mono block mt-0.5 ${perKgOff > 0 ? "text-amber-300 font-bold" : "text-emerald-400/80"}`}>
                                  {perKgOff > 0 ? `-₹${perKgOff}/Kg Off` : "Standard"}
                                </span>
                              </div>
                            </div>

                            {/* Clean Single-Line Breakdown Rows */}
                            <div className="px-3.5 py-2.5 rounded-xl bg-[#061724] border border-cyan-400/15 space-y-1.5 text-xs font-mono">
                              <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                <span className="text-slate-400">Calculation:</span>
                                <span className="text-slate-200 tabular-nums">
                                  {singleItem.weightKg.toFixed(2)} Kg × ₹{singleItem.pricePerKg}/Kg ={" "}
                                  {saved > 0 && (
                                    <span className="text-slate-500 line-through mr-1.5 font-normal">
                                      ₹{stdTotal.toLocaleString("en-IN")}
                                    </span>
                                  )}
                                  <strong className="text-emerald-400 font-black">₹{singleItem.total.toLocaleString("en-IN")}</strong>
                                </span>
                              </div>
                              {saved > 0 && (
                                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80 text-amber-300 font-bold whitespace-nowrap">
                                  <span>Special Counter Discount (-₹{perKgOff}/Kg)</span>
                                  <span className="text-emerald-300">Saved ₹{saved.toLocaleString("en-IN")}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      /* Multi-item bill breakdown */
                      <div className="rounded-2xl bg-black/80 border border-emerald-500/30 p-3 space-y-2">
                        <div className="flex items-center justify-between pb-1.5 border-b border-[#222222]">
                          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-300 font-mono">
                            Catch Items Breakdown ({billItems.length})
                          </span>
                          <span className="text-[10.5px] text-emerald-400 font-mono font-bold">
                            Total: {totalWeight.toFixed(2)} Kg
                          </span>
                        </div>
                        <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                          {billItems.map((item, idx) => {
                            const nameLower = (item.name || "").toLowerCase();
                            const isGutted = nameLower.includes("gutted");
                            const isWhole = nameLower.includes("whole");
                            return (
                              <div
                                key={item.id || idx}
                                className="p-2 rounded-xl bg-[#0a0a0a]/80 border border-[#222222]/80 flex items-center justify-between text-xs font-mono"
                              >
                                <div>
                                  <div className="font-bold text-slate-200 flex items-center gap-1">
                                    <span>{isGutted ? "✨" : isWhole ? "🐟" : "📦"}</span>
                                    <span>{isGutted ? "Gutted Trout" : isWhole ? "Whole Trout" : item.name}</span>
                                  </div>
                                  <div className="text-[9.5px] text-slate-400">
                                    {item.weightKg.toFixed(2)} Kg @ ₹{item.pricePerKg}/Kg
                                  </div>
                                </div>
                                <div className="text-right">
                                  <div className="font-black text-emerald-400">₹{item.total.toLocaleString("en-IN")}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )
                  ) : (
                    /* Direct Amount Mode */
                    <div className="rounded-2xl bg-black/80 border border-emerald-500/30 p-3.5 space-y-1">
                      <span className="text-[10px] uppercase font-mono text-slate-400 block">Direct Payment Bill</span>
                      <div className="text-sm font-bold text-white font-mono">{customNote || "Catch-Weight Counter Payment"}</div>
                      <p className="text-[11px] text-slate-400">Amount verified on live counter checkout.</p>
                    </div>
                  )}

                  {/* Customer information chip if available */}
                  {customerName && (
                    <div className="px-3.5 py-2 rounded-xl bg-slate-950/70 border border-slate-800 text-xs font-mono text-slate-300 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 truncate">
                        <span className="material-symbols-outlined text-sm text-cyan-400">person</span>
                        <span>Billed to: <strong className="text-white">{customerName}</strong></span>
                      </span>
                      {customerPhone && <span className="text-slate-400 shrink-0">{customerPhone}</span>}
                    </div>
                  )}
                </div>

                {/* ─── RIGHT COLUMN (5 Cols): BRANDED SMART UPI QR CODE PLATE (Order 1 on mobile, Order 2 on Desktop) ─── */}
                <div className="md:col-span-5 flex flex-col items-center space-y-2.5 order-1 md:order-2">
                  {/* Giant Branded QR Plate */}
                  <div className="w-60 sm:w-64 bg-white border-2 border-cyan-400/70 rounded-3xl shadow-[0_0_45px_rgba(34,211,238,0.18)] overflow-hidden relative flex flex-col items-center pt-2.5 pb-3 px-3">
                    <div className="text-[9.5px] font-mono font-extrabold tracking-widest uppercase text-sky-800 pb-1">
                      Urban Trout • Verified UPI
                    </div>
                    <div className="w-52 h-52 sm:w-56 sm:h-56 flex items-center justify-center">
                    {paymentMethod === "CashfreeQR" && cfPosShortUrl ? (
                      <div className="flex flex-col items-center justify-center text-center p-3 space-y-2">
                        <span className="text-3xl">🔗</span>
                        <span className="text-xs font-black text-slate-900">1-Tap Cashfree Link</span>
                        <a
                          href={cfPosShortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-mono text-blue-600 underline break-all"
                        >
                          {cfPosShortUrl}
                        </a>
                        <span className="text-[10px] text-slate-600">Pay via GPay, PhonePe, Paytm, mPay</span>
                      </div>
                    ) : paymentMethod === "HdfcUpi" ? (
                      <img
                        src={hdfcQrCodeUrl}
                        alt="HDFC Bank SmartHub Vyapar QR"
                        className="w-full h-full object-contain select-none pointer-events-none rounded-2xl"
                      />
                    ) : (
                      <img
                        src={upiQrCodeUrl}
                        alt="Counter UPI QR"
                        className="w-full h-full object-contain select-none pointer-events-none rounded-2xl"
                      />
                    )}
                    </div>
                  </div>

                  <div className="space-y-1.5 w-full text-center">
                    <p className="text-xs font-bold text-white">
                      {paymentMethod === "HdfcUpi"
                        ? "Scan with Google Pay, PhonePe, Paytm, PayZapp, or Any UPI App"
                        : paymentMethod === "JkBankSoundbox"
                        ? "Scan with J&K mPay Delight, Google Pay, PhonePe, or Paytm"
                        : "Tap link to pay via Google Pay, PhonePe, Paytm, J&K Bank mPay, or BHIM UPI"}
                    </p>

                    {/* Supported Apps Chips */}
                    <div className="flex flex-wrap items-center justify-center gap-1 pt-0.5">
                      {["Google Pay", "PhonePe", "Paytm", "J&K mPay", "BHIM UPI"].map((app) => (
                        <span
                          key={app}
                          className="px-2 py-0.5 rounded-md bg-slate-800/90 text-slate-300 border border-[#333333]/80 text-[9px] font-mono font-semibold"
                        >
                          {app}
                        </span>
                      ))}
                    </div>

                    {/* UPI ID + Copy */}
                    <div className="flex items-center justify-center gap-1.5 text-[10px] text-slate-400 font-mono pt-1">
                      <span>{paymentMethod === "HdfcUpi" ? HDFC_COUNTER_VPA : paymentMethod === "CashfreeQR" ? (cfPosShortUrl || "Cashfree 1-Tap Link") : upiId}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const target = paymentMethod === "HdfcUpi" ? HDFC_COUNTER_VPA : paymentMethod === "CashfreeQR" ? (cfPosShortUrl || upiId) : upiId;
                          navigator.clipboard.writeText(target);
                          setCopiedUpi(true);
                          setTimeout(() => setCopiedUpi(false), 2500);
                        }}
                        className="pdf-exclude text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:text-emerald-400 cursor-pointer border border-[#333333] transition-colors"
                      >
                        {copiedUpi ? "✓ Copied" : "Copy"}
                      </button>
                    </div>
                    {paymentMethod !== "CashfreeQR" && (
                      <div className="text-[9.5px] text-cyan-300/90 font-mono bg-[#020d15] border border-cyan-400/20 rounded-lg px-2.5 py-1 inline-block">
                        Bank Note: <strong className="text-slate-200">{posUpiNote}</strong>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            </div>
            </div>

            {/* Sticky Full-Width Footer with Copy QR Image + Save PNG + Back */}
            <div className="shrink-0 px-5 sm:px-6 py-3 bg-[#020d15] border-t border-cyan-400/15 flex items-center justify-between gap-2.5 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => handleCopyQrAsImage(false)}
                  disabled={copyingQrImage}
                  className={`px-3.5 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-lg ${
                    copiedQrImage
                      ? "bg-emerald-400 text-slate-950 shadow-emerald-500/30"
                      : "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/20"
                  } disabled:opacity-60`}
                  title="Copy high-res QR & Bill card as PNG image to paste directly in WhatsApp"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {copiedQrImage ? "check_circle" : copyingQrImage ? "hourglass_top" : "content_copy"}
                  </span>
                  <span>
                    {copiedQrImage
                      ? "Copied Image! Paste in WhatsApp"
                      : copyingQrImage
                      ? "Capturing..."
                      : "Copy QR Image"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCopyQrAsImage(true)}
                  disabled={copyingQrImage}
                  className="px-3 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                  title="Download QR & Bill card as PNG image"
                >
                  <span className="material-symbols-outlined text-[15px]">download</span>
                  <span>Save PNG</span>
                </button>

                {qrCopyNotice && !copiedQrImage && (
                  <span className="text-[11px] font-mono text-emerald-300 hidden sm:inline truncate">
                    {qrCopyNotice}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setEnlargeQrModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer shrink-0 ml-auto"
              >
                Back to POS (Esc)
              </button>
            </div>
          </SharedModalSurface>
        </div>
      )}

      {/* ─── COUNTER VOICE ANNOUNCEMENT SETTINGS MODAL ─── */}
      {voiceModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setVoiceModalOpen(false);
          }}
          className="fixed inset-0 z-[9999] bg-black/85 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn overflow-y-auto overscroll-contain"
        >
          <div className="bg-black border border-emerald-500/40 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl relative text-left my-auto max-h-[90dvh] overflow-y-auto overscroll-contain">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-2 border-b border-[#222222]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center text-lg shadow-md shadow-emerald-500/10">
                  <span className="material-symbols-outlined text-xl">record_voice_over</span>
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                    Counter Voice Announcements
                  </h3>
                  <p className="text-[10.5px] text-slate-400 font-mono">
                    Soundbox-style voice broadcast on counter speakers
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVoiceModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-[#0a0a0a] hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-xs font-black cursor-pointer border border-[#222222]"
              >
                ✕
              </button>
            </div>

            {/* Master Toggle */}
            <div className="p-3 rounded-xl bg-[#0a0a0a]/80 border border-[#222222] flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-white block">Voice Broadcast</span>
                <span className="text-[10px] text-slate-400 font-mono">
                  Speak payment amount aloud on counter speakers
                </span>
              </div>
              <button
                type="button"
                onClick={toggleVoice}
                className={`px-3 py-1.5 rounded-xl font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
                  voiceEnabled
                    ? "bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20"
                    : "bg-slate-800 text-slate-400 border border-[#333333]"
                }`}
              >
                {voiceEnabled ? "🔊 Enabled" : "🔇 Disabled"}
              </button>
            </div>

            {/* Spoken Dialect & Phrase Options */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-300 block font-mono">
                Spoken Phrase Style:
              </label>
              <div className="space-y-1.5">
                {[
                  {
                    id: "en",
                    title: "English (Official Branded)",
                    sample: `Payment of Rupees ${grandTotal > 0 ? grandTotal.toLocaleString("en-IN") : 725} received successfully on Urban Trout.`,
                  },
                  {
                    id: "en-short",
                    title: "English (Quick)",
                    sample: `Payment of Rupees ${grandTotal > 0 ? grandTotal.toLocaleString("en-IN") : 725} received.`,
                  },
                  {
                    id: "hi",
                    title: "Hindi / Hinglish",
                    sample: `Urban Trout par ${grandTotal > 0 ? grandTotal.toLocaleString("en-IN") : 725} rupaye prapt hue.`,
                  },
                ].map((opt) => (
                  <div
                    key={opt.id}
                    onClick={() => changeVoiceLang(opt.id as any)}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      voiceLang === opt.id
                        ? "bg-emerald-500/15 border-emerald-500/50 shadow-sm"
                        : "bg-[#0a0a0a]/50 border-[#222222]/80 hover:border-[#333333]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold ${voiceLang === opt.id ? "text-emerald-300" : "text-slate-200"}`}>
                        {opt.title}
                      </span>
                      {voiceLang === opt.id && (
                        <span className="text-emerald-400 text-xs font-bold font-mono">✓ Active</span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400 font-mono mt-0.5 italic">
                      &quot;{opt.sample}&quot;
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Test Voice Button */}
            <div className="p-3 rounded-xl bg-[#0a0a0a] border border-[#222222] text-center space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span className="text-slate-400">Speaker Test:</span>
                <span className="text-emerald-400 font-bold">
                  {voiceTesting ? "🔊 Speaking..." : "Ready"}
                </span>
              </div>
              <button
                type="button"
                onClick={testVoiceAnnouncement}
                disabled={voiceTesting}
                className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 active:scale-[0.98] text-slate-950 font-bold uppercase tracking-wider text-xs transition-all shadow-md shadow-emerald-500/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                style={{ fontFamily: '"Space Grotesk", sans-serif' }}
              >
                <span className="material-symbols-outlined text-base">
                  {voiceTesting ? "graphic_eq" : "volume_up"}
                </span>
                {voiceTesting ? "Playing Chime + Voice..." : `Test Voice Announcement (₹${grandTotal > 0 ? grandTotal.toLocaleString("en-IN") : 725})`}
              </button>
            </div>

            {/* Tip for Counter Staff */}
            <div className="p-2.5 rounded-xl bg-emerald-950/20 border border-emerald-500/20 text-[10.5px] text-emerald-400 font-mono">
              💡 <strong>Soundbox Mode:</strong> Connect your counter PC or tablet audio to any counter Bluetooth / aux speaker. As soon as a customer pays via Cashfree or Soundbox, it announces the amount out loud so you don&apos;t have to look at the screen!
            </div>

            <button
              type="button"
              onClick={() => setVoiceModalOpen(false)}
              className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
            >
              Done / Close
            </button>
          </div>
        </div>
      )}

      {/* ─── NEW REMOTE / WHATSAPP BILL MODAL ─── */}
      {newRemoteModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewRemoteModalOpen(false);
          }}
          className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
        >
          <div className="bg-black border border-emerald-500/40 rounded-3xl w-full max-w-lg p-5 sm:p-6 space-y-4 shadow-2xl relative text-left my-auto max-h-[90dvh] overflow-y-auto overscroll-contain">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#222222]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center text-lg shadow-md shadow-emerald-500/10">
                  <span className="material-symbols-outlined text-xl">receipt_long</span>
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                    Create Invoice / Remote Bill
                  </h3>
                  <p className="text-[10.5px] text-slate-400 font-mono">
                    Official A4 Tax Invoice, WhatsApp link &amp; instant bank settlement desk
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewRemoteModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-[#0a0a0a] hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-xs font-black cursor-pointer border border-[#222222] transition-all"
              >
                ✕
              </button>
            </div>

            {!newRemoteGeneratedData ? (
              /* FORM STEP */
              <div className="space-y-3.5">
                {/* Initial Payment Status Selector */}
                <div className="space-y-1.5 p-3 rounded-2xl bg-[#0a0a0a]/90 border border-[#222222]">
                  <div className="flex items-center justify-between">
                    <label className="text-[10.5px] font-black text-slate-300 uppercase tracking-wider font-mono flex items-center gap-1.5">
                      <span>📋</span> Invoice Payment Status:
                    </label>
                    <span className="text-[10px] font-mono font-bold text-slate-400">
                      {newRemoteInitialStatus === "PAID" ? "Marked as Paid ✓" : "Awaiting Customer Pay ⏳"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setNewRemoteInitialStatus("PAYMENT DUE")}
                      className={`p-2 rounded-xl text-center border transition-all cursor-pointer ${
                        newRemoteInitialStatus === "PAYMENT DUE"
                          ? "bg-amber-500/20 border-amber-400 text-amber-200 font-bold shadow-md shadow-amber-500/10"
                          : "bg-black border-[#222222] text-slate-400 hover:border-[#333333]"
                      }`}
                    >
                      <div className="text-xs">⏳ Payment Due</div>
                      <div className="text-[9px] text-amber-300/80 font-mono mt-0.5">Send Link / Collect Later</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewRemoteInitialStatus("PAID")}
                      className={`p-2 rounded-xl text-center border transition-all cursor-pointer ${
                        newRemoteInitialStatus === "PAID"
                          ? "bg-emerald-500/25 border-emerald-400 text-emerald-200 font-bold shadow-md shadow-emerald-500/10"
                          : "bg-black border-[#222222] text-slate-400 hover:border-[#333333]"
                      }`}
                    >
                      <div className="text-xs">✅ Mark Already Paid</div>
                      <div className="text-[9px] text-emerald-300/80 font-mono mt-0.5">Cash / Transfer Received</div>
                    </button>
                  </div>
                </div>

                {/* Payment Mode Selector */}
                <div className="space-y-2 p-3 rounded-2xl bg-[#0a0a0a]/90 border border-[#222222]">
                  <div className="flex items-center justify-between">
                    <label className="text-[10.5px] font-black text-slate-300 uppercase tracking-wider font-mono flex items-center gap-1.5">
                      <span>💰</span> Payment &amp; Settlement Mode:
                    </label>
                    <span className="text-[10px] text-cyan-400 font-mono font-semibold">
                      {newRemotePaymentMode === "jk_bank"
                        ? "⚡ Instant (0-Day, Zero Fees)"
                        : newRemotePaymentMode === "both"
                        ? "✨ Dual: J&K Bank + Gateway"
                        : "💳 Cashfree Gateway Link"}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {/* Both (Dual) */}
                    <button
                      type="button"
                      onClick={() => setNewRemotePaymentMode("both")}
                      className={`p-2 rounded-xl text-center border transition-all cursor-pointer ${
                        newRemotePaymentMode === "both"
                          ? "bg-gradient-to-r from-emerald-500/20 to-cyan-500/20 border-cyan-400 text-white shadow-md shadow-cyan-500/10 font-bold"
                          : "bg-black border-[#222222] text-slate-400 hover:border-[#333333]"
                      }`}
                    >
                      <div className="text-xs">✨ Dual (Both)</div>
                      <div className="text-[9px] text-cyan-300 font-mono mt-0.5 font-semibold">Recommended</div>
                    </button>

                    {/* J&K Bank Instant */}
                    <button
                      type="button"
                      onClick={() => setNewRemotePaymentMode("jk_bank")}
                      className={`p-2 rounded-xl text-center border transition-all cursor-pointer ${
                        newRemotePaymentMode === "jk_bank"
                          ? "bg-emerald-500/25 border-emerald-400 text-white shadow-md shadow-emerald-500/10 font-bold"
                          : "bg-black border-[#222222] text-slate-400 hover:border-[#333333]"
                      }`}
                    >
                      <div className="text-xs">⚡ J&amp;K Bank</div>
                      <div className="text-[9px] text-emerald-400 font-mono mt-0.5 font-semibold">Instant Settle</div>
                    </button>

                    {/* Cashfree Only */}
                    <button
                      type="button"
                      onClick={() => setNewRemotePaymentMode("cashfree")}
                      className={`p-2 rounded-xl text-center border transition-all cursor-pointer ${
                        newRemotePaymentMode === "cashfree"
                          ? "bg-blue-500/20 border-blue-400 text-white shadow-md shadow-blue-500/10 font-bold"
                          : "bg-black border-[#222222] text-slate-400 hover:border-[#333333]"
                      }`}
                    >
                      <div className="text-xs">💳 Cashfree</div>
                      <div className="text-[9px] text-slate-400 font-mono mt-0.5">Gateway Only</div>
                    </button>
                  </div>

                  {/* Inline J&K Bank Account Info & Quick Editor */}
                  {(newRemotePaymentMode === "jk_bank" || newRemotePaymentMode === "both") && (
                    <div className="mt-2 pt-2 border-t border-[#222222]/80 text-[11px] font-mono space-y-2">
                      <div className="flex items-center justify-between text-slate-300">
                        <div className="flex items-center gap-1.5 text-emerald-400 font-bold text-[10.5px]">
                          <span>🏦</span>
                          <span>UPI ID: <code className="text-cyan-300">{upiId}</code></span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowJkBankConfig(!showJkBankConfig)}
                          className="text-[10px] text-cyan-400 hover:text-cyan-300 underline cursor-pointer"
                        >
                          {showJkBankConfig ? "✕ Done Editing" : (jkBankAccountNumber ? "✏️ Edit Bank A/C" : "+ Add Bank A/C No")}
                        </button>
                      </div>

                      {!showJkBankConfig ? (
                        <div className="flex items-center justify-between text-[10px] text-slate-400 bg-black/70 p-2 rounded-lg border border-[#222222]">
                          <div>
                            <span>A/C: </span>
                            <span className="text-slate-200 font-bold">
                              {jkBankAccountNumber ? jkBankAccountNumber : "Not set (Click edit to add)"}
                            </span>
                            <span className="mx-1.5 text-slate-600">|</span>
                            <span>IFSC: </span>
                            <span className="text-slate-200 font-bold">{jkBankIfsc || "JAKA0MALBAG"}</span>
                          </div>
                          <span className="text-[9px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded font-bold">
                            0-Day Wait
                          </span>
                        </div>
                      ) : (
                        <div className="p-2.5 rounded-xl bg-black border border-emerald-500/30 space-y-2 animate-fadeIn">
                          <div className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider">
                            J&amp;K Bank Transfer Details (Direct mPay / IMPS)
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[9px] text-slate-400 uppercase block">Account Number:</label>
                              <input
                                type="text"
                                value={jkBankAccountNumber}
                                onChange={(e) => {
                                  setJkBankAccountNumber(e.target.value);
                                  try { localStorage.setItem("ut_jk_bank_account_number", e.target.value); } catch (_) {}
                                }}
                                placeholder="e.g. 0082040100001234"
                                className="w-full bg-[#0a0a0a] border border-[#333333] rounded-lg px-2 py-1 text-[11px] text-white font-mono focus:outline-none focus:border-emerald-400"
                              />
                            </div>
                            <div>
                              <label className="text-[9px] text-slate-400 uppercase block">IFSC Code:</label>
                              <input
                                type="text"
                                value={jkBankIfsc}
                                onChange={(e) => {
                                  const val = e.target.value.toUpperCase();
                                  setJkBankIfsc(val);
                                  try { localStorage.setItem("ut_jk_bank_ifsc", val); } catch (_) {}
                                }}
                                placeholder="JAKA0MALBAG"
                                className="w-full bg-[#0a0a0a] border border-[#333333] rounded-lg px-2 py-1 text-[11px] text-white font-mono uppercase focus:outline-none focus:border-emerald-400"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[9px] text-slate-400 uppercase block">Beneficiary Name:</label>
                              <input
                                type="text"
                                value={jkBankAccountName}
                                onChange={(e) => {
                                  setJkBankAccountName(e.target.value);
                                  try { localStorage.setItem("ut_jk_bank_account_name", e.target.value); } catch (_) {}
                                }}
                                placeholder="Urban Trout Aquaculture"
                                className="w-full bg-[#0a0a0a] border border-[#333333] rounded-lg px-2 py-1 text-[11px] text-white font-mono focus:outline-none focus:border-emerald-400"
                              />
                            </div>
                            <div>
                              <label className="text-[9px] text-slate-400 uppercase block">Branch:</label>
                              <input
                                type="text"
                                value={jkBankBranch}
                                onChange={(e) => {
                                  setJkBankBranch(e.target.value);
                                  try { localStorage.setItem("ut_jk_bank_branch", e.target.value); } catch (_) {}
                                }}
                                placeholder="Malabagh, Srinagar"
                                className="w-full bg-[#0a0a0a] border border-[#333333] rounded-lg px-2 py-1 text-[11px] text-white font-mono focus:outline-none focus:border-emerald-400"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {/* Customer Details with Autocomplete / Prefill from DB */}
                <div className="p-3 rounded-2xl bg-[#0a0a0a]/90 border border-[#222222]">
                  <CustomerAutocompleteInput
                    customerName={newRemoteCustomerName}
                    customerPhone={newRemotePhone}
                    customerNotes={newRemoteNotes}
                    customerEmail={newRemoteEmail}
                    onNameChange={setNewRemoteCustomerName}
                    onPhoneChange={setNewRemotePhone}
                    onNotesChange={setNewRemoteNotes}
                    onEmailChange={setNewRemoteEmail}
                    customers={dbCustomers}
                    loadingCustomers={loadingDbCustomers}
                    showNotesField={true}
                    showEmailField={true}
                    notesLabel="Delivery Note / Address (Optional)"
                    notesPlaceholder="e.g. Naseem Bagh, morning harvest"
                    theme="emerald"
                  />
                </div>

                {/* ─── ITEMS IN WHATSAPP BILL (CLUBBING MULTIPLE PRODUCTS & PACKS) ─── */}
                <div className="p-3 rounded-2xl bg-[#0a0a0a]/90 border border-[#222222] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10.5px] font-black text-slate-300 uppercase tracking-wider font-mono flex items-center gap-1.5">
                      <span>🐟</span> Items in WhatsApp Bill ({remoteBillItems.length}):
                    </label>
                    <button
                      type="button"
                      onClick={() => handleAddRemoteItem()}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                      title="Add another product or weight pack to this WhatsApp bill"
                    >
                      <span className="material-symbols-outlined text-sm">add_circle</span>
                      <span>+ Add Item</span>
                    </button>
                  </div>

                  {/* Item Chips / List */}
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                    {remoteBillItems.map((item, idx) => {
                      const isFocused = activeRemoteItemId === item.id;
                      return (
                        <div
                          key={item.id}
                          onClick={() => setActiveRemoteItemId(item.id)}
                          className={`p-2 sm:p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                            isFocused
                              ? "bg-black border-emerald-400 shadow-md shadow-emerald-500/10"
                              : "bg-black/60 border-[#222222]/80 hover:border-[#333333]"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-mono text-slate-500 font-bold">
                                #{idx + 1}
                              </span>
                              <span className="text-xs font-bold text-white truncate">
                                {item.name}
                              </span>
                              {isFocused && (
                                <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-mono font-bold">
                                  Editing
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-2">
                              <span className="text-white font-semibold font-mono tabular-nums">{item.weightKg} Kg</span>
                              <span>@</span>
                              <span className="text-amber-300 font-bold">₹{item.dealRate}/Kg</span>
                              {item.baseRate > item.dealRate && (
                                <span className="line-through text-slate-500 text-[10px]">
                                  ₹{item.baseRate}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-bold text-emerald-400 text-sm">
                              ₹{item.total.toLocaleString("en-IN")}
                            </span>
                            {remoteBillItems.length > 1 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveRemoteItem(item.id);
                                }}
                                className="w-6 h-6 rounded-lg bg-[#0a0a0a] hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 flex items-center justify-center text-xs font-bold border border-[#222222] transition-colors"
                                title="Remove this item"
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Active Item Editor Panel */}
                  <div className="pt-2 border-t border-[#222222]/80 space-y-3">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-emerald-400 font-bold uppercase tracking-wider flex items-center gap-1">
                        <span>✏️</span> Edit Item #{remoteBillItems.findIndex((i) => i.id === activeRemoteItemId) + 1}:
                      </span>
                      <span className="text-slate-400 truncate max-w-[200px]">
                        {activeRemoteItem.name.split(" ")[0]} Trout ({activeRemoteItem.weightKg} Kg)
                      </span>
                    </div>

                    {/* Product Selector with dedicated + button */}
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">
                        Select Product Variety:
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        {products.map((p) => {
                          const isSel = activeRemoteItem.productId === p.id;
                          return (
                            <div
                              key={p.id}
                              onClick={() => {
                                const pPrice = p.pricePerKg || 580;
                                const pDeal = pPrice > 20 ? pPrice - 20 : pPrice;
                                handleUpdateActiveRemoteItem({
                                  productId: p.id,
                                  name: p.name,
                                  baseRate: pPrice,
                                  baseRateInput: String(pPrice),
                                  dealRate: pDeal,
                                  dealRateInput: String(pDeal),
                                });
                              }}
                              className={`p-2 rounded-xl text-left border transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                                isSel
                                  ? "bg-emerald-500/20 border-emerald-400 text-white shadow-md shadow-emerald-500/10"
                                  : "bg-black/60 border-[#222222] text-slate-400 hover:border-[#333333]"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-xs truncate">{p.name.split(" ")[0]} Trout</div>
                                <div className="text-emerald-400 font-mono text-xs font-bold mt-0.5">
                                  ₹{p.pricePerKg || 580}/Kg
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddRemoteItem(p.id);
                                }}
                                className="w-6 h-6 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-500/40 text-emerald-300 flex items-center justify-center font-black text-xs shrink-0 transition-all cursor-pointer"
                                title={`Club another ${p.name.split(" ")[0]} Trout to bill`}
                              >
                                +
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Harvest Weight & Live Scale Pull for Active Item */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <label className="uppercase tracking-wider font-bold text-slate-400 font-mono">
                          Harvest Weight ({activeRemoteItem.name.split(" ")[0]}):
                        </label>
                        {currentWeight && (
                          <button
                            type="button"
                            onClick={() => handleUpdateActiveRemoteItem({ weightKg: parseFloat(currentWeight) || 0, weightInput: currentWeight })}
                            className="text-cyan-400 hover:text-cyan-300 text-[10px] font-mono underline cursor-pointer"
                          >
                            📥 Pull Live Scale ({currentWeight} Kg)
                          </button>
                        )}
                      </div>

                      <div className="relative">
                        <input
                          type="number"
                          step="0.01"
                          min="0.1"
                          value={activeRemoteItem.weightInput !== undefined ? activeRemoteItem.weightInput : (activeRemoteItem.weightKg || "")}
                          onFocus={(e) => e.target.select()}
                          onWheel={(e) => (e.target as HTMLElement).blur()}
                          onChange={(e) => {
                            const raw = e.target.value;
                            handleUpdateActiveRemoteItem({
                              weightInput: raw,
                              weightKg: parseFloat(raw) || 0,
                            });
                          }}
                          placeholder="e.g. 2.0"
                          className="w-full bg-black border border-[#333333] rounded-xl px-4 py-2 text-xl font-mono text-cyan-300 font-bold focus:outline-none focus:border-cyan-400 shadow-inner"
                        />
                        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-500 font-bold text-xs">
                          KG
                        </span>
                      </div>

                      {/* Preset Chips */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[10px] text-slate-500 font-mono">Presets:</span>
                        {["0.5", "1.0", "1.5", "2.0", "2.5", "3.0", "4.0", "5.0"].map((w) => {
                          const numW = parseFloat(w);
                          return (
                            <button
                              key={w}
                              type="button"
                              onClick={() => handleUpdateActiveRemoteItem({ weightKg: numW, weightInput: String(numW) })}
                              className={`px-2 py-0.5 rounded-lg font-mono text-[11px] font-semibold border transition-all cursor-pointer ${
                                activeRemoteItem.weightKg === numW
                                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-400"
                                  : "bg-black hover:bg-slate-800 text-slate-400 border-[#222222]"
                              }`}
                            >
                              {w}k
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Rates Row for Active Item */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-2.5 rounded-xl bg-black/80 border border-[#222222]">
                      <div className="space-y-1">
                        <label className="text-[10.5px] font-bold text-slate-400 font-mono block">
                          Our Base Rate (₹ / Kg):
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs">₹</span>
                          <input
                            type="number"
                            value={activeRemoteItem.baseRateInput !== undefined ? activeRemoteItem.baseRateInput : (activeRemoteItem.baseRate ?? 580)}
                            onFocus={(e) => e.target.select()}
                            onWheel={(e) => (e.target as HTMLElement).blur()}
                            onChange={(e) => {
                              const raw = e.target.value;
                              handleUpdateActiveRemoteItem({
                                baseRateInput: raw,
                                baseRate: parseFloat(raw) || 0,
                              });
                            }}
                            onBlur={() => {
                              if (!activeRemoteItem.baseRate || activeRemoteItem.baseRate <= 0) {
                                handleUpdateActiveRemoteItem({
                                  baseRateInput: "580",
                                  baseRate: 580,
                                });
                              }
                            }}
                            placeholder="580"
                            className="w-full bg-[#0a0a0a] border border-[#333333] rounded-xl pl-6 pr-3 py-1.5 text-sm font-mono text-white font-bold focus:outline-none focus:border-cyan-400"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10.5px] font-bold text-amber-300 font-mono block">
                          Agreed Price Given (₹ / Kg):
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-400 font-mono text-xs">₹</span>
                          <input
                            type="number"
                            value={activeRemoteItem.dealRateInput !== undefined ? activeRemoteItem.dealRateInput : (activeRemoteItem.dealRate ?? 560)}
                            onFocus={(e) => e.target.select()}
                            onWheel={(e) => (e.target as HTMLElement).blur()}
                            onChange={(e) => {
                              const raw = e.target.value;
                              handleUpdateActiveRemoteItem({
                                dealRateInput: raw,
                                dealRate: parseFloat(raw) || 0,
                              });
                            }}
                            onBlur={() => {
                              if (!activeRemoteItem.dealRate || activeRemoteItem.dealRate <= 0) {
                                const fallback = activeRemoteItem.baseRate || 580;
                                handleUpdateActiveRemoteItem({
                                  dealRateInput: String(fallback),
                                  dealRate: fallback,
                                });
                              }
                            }}
                            placeholder="560"
                            className="w-full bg-[#0a0a0a] border-2 border-amber-500/60 rounded-xl pl-6 pr-3 py-1.5 text-sm font-mono text-amber-300 font-black focus:outline-none focus:border-amber-400"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Real-time Combined Calculation Summary Card */}
                {(() => {
                  const combinedWeight = remoteBillItems.reduce((sum, item) => sum + (Number(item.weightKg) || 0), 0);
                  const combinedStandardTotal = remoteBillItems.reduce((sum, item) => sum + (Number(item.standardTotal) || 0), 0);
                  const combinedDealTotal = remoteBillItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
                  const combinedDiscount = Math.max(0, combinedStandardTotal - combinedDealTotal);
                  const combinedDiscountPct = combinedStandardTotal > 0 ? (combinedDiscount / combinedStandardTotal) * 100 : 0;

                  return (
                    <div className="p-3.5 rounded-2xl bg-gradient-to-b from-slate-900 to-slate-950 border border-emerald-500/30 space-y-2">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-slate-400">Total Payable Amount:</span>
                        <span className="text-xl font-black text-emerald-400 font-mono">
                          ₹{combinedDealTotal.toLocaleString("en-IN")}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 border-t border-[#222222]/80 pt-1.5">
                        <span>Combined Quantity ({remoteBillItems.length} {remoteBillItems.length === 1 ? "item" : "items"}):</span>
                        <span className="text-white font-semibold font-mono tabular-nums">{combinedWeight.toFixed(2)} Kg</span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                        <span>Standard Total:</span>
                        <span>₹{combinedStandardTotal.toLocaleString("en-IN")}</span>
                      </div>
                      {combinedDiscount > 0 && (
                        <div className="flex items-center justify-between text-[11px] font-mono text-rose-400 font-bold border-t border-[#222222]/60 pt-1">
                          <span>Discount Given to Customer:</span>
                          <span>-₹{combinedDiscount.toLocaleString("en-IN")} ({combinedDiscountPct.toFixed(1)}% OFF)</span>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Generate Button */}
                <button
                  type="button"
                  onClick={handleGenerateNewRemoteBill}
                  disabled={newRemoteGenerating}
                  className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 active:scale-[0.98] disabled:opacity-50 text-slate-950 font-black uppercase tracking-wider text-xs transition-all shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 cursor-pointer"
                >
                  {newRemoteGenerating ? (
                    <>
                      <span className="animate-spin text-base">⏳</span>
                      <span>
                        {newRemotePaymentMode === "jk_bank"
                          ? "Generating Instant J&K Bank Bill..."
                          : "Generating Payment Bill & Links..."}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-base">
                        {newRemotePaymentMode === "jk_bank" ? "bolt" : "lock"}
                      </span>
                      <span>
                        {newRemotePaymentMode === "jk_bank"
                          ? "Generate J&K Bank Bill (0-Day Settle)"
                          : newRemotePaymentMode === "both"
                          ? "Generate Dual Bill (J&K Bank + Gateway)"
                          : "Generate Cashfree Payment Link"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              /* GENERATED SUCCESS STEP */
              <div className="space-y-4 animate-fadeIn">
                <div className="p-3.5 rounded-2xl bg-emerald-950/40 border border-emerald-500/50 text-center space-y-1.5">
                  <div className="w-10 h-10 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto text-xl font-black">
                    ✓
                  </div>
                  <h4 className="text-base font-black text-white">Bill Created &amp; Link Ready!</h4>
                  <p className="text-xs text-slate-400 font-mono">
                    Order <strong className="text-emerald-300">#{newRemoteGeneratedData.billNum}</strong> • Amount:{" "}
                    <strong className="text-emerald-300">₹{newRemoteGeneratedData.total.toLocaleString("en-IN")}</strong>
                  </p>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#0a0a0a] border border-[#333333]">
                    {newRemoteGeneratedData.mode === "jk_bank" ? (
                      <span className="text-emerald-400 flex items-center gap-1">
                        <span>⚡</span> J&amp;K Bank Direct (0-Day Settlement, Zero Fees)
                      </span>
                    ) : newRemoteGeneratedData.mode === "both" ? (
                      <span className="text-cyan-400 flex items-center gap-1">
                        <span>✨</span> Dual: J&amp;K Bank Instant + Cashfree Gateway
                      </span>
                    ) : (
                      <span className="text-blue-400 flex items-center gap-1">
                        <span>💳</span> Cashfree Gateway Only
                      </span>
                    )}
                  </div>
                </div>

                {/* Action Buttons: WhatsApp, Copy, Email */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const enc = encodeURIComponent(newRemoteGeneratedData.message);
                      const url = newRemoteGeneratedData.phone
                        ? `https://wa.me/91${newRemoteGeneratedData.phone}?text=${enc}`
                        : `https://wa.me/?text=${enc}`;
                      window.open(url, "_blank");
                    }}
                    className="py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition-all"
                  >
                    <span className="material-symbols-outlined text-base">chat</span>
                    <span>Open on WhatsApp</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(newRemoteGeneratedData.message);
                      setNewRemoteCopied(true);
                      setTimeout(() => setNewRemoteCopied(false), 3000);
                    }}
                    className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 border border-[#333333] cursor-pointer transition-all"
                  >
                    <span className="material-symbols-outlined text-base">content_copy</span>
                    <span>{newRemoteCopied ? "✓ Message Copied!" : "Copy Full Message"}</span>
                  </button>
                </div>

                {/* 📄 Direct Download Official 1-Page A4 Invoice PDF */}
                <a
                  href={`${newRemoteGeneratedData.invoiceUrl}?download=true`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-600/25 to-teal-600/25 hover:from-emerald-600/35 hover:to-teal-600/35 text-emerald-200 font-mono text-xs font-bold border border-emerald-500/40 flex items-center justify-center gap-1.5 cursor-pointer transition-all shadow-sm"
                >
                  <span>📥</span>
                  <span>Direct Download 1-Page A4 Invoice PDF</span>
                </a>

                {/* Secondary Actions: Copy Link Only & UPI ID / Email */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(newRemoteGeneratedData.payUrl);
                      setNewRemoteLinkCopied(true);
                      setTimeout(() => setNewRemoteLinkCopied(false), 2500);
                    }}
                    className="py-2 px-3 rounded-xl bg-[#0a0a0a] hover:bg-slate-800 text-slate-300 font-mono text-xs font-bold border border-[#222222] flex items-center justify-center gap-1 cursor-pointer transition-all"
                    title={newRemoteGeneratedData.payUrl}
                  >
                    <span>🔗</span>
                    <span>{newRemoteLinkCopied ? "✓ Link Copied!" : "Copy Pay Link Only"}</span>
                  </button>

                  {(newRemoteGeneratedData.mode === "jk_bank" || newRemoteGeneratedData.mode === "both") ? (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(upiId);
                        setNewRemoteUpiCopied(true);
                        setTimeout(() => setNewRemoteUpiCopied(false), 2500);
                      }}
                      className="py-2 px-3 rounded-xl bg-emerald-950/40 hover:bg-emerald-900/40 text-emerald-300 font-mono text-xs font-bold border border-emerald-500/40 flex items-center justify-center gap-1 cursor-pointer transition-all"
                      title={upiId}
                    >
                      <span>🏦</span>
                      <span>{newRemoteUpiCopied ? "✓ UPI ID Copied!" : "Copy J&K UPI ID"}</span>
                    </button>
                  ) : newRemoteGeneratedData.email ? (
                    <button
                      type="button"
                      onClick={() => {
                        const subject = encodeURIComponent(`Urban Trout Bill #${newRemoteGeneratedData.billNum}`);
                        const body = encodeURIComponent(newRemoteGeneratedData.message);
                        window.open(`mailto:${newRemoteGeneratedData.email}?subject=${subject}&body=${body}`, "_self");
                      }}
                      className="py-2 px-3 rounded-xl bg-blue-500/20 hover:bg-blue-500/30 text-blue-300 font-mono text-xs font-bold border border-blue-500/40 flex items-center justify-center gap-1 cursor-pointer transition-all"
                    >
                      <span>✉️</span>
                      <span>Email Customer</span>
                    </button>
                  ) : (
                    <div className="py-2 px-3 rounded-xl bg-[#0a0a0a]/60 text-slate-500 font-mono text-[11px] text-center border border-[#222222]/80">
                      Auto-Logged in Cards ✓
                    </div>
                  )}
                </div>

                {/* Message Preview Box */}
                <div className="space-y-1">
                  <span className="text-[10px] text-slate-400 font-mono uppercase block">
                    Message Preview (Formatted for WhatsApp / Telegram / SMS):
                  </span>
                  <pre className="p-3 rounded-xl bg-[#0a0a0a] border border-[#222222] text-[10.5px] text-slate-300 font-mono whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {newRemoteGeneratedData.message}
                  </pre>
                </div>

                {/* Done Button */}
                <button
                  type="button"
                  onClick={() => {
                    setNewRemoteModalOpen(false);
                    setNewRemoteGeneratedData(null);
                  }}
                  className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs uppercase tracking-wider cursor-pointer transition-all"
                >
                  Done &amp; View Remote Orders Cards →
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── EDIT CUSTOMER DETAILS MODAL ─── */}
      {editCustomerModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditCustomerModal(null);
          }}
          className="fixed inset-0 z-[9999] bg-black/85 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn overflow-y-auto overscroll-contain"
        >
          <div className="bg-black border border-cyan-500/40 rounded-3xl w-full max-w-md p-5 space-y-4 shadow-2xl relative text-left my-auto max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between border-b border-[#222222] pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-1.5" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                  <span className="material-symbols-outlined text-cyan-400 text-lg">edit</span>
                  Edit Customer Information
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Order #{editCustomerModal.data?.num || editCustomerModal.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditCustomerModal(null)}
                className="w-7 h-7 rounded-lg bg-[#0a0a0a] hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-xs font-black cursor-pointer border border-[#222222]"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 uppercase font-mono block">
                  Customer Name:
                </label>
                <input
                  type="text"
                  value={editCustomerName}
                  onChange={(e) => setEditCustomerName(e.target.value)}
                  placeholder="e.g. Mushtaq Ahmad"
                  className="w-full bg-[#0a0a0a] border border-[#333333] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400 font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 uppercase font-mono block">
                  Mobile Number:
                </label>
                <input
                  type="tel"
                  value={editCustomerPhone}
                  onChange={(e) => setEditCustomerPhone(e.target.value)}
                  placeholder="10-digit mobile"
                  maxLength={10}
                  className="w-full bg-[#0a0a0a] border border-[#333333] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400 font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 uppercase font-mono block">
                  Delivery Address / Note:
                </label>
                <textarea
                  rows={2}
                  value={editCustomerAddress}
                  onChange={(e) => setEditCustomerAddress(e.target.value)}
                  placeholder="e.g. Malabagh, Srinagar"
                  className="w-full bg-[#0a0a0a] border border-[#333333] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400 font-mono resize-none"
                />
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#222222]/80">
              <button
                type="button"
                onClick={() => setEditCustomerModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white text-xs font-bold font-mono cursor-pointer"
              >
                Cancel
              </button>
              <ProgressActionButton
                onClick={handleSaveEditCustomer}
                phase={editCustomerSaving ? "loading" : "idle"}
                loadingLabel="Saving..."
                successLabel="Customer Saved!"
                disabled={editCustomerSaving}
                className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold font-mono uppercase tracking-wider cursor-pointer shadow-md shadow-cyan-500/20 flex items-center gap-1.5 disabled:opacity-50"
              >
                <span>✓</span>
                <span>Save Customer Details</span>
              </ProgressActionButton>
            </div>
          </div>
        </div>
      )}

      {/* ─── CUSTOMER KHATA BALANCE REMINDER & CASHFREE LINK MODAL ─── */}
      <BalanceReminderModal
        isOpen={isBalanceModalOpen}
        onClose={() => {
          setIsBalanceModalOpen(false);
          setActiveBalanceModalRecord(null);
        }}
        record={activeBalanceModalRecord}
        upiId={upiId}
        onBalanceUpdated={() => {
          setRefreshBalancesTrigger((prev) => prev + 1);
        }}
      />
    </>
  );
}

