export const OFFICE_LAPTOP_EMAIL = "work.suhail007@gmail.com";
export const OFFICE_LAPTOP_LABEL = "Office Laptop (Vending Center)";
export const MOHD_AMIN_CUTOFF_DATE = "2026-12-18";

export const DEFAULT_WORKER_BASE_SALARY = 12000;
export const DEFAULT_FREE_OFF_DAYS_PER_MONTH = 4;
export const DEFAULT_DELIVERY_PER_KM_RATE = 9;
export const DEFAULT_NEW_WORKERS_JOIN_DATE = "2026-12-19";
export const DEFAULT_WORKER_B_JOIN_DATE = "2026-12-22";

export type ActiveWorkerId = "worker_a" | "worker_b";
export type AnyWorkerId = ActiveWorkerId | "mohd_amin";

export interface ActiveWorkerProfile {
  id: ActiveWorkerId;
  name: string;
  base_monthly_salary: number;
  free_off_days_per_month: number;
  per_km_delivery_rate: number;
  join_date: string; // YYYY-MM-DD
  active: boolean;
}

export interface MultiWorkerSalaryConfig {
  // Legacy fields retained strictly for historical Mohd Amin record compatibility
  worker_name: string;
  base_monthly_salary: number;
  // Multi-worker roster (Worker A & Worker B)
  workers: ActiveWorkerProfile[];
  mohd_amin_archived?: boolean;
  mohd_amin_cutoff_date?: string;
}

export const DEFAULT_ACTIVE_WORKERS: ActiveWorkerProfile[] = [
  {
    id: "worker_a",
    name: "Tariq",
    base_monthly_salary: DEFAULT_WORKER_BASE_SALARY,
    free_off_days_per_month: DEFAULT_FREE_OFF_DAYS_PER_MONTH,
    per_km_delivery_rate: DEFAULT_DELIVERY_PER_KM_RATE,
    join_date: DEFAULT_NEW_WORKERS_JOIN_DATE,
    active: true,
  },
  {
    id: "worker_b",
    name: "Mohd. Amin",
    base_monthly_salary: DEFAULT_WORKER_BASE_SALARY,
    free_off_days_per_month: DEFAULT_FREE_OFF_DAYS_PER_MONTH,
    per_km_delivery_rate: DEFAULT_DELIVERY_PER_KM_RATE,
    join_date: DEFAULT_WORKER_B_JOIN_DATE,
    active: true,
  },
];

export const DEFAULT_MULTI_WORKER_CONFIG: MultiWorkerSalaryConfig = {
  worker_name: "Mohd Amin",
  base_monthly_salary: 10500,
  workers: DEFAULT_ACTIVE_WORKERS,
  mohd_amin_archived: true,
  mohd_amin_cutoff_date: MOHD_AMIN_CUTOFF_DATE,
};

export function normalizeWorkerSalaryConfig(raw: any): MultiWorkerSalaryConfig {
  const baseObj = raw && typeof raw === "object" ? raw : {};
  const rawWorkers = Array.isArray(baseObj.workers) ? baseObj.workers : [];

  const workers: ActiveWorkerProfile[] = DEFAULT_ACTIVE_WORKERS.map((def) => {
    const found = rawWorkers.find((w: any) => w?.id === def.id);
    if (!found) return { ...def };
    return {
      id: def.id,
      name: String(found.name || def.name).trim() || def.name,
      base_monthly_salary:
        Number.isFinite(Number(found.base_monthly_salary)) && Number(found.base_monthly_salary) >= 0
          ? Number(found.base_monthly_salary)
          : def.base_monthly_salary,
      free_off_days_per_month:
        Number.isFinite(Number(found.free_off_days_per_month)) && Number(found.free_off_days_per_month) >= 0
          ? Number(found.free_off_days_per_month)
          : def.free_off_days_per_month,
      per_km_delivery_rate:
        Number.isFinite(Number(found.per_km_delivery_rate)) && Number(found.per_km_delivery_rate) >= 0
          ? Number(found.per_km_delivery_rate)
          : def.per_km_delivery_rate,
      join_date: /^\d{4}-\d{2}-\d{2}$/.test(String(found.join_date || ""))
        ? String(found.join_date)
        : def.join_date,
      active: found.active !== false,
    };
  });

  return {
    worker_name: String(baseObj.worker_name || "Mohd Amin").trim() || "Mohd Amin",
    base_monthly_salary:
      Number.isFinite(Number(baseObj.base_monthly_salary)) && Number(baseObj.base_monthly_salary) >= 0
        ? Number(baseObj.base_monthly_salary)
        : 10500,
    workers,
    mohd_amin_archived: baseObj.mohd_amin_archived !== false,
    mohd_amin_cutoff_date: String(baseObj.mohd_amin_cutoff_date || MOHD_AMIN_CUTOFF_DATE),
  };
}

