"use client";

import React, { useEffect, useMemo, useState } from "react";
import { WorkerSalaryDeduction } from "@/app/api/vending-log/salary/route";
import {
  AbdulHamidProfile,
  ActiveWorkerProfile,
  AnyWorkerId,
  AttendanceWorkerInput,
  computeWorkerMonthAttendance,
  doesRecordBelongToWorker,
  getDaysInMonthKey,
  getExactDailyDeductionRate,
  normalizeWorkerMonthKey,
} from "@/lib/vendingWorkers";
import { formatIstDateDisplay } from "./page";
import { adminFetch } from "@/lib/adminClient";

interface StaffLeaveModalProps {
  isOpen: boolean;
  onClose: () => void;
  abdulHamidProfile?: AbdulHamidProfile | null;
  workers: ActiveWorkerProfile[];
  initialWorkerId?: AnyWorkerId;
  legacyWorkerName?: string;
  legacyBaseMonthlySalary?: number;
  deductions: WorkerSalaryDeduction[];
  activeMonthKey: string;
  activeMonthLabel: string;
  onDeductionRecorded: () => void;
  onDeleteDeduction: (id: string) => Promise<void>;
}

const LEAVE_REASONS = [
  "Monthly Paid Off Day",
  "Additional / Excess Off Day",
  "Sick Leave",
  "Casual Leave",
  "Personal Emergency",
  "Unannounced Absence",
  "Other",
];

