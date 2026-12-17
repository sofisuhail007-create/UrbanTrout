"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCustomerAuth, SavedCustomerProfile } from "@/context/CustomerAuthContext";
import { useCart } from "@/context/CartContext";
import toast from "react-hot-toast";

const SRINAGAR_LOCALITIES = [
  "Malabagh",
  "Naseem Bagh",
  "Hazratbal",
  "Habak",
  "Zakura",
  "Lal Bazar",
  "Soura",
  "Illahi Bagh",
  "Buchpora",
  "Ahmad Nagar",
  "Umer Colony",
  "Sadarbal",
  "Nigeen",
  "Zadibal",
  "Hawal",
  "Rajbagh",
  "Jawahar Nagar",
  "Lal Chowk",
  "Karan Nagar",
  "Hyderpora",
  "Sanat Nagar",
  "Other Area (Srinagar)",
];

export default function CustomerAccountPage() {
  const router = useRouter();
  const {
    user,
    session,
    isLoading: authLoading,
    savedProfile,
    signInWithGoogle,
    signOut,
    saveCustomerProfile,
  } = useCustomerAuth();

  const { addItem, openCart } = useCart();

  // Navigation tab
  const [activeTab, setActiveTab] = useState<"orders" | "address">("orders");

  // Orders state
  const [orders, setOrders] = useState<any[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [ordersFetched, setOrdersFetched] = useState(false);

  // Guest phone lookup
  const [guestPhone, setGuestPhone] = useState("");
  const [lookupPhone, setLookupPhone] = useState("");

  // Address edit state
  const [addressForm, setAddressForm] = useState<SavedCustomerProfile>({
    fullName: "",
    phone: "",
    email: "",
    locality: "",
    house: "",
    pincode: "190006",
    notes: "",
  });
  const [isSavingAddress, setIsSavingAddress] = useState(false);

  // Sync profile into addressForm
  useEffect(() => {
    if (savedProfile) {
      setAddressForm({
        fullName: savedProfile.fullName || "",
        phone: savedProfile.phone || "",
        email: savedProfile.email || user?.email || "",
        locality: savedProfile.locality || "",
        house: savedProfile.house || "",
        pincode: savedProfile.pincode || "190006",
        notes: savedProfile.notes || "",
      });
      if (savedProfile.phone && !lookupPhone) {
        setLookupPhone(savedProfile.phone);
      }
    } else if (user) {
      const meta = user.user_metadata || {};
      setAddressForm((prev) => ({
        ...prev,
        fullName: meta.full_name || meta.name || user.email?.split("@")[0] || "",
        email: user.email || "",
        phone: meta.phone || "",
      }));
    }
  }, [savedProfile, user, lookupPhone]);

  // Fetch orders from API
  const fetchOrders = useCallback(async (phoneToSearch?: string) => {
    setLoadingOrders(true);
    try {
      const headers: Record<string, string> = {};
      if (session?.access_token) {
        headers["Authorization"] = `Bearer ${session.access_token}`;
      }

      const params = new URLSearchParams();
      const targetPhone = phoneToSearch || lookupPhone || savedProfile?.phone;
      if (targetPhone) {
        params.set("phone", targetPhone.replace(/\D/g, "").slice(-10));
      }

      const url = `/api/customer/orders${params.toString() ? `?${params.toString()}` : ""}`;
      const res = await fetch(url, { headers });
      const data = await res.json();

      if (data.success && Array.isArray(data.orders)) {
        setOrders(data.orders);
      } else {
        setOrders([]);
      }
    } catch (e) {
      console.warn("Error fetching customer orders:", e);
      setOrders([]);
    } finally {
      setLoadingOrders(false);
      setOrdersFetched(true);
    }
  }, [session, lookupPhone, savedProfile]);

  useEffect(() => {
    if (!authLoading && (user || lookupPhone || savedProfile?.phone)) {
      fetchOrders();
    }
  }, [authLoading, user, lookupPhone, savedProfile, fetchOrders]);

  // Handle Guest Lookup
  const handleGuestLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = guestPhone.replace(/\D/g, "").slice(-10);
    if (clean.length !== 10) {
      toast.error("Please enter a valid 10-digit mobile number.");
      return;
    }
    setLookupPhone(clean);
    fetchOrders(clean);
  };

  // Handle Address Save
  const handleSaveAddress = (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingAddress(true);
    saveCustomerProfile(addressForm);
    setTimeout(() => {
      setIsSavingAddress(false);
      toast.success("Delivery address saved!");
    }, 300);
  };

  // 1-Tap Reorder
  const handleReorder = (orderItems: any[]) => {
    if (!orderItems || orderItems.length === 0) return;
    let addedCount = 0;
    orderItems.forEach((item) => {
      if (item.id && item.name) {
        addItem({
          id: item.id,
          name: item.name,
          price: Number(item.price) || 0,
          quantity: Number(item.quantity) || 1,
          unit: item.unit || "kg",
          image: item.image || "/images/whole-rainbow-trout.webp",
          minQuantity: item.minQuantity || 1,
        });
        addedCount++;
      }
    });

    if (addedCount > 0) {
      toast.success("Past catch items added to cart!");
      openCart();
    } else {
      toast.error("Could not add items to cart.");
    }
  };

  // Status Chip Formatter
  const getStatusBadge = (status: string) => {
    switch (status?.toLowerCase()) {
      case "delivered":
        return {
          label: "Delivered ✓",
          bg: "bg-emerald-500/15",
          border: "border-emerald-500/40",
          text: "text-emerald-400",
        };
      case "out_for_delivery":
        return {
          label: "Out for Delivery 🛵",
          bg: "bg-cyan-500/20",
          border: "border-cyan-400/50",
          text: "text-cyan-300",
        };
      case "processing":
        return {
          label: "Harvested & Packing ❄️",
          bg: "bg-sky-500/15",
          border: "border-sky-400/40",
          text: "text-sky-300",
        };
      case "cancelled":
        return {
          label: "Cancelled",
          bg: "bg-red-500/15",
          border: "border-red-500/40",
          text: "text-red-400",
        };
      case "confirmed":
      default:
        return {
          label: "Confirmed ✓",
          bg: "bg-amber-500/15",
          border: "border-amber-500/40",
          text: "text-amber-300",
        };
    }
  };

  return (
    <main className="min-h-screen bg-[#031018] text-white pt-28 pb-20 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto">
        {/* ── Page Header ── */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-cyan-500/20 mb-8">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
              <span className="text-[11px] font-mono tracking-widest text-cyan-400 uppercase">
                Urban Trout Customer Portal
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white font-['Space_Grotesk']">
              {user ? (
                <>Welcome back, <span className="text-cyan-400">{user.user_metadata?.full_name || user.email?.split("@")[0]}</span></>
              ) : savedProfile?.fullName ? (
                <>Welcome, <span className="text-cyan-400">{savedProfile.fullName}</span></>
              ) : (
                "My Orders & Account"
              )}
            </h1>
            <p className="text-xs text-slate-400 mt-1 font-['Manrope']">
              Track live harvest orders, reorder in 1-tap, and manage your Srinagar delivery address.
            </p>
          </div>

          {user ? (
            <div className="flex items-center gap-3">
              <div className="hidden sm:block text-right">
                <p className="text-xs font-semibold text-white truncate max-w-[180px]">{user.email}</p>
                <p className="text-[10px] text-cyan-400/80 font-mono">Verified Customer</p>
              </div>
              <button
                onClick={() => signOut()}
                className="px-3.5 py-1.5 rounded-xl border border-slate-700 hover:border-red-500/50 hover:bg-red-500/10 text-slate-300 hover:text-red-300 text-xs font-medium transition-all cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <Link
              href="/shop"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase tracking-wider transition-all shadow-md shadow-cyan-500/20"
            >
              Order Fresh Trout ⚡
            </Link>
          )}
        </div>

        {/* ── Logged-Out Authentication Card (Google 1-Tap & Guest Lookup) ── */}
        {!user && (
          <div className="mb-10 rounded-3xl bg-gradient-to-b from-slate-900/90 via-slate-950/95 to-slate-950 border border-cyan-500/30 p-6 md:p-8 shadow-2xl relative overflow-hidden backdrop-blur-xl">
            {/* Ambient background glow */}
            <div className="absolute top-0 right-0 w-80 h-80 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute bottom-0 left-0 w-60 h-60 bg-blue-600/5 rounded-full blur-3xl pointer-events-none" />

            <div className="relative z-10 max-w-2xl mx-auto text-center space-y-6">
              {/* Badge */}
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-semibold uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                Hassle-Free 1-Tap Access
              </div>

              {/* Title & Description */}
              <div className="space-y-2">
                <h2 className="text-2xl md:text-3xl font-extrabold text-white font-['Space_Grotesk'] tracking-tight">
                  Sign in with Google
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 font-['Manrope'] max-w-lg mx-auto leading-relaxed">
                  No passwords to remember, no magic email links to wait for. Instant 1-tap sign-in to save your delivery address, track live harvest status, and reorder fresh trout in 10 seconds.
                </p>
              </div>

              {/* Google 1-Tap Button */}
              <div className="pt-1">
                <button
                  onClick={() => signInWithGoogle("/account")}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-3.5 px-8 py-3.5 rounded-2xl bg-white hover:bg-slate-100 text-slate-900 font-bold text-sm uppercase tracking-wider transition-all duration-200 shadow-xl shadow-white/10 hover:shadow-cyan-500/20 active:scale-[0.98] cursor-pointer"
                >
                  <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </button>
                <p className="text-[11px] text-slate-400 mt-2 font-['Manrope']">
                  Secure OAuth login powered by Google
                </p>
              </div>

              {/* Benefits Pills */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800 text-left">
                  <div className="text-lg mb-1">⚡</div>
                  <div className="text-xs font-bold text-white font-['Space_Grotesk']">1-Tap Reorder</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Reorder your favourite trout in seconds</div>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800 text-left">
                  <div className="text-lg mb-1">📍</div>
                  <div className="text-xs font-bold text-white font-['Space_Grotesk']">Saved Address</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Fast checkout for saved addresses</div>
                </div>
              </div>

              {/* Guest Phone Track Box */}
              <div className="pt-6 border-t border-slate-800/80 max-w-md mx-auto">
                <p className="text-xs text-slate-300 font-medium mb-2.5">
                  Ordered as a guest without signing in? Look up by mobile:
                </p>
                <form onSubmit={handleGuestLookup} className="flex gap-2">
                  <input
                    type="tel"
                    value={guestPhone}
                    onChange={(e) => setGuestPhone(e.target.value)}
                    placeholder="10-digit mobile number"
                    maxLength={10}
                    className="flex-1 bg-slate-900/90 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none font-mono placeholder:text-slate-500"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold text-xs rounded-xl transition-all cursor-pointer whitespace-nowrap border border-cyan-500/20 hover:border-cyan-500/40"
                  >
                    Track Catch 🎣
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* ── Navigation Tabs ── */}
        <div className="flex items-center gap-2 mb-6 border-b border-slate-800">
          <button
            onClick={() => setActiveTab("orders")}
            className={`pb-3 px-4 font-['Space_Grotesk'] text-sm font-bold transition-all relative cursor-pointer ${
              activeTab === "orders" ? "text-cyan-400" : "text-slate-400 hover:text-white"
            }`}
          >
            My Orders & Tracking ({orders.length})
            {activeTab === "orders" && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
            )}
          </button>

          <button
            onClick={() => setActiveTab("address")}
            className={`pb-3 px-4 font-['Space_Grotesk'] text-sm font-bold transition-all relative cursor-pointer ${
              activeTab === "address" ? "text-cyan-400" : "text-slate-400 hover:text-white"
            }`}
          >
            Saved Srinagar Address
            {activeTab === "address" && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
            )}
          </button>
        </div>

        {/* ── TAB 1: ORDERS & TRACKING ── */}
        {activeTab === "orders" && (
          <div className="space-y-4">
            {loadingOrders ? (
              <div className="p-12 text-center rounded-2xl bg-slate-950/40 border border-slate-800 space-y-3">
                <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin mx-auto" />
                <p className="text-xs text-slate-400 font-mono">Fetching fresh harvest orders…</p>
              </div>
            ) : orders.length > 0 ? (
              orders.map((ord) => {
                const badge = getStatusBadge(ord.status);
                const orderDate = new Date(ord.created_at).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                });

                return (
                  <div
                    key={ord.id}
                    className="p-5 rounded-2xl bg-slate-950/70 border border-slate-800/80 hover:border-cyan-500/40 transition-all space-y-4 shadow-xl"
                  >
                    {/* Order Top Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-['Space_Grotesk'] font-bold text-white text-base">
                            Order #{ord.order_number || ord.id.slice(0, 8)}
                          </h3>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badge.bg} ${badge.border} ${badge.text}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 font-mono mt-0.5">{orderDate}</p>
                      </div>

                      <div className="text-right flex items-center gap-3">
                        <div>
                          <span className="text-xs text-slate-400 block font-['Manrope']">Total Amount</span>
                          <span className="text-base font-extrabold text-white font-['Space_Grotesk']">
                            ₹{Number(ord.total).toLocaleString("en-IN")}
                          </span>
                        </div>

                        {/* Reorder Button */}
                        <button
                          onClick={() => handleReorder(ord.items)}
                          className="px-3.5 py-1.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500 text-cyan-300 hover:text-slate-950 border border-cyan-500/30 font-bold text-xs uppercase tracking-wider transition-all cursor-pointer active:scale-95"
                        >
                          Reorder ⚡
                        </button>
                      </div>
                    </div>

                    {/* Order Items */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        Ordered Items
                      </p>
                      <div className="grid sm:grid-cols-2 gap-2">
                        {Array.isArray(ord.items) &&
                          ord.items.map((item: any, idx: number) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between p-2.5 rounded-xl bg-slate-900/60 border border-slate-800/60 text-xs"
                            >
                              <div className="flex items-center gap-2.5">
                                <span className="text-base">🐟</span>
                                <div>
                                  <p className="font-medium text-slate-200">{item.name}</p>
                                  <p className="text-[10px] text-slate-400">
                                    Qty: {item.quantity} {item.unit || "kg"}
                                  </p>
                                </div>
                              </div>
                              <span className="font-mono font-bold text-cyan-300">
                                ₹{(Number(item.price) * Number(item.quantity)).toLocaleString("en-IN")}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>

                    {/* Delivery Address Details */}
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                      <div className="flex items-center gap-1.5">
                        <span>📍</span>
                        <span className="text-slate-300 font-medium">
                          {ord.customer_locality || "Srinagar"} • {ord.customer_pincode || "190006"}
                        </span>
                      </div>
                      <Link
                        href={`https://wa.me/918491006127?text=Hi%20Urban%20Trout%2C%20checking%20status%20for%20Order%20%23${ord.order_number || ""}`}
                        target="_blank"
                        className="text-cyan-400 hover:text-cyan-300 font-medium text-[11px] flex items-center gap-1"
                      >
                        Need Help? WhatsApp Farm 💬
                      </Link>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="p-10 text-center rounded-2xl bg-slate-950/40 border border-slate-800 space-y-4">
                <div className="w-12 h-12 rounded-full bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center mx-auto text-2xl">
                  🐟
                </div>
                <div>
                  <h3 className="font-['Space_Grotesk'] font-bold text-white text-base">
                    No orders found yet
                  </h3>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 font-['Manrope']">
                    {lookupPhone || user?.email
                      ? `No orders matching ${lookupPhone || user?.email}. Place your first fresh catch order today!`
                      : "Sign in with Google or look up your orders using the mobile number you ordered with."}
                  </p>
                </div>
                <Link
                  href="/shop"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase tracking-wider transition-all shadow-md shadow-cyan-500/25"
                >
                  Order Fresh Catch ⚡
                </Link>
              </div>
            )}
          </div>
        )}

        {/* ── TAB 2: SAVED ADDRESS ── */}
        {activeTab === "address" && (
          <div className="p-6 rounded-2xl bg-slate-950/70 border border-slate-800 shadow-xl">
            <div className="mb-5">
              <h2 className="text-base font-bold text-white font-['Space_Grotesk']">
                Default Srinagar Delivery Address
              </h2>
              <p className="text-xs text-slate-400 font-['Manrope'] mt-0.5">
                This address will automatically pre-fill on checkout so you can complete orders in 1 tap.
              </p>
            </div>

            <form onSubmit={handleSaveAddress} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={addressForm.fullName}
                    onChange={(e) => setAddressForm({ ...addressForm, fullName: e.target.value })}
                    placeholder="Suhail Sofi"
                    className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
                    Phone Number (10 digits) *
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={10}
                    value={addressForm.phone}
                    onChange={(e) => setAddressForm({ ...addressForm, phone: e.target.value.replace(/\D/g, "") })}
                    placeholder="9876543210"
                    className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none font-mono"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
                    Srinagar Locality / Area *
                  </label>
                  <select
                    value={addressForm.locality}
                    onChange={(e) => setAddressForm({ ...addressForm, locality: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none cursor-pointer"
                  >
                    <option value="">Select your area…</option>
                    {SRINAGAR_LOCALITIES.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-cyan-400/90 mt-1.5 font-medium">
                    📍 Express Delivery is available within 16km of our Malabagh farm across 5 tiers from 2 kg minimum (packed in food-grade biodegradable polythene, 0% ice; delivered strictly to shared GPS pin with in-person receipt). Vending center pickup is available for all areas.
                  </p>
                </div>

                <div>
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
                    Pin Code *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={addressForm.pincode}
                    onChange={(e) => setAddressForm({ ...addressForm, pincode: e.target.value })}
                    placeholder="190006"
                    className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
                  House / Flat / Lane & Nearby Landmark *
                </label>
                <textarea
                  required
                  rows={2}
                  value={addressForm.house}
                  onChange={(e) => setAddressForm({ ...addressForm, house: e.target.value })}
                  placeholder="e.g. House No. 12, Lane 4 near R P School Girls Wing"
                  className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl px-3.5 py-2 text-xs text-white outline-none resize-none"
                />
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={isSavingAddress}
                  className="px-6 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-50 cursor-pointer shadow-md shadow-cyan-500/20"
                >
                  {isSavingAddress ? "Saving…" : "Save Delivery Address ✓"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </main>
  );
}