/** Exact number of calendar days in YYYY-MM (e.g. Dec=31, Feb=28/29, Apr=30) */
export function getDaysInMonthKey(monthKey: string): number {
  const m = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return 30;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!year || month < 1 || month > 12) return 30;
  return new Date(year, month, 0).getDate();
}

/** Normalizes a stored month label (e.g. "December 2026") or date ("2026-12-19") to "YYYY-MM" */
export function normalizeWorkerMonthKey(salaryMonth?: string | null, fallbackDate?: string | null): string {
  if (salaryMonth) {
    const clean = salaryMonth.trim();
    if (/^\d{4}-\d{2}$/.test(clean)) return clean;
    const months = [
      "january", "february", "march", "april", "may", "june",
      "july", "august", "september", "october", "november", "december",
    ];
    const parts = clean.toLowerCase().split(/\s+/);
    if (parts.length === 2) {
      const mIdx = months.findIndex((m) => m.startsWith(parts[0].slice(0, 3)));
      const yr = parseInt(parts[1], 10);
      if (mIdx !== -1 && !isNaN(yr)) {
        return `${yr}-${String(mIdx + 1).padStart(2, "0")}`;
      }
    }
  }
  if (fallbackDate && fallbackDate.length >= 7) {
    return fallbackDate.slice(0, 7);
  }
  return "";
}

/** Exact per-day rate using exact calendar days in month (e.g. 11500/31=371 in Dec, 11500/28=411 in Feb) */
export function getExactDailyDeductionRate(baseMonthlySalary: number, monthKey: string): number {
  const days = getDaysInMonthKey(monthKey);
  if (days <= 0 || baseMonthlySalary <= 0) return 0;
  return Math.round(baseMonthlySalary / days);
}

/** Pro-rated salary base for partial joining month (Dec 19-31 = 13/31 * 11500 = ₹4,823) */
export function getProRatedMonthSalaryInfo(
  worker: Pick<ActiveWorkerProfile, "base_monthly_salary" | "join_date">,
  monthKey: string
): {
  daysInMonth: number;
  activeDays: number;
  isPreJoinMonth: boolean;
  isJoinMonth: boolean;
  proRatedBase: number;
} {
  const daysInMonth = getDaysInMonthKey(monthKey);
  const joinDate = /^\d{4}-\d{2}-\d{2}$/.test(worker.join_date || "")
    ? worker.join_date
    : DEFAULT_NEW_WORKERS_JOIN_DATE;
  const joinMonth = joinDate.slice(0, 7);
  const joinDay = Number(joinDate.slice(8, 10)) || 1;

  if (monthKey < joinMonth) {
    return {
      daysInMonth,
      activeDays: 0,
      isPreJoinMonth: true,
      isJoinMonth: false,
      proRatedBase: 0,
    };
  }

  if (monthKey === joinMonth && joinDay > 1) {
    const activeDays = Math.max(0, daysInMonth - joinDay + 1);
    const proRatedBase = Math.round((worker.base_monthly_salary * activeDays) / daysInMonth);
    return {
      daysInMonth,
      activeDays,
      isPreJoinMonth: false,
      isJoinMonth: true,
      proRatedBase,
    };
  }

  return {
    daysInMonth,
    activeDays: daysInMonth,
    isPreJoinMonth: false,
    isJoinMonth: false,
    proRatedBase: worker.base_monthly_salary,
  };
}

export interface WorkerAttendanceDeductionLike {
  worker_id?: string | null;
  worker_name?: string | null;
  salary_month?: string | null;
  date?: string | null;
  days_count?: number | string | null;
  amount?: number | string | null;
  is_paid_off?: boolean;
  force_unpaid?: boolean;
}

