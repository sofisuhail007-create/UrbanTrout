"use client";

import React, { useMemo, useState } from "react";
import { StaffIncentivePayout } from "@/app/api/vending-log/incentive/route";
import {
  ActiveWorkerId,
  ActiveWorkerProfile,
  DEFAULT_DELIVERY_PER_KM_RATE,
  doesRecordBelongToWorker,
} from "@/lib/vendingWorkers";
import { formatIstDateDisplay } from "./page";

interface DeliverySaleLike {
  id: string;
  entry_date: string;
  entry_time: string;
  weight_kg: number;
  notes?: string;
  custom_fields?: Record<string, any>;
}

interface WorkerDeliveryMileageCardProps {
  workers: ActiveWorkerProfile[];
  entries: DeliverySaleLike[];
  payouts: StaffIncentivePayout[];
  todayStr: string;
  activeMonthKey: string;
  activeMonthLabel: string;
  onOpenMileagePayoutModal: (workerId: ActiveWorkerId) => void;
  onDeleteMileagePayout: (id: string) => Promise<void>;
}

export interface ComputedWorkerMileageStats {
  worker: ActiveWorkerProfile;
  todayTrips: number;
  todayKm: number;
  todayEarned: number;
  monthTrips: number;
  monthKm: number;
  monthEarned: number;
  monthPaid: number;
  allTimeTrips: number;
  allTimeKm: number;
  allTimeEarned: number;
  allTimePaid: number;
  balanceDue: number;
  surplusCredit: number;
  trips: Array<{
    id: string;
    date: string;
    time: string;
    area: string;
    km: number;
    ratePerKm: number;
    cost: number;
    custShare: number;
    weightKg: number;
  }>;
  payouts: StaffIncentivePayout[];
}

export function computeWorkersDeliveryMileage(
  workers: ActiveWorkerProfile[],
  entries: DeliverySaleLike[],
  payouts: StaffIncentivePayout[],
  todayStr: string,
  activeMonthKey: string
): ComputedWorkerMileageStats[] {
  const mileagePayouts = (payouts || []).filter((p) => p && p.category === "delivery_mileage");

  return (workers || []).map((worker) => {
    let todayTrips = 0;
    let todayKm = 0;
    let todayEarned = 0;
    let monthTrips = 0;
    let monthKm = 0;
    let monthEarned = 0;
    let allTimeTrips = 0;
    let allTimeKm = 0;
    let allTimeEarned = 0;
    const trips: ComputedWorkerMileageStats["trips"] = [];

    (entries || []).forEach((e) => {
      const cf = e.custom_fields || {};
      const isDel = Boolean(cf.is_delivery || cf.order_channel === "delivery");
      if (!isDel) return;
      const partnerType = cf.delivery_rider_worker_id || cf.delivery_partner_type;
      if (partnerType !== worker.id) return;

      const km = Number(cf.delivery_distance_km) || 0;
      const ratePerKm = Number(cf.delivery_per_km_rate) || worker.per_km_delivery_rate || DEFAULT_DELIVERY_PER_KM_RATE;
      const cost =
        Number(cf.delivery_rider_payout) ||
        Number(cf.delivery_cost_total) ||
        Math.round(km * ratePerKm);

      allTimeTrips += 1;
      allTimeKm = Math.round((allTimeKm + km) * 10) / 10;
      allTimeEarned += cost;

      if (e.entry_date === todayStr) {
        todayTrips += 1;
        todayKm = Math.round((todayKm + km) * 10) / 10;
        todayEarned += cost;
      }
      if ((e.entry_date || "").startsWith(activeMonthKey)) {
        monthTrips += 1;
        monthKm = Math.round((monthKm + km) * 10) / 10;
        monthEarned += cost;
      }

      trips.push({
        id: e.id,
        date: e.entry_date,
        time: e.entry_time,
        area: cf.delivery_area || e.notes || "Srinagar",
        km,
        ratePerKm,
        cost,
        custShare: Number(cf.delivery_customer_share) || 0,
        weightKg: Number(e.weight_kg) || 0,
      });
    });

    const workerPayouts = mileagePayouts.filter((p) =>
      doesRecordBelongToWorker({ worker_id: p.worker_id, recipient_name: p.recipient_name }, worker.id, worker.name)
    );
    const allTimePaid = workerPayouts.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const monthPaid = workerPayouts
      .filter((p) => (p.payout_date || "").startsWith(activeMonthKey))
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const net = Math.round(allTimeEarned - allTimePaid);
    return {
      worker,
      todayTrips,
      todayKm,
      todayEarned: Math.round(todayEarned),
      monthTrips,
      monthKm,
      monthEarned: Math.round(monthEarned),
      monthPaid: Math.round(monthPaid),
      allTimeTrips,
      allTimeKm,
      allTimeEarned: Math.round(allTimeEarned),
      allTimePaid: Math.round(allTimePaid),
      balanceDue: Math.max(0, net),
      surplusCredit: Math.max(0, -net),
      trips: trips.sort((a, b) => (b.date || "").localeCompare(a.date || "")),
      payouts: workerPayouts,
    };
  });
}

