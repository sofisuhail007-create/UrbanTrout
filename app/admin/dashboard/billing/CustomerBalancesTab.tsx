"use client";

import { useState, useEffect, useMemo } from "react";
import type { CustomerBalanceRecord } from "@/app/api/customer-balance/route";
import { adminFetch } from "@/lib/adminClient";
import BalanceReminderModal from "./BalanceReminderModal";
import PaginationBar from "@/components/PaginationBar";
import { captureSharedOrigin } from "@/components/ui/MotionPrimitives";

interface CustomerBalancesTabProps {
  upiId?: string;
  onRefreshTrigger?: number;
}

function formatShortDate(dateStr?: string | null): string {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) {
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
  }
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const [, y, m, day] = match;
    const fallback = new Date(parseInt(y), parseInt(m) - 1, parseInt(day));
    if (!isNaN(fallback.getTime())) {
      return fallback.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
    }
  }
  return dateStr;
}

function playSuccessChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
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

export default function CustomerBalancesTab({
  upiId = "Vyapar.178760132267@hdfcbank",
  onRefreshTrigger,
}: CustomerBalancesTabProps) {
  const [records, setRecords] = useState<CustomerBalanceRecord[]>([]);
  const [summary, setSummary] = useState<{
    totalPendingAmount: number;
    pendingRecordsCount: number;
    pendingCustomersCount: number;
    settledCount: number;
    totalRecordsCount: number;
  }>({
    totalPendingAmount: 0,
    pendingRecordsCount: 0,
    pendingCustomersCount: 0,
    settledCount: 0,
    totalRecordsCount: 0,
  });

  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"pending" | "settled" | "all">("pending");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedRecord, setSelectedRecord] = useState<CustomerBalanceRecord | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [checkingLinkId, setCheckingLinkId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  // Auto-reset page to 1 when filters or search change
  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, searchTerm]);

  const paginatedRecords = useMemo(() => {
    const start = (currentPage - 1) * 50;
    return records.slice(start, start + 50);
  }, [records, currentPage]);

  // Fetch balances from API
  const fetchBalances = async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (statusFilter !== "all") query.set("status", statusFilter);
      if (searchTerm) query.set("search", searchTerm);

      const res = await adminFetch(`/api/customer-balance?${query.toString()}`);
      const data = await res.json();
      if (data?.success) {
        setRecords(data.records || []);
        if (data.summary) setSummary(data.summary);
      }
    } catch (e) {
      console.warn("Error fetching customer balances:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBalances();
  }, [statusFilter, searchTerm, onRefreshTrigger]);

  const [modalTab, setModalTab] = useState<"remind" | "settle">("settle");

  const handleOpenAction = (
    record: CustomerBalanceRecord,
    tab: "remind" | "settle" = "settle",
    sourceEl?: HTMLElement | null
  ) => {
    if (sourceEl) captureSharedOrigin(sourceEl, "khata-modal");
    setSelectedRecord(record);
    setModalTab(tab);
    setIsModalOpen(true);
  };

  const handleCheckLinkStatus = async (record: CustomerBalanceRecord) => {
    const activeLinkId = record.payment_link_id || record.razorpay_payment_link_id;
    if (!activeLinkId) {
      handleOpenAction(record);
      return;
    }

    setCheckingLinkId(record.id);
    try {
      const res = await adminFetch(`/api/cashfree/payment-link?link_id=${encodeURIComponent(activeLinkId)}`);
      const data = await res.json();
      if (!data?.success) {
        alert(`Status check failed: ${data?.error || "Unknown error"}`);
        return;
      }

      if (data.paid || data.status === "paid") {
        playSuccessChime();
        await adminFetch("/api/customer-balance", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: record.id,
            action: "RECORD_PAYMENT",
            amountReceived: record.balance_amount,
            paymentMethod: "Cashfree Link (Verified)",
            settlementNote: `Paid in full via Cashfree Payment Link (${data.payment?.id || activeLinkId})`,
          }),
        });

        await fetchBalances();
        alert(`🎉 Payment Confirmed! ₹${(Number(record.balance_amount) || 0).toLocaleString("en-IN")} received from ${record.customer_name}. Auto-logged to Vending Log.`);
      } else {
        alert(`⏳ Customer has NOT paid yet (Cashfree link status: "${data.status || "pending"}").`);
      }
    } catch (err: any) {
      alert(`Could not verify status: ${err.message}`);
    } finally {
      setCheckingLinkId(null);
    }
  };

  const handleDeleteRecord = async (record: CustomerBalanceRecord) => {
    if (!window.confirm(`Remove balance record for ${record.customer_name} (Invoice #${record.invoice_id}) from Khata ledger?\n\nNote: The customer order / invoice in Remote Orders will remain preserved.`)) {
      return;
    }

    try {
      const res = await adminFetch(`/api/customer-balance?id=${encodeURIComponent(record.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (data?.success) {
        fetchBalances();
      } else {
        alert(data?.error || "Failed to delete");
      }
    } catch (e: any) {
      alert(e?.message || "Failed to delete");
    }
  };

  return (
    <div className="space-y-4 animate-fadeIn">
      {/* KPI Flashcards Header */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 rounded-xl bg-[#0a0a0a] border border-[#222222] shadow-sm">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] uppercase font-mono tracking-wider text-amber-400 font-bold">Total Outstanding Khata</span>
            <span className="material-symbols-outlined text-amber-400 text-base">account_balance_wallet</span>
          </div>
          <div className="text-2xl font-black text-amber-400 font-mono tabular-nums">
            ₹{summary.totalPendingAmount.toLocaleString("en-IN")}
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Across {summary.pendingCustomersCount} customer{summary.pendingCustomersCount === 1 ? "" : "s"} ({summary.pendingRecordsCount} bills)
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0a0a0a] border border-[#222222] shadow-sm">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] uppercase font-mono tracking-wider text-emerald-400 font-bold">Settled &amp; Waived</span>
            <span className="material-symbols-outlined text-emerald-400 text-base">verified</span>
          </div>
          <div className="text-2xl font-black text-emerald-400 font-mono tabular-nums">
            {summary.settledCount}
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Cleared bills &amp; final cash settlements
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0a0a0a] border border-[#222222] flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] uppercase font-mono tracking-wider text-cyan-400 font-bold">Cashfree Links Sent</span>
              <span className="material-symbols-outlined text-cyan-400 text-base">link</span>
            </div>
            <div className="text-2xl font-black text-cyan-400 font-mono tabular-nums">
              {records.filter((r) => !!(r.payment_link_id || r.razorpay_payment_link_id) && r.status === "pending").length} Active
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Live status tracking, auto-expiring links &amp; auto-sync
            </p>
          </div>
          <button
            type="button"
            onClick={fetchBalances}
            className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300 text-left cursor-pointer flex items-center gap-1 mt-2 pt-2 border-t border-[#222222]"
          >
            <span className="material-symbols-outlined text-xs">sync</span>
            Refresh Khata Ledger
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 p-2 bg-[#0a0a0a] border border-[#222222] rounded-xl">
        <div className="flex items-center gap-1.5 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setStatusFilter("pending")}
            className={`px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer border ${
              statusFilter === "pending"
                ? "bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm font-bold"
                : "text-zinc-400 hover:text-amber-300 border-transparent font-medium"
            }`}
          >
            Pending Balances ({summary.pendingRecordsCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("settled")}
            className={`px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer border ${
              statusFilter === "settled"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-sm font-bold"
                : "text-zinc-400 hover:text-emerald-300 border-transparent font-medium"
            }`}
          >
            Settled / Waived ({summary.settledCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer border ${
              statusFilter === "all"
                ? "bg-[#161616] text-zinc-100 border-zinc-600 shadow-sm font-bold"
                : "text-zinc-400 hover:text-zinc-200 border-transparent font-medium"
            }`}
          >
            All ({summary.totalRecordsCount})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <span className="material-symbols-outlined absolute left-2.5 top-2 text-zinc-500 text-sm">search</span>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search customer, phone, invoice..."
            className="w-full bg-[#000000] border border-[#222222] rounded-lg pl-8 pr-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-[#555555] placeholder:text-zinc-600"
          />
        </div>
      </div>

      {/* Search results banner */}
      {searchTerm && (
        <div className="flex items-center justify-between px-3 py-2 bg-[#0a0a0a] border border-[#222222] rounded-lg text-xs font-mono">
          <span className="text-zinc-300">
            Results for &quot;{searchTerm}&quot;: {summary.pendingRecordsCount} pending, {summary.settledCount} settled ({summary.totalRecordsCount} total)
          </span>
          <div className="flex items-center gap-2">
            {statusFilter !== "all" && (
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className="px-2 py-0.5 rounded bg-[#161616] hover:bg-[#222222] text-zinc-200 text-[11px] font-medium transition-colors cursor-pointer"
              >
                View All ({summary.totalRecordsCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchTerm("")}
              className="text-zinc-400 hover:text-rose-400 text-[11px] cursor-pointer"
            >
              Clear Search
            </button>
          </div>
        </div>
      )}

      {/* Ledger Table / List */}
      {loading ? (
        <div className="p-12 text-center text-zinc-500 text-xs font-mono">
          <div className="w-5 h-5 border-2 border-zinc-500 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
          Loading customer khata ledger...
        </div>
      ) : records.length === 0 ? (
        statusFilter === "pending" && summary.settledCount > 0 ? (
          <div className="p-12 text-center bg-[#0a0a0a] border border-[#222222] rounded-xl space-y-3">
            <span className="material-symbols-outlined text-4xl text-zinc-500">task_alt</span>
            <h4 className="text-sm font-semibold text-zinc-200 font-['Space_Grotesk']">
              No Pending Balances {searchTerm ? `for "${searchTerm}"` : ""}
            </h4>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              {searchTerm
                ? `There are ${summary.settledCount} settled / cleared bill(s) matching "${searchTerm}".`
                : "All current balances are settled or cleared."}
            </p>
            <button
              type="button"
              onClick={() => setStatusFilter("settled")}
              className="px-3.5 py-1.5 rounded-lg bg-[#161616] border border-[#333333] text-zinc-200 text-xs font-medium hover:bg-[#222222] transition-colors cursor-pointer"
            >
              View Settled / Waived Bills ({summary.settledCount})
            </button>
          </div>
        ) : (
          <div className="p-12 text-center bg-[#0a0a0a] border border-[#222222] rounded-xl space-y-2">
            <span className="material-symbols-outlined text-4xl text-zinc-600">check_circle</span>
            <h4 className="text-sm font-semibold text-zinc-300 font-['Space_Grotesk']">
              {statusFilter === "pending" ? "No Pending Balances Found" : "No Records Found"}
            </h4>
            <p className="text-xs text-zinc-500 max-w-sm mx-auto">
              {statusFilter === "pending"
                ? "All customer accounts are clear, settled, or waived. When you record a partial payment at the counter, it will appear here."
                : "No customer records matching the current filter."}
            </p>
          </div>
        )
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#222222] bg-[#0a0a0a]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#000000] text-zinc-400 font-mono text-[10px] uppercase tracking-wider border-b border-[#222222]">
              <tr>
                <th className="py-2.5 px-4">Customer &amp; Phone</th>
                <th className="py-2.5 px-3">Invoice &amp; Date</th>
                <th className="py-2.5 px-3 text-right">Total Bill</th>
                <th className="py-2.5 px-3 text-right">Paid So Far</th>
                <th className="py-2.5 px-3 text-right">Balance Due</th>
                <th className="py-2.5 px-3 text-center">Status</th>
                <th className="py-2.5 px-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222222]/60 font-sans">
              {paginatedRecords.map((r) => {
                const cleanPhone = (r.customer_phone || "").replace(/\D/g, "").slice(-10);
                const isPending = r.status === "pending" && r.balance_amount > 0;

                return (
                  <tr key={r.id} className="hover:bg-[#161616]/30 transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-white text-sm">{r.customer_name}</div>
                      <div className="text-zinc-500 font-mono text-[11px] flex items-center gap-1 mt-0.5">
                        <span className="material-symbols-outlined text-xs text-zinc-500">phone</span>
                        {cleanPhone ? `+91 ${cleanPhone}` : "N/A"}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 font-mono">
                      <a
                        href={`/invoice/${r.invoice_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-cyan-400 hover:text-cyan-300 hover:underline font-bold inline-flex items-center gap-0.5"
                        title="Open Web Invoice"
                      >
                        <span>#{r.invoice_id}</span>
                        <span className="material-symbols-outlined text-[11px]">open_in_new</span>
                      </a>
                      <div className="text-zinc-500 text-[10px]">
                        {formatShortDate(r.created_at)}
                      </div>
                      {(r.payment_link_id || r.razorpay_payment_link_id) && (
                        <div className="flex items-center gap-1 mt-0.5">
                          <span
                            className="text-[9.5px] font-mono text-zinc-400 bg-[#0a0a0a] border border-[#222222] px-1.5 py-0.5 rounded truncate max-w-[110px]"
                            title={`Payment Link ID: ${r.payment_link_id || r.razorpay_payment_link_id}`}
                          >
                            🔗 {r.payment_link_id || r.razorpay_payment_link_id}
                          </span>
                        </div>
                      )}
                      {r.items_summary && (
                        <div className="text-[10px] text-zinc-500 truncate max-w-[140px]" title={r.items_summary}>
                          {r.items_summary}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-300">
                      ₹{(Number(r.total_amount) || 0).toLocaleString("en-IN")}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-300">
                      ₹{(Number(r.paid_amount) || 0).toLocaleString("en-IN")}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      <span className={`text-sm font-semibold ${isPending ? "text-amber-400" : "text-zinc-500"}`}>
                        ₹{(Number(r.balance_amount) || 0).toLocaleString("en-IN")}
                      </span>
                    </td>

                    <td className="py-2.5 px-3 text-center">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono uppercase ${
                          r.status === "settled"
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : r.status === "waived_final"
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                            : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                        }`}
                      >
                        {r.status === "waived_final" ? "Waived Final" : r.status}
                      </span>
                      {r.settlement_note && (
                        <div className="text-[9.5px] text-zinc-500 truncate max-w-[120px] mt-0.5" title={r.settlement_note}>
                          {r.settlement_note}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-4">
                      <div className="flex items-center justify-center gap-1.5">
                        {/* Direct Download A4 Tax Invoice PDF */}
                        <a
                          href={`/invoice/${r.invoice_id}?download=true`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300 border border-white/[0.09] text-[11px] font-medium inline-flex items-center gap-1 transition-all cursor-pointer active:scale-[0.97]"
                          title="Direct Download Official A4 Tax Invoice PDF"
                        >
                          <span className="material-symbols-outlined text-[13px]">picture_as_pdf</span>
                          <span>PDF</span>
                        </a>

                        {/* 1. Quick Remind / Cashfree Link */}
                        <button
                          type="button"
                          onClick={(e) => handleOpenAction(r, "remind", e.currentTarget)}
                          className="h-7 px-2.5 rounded-lg bg-cyan-500/12 hover:bg-cyan-500/22 text-cyan-300 border border-cyan-500/35 text-[11px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer active:scale-[0.97]"
                          title="Send WhatsApp Cashfree Payment Link"
                        >
                          <span className="material-symbols-outlined text-[13px]">link</span>
                          <span>Remind / Link</span>
                        </button>

                        {/* 2. Check Cashfree Status Directly */}
                        {(r.payment_link_id || r.razorpay_payment_link_id) && isPending && (
                          <button
                            type="button"
                            onClick={() => handleCheckLinkStatus(r)}
                            disabled={checkingLinkId === r.id}
                            className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-zinc-200 border border-white/[0.09] text-[11px] font-medium inline-flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50 active:scale-[0.97]"
                            title="Poll Cashfree status for this payment link"
                          >
                            <span className={`material-symbols-outlined text-[13px] ${checkingLinkId === r.id ? "animate-spin" : ""}`}>
                              sync
                            </span>
                            <span>{checkingLinkId === r.id ? "..." : "Check"}</span>
                          </button>
                        )}

                        {/* 3. Quick Settle Full / Partial */}
                        {isPending && (
                          <button
                            type="button"
                            onClick={(e) => handleOpenAction(r, "settle", e.currentTarget)}
                            className="h-7 px-2.5 rounded-lg bg-emerald-500/18 hover:bg-emerald-500/28 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer active:scale-[0.97]"
                            title="1-Click Settle Khata: Record Cash / Online payment"
                          >
                            <span className="material-symbols-outlined text-[13px]">check_circle</span>
                            <span>Settle Khata</span>
                          </button>
                        )}

                        {/* 4. Delete */}
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord(r)}
                          className="h-7 w-7 rounded-lg hover:bg-rose-500/10 text-zinc-500 hover:text-rose-400 border border-transparent hover:border-rose-500/25 inline-flex items-center justify-center transition-all cursor-pointer"
                          title="Delete record"
                        >
                          <span className="material-symbols-outlined text-[15px]">delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <PaginationBar
            currentPage={currentPage}
            totalItems={records.length}
            pageSize={50}
            onPageChange={setCurrentPage}
            itemLabel="customer balances"
            themeColor="emerald"
          />
        </div>
      )}

      {/* Modal for Reminder, QR, and Settle */}
      <BalanceReminderModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setSelectedRecord(null);
        }}
        record={selectedRecord}
        upiId={upiId}
        onBalanceUpdated={fetchBalances}
        initialTab={modalTab}
      />
    </div>
  );
}
