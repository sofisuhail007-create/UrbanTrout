import { getAquariumDbClient } from "@/lib/aquariumStock";
import {
  buildWeatherPolicyFromMode,
  CLEAR_DELIVERY_RADIUS_KM,
  parseWeatherPolicy,
  WEATHER_RESTRICT_RADIUS_KM,
  WeatherCondition,
  WeatherDeliveryPolicy,
} from "@/lib/weatherPolicy";

const FARM_LAT = 34.144709;
const FARM_LNG = 74.824525;
const POLICY_CACHE_TTL_MS = 10 * 1000;
const AUTO_STALE_THRESHOLD_MS = 30 * 60 * 1000;
const RADAR_FALLBACK_CACHE_TTL_MS = 3 * 60 * 1000;

let cachedServerPolicy: WeatherDeliveryPolicy | null = null;
let cachedServerPolicyAt = 0;

let cachedRadarFallback: { condition: WeatherCondition; tempC: number | null; summary: string } | null = null;
let cachedRadarFallbackAt = 0;

export function invalidateWeatherPolicyCache(): void {
  cachedServerPolicy = null;
  cachedServerPolicyAt = 0;
}

function classifyOpenMeteoWeather(current: {
  weather_code?: number;
  rain?: number;
  showers?: number;
  snowfall?: number;
  precipitation?: number;
}): WeatherCondition {
  const code = Number(current.weather_code ?? 0);
  const rain = Number(current.rain ?? 0);
  const showers = Number(current.showers ?? 0);
  const snowfall = Number(current.snowfall ?? 0);
  const precipitation = Number(current.precipitation ?? 0);

  const snowCodes = new Set([71, 73, 75, 77, 85, 86]);
  const rainCodes = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);

  if (snowCodes.has(code) || snowfall > 0.1) {
    return "snow";
  }
  if (rainCodes.has(code) || rain > 0.2 || showers > 0.2 || (precipitation > 0.3 && snowfall <= 0)) {
    return "rain";
  }
  return "clear";
}

async function fetchOpenMeteoFallback(): Promise<{
  condition: WeatherCondition;
  tempC: number | null;
  summary: string;
} | null> {
  const now = Date.now();
  if (cachedRadarFallback && now - cachedRadarFallbackAt < RADAR_FALLBACK_CACHE_TTL_MS) {
    return cachedRadarFallback;
  }

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${FARM_LAT}&longitude=${FARM_LNG}` +
      `&current=temperature_2m,precipitation,rain,showers,snowfall,weather_code&timezone=Asia%2FKolkata`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, { cache: "no-store", signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) return cachedRadarFallback;
    const data = await res.json();
    const current = data?.current;
    if (!current || typeof current !== "object") return cachedRadarFallback;

    const condition = classifyOpenMeteoWeather(current);
    const tempRaw = Number(current.temperature_2m);
    const tempC = Number.isFinite(tempRaw) ? Math.round(tempRaw * 10) / 10 : null;
    const summary = `Open-Meteo WMO ${current.weather_code ?? 0} (${tempC ?? "--"}°C)`;

    cachedRadarFallback = { condition, tempC, summary };
    cachedRadarFallbackAt = now;
    return cachedRadarFallback;
  } catch {
    return cachedRadarFallback;
  }
}

export async function getEffectiveServerWeatherPolicy(options?: {
  rawPolicyValue?: unknown;
  forceRefresh?: boolean;
}): Promise<WeatherDeliveryPolicy> {
  const now = Date.now();
  if (
    !options?.forceRefresh &&
    options?.rawPolicyValue === undefined &&
    cachedServerPolicy &&
    now - cachedServerPolicyAt < POLICY_CACHE_TTL_MS
  ) {
    return cachedServerPolicy;
  }

  let rawValue = options?.rawPolicyValue;
  if (rawValue === undefined) {
    try {
      const db = getAquariumDbClient();
      const { data } = await db
        .from("app_settings")
        .select("value")
        .eq("key", "weather_delivery_policy")
        .maybeSingle();
      rawValue = data?.value;
    } catch {
      if (cachedServerPolicy) return cachedServerPolicy;
    }
  }

  let policy = parseWeatherPolicy(rawValue);

  const updatedMs = policy.updatedAt ? Date.parse(policy.updatedAt) : NaN;
  const isStaleOrMissing = !Number.isFinite(updatedMs) || now - updatedMs > AUTO_STALE_THRESHOLD_MS;

  if (policy.mode === "auto" && isStaleOrMissing) {
    const radar = await fetchOpenMeteoFallback();
    if (radar) {
      policy = buildWeatherPolicyFromMode("auto", {
        condition: radar.condition,
        isBadWeather: radar.condition !== "clear",
        tempC: radar.tempC,
        metarSummary: radar.summary,
        updatedAt: new Date(now).toISOString(),
        updatedBy: "website_radar",
        source: "website_radar",
      });
    }
  }

  // Ensure maxRadiusKm invariant matches weather / delivery pause state
  policy = {
    ...policy,
    maxRadiusKm: policy.deliveriesPaused
      ? 0
      : policy.isBadWeather
      ? WEATHER_RESTRICT_RADIUS_KM
      : CLEAR_DELIVERY_RADIUS_KM,
  };

  cachedServerPolicy = policy;
  cachedServerPolicyAt = now;
  return policy;
}