export default function WorkerDeliveryMileageCard({
  workers,
  entries,
  payouts,
  todayStr,
  activeMonthKey,
  activeMonthLabel,
  onOpenMileagePayoutModal,
  onDeleteMileagePayout,
}: WorkerDeliveryMileageCardProps) {
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"trips" | "payouts">("trips");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const statsList = useMemo(
    () => computeWorkersDeliveryMileage(workers, entries, payouts, todayStr, activeMonthKey),
    [workers, entries, payouts, todayStr, activeMonthKey]
  );

  const totalPendingAllWorkers = statsList.reduce((sum, s) => sum + s.balanceDue, 0);
  const allTrips = useMemo(
    () =>
      statsList
        .flatMap((s) => s.trips.map((t) => ({ ...t, workerName: s.worker.name })))
        .sort((a, b) => (b.date || "").localeCompare(a.date || "")),
    [statsList]
  );
  const allMileagePayouts = useMemo(
    () =>
      (payouts || [])
        .filter((p) => p && p.category === "delivery_mileage")
        .sort((a, b) => (b.payout_date || "").localeCompare(a.payout_date || "")),
    [payouts]
  );

  return (
    <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-emerald-950/35 via-slate-900/90 to-slate-950 border border-emerald-500/40 shadow-2xl space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 flex items-center justify-center flex-shrink-0">
            <span className="material-symbols-outlined text-2xl">two_wheeler</span>
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 font-mono">
                In-House Delivery Fuel &amp; Mileage Reimbursement
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-500/30 text-[10px] font-bold font-mono">
                ₹{DEFAULT_DELIVERY_PER_KM_RATE}.00 / Km (Google Maps Distance)
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-white mt-0.5" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
              Worker Delivery Incentives Ledger (Separate From Fixed Salary)
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`px-3 py-1 rounded-xl text-xs font-mono font-bold border ${
              totalPendingAllWorkers > 0
                ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                : "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
            }`}
          >
            {totalPendingAllWorkers > 0
              ? `Total Due: ₹${totalPendingAllWorkers.toLocaleString("en-IN")}`
              : "All Cleared ✓"}
          </span>
          <button
            type="button"
            onClick={() => setLedgerOpen((p) => !p)}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-mono font-bold cursor-pointer"
          >
            {ledgerOpen ? "Hide Trips & Payouts" : `Passbook (${allTrips.length} trips)`}
          </button>
        </div>
      </div>

      {/* Side-by-Side Per Worker Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {statsList.map((s) => (
          <div
            key={s.worker.id}
            className="p-3.5 rounded-2xl bg-black/70 border border-emerald-500/25 flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black text-white font-['Space_Grotesk']">
                    🛵 {s.worker.name}
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700">
                    ₹{s.worker.per_km_delivery_rate}/km
                  </span>
                </div>
                <span className="text-[10.5px] font-mono text-slate-400">
                  Today: {s.todayTrips} trip{s.todayTrips === 1 ? "" : "s"} ({s.todayKm} km · ₹{s.todayEarned})
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenMileagePayoutModal(s.worker.id)}
                className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 text-xs font-mono font-bold cursor-pointer"
              >
                Pay {s.worker.name}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center font-mono">
              <div className="p-2 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[9.5px] uppercase text-slate-400 block">
                  {activeMonthLabel.split(" ")[0]} Earned
                </span>
                <span className="text-sm font-black text-cyan-300">₹{s.monthEarned.toLocaleString("en-IN")}</span>
                <span className="text-[9px] text-slate-500 block">{s.monthKm} km ({s.monthTrips})</span>
              </div>
              <div className="p-2 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[9.5px] uppercase text-slate-400 block">All-Time Paid</span>
                <span className="text-sm font-black text-white">₹{s.allTimePaid.toLocaleString("en-IN")}</span>
                <span className="text-[9px] text-slate-500 block">Earned ₹{s.allTimeEarned.toLocaleString("en-IN")}</span>
              </div>
              <div
                className={`p-2 rounded-xl border ${
                  s.balanceDue > 0
                    ? "bg-amber-950/30 border-amber-500/40"
                    : s.surplusCredit > 0
                    ? "bg-cyan-950/30 border-cyan-500/40"
                    : "bg-emerald-950/30 border-emerald-500/40"
                }`}
              >
                <span className="text-[9.5px] uppercase text-slate-300 block">
                  {s.surplusCredit > 0 && s.balanceDue === 0 ? "Advance" : "Payable Due"}
                </span>
                <span
                  className={`text-sm font-black ${
                    s.balanceDue > 0 ? "text-amber-300" : s.surplusCredit > 0 ? "text-cyan-300" : "text-emerald-300"
                  }`}
                >
                  {s.surplusCredit > 0 && s.balanceDue === 0
                    ? `-₹${s.surplusCredit.toLocaleString("en-IN")}`
                    : `₹${s.balanceDue.toLocaleString("en-IN")}`}
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Expandable Trips & Payout History Drawer */}
      {ledgerOpen && (
        <div className="pt-2 border-t border-slate-800 space-y-3 font-mono text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("trips")}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                activeTab === "trips" ? "bg-emerald-500/25 text-emerald-200 border border-emerald-500/40" : "bg-slate-900 text-slate-400"
              }`}
            >
              Delivery Trips ({allTrips.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("payouts")}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                activeTab === "payouts" ? "bg-emerald-500/25 text-emerald-200 border border-emerald-500/40" : "bg-slate-900 text-slate-400"
              }`}
            >
              Mileage Payouts ({allMileagePayouts.length})
            </button>
          </div>

          {activeTab === "trips" ? (
            allTrips.length === 0 ? (
              <div className="p-4 rounded-xl bg-black/50 border border-slate-800 text-center text-slate-500">
                No worker-delivered trips recorded yet. Select Worker A or Worker B on any delivery sale to calculate ₹9/km automatically.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-800">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-black text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Worker</th>
                      <th className="py-2 px-3">Area</th>
                      <th className="py-2 px-3 text-right">Maps Km</th>
                      <th className="py-2 px-3 text-right">Earned (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {allTrips.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-900/60">
                        <td className="py-1.5 px-3 text-slate-300">{formatIstDateDisplay(t.date)}</td>
                        <td className="py-1.5 px-3 font-bold text-emerald-300">{t.workerName}</td>
                        <td className="py-1.5 px-3 text-slate-300 truncate max-w-[160px]">{t.area}</td>
                        <td className="py-1.5 px-3 text-right text-cyan-300">{t.km} km × ₹{t.ratePerKm}</td>
                        <td className="py-1.5 px-3 text-right font-bold text-white">₹{t.cost}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : allMileagePayouts.length === 0 ? (
            <div className="p-4 rounded-xl bg-black/50 border border-slate-800 text-center text-slate-500">
              No delivery mileage payouts recorded yet.
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-black text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Worker</th>
                    <th className="py-2 px-3">Mode</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {allMileagePayouts.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-900/60">
                      <td className="py-1.5 px-3 text-slate-300">{formatIstDateDisplay(p.payout_date)}</td>
                      <td className="py-1.5 px-3 font-bold text-emerald-300">{p.recipient_name}</td>
                      <td className="py-1.5 px-3 text-slate-300">{p.payment_mode}</td>
                      <td className="py-1.5 px-3 text-right font-bold text-white">₹{Number(p.amount).toLocaleString("en-IN")}</td>
                      <td className="py-1.5 px-3 text-center">
                        <button
                          type="button"
                          disabled={deletingId === p.id}
                          onClick={async () => {
                            if (!confirm("Reverse/delete this mileage payout?")) return;
                            setDeletingId(p.id);
                            try {
                              await onDeleteMileagePayout(p.id);
                            } finally {
                              setDeletingId(null);
                            }
                          }}
                          className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-sm">delete</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