export function doesRecordBelongToWorker(
  rec: { worker_id?: string | null; worker_name?: string | null; recipient_name?: string | null },
  workerId: AnyWorkerId,
  workerName?: string
): boolean {
  if (rec.worker_id) {
    return rec.worker_id === workerId;
  }
  const rawName = (rec.worker_name || rec.recipient_name || "").trim().toLowerCase();
  const isLegacyAminRecord =
    !rawName || rawName === "mohd amin" || rawName === "mohd. amin" || rawName === "amin";
  if (workerId === "mohd_amin") {
    return isLegacyAminRecord;
  }
  // Legacy records without worker_id for Mohd Amin belong strictly to the archived ledger, never Worker B ("Mohd. Amin")
  if (isLegacyAminRecord) {
    return false;
  }
  if (workerName && rawName === workerName.trim().toLowerCase()) {
    return true;
  }
  if (workerId === "worker_a") return rawName === "worker a" || rawName === "tariq";
  if (workerId === "worker_b") return rawName === "worker b";
  return false;
}

export interface WorkerMonthAttendanceSummary {
  workerId: ActiveWorkerId;
  workerName: string;
  monthKey: string;
  daysInMonth: number;
  activeDays: number;
  isJoinMonth: boolean;
  isPreJoinMonth: boolean;
  fullMonthlyBase: number;
  proRatedBase: number;
  freeOffDaysAllowed: number;
  totalOffDays: number;
  freeOffDaysUsed: number;
  freeOffDaysRemaining: number;
  excessOffDays: number;
  forcedUnpaidDays: number;
  dailyDeductionRate: number;
  deductionAmount: number;
  effectiveSalary: number;
}

export function computeWorkerMonthAttendance(
  worker: ActiveWorkerProfile,
  monthKey: string,
  allDeductions: WorkerAttendanceDeductionLike[]
): WorkerMonthAttendanceSummary {
  const proInfo = getProRatedMonthSalaryInfo(worker, monthKey);
  const dailyDeductionRate = getExactDailyDeductionRate(worker.base_monthly_salary, monthKey);
  const configuredFreeOffs = Number.isFinite(Number(worker.free_off_days_per_month))
    ? Number(worker.free_off_days_per_month)
    : DEFAULT_FREE_OFF_DAYS_PER_MONTH;
  // Joining partial month carries 0 free paid offs; full monthly leave allowance begins from the next month
  const freeOffDaysAllowed = proInfo.isJoinMonth ? 0 : configuredFreeOffs;

  const matchingRows = (allDeductions || []).filter((d) => {
    if (!doesRecordBelongToWorker(d, worker.id, worker.name)) return false;
    return normalizeWorkerMonthKey(d.salary_month, d.date) === monthKey;
  });

  let forcedUnpaidDays = 0;
  let normalOffDays = 0;
  for (const d of matchingRows) {
    const n = Number(d.days_count);
    const days = Number.isFinite(n) && n > 0 ? n : 1;
    if (d.force_unpaid && !proInfo.isJoinMonth) {
      forcedUnpaidDays += days;
    } else {
      normalOffDays += days;
    }
  }

  const totalOffDays = forcedUnpaidDays + normalOffDays;
  const freeOffDaysUsed = Math.min(freeOffDaysAllowed, normalOffDays);
  const freeOffDaysRemaining = Math.max(0, freeOffDaysAllowed - normalOffDays);
  const excessOffDays = Math.max(0, normalOffDays - freeOffDaysAllowed);
  const deductionAmount = Math.round((excessOffDays + forcedUnpaidDays) * dailyDeductionRate);
  const effectiveSalary = Math.max(0, proInfo.proRatedBase - deductionAmount);

  return {
    workerId: worker.id,
    workerName: worker.name,
    monthKey,
    daysInMonth: proInfo.daysInMonth,
    activeDays: proInfo.activeDays,
    isJoinMonth: proInfo.isJoinMonth,
    isPreJoinMonth: proInfo.isPreJoinMonth,
    fullMonthlyBase: worker.base_monthly_salary,
    proRatedBase: proInfo.proRatedBase,
    freeOffDaysAllowed,
    totalOffDays,
    freeOffDaysUsed,
    freeOffDaysRemaining,
    excessOffDays,
    forcedUnpaidDays,
    dailyDeductionRate,
    deductionAmount,
    effectiveSalary,
  };
}
