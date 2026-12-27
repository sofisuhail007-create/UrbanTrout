export type WeatherMode = "auto" | "clear" | "rain" | "snow" | "snow_halt" | "ops_halt";
export type WeatherCondition = "clear" | "rain" | "snow";
export type WeatherPolicySource = "agent" | "website_admin" | "website_radar";

export const DEFAULT_SNOW_HALT_REASON = "Heavy snowfall and slippery road conditions across Srinagar";
export const DEFAULT_OPS_HALT_REASON = "Temporary rider dispatch unavailability across Srinagar";

export interface WeatherDeliveryPolicy {
  mode: WeatherMode;
  condition: WeatherCondition;
  isBadWeather: boolean;
  deliveriesPaused: boolean;
  pauseReason: string | null;
  maxRadiusKm: number;
  label: string;
  tempC: number | null;
  metarSummary: string | null;
  updatedAt: string;
  updatedBy: string;
  source: WeatherPolicySource;
}

export const CLEAR_DELIVERY_RADIUS_KM = 16;
export const WEATHER_RESTRICT_RADIUS_KM = 7;
export const EVENING_CUTOFF_RADIUS_KM = 7;
export const EVENING_CUTOFF_HOUR_IST = 17;

export function isEvening7KmCutoffIst(now?: Date): boolean {
  const utcMs = (now ?? new Date()).getTime();
  const istDate = new Date(utcMs + (5 * 60 + 30) * 60 * 1000);
  const hour = istDate.getUTCHours();
  return hour >= EVENING_CUTOFF_HOUR_IST && hour < 20;
}

export function isAdvanceSchedulingBlocked(policy: WeatherDeliveryPolicy): boolean {
  return Boolean(policy.deliveriesPaused || policy.maxRadiusKm === 0 || policy.isBadWeather);
}

export function getEffectivePerimeterKm(
  policy: WeatherDeliveryPolicy,
  now?: Date,
  opts?: { isScheduledAdvance?: boolean; storeIsOpen?: boolean }
): {
  maxRadiusKm: number;
  reason: "clear" | "weather" | "evening_cutoff" | "snow_halt" | "ops_halt";
  eveningCutoffActive: boolean;
  deliveriesPaused: boolean;
} {
  if (policy.deliveriesPaused || policy.maxRadiusKm === 0 || policy.mode === "snow_halt" || policy.mode === "ops_halt") {
    const isSnowHalt = policy.mode === "snow_halt" || policy.condition === "snow" || policy.isBadWeather;
    return {
      maxRadiusKm: 0,
      reason: isSnowHalt ? "snow_halt" : "ops_halt",
      eveningCutoffActive: false,
      deliveriesPaused: true,
    };
  }
  if (policy.isBadWeather) {
    return {
      maxRadiusKm: policy.maxRadiusKm || WEATHER_RESTRICT_RADIUS_KM,
      reason: "weather",
      eveningCutoffActive: false,
      deliveriesPaused: false,
    };
  }
  const cutoffClock = isEvening7KmCutoffIst(now);
  const storeAllowsSameDay = opts?.storeIsOpen !== false;
  if (cutoffClock && storeAllowsSameDay && !opts?.isScheduledAdvance) {
    return {
      maxRadiusKm: EVENING_CUTOFF_RADIUS_KM,
      reason: "evening_cutoff",
      eveningCutoffActive: true,
      deliveriesPaused: false,
    };
  }
  return {
    maxRadiusKm: CLEAR_DELIVERY_RADIUS_KM,
    reason: "clear",
    eveningCutoffActive: false,
    deliveriesPaused: false,
  };
}

export const DEFAULT_WEATHER_POLICY: WeatherDeliveryPolicy = {
  mode: "auto",
  condition: "clear",
  isBadWeather: false,
  deliveriesPaused: false,
  pauseReason: null,
  maxRadiusKm: CLEAR_DELIVERY_RADIUS_KM,
  label: "Clear Weather",
  tempC: null,
  metarSummary: null,
  updatedAt: "",
  updatedBy: "system",
  source: "agent",
};

function normalizeMode(val: unknown): WeatherMode {
  const s = String(val ?? "").trim().toLowerCase();
  if (s === "clear" || s === "rain" || s === "snow" || s === "auto" || s === "snow_halt" || s === "ops_halt") return s;
  return "auto";
}

function normalizeCondition(val: unknown, mode: WeatherMode): WeatherCondition {
  if (mode === "clear" || mode === "ops_halt") return "clear";
  if (mode === "rain") return "rain";
  if (mode === "snow" || mode === "snow_halt") return "snow";
  const s = String(val ?? "").trim().toLowerCase();
  if (s === "rain" || s === "snow" || s === "clear") return s;
  return "clear";
}