export default function StaffLeaveModal({
  isOpen,
  onClose,
  abdulHamidProfile,
  workers,
  initialWorkerId = "abdul_hamid",
  legacyWorkerName = "Mohd Amin",
  legacyBaseMonthlySalary = 10500,
  deductions,
  activeMonthKey,
  activeMonthLabel,
  onDeductionRecorded,
  onDeleteDeduction,
}: StaffLeaveModalProps) {
  const [selectedWorkerId, setSelectedWorkerId] = useState<AnyWorkerId>(initialWorkerId);
  const [date, setDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [reason, setReason] = useState("Monthly Paid Off Day");
  const [daysCount, setDaysCount] = useState<number>(1);
  const [legacyDailyRate, setLegacyDailyRate] = useState<number>(Math.round(legacyBaseMonthlySalary / 30));
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && initialWorkerId) {
      setSelectedWorkerId(initialWorkerId);
      setReason(initialWorkerId === "mohd_amin" ? "Sick Leave" : "Monthly Paid Off Day");
    }
  }, [isOpen, initialWorkerId]);

  const activeWorker: AttendanceWorkerInput | null = useMemo(() => {
    if (selectedWorkerId === "abdul_hamid" && abdulHamidProfile) {
      return abdulHamidProfile;
    }
    return workers.find((w) => w.id === selectedWorkerId) || null;
  }, [abdulHamidProfile, workers, selectedWorkerId]);

  const effectiveMonthKey = normalizeWorkerMonthKey(null, date) || activeMonthKey;
  const daysInSelMonth = getDaysInMonthKey(effectiveMonthKey);

  const activeSummary = useMemo(() => {
    if (!activeWorker) return null;
    return computeWorkerMonthAttendance(activeWorker, effectiveMonthKey, deductions);
  }, [activeWorker, effectiveMonthKey, deductions]);

  const previewAfter = useMemo(() => {
    if (!activeWorker) return null;
    return computeWorkerMonthAttendance(activeWorker, effectiveMonthKey, [
      {
        worker_id: activeWorker.id,
        worker_name: activeWorker.name,
        salary_month: activeMonthLabel,
        date,
        days_count: daysCount,
      },
      ...deductions,
    ]);
  }, [activeWorker, effectiveMonthKey, activeMonthLabel, date, daysCount, deductions]);

  const incrementalDeduction = useMemo(() => {
    if (activeSummary && previewAfter) {
      return Math.max(0, previewAfter.deductionAmount - activeSummary.deductionAmount);
    }
    return Math.round(daysCount * legacyDailyRate);
  }, [activeSummary, previewAfter, daysCount, legacyDailyRate]);

  const monthDeductions = useMemo(() => {
    const targetName = activeWorker ? activeWorker.name : legacyWorkerName;
    return deductions.filter((d) => {
      if (!doesRecordBelongToWorker(d, selectedWorkerId, targetName)) return false;
      return normalizeWorkerMonthKey(d.salary_month, d.date) === effectiveMonthKey;
    });
  }, [deductions, selectedWorkerId, activeWorker, legacyWorkerName, effectiveMonthKey]);

  const legacyMonthTotal = monthDeductions.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

  if (!isOpen) return null;

  const currentWorkerName = activeWorker ? activeWorker.name : legacyWorkerName;
  const exactMonthRate = activeWorker
    ? getExactDailyDeductionRate(activeWorker.base_monthly_salary, effectiveMonthKey)
    : legacyDailyRate;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const monthLabelForDate = date
        ? new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IN", {
            month: "long",
            year: "numeric",
            timeZone: "Asia/Kolkata",
          })
        : activeMonthLabel;

      const res = await adminFetch("/api/vending-log/salary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record_deduction",
          worker_id: selectedWorkerId,
          worker_name: currentWorkerName,
          salary_month: monthLabelForDate,
          date,
          reason,
          days_count: daysCount,
          daily_rate: exactMonthRate,
          notes,
        }),
      });
      if (res.ok) {
        setNotes("");
        onDeductionRecorded();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to record off day / deduction");
      }
    } catch (err: any) {
      alert("Error: " + err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete and reverse this off-day entry?")) return;
    setDeletingId(id);
    try {
      await onDeleteDeduction(id);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto overscroll-contain animate-fadeIn"
    >
      <div className="w-full max-w-xl bg-[#0b1322] border-2 border-rose-500/40 rounded-3xl shadow-2xl shadow-rose-950/40 overflow-hidden flex flex-col my-auto max-h-[90dvh] overscroll-contain">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-950/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <span className="material-symbols-outlined text-xl">event_busy</span>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-black uppercase tracking-wider text-rose-400 font-mono">
                  Off Days &amp; Excess Deduction
                </span>
                <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-bold font-mono">
                  ₹{exactMonthRate}/Day ({daysInSelMonth} days)
                </span>
              </div>
              <h3 className="text-base font-bold text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                Worker Off-Day Tracker · {currentWorkerName}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition-all cursor-pointer"
            title="Close"
          >
            <span className="material-symbols-outlined text-base">close</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs font-mono">
          {/* Worker Tabs */}
          <div className="flex items-center gap-2 flex-wrap">
            {abdulHamidProfile && (
              <button
                type="button"
                onClick={() => {
                  setSelectedWorkerId("abdul_hamid");
                  setReason("Monthly Paid Off Day");
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                  selectedWorkerId === "abdul_hamid"
                    ? "bg-purple-500/25 border-purple-400 text-white shadow"
                    : "bg-slate-900 border-slate-700 text-slate-400 hover:text-white"
                }`}
              >
                👤 {abdulHamidProfile.name} (Active)
              </button>
            )}
            {workers.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setSelectedWorkerId(w.id);
                  setReason("Monthly Paid Off Day");
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                  selectedWorkerId === w.id
                    ? "bg-sky-500/25 border-sky-400 text-white shadow"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                📦 {w.name} {w.active === false ? "(Dec Archive)" : ""}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setSelectedWorkerId("mohd_amin");
                setReason("Sick Leave");
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ml-auto ${
                selectedWorkerId === "mohd_amin"
                  ? "bg-amber-500/20 border-amber-400 text-amber-200"
                  : "bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300"
              }`}
            >
              🗄️ Previous {legacyWorkerName} (Archive · Till Dec 18)
            </button>
          </div>

          {/* Summary Box */}
          {activeSummary ? (
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Month Base ({effectiveMonthKey})</span>
                <span className="text-sm font-black text-white font-['Space_Grotesk']">
                  ₹{activeSummary.proRatedBase.toLocaleString("en-IN")}
                </span>
                {activeSummary.isJoinMonth && (
                  <span className="block text-[9.5px] text-cyan-300">
                    {activeSummary.activeDays}/{activeSummary.daysInMonth} days pro-rata
                  </span>
                )}
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-sky-400 block">Free Offs Quota</span>
                <span className="text-sm font-black text-sky-300 font-['Space_Grotesk']">
                  {activeSummary.freeOffDaysUsed} / {activeSummary.freeOffDaysAllowed} Used
                </span>
                <span className="block text-[9.5px] text-slate-400">
                  {activeSummary.freeOffDaysRemaining} remaining
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-rose-400 block">
                  Excess Offs ({activeSummary.excessOffDays}d)
                </span>
                <span className="text-sm font-black text-rose-400 font-['Space_Grotesk']">
                  -₹{activeSummary.deductionAmount.toLocaleString("en-IN")}
                </span>
                <span className="block text-[9.5px] text-slate-500">
                  ₹{activeSummary.dailyDeductionRate}/day excess
                </span>
              </div>
              <div className="border-t sm:border-t-0 sm:border-l border-slate-800 pt-2 sm:pt-0 sm:pl-3">
                <span className="text-[10px] uppercase font-bold text-emerald-400 block">Net Month Base</span>
                <span className="text-sm font-black text-emerald-400 font-['Space_Grotesk']">
                  ₹{activeSummary.effectiveSalary.toLocaleString("en-IN")}
                </span>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Archived Month ({activeMonthLabel})</span>
                <span className="text-sm font-black text-white font-['Space_Grotesk']">
                  Base ₹{legacyBaseMonthlySalary.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="text-right">
                <span className="text-[10px] uppercase font-bold text-rose-400 block">
                  {monthDeductions.length} {monthDeductions.length === 1 ? "Deduction" : "Deductions"}
                </span>
                <span className="text-base font-black text-rose-400 font-['Space_Grotesk']">
                  -₹{legacyMonthTotal.toLocaleString("en-IN")}
                </span>
              </div>
            </div>
          )}

          {/* Form to Record New Off Day */}
          <form onSubmit={handleSubmit} className="p-4 rounded-2xl bg-rose-950/20 border border-rose-500/30 space-y-3.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-bold text-rose-300 uppercase tracking-wide flex items-center gap-1.5">
                <span className="material-symbols-outlined text-sm">event_note</span>
                <span>Log Off Day for {currentWorkerName}</span>
              </span>
              <span className="text-[11px] text-slate-400">
                1 Excess Day = ₹{exactMonthRate} (÷ {daysInSelMonth} days)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Off / Leave Date</label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold focus:outline-none focus:border-rose-400"
                  required
                />
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Reason / Type</label>
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold focus:outline-none focus:border-rose-400 cursor-pointer"
                >
                  {LEAVE_REASONS.map((r) => (
                    <option key={r} value={r} className="bg-slate-900 text-white">
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Days Count</label>
                <select
                  value={daysCount}
                  onChange={(e) => setDaysCount(Number(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold focus:outline-none focus:border-rose-400 cursor-pointer"
                >
                  <option value={1}>1 Full Day</option>
                  <option value={0.5}>0.5 Half Day</option>
                  <option value={2}>2 Days</option>
                  <option value={3}>3 Days</option>
                  <option value={4}>4 Days</option>
                </select>
              </div>

              {selectedWorkerId === "mohd_amin" ? (
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Daily Rate (₹)</label>
                  <input
                    type="number"
                    value={legacyDailyRate}
                    onChange={(e) => setLegacyDailyRate(Number(e.target.value))}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold focus:outline-none focus:border-rose-400"
                    min={0}
                    required
                  />
                </div>
              ) : (
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Month Excess Formula</label>
                  <div className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-300 font-bold">
                    ₹{(activeWorker?.base_monthly_salary || 11500).toLocaleString("en-IN")} ÷ {daysInSelMonth} = ₹{exactMonthRate}/day
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Notes (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Staggered weekly off / personal day"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white placeholder-slate-500 focus:outline-none focus:border-rose-400"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800 gap-2 flex-wrap">
              <div className="text-xs">
                {activeSummary && incrementalDeduction === 0 ? (
                  <span className="text-emerald-300 font-bold">
                    ✓ Within {activeSummary.freeOffDaysAllowed} paid off days — ₹0 deduction
                  </span>
                ) : (
                  <>
                    <span className="text-slate-400">Excess Deduction: </span>
                    <span className="font-extrabold text-rose-400 font-mono text-sm">
                      -₹{incrementalDeduction.toLocaleString("en-IN")}
                    </span>
                  </>
                )}
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-red-500 hover:from-rose-500 hover:to-red-400 text-white font-bold uppercase tracking-wider transition-all shadow-md shadow-rose-950/40 cursor-pointer disabled:opacity-50"
              >
                {submitting
                  ? "Saving..."
                  : incrementalDeduction === 0
                  ? "Log Paid Off Day"
                  : `Apply -₹${incrementalDeduction} Deduction`}
              </button>
            </div>
          </form>

          {/* History of Off Days & Deductions */}
          <div>
            <h4 className="text-[11px] uppercase font-bold text-slate-400 mb-2 flex items-center justify-between">
              <span>
                Off-Day Log for {currentWorkerName} · {effectiveMonthKey} ({monthDeductions.length})
              </span>
              <span>
                Total Deducted: -₹
                {(activeSummary ? activeSummary.deductionAmount : legacyMonthTotal).toLocaleString("en-IN")}
              </span>
            </h4>

            {monthDeductions.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-center text-slate-500 text-xs">
                No off days logged in {effectiveMonthKey} for {currentWorkerName}.
              </div>
            ) : (
              <div className="space-y-2">
                {monthDeductions.map((d) => {
                  const isPaidOff = d.is_paid_off || Number(d.amount || 0) === 0;
                  return (
                    <div
                      key={d.id}
                      className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 hover:border-slate-700 transition-colors"
                    >
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white">{formatIstDateDisplay(d.date)}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isPaidOff ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"
                            }`}
                          >
                            {isPaidOff ? "Paid Off (Free Quota)" : d.reason}
                          </span>
                          <span className="text-slate-500 text-[10px]">
                            ({d.days_count} {d.days_count === 1 ? "day" : "days"})
                          </span>
                        </div>
                        {d.notes && <p className="text-[11px] text-slate-400 mt-0.5">{d.notes}</p>}
                      </div>

                      <div className="flex items-center gap-3">
                        <span
                          className={`font-extrabold font-mono text-sm ${
                            isPaidOff ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {isPaidOff ? "₹0" : `-₹${Number(d.amount || 0).toLocaleString("en-IN")}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDelete(d.id)}
                          disabled={deletingId === d.id}
                          className="text-slate-500 hover:text-rose-400 transition-colors p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
                          title="Delete / Reverse Entry"
                        >
                          <span className="material-symbols-outlined text-sm">delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