function normalizeSource(val: unknown): WeatherPolicySource {
  const s = String(val ?? "").trim().toLowerCase();
  if (s === "website_admin" || s === "website_radar" || s === "agent") return s;
  return "agent";
}

export function parseWeatherPolicy(raw: unknown): WeatherDeliveryPolicy {
  if (!raw) return { ...DEFAULT_WEATHER_POLICY };

  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { ...DEFAULT_WEATHER_POLICY };
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      const lower = trimmed.toLowerCase();
      if (lower === "rain" || lower === "snow" || lower === "clear" || lower === "auto" || lower === "snow_halt" || lower === "ops_halt") {
        return buildWeatherPolicyFromMode(lower as WeatherMode);
      }
      return { ...DEFAULT_WEATHER_POLICY };
    }
  } else if (typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  if (!obj) return { ...DEFAULT_WEATHER_POLICY };

  const mode = normalizeMode(obj.mode);
  const condition = normalizeCondition(obj.condition, mode);
  const deliveriesPaused =
    mode === "snow_halt" || mode === "ops_halt"
      ? true
      : mode === "clear" || mode === "rain" || mode === "snow"
      ? false
      : Boolean(obj.deliveriesPaused || Number(obj.maxRadiusKm) === 0);

  const isBadWeather =
    mode === "snow_halt" || mode === "rain" || mode === "snow"
      ? true
      : mode === "clear" || mode === "ops_halt"
      ? false
      : typeof obj.isBadWeather === "boolean"
      ? obj.isBadWeather
      : condition === "rain" || condition === "snow";

  const parsedRadius = Number(obj.maxRadiusKm);
  const maxRadiusKm = deliveriesPaused
    ? 0
    : isBadWeather
    ? Number.isFinite(parsedRadius) && parsedRadius > 0 && parsedRadius <= CLEAR_DELIVERY_RADIUS_KM
      ? parsedRadius
      : WEATHER_RESTRICT_RADIUS_KM
    : CLEAR_DELIVERY_RADIUS_KM;

  const pauseReasonRaw = typeof obj.pauseReason === "string" && obj.pauseReason.trim() ? obj.pauseReason.trim() : null;
  const pauseReason = deliveriesPaused
    ? pauseReasonRaw || (mode === "snow_halt" || condition === "snow" ? DEFAULT_SNOW_HALT_REASON : DEFAULT_OPS_HALT_REASON)
    : null;

  const fallbackLabel = mode === "snow_halt"
    ? "Heavy Snowfall · All Deliveries Paused"
    : mode === "ops_halt"
    ? "Express Deliveries Paused"
    : isBadWeather
    ? condition === "snow"
      ? "Active Snowfall"
      : "Active Rain"
    : "Clear Weather";

  const tempNum = obj.tempC === null || obj.tempC === undefined || obj.tempC === ""
    ? null
    : Number(obj.tempC);

  return {
    mode,
    condition,
    isBadWeather,
    deliveriesPaused,
    pauseReason,
    maxRadiusKm,
    label: typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : fallbackLabel,
    tempC: tempNum !== null && Number.isFinite(tempNum) ? tempNum : null,
    metarSummary:
      typeof obj.metarSummary === "string" && obj.metarSummary.trim()
        ? obj.metarSummary.trim()
        : null,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
    updatedBy:
      typeof obj.updatedBy === "string" && obj.updatedBy.trim() ? obj.updatedBy.trim() : "system",
    source: normalizeSource(obj.source),
  };
}

export function buildWeatherPolicyFromMode(
  mode: WeatherMode,
  opts?: {
    condition?: WeatherCondition;
    isBadWeather?: boolean;
    deliveriesPaused?: boolean;
    pauseReason?: string | null;
    label?: string;
    tempC?: number | null;
    metarSummary?: string | null;
    updatedAt?: string;
    updatedBy?: string;
    source?: WeatherPolicySource;
  }
): WeatherDeliveryPolicy {
  const normalizedMode = normalizeMode(mode);
  const condition = normalizeCondition(opts?.condition, normalizedMode);
  const deliveriesPaused =
    normalizedMode === "snow_halt" || normalizedMode === "ops_halt"
      ? true
      : normalizedMode === "clear" || normalizedMode === "rain" || normalizedMode === "snow"
      ? false
      : Boolean(opts?.deliveriesPaused);
  const isBadWeather =
    normalizedMode === "snow_halt" || normalizedMode === "rain" || normalizedMode === "snow"
      ? true
      : normalizedMode === "clear" || normalizedMode === "ops_halt"
      ? false
      : typeof opts?.isBadWeather === "boolean"
      ? opts.isBadWeather
      : condition !== "clear";
  const maxRadiusKm = deliveriesPaused ? 0 : isBadWeather ? WEATHER_RESTRICT_RADIUS_KM : CLEAR_DELIVERY_RADIUS_KM;
  const pauseReason = deliveriesPaused
    ? (opts?.pauseReason && opts.pauseReason.trim()
        ? opts.pauseReason.trim()
        : normalizedMode === "snow_halt" || condition === "snow"
        ? DEFAULT_SNOW_HALT_REASON
        : DEFAULT_OPS_HALT_REASON)
    : null;

  let defaultLabel = "Clear Weather";
  if (normalizedMode === "clear") {
    defaultLabel = "Clear Weather (Manual Override)";
  } else if (normalizedMode === "rain") {
    defaultLabel = "Active Rain (Manual Override)";
  } else if (normalizedMode === "snow") {
    defaultLabel = "Active Snowfall (Manual Override)";
  } else if (normalizedMode === "snow_halt") {
    defaultLabel = "All Deliveries Paused — Heavy Snowfall";
  } else if (normalizedMode === "ops_halt") {
    defaultLabel = "All Deliveries Paused (Operational Hold)";
  } else {
    defaultLabel = isBadWeather
      ? condition === "snow"
        ? "Active Snowfall (Live Radar)"
        : "Active Rain (Live Radar)"
      : "Clear Weather (Live Radar)";
  }

  return {
    mode: normalizedMode,
    condition,
    isBadWeather,
    deliveriesPaused,
    pauseReason,
    maxRadiusKm,
    label: opts?.label?.trim() || defaultLabel,
    tempC: opts?.tempC ?? null,
    metarSummary: opts?.metarSummary ?? null,
    updatedAt: opts?.updatedAt ?? new Date().toISOString(),
    updatedBy: opts?.updatedBy?.trim() || "Admin",
    source: opts?.source ?? "website_admin",
  };
}

export function getWeatherBannerCopy(
  policy: WeatherDeliveryPolicy,
  distanceKm?: number | null
): {
  isHold: boolean;
  isDelayedWithinZone: boolean;
  badgeText: string;
  headline: string;
  detail: string;
} {
  if (policy.deliveriesPaused || policy.maxRadiusKm === 0) {
    const isSnow = policy.mode === "snow_halt" || policy.condition === "snow" || policy.isBadWeather;
    const reasonText = policy.pauseReason?.trim() || (isSnow ? DEFAULT_SNOW_HALT_REASON : DEFAULT_OPS_HALT_REASON);
    return {
      isHold: true,
      isDelayedWithinZone: false,
      badgeText: isSnow
        ? "❄️ Snowfall Hold · All Express Deliveries Paused"
        : "⏸️ Express Delivery Paused · Pickup Open",
      headline: isSnow
        ? "All Express Deliveries Paused — Heavy Snowfall Across Srinagar"
        : "Express Deliveries Temporarily Paused Today",
      detail: `${isSnow ? `Due to ${reasonText.toLowerCase()}, all express dispatches are temporarily paused for rider safety and freshness.` : `Weather is clear, but express dispatches are temporarily paused today due to ${reasonText.toLowerCase()}.`} Walk-in pickup at our Malabagh Live Vending Center remains open daily (9 AM – 8 PM).`,
    };
  }
  if (!policy.isBadWeather) {
    return {
      isHold: false,
      isDelayedWithinZone: false,
      badgeText: `Clear Weather · 0–${CLEAR_DELIVERY_RADIUS_KM} km Express Active`,
      headline: `Express Delivery Active (0–${CLEAR_DELIVERY_RADIUS_KM} km)`,
      detail: "Normal 2-hour live-harvest delivery across Srinagar.",
    };
  }

  const weatherWord = policy.condition === "snow" ? "snowfall" : "rain";
  const weatherTitle = policy.condition === "snow" ? "Active Snowfall" : "Active Rain";
  const radius = policy.maxRadiusKm || WEATHER_RESTRICT_RADIUS_KM;
  const hasDist = typeof distanceKm === "number" && Number.isFinite(distanceKm);

  if (hasDist && distanceKm > radius) {
    return {
      isHold: true,
      isDelayedWithinZone: false,
      badgeText: `${weatherTitle} · Express Restricted to ${radius} km`,
      headline: `Express Delivery Paused Beyond ${radius} km (${weatherTitle})`,
      detail: `Due to active ${weatherWord} in Srinagar, rider dispatch is temporarily limited to 0–${radius} km (${distanceKm.toFixed(
        1
      )} km is currently outside the weather perimeter). Please check back once weather clears, or select Live Vending Center Pickup in Malabagh.`,
    };
  }

  return {
    isHold: false,
    isDelayedWithinZone: true,
    badgeText: `${weatherTitle} · 0–${radius} km Active (+15–20 min)`,
    headline: `${weatherTitle} Advisory · Express Active Within ${radius} km`,
    detail: `Due to active ${weatherWord} in Srinagar, express delivery is currently operating within 0–${radius} km with an expected +15–20 min extra transit time. Live Vending Center Pickup in Malabagh is also open.`,
  };
}
