"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DELIVERY_ZONES,
  SRINAGAR_LOCALITY_CATALOG,
  evaluateDeliveryZone,
  FARM_COORDS,
  DeliveryCheckResult,
  LocalityData,
} from "@/lib/deliveryZones";
import {
  DEFAULT_WEATHER_POLICY,
  getEffectivePerimeterKm,
  parseWeatherPolicy,
  WeatherDeliveryPolicy,
} from "@/lib/weatherPolicy";
import WeatherEffectOverlay from "@/components/WeatherEffectOverlay";

export default function DeliveryZoneChecker() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isNavigatingToShop, setIsNavigatingToShop] = useState(false);
  const [activeZoneTab, setActiveZoneTab] = useState<"all" | "zone1" | "zone2" | "zone3" | "zone4" | "zone4b" | "out_of_zone">("all");
  const [checkWeightKg, setCheckWeightKg] = useState<number>(2);
  const [gpsErrorMsg, setGpsErrorMsg] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<DeliveryCheckResult | null>(null);
  const [weatherPolicy, setWeatherPolicy] = useState<WeatherDeliveryPolicy>(DEFAULT_WEATHER_POLICY);
  const [storeIsOpen, setStoreIsOpen] = useState(true);
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const lastCheckInputRef = useRef<{ localityInput?: string; coords?: { lat: number; lng: number } } | null>(null);

  const perimeter = useMemo(
    () => getEffectivePerimeterKm(weatherPolicy, new Date(), { storeIsOpen }),
    [weatherPolicy, storeIsOpen]
  );

  useEffect(() => {
    fetch("/api/store-status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.weatherPolicy) {
          const parsed = parseWeatherPolicy(data.weatherPolicy);
          const nextOpen = typeof data.isOpen === "boolean" ? data.isOpen : true;
          setWeatherPolicy(parsed);
          setStoreIsOpen(nextOpen);
          const nextPerim = getEffectivePerimeterKm(parsed, new Date(), { storeIsOpen: nextOpen });
          if (lastCheckInputRef.current) {
            setCheckResult(
              evaluateDeliveryZone({
                ...lastCheckInputRef.current,
                weightKg: checkWeightKg,
                maxRadiusKm: nextPerim.maxRadiusKm,
                cutoffReason: nextPerim.reason,
              })
            );
          }
        }
      })
      .catch(() => {});
  }, []);

  // Prefetch /shop for instant navigation & reset loading state on browser back/forward
  useEffect(() => {
    try {
      router.prefetch("/shop");
    } catch {
      // ignore
    }
    const handlePopState = () => setIsNavigatingToShop(false);
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [router]);

  // Reset navigating state whenever query or checkResult changes
  useEffect(() => {
    setIsNavigatingToShop(false);
  }, [checkResult, query]);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Filtered localities for autocomplete dropdown
  const filteredSuggestions = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase().trim();
    return SRINAGAR_LOCALITY_CATALOG.filter(
      (loc) =>
        loc.name.toLowerCase().includes(q) ||
        loc.pincode.includes(q) ||
        loc.aliases.some((a) => a.includes(q))
    ).slice(0, 8);
  }, [query]);

  // Handle locality selection
  const handleSelectLocality = (loc: LocalityData) => {
    setQuery(loc.name);
    setShowDropdown(false);
    setGpsErrorMsg(null);
    lastCheckInputRef.current = { localityInput: loc.name };
    const res = evaluateDeliveryZone({
      localityInput: loc.name,
      weightKg: checkWeightKg,
      maxRadiusKm: perimeter.maxRadiusKm,
      cutoffReason: perimeter.reason,
    });
    setCheckResult(res);
  };

  // Handle manual input search
  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!query.trim()) return;
    setShowDropdown(false);
    setGpsErrorMsg(null);
    lastCheckInputRef.current = { localityInput: query };
    const res = evaluateDeliveryZone({
      localityInput: query,
      weightKg: checkWeightKg,
      maxRadiusKm: perimeter.maxRadiusKm,
      cutoffReason: perimeter.reason,
    });
    setCheckResult(res);
    setIsSearching(false);
  };

  const handleWeightChange = (w: number) => {
    setCheckWeightKg(w);
    if (lastCheckInputRef.current) {
      setCheckResult(
        evaluateDeliveryZone({
          ...lastCheckInputRef.current,
          weightKg: w,
          maxRadiusKm: perimeter.maxRadiusKm,
          cutoffReason: perimeter.reason,
        })
      );
    }
  };

  // Handle browser GPS detection
  const handleDetectGPS = () => {
    setGpsErrorMsg(null);
    if (!navigator.geolocation) {
      setGpsErrorMsg("GPS location is unavailable in this browser. Please type your Srinagar locality above.");
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        const { latitude, longitude } = pos.coords;
        lastCheckInputRef.current = { coords: { lat: latitude, lng: longitude } };
        const res = evaluateDeliveryZone({
          coords: { lat: latitude, lng: longitude },
          weightKg: checkWeightKg,
          maxRadiusKm: perimeter.maxRadiusKm,
          cutoffReason: perimeter.reason,
        });
        setQuery(res.localityDisplayName);
        setCheckResult(res);
      },
      () => {
        setIsLocating(false);
        setGpsErrorMsg("Location access denied or timed out. Please type your Srinagar locality instead.");
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

  return (
    <div className="max-w-4xl mx-auto mb-12">
      <WeatherEffectOverlay
        active={Boolean(
          weatherPolicy.isBadWeather &&
            ((perimeter.deliveriesPaused && perimeter.reason === "snow_halt") ||
              (checkResult && checkResult.distanceKm > weatherPolicy.maxRadiusKm))
        )}
        condition={weatherPolicy.condition}
      />
      {/* ── Outer Cyber-Aquatic Card ── */}
      <div className="p-5 sm:p-7 rounded-3xl bg-gradient-to-b from-[#061824] to-[#031018] border border-cyan-500/30 backdrop-blur-xl shadow-2xl shadow-cyan-950/40 relative overflow-hidden">
        {/* Glow corner accent */}
        <div className="absolute -top-24 -right-24 w-52 h-52 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-52 h-52 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        {/* ── Header Area ── */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-5 border-b border-cyan-500/15 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center shrink-0 shadow-inner shadow-cyan-500/30">
              <span className="text-2xl">🐟</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono uppercase tracking-widest font-bold text-cyan-400 bg-cyan-950/80 px-2 py-0.5 rounded-full border border-cyan-500/30">
                  Live Harvest Cold-Chain
                </span>
                {perimeter.deliveriesPaused ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping" />
                    {perimeter.reason === "snow_halt"
                      ? "❄️ Heavy Snowfall: All Express Deliveries Paused (Pickup Open)"
                      : `⏸️ Express Paused Today (${weatherPolicy.pauseReason || "Riders Unavailable"}) · Pickup Open`}
                  </span>
                ) : weatherPolicy.isBadWeather ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping" />
                    {weatherPolicy.condition === "snow" ? "Snowfall" : "Rain"} Mode: 0–{perimeter.maxRadiusKm} km Express (+15–20m)
                  </span>
                ) : perimeter.eveningCutoffActive ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping" />
                    5 PM Evening Cutoff: 0–7 km Same-Day Express
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                    Active Delivery Radius: Up to 16 km
                  </span>
                )}
              </div>
              <h3 className="text-base sm:text-lg font-extrabold text-white mt-1 tracking-tight" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                Check Express Cold-Chain Delivery for Your Srinagar Area
              </h3>
            </div>
          </div>

          <div className="shrink-0 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-full p-1">
              <span className="text-[10px] font-mono text-slate-400 px-2">Order Qty:</span>
              {[2, 3, 4, 5, 6].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => handleWeightChange(w)}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold transition-all cursor-pointer ${
                    checkWeightKg === w
                      ? "bg-cyan-400 text-slate-950 shadow-sm"
                      : "text-slate-300 hover:text-cyan-300"
                  }`}
                >
                  {w}kg
                </button>
              ))}
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              <span>🏪</span>
              <span>Counter Pickup: All Srinagar</span>
            </span>
          </div>
        </div>

        {gpsErrorMsg && (
          <div className="mb-3 px-3.5 py-2 rounded-xl bg-amber-950/50 border border-amber-500/40 text-xs text-amber-200 flex items-center justify-between gap-2">
            <span>⚠️ {gpsErrorMsg}</span>
            <button type="button" onClick={() => setGpsErrorMsg(null)} className="text-amber-400 hover:text-white text-xs cursor-pointer">✕</button>
          </div>
        )}

        {/* ── Interactive Search & GPS Bar ── */}
        <div className="relative mb-5" ref={dropdownRef}>
          <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row items-stretch gap-2">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                <svg className="w-4 h-4 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </div>

              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShowDropdown(true);
                }}
                onFocus={() => setShowDropdown(true)}
                placeholder="Type your locality (e.g. Lal Chowk, Khanyar, Hawal, Shalimar, Soura, Dalgate)..."
                className="w-full pl-10 pr-24 py-3 rounded-xl bg-slate-950/80 border border-cyan-500/40 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 transition-all font-sans"
              />

              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setCheckResult(null);
                  }}
                  className="absolute inset-y-0 right-2 px-2 flex items-center text-xs text-slate-400 hover:text-white"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleDetectGPS}
                disabled={isLocating}
                className="px-3.5 py-3 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-slate-200 hover:text-cyan-300 transition-all duration-150 flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer shadow-md active:scale-95 select-none"
                title="Detect delivery zone using device GPS"
              >
                {isLocating ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
                    <span>Detecting...</span>
                  </>
                ) : (
                  <>
                    <span>📍</span>
                    <span>Use GPS</span>
                  </>
                )}
              </button>

              <button
                type="submit"
                disabled={isSearching || !query.trim()}
                className="px-5 py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-cyan-400 hover:from-cyan-400 hover:to-cyan-300 text-slate-950 font-bold text-xs uppercase tracking-wider transition-all duration-150 flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 shadow-lg shadow-cyan-500/30 cursor-pointer active:scale-95 select-none"
              >
                <span>Check Zone</span>
                <span>→</span>
              </button>
            </div>
          </form>

          {/* Autocomplete Dropdown */}
          {showDropdown && filteredSuggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1.5 py-1.5 rounded-2xl bg-slate-950 border border-cyan-500/40 shadow-2xl z-30 max-h-60 overflow-y-auto backdrop-blur-xl">
              <div className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-400 border-b border-slate-800">
                Matching Srinagar Localities ({filteredSuggestions.length})
              </div>
              {filteredSuggestions.map((loc) => {
                const zone = DELIVERY_ZONES[loc.tier];
                return (
                  <button
                    key={loc.name}
                    type="button"
                    onClick={() => handleSelectLocality(loc)}
                    className="w-full px-3.5 py-2 text-left hover:bg-cyan-950/50 flex items-center justify-between text-xs transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-cyan-400">📍</span>
                      <span className="font-semibold text-white group-hover:text-cyan-300">
                        {loc.name}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">({loc.pincode})</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-slate-400 font-mono">~{loc.distKm} km</span>
                      <span
                        className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider"
                        style={{
                          backgroundColor: zone.badgeBg,
                          borderColor: zone.badgeBorder,
                          color: zone.badgeText,
                          borderWidth: "1px",
                        }}
                      >
                        {zone.shortLabel}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* ── Live Result Banner (When user checked a locality) ── */}
        {checkResult && (
          <div
            className="mb-5 p-4 rounded-2xl border transition-all animate-fadeIn"
            style={{
              backgroundColor: checkResult.isDeliverable ? "rgba(6, 32, 45, 0.9)" : "rgba(35, 20, 10, 0.9)",
              borderColor: checkResult.isDeliverable ? checkResult.zoneConfig.badgeBorder : "rgba(245, 158, 11, 0.4)",
            }}
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider"
                    style={{
                      backgroundColor: checkResult.zoneConfig.badgeBg,
                      color: checkResult.zoneConfig.badgeText,
                      border: `1px solid ${checkResult.zoneConfig.badgeBorder}`,
                    }}
                  >
                    {checkResult.zoneConfig.title}
                  </span>
                  <span className="text-xs font-mono text-cyan-300 font-bold">
                    📍 {checkResult.localityDisplayName} (~{checkResult.distanceKm.toFixed(1)} km from Malabagh Farm)
                  </span>
                </div>

                <h4 className="text-sm sm:text-base font-bold text-white mt-1.5" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                  {checkResult.statusHeadline}
                </h4>

                <p className="text-xs text-slate-300 mt-1 leading-relaxed max-w-2xl">
                  {checkResult.deliveryMessage}
                </p>

                {weatherPolicy.isBadWeather && checkResult.isDeliverable && (
                  <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200 font-semibold">
                    <span>{weatherPolicy.condition === "snow" ? "❄️" : "🌧️"}</span>
                    <span>
                      Active {weatherPolicy.condition === "snow" ? "snowfall" : "rain"} in Srinagar — expect +15–20 min extra transit delay within 0–{weatherPolicy.maxRadiusKm} km.
                    </span>
                  </div>
                )}

                {checkResult.upgradeAdvice && (
                  <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 font-semibold">
                    <span>💡</span>
                    <span>{checkResult.upgradeAdvice}</span>
                  </div>
                )}
              </div>

              <div className="shrink-0 flex items-center gap-2 w-full sm:w-auto">
                {checkResult.isDeliverable ? (
                  <Link
                    href="/shop"
                    onClick={() => setIsNavigatingToShop(true)}
                    className={`group relative overflow-hidden w-full sm:w-auto px-5 py-2.5 rounded-xl font-extrabold text-xs uppercase tracking-wider text-center shadow-lg transition-all duration-200 flex items-center justify-center gap-2 select-none active:scale-95 cursor-pointer ${
                      isNavigatingToShop
                        ? "bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-300 text-slate-950 shadow-[0_0_25px_rgba(52,211,153,0.7)] ring-2 ring-emerald-300 animate-pulse pointer-events-none"
                        : "bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 hover:from-emerald-400 hover:via-teal-300 hover:to-cyan-300 text-slate-950 hover:scale-[1.03] hover:shadow-[0_0_22px_rgba(56,189,248,0.5)] shadow-emerald-500/20 active:brightness-90"
                    }`}
                  >
                    {/* Shimmer sweep effect */}
                    <span className="absolute inset-0 -translate-x-full group-hover:translate-x-full bg-gradient-to-r from-transparent via-white/30 to-transparent transition-transform duration-700 ease-out pointer-events-none" />

                    {isNavigatingToShop ? (
                      <>
                        <svg
                          className="animate-spin h-3.5 w-3.5 text-slate-950 shrink-0"
                          xmlns="http://www.w3.org/2000/svg"
                          fill="none"
                          viewBox="0 0 24 24"
                        >
                          <circle
                            className="opacity-25"
                            cx="12"
                            cy="12"
                            r="10"
                            stroke="currentColor"
                            strokeWidth="4"
                          />
                          <path
                            className="opacity-75"
                            fill="currentColor"
                            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                          />
                        </svg>
                        <span className="font-black tracking-wider">Opening Shop...</span>
                      </>
                    ) : (
                      <>
                        <span>Order Fresh Trout</span>
                        <span className="transition-transform duration-200 group-hover:translate-x-1 font-black text-sm">
                          →
                        </span>
                      </>
                    )}
                  </Link>
                ) : (
                  <a
                    href={FARM_COORDS.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-bold text-xs uppercase tracking-wider text-center transition-all flex items-center justify-center gap-1.5"
                  >
                    <span>Maps & Vending Center</span>
                    <span>↗</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── 4-Zone Interactive Overview Pills ── */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-bold uppercase tracking-wider text-[10px] text-slate-300">
              Delivery Coverage Tiers & Minimum Orders
            </span>
            <span className="text-[11px] text-cyan-400">Click a tier to see sample localities</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {/* Zone 1 Pill */}
            <button
              type="button"
              onClick={() => setActiveZoneTab(activeZoneTab === "zone1" ? "all" : "zone1")}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeZoneTab === "zone1"
                  ? "bg-emerald-950/80 border-emerald-400 ring-2 ring-emerald-500/30"
                  : "bg-slate-950/60 border-slate-800 hover:border-emerald-500/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">Zone 1 (0–4 km)</span>
                <span className="text-xs">🟢</span>
              </div>
              <div className="font-extrabold text-white text-xs mt-1">FREE from 2 kg</div>
              <div className="text-[10px] text-slate-400 mt-0.5">2 kg min express</div>
            </button>

            {/* Zone 2 Pill */}
            <button
              type="button"
              onClick={() => setActiveZoneTab(activeZoneTab === "zone2" ? "all" : "zone2")}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeZoneTab === "zone2"
                  ? "bg-sky-950/80 border-sky-400 ring-2 ring-sky-500/30"
                  : "bg-slate-950/60 border-slate-800 hover:border-sky-500/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-sky-400 uppercase">Zone 2 (4–6 km)</span>
                <span className="text-xs">🔵</span>
              </div>
              <div className="font-extrabold text-white text-xs mt-1">FREE from 3 kg</div>
              <div className="text-[10px] text-slate-400 mt-0.5">₹79 fee on 2 kg</div>
            </button>

            {/* Zone 3 Pill */}
            <button
              type="button"
              onClick={() => setActiveZoneTab(activeZoneTab === "zone3" ? "all" : "zone3")}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeZoneTab === "zone3"
                  ? "bg-indigo-950/80 border-indigo-400 ring-2 ring-indigo-500/30"
                  : "bg-slate-950/60 border-slate-800 hover:border-indigo-500/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-indigo-400 uppercase">Zone 3 (6–11.5)</span>
                <span className="text-xs">🟣</span>
              </div>
              <div className="font-extrabold text-white text-xs mt-1">FREE from 4 kg</div>
              <div className="text-[10px] text-slate-400 mt-0.5">₹89 (3kg) · ₹119 (2kg)</div>
            </button>

            {/* Zone 4A Pill */}
            <button
              type="button"
              onClick={() => setActiveZoneTab(activeZoneTab === "zone4" ? "all" : "zone4")}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeZoneTab === "zone4"
                  ? "bg-amber-950/80 border-amber-400 ring-2 ring-amber-500/30"
                  : "bg-slate-950/60 border-slate-800 hover:border-amber-500/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-amber-400 uppercase">Zone 4A (11.5–13.5)</span>
                <span className="text-xs">🟡</span>
              </div>
              <div className="font-extrabold text-white text-xs mt-1">FREE from 5 kg</div>
              <div className="text-[10px] text-slate-400 mt-0.5">₹119–₹159 (2–4 kg)</div>
            </button>

            {/* Zone 4B Pill */}
            <button
              type="button"
              onClick={() => setActiveZoneTab(activeZoneTab === "zone4b" ? "all" : "zone4b")}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeZoneTab === "zone4b"
                  ? "bg-orange-950/80 border-orange-400 ring-2 ring-orange-500/30"
                  : "bg-slate-950/60 border-slate-800 hover:border-orange-500/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-orange-400 uppercase">Zone 4B (13.5–16)</span>
                <span className="text-xs">🟠</span>
              </div>
              <div className="font-extrabold text-white text-xs mt-1">FREE 6kg · ₹69 5kg</div>
              <div className="text-[10px] text-slate-400 mt-0.5">₹139–₹189 (2–4 kg)</div>
            </button>

            {/* Counter Pickup Pill */}
            <button
              type="button"
              onClick={() => setActiveZoneTab(activeZoneTab === "out_of_zone" ? "all" : "out_of_zone")}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                activeZoneTab === "out_of_zone"
                  ? "bg-rose-950/80 border-rose-400 ring-2 ring-rose-500/30"
                  : "bg-slate-950/60 border-slate-800 hover:border-rose-500/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-rose-400 uppercase">Beyond 16 km</span>
                <span className="text-xs">🏪</span>
              </div>
              <div className="font-extrabold text-white text-xs mt-1">Counter Pickup</div>
              <div className="text-[10px] text-slate-400 mt-0.5">Malabagh Live Tank (₹0)</div>
            </button>
          </div>

          {/* Locality list for active tier */}
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {activeZoneTab === "all"
                  ? "Key Localities Across All Srinagar Zones (Click any to test)"
                  : activeZoneTab === "zone1"
                  ? "Zone 1 Localities (0–4 km — Express Delivery FREE from 2 kg+)"
                  : activeZoneTab === "zone2"
                  ? "Zone 2 Localities (4–6 km — Express Delivery FREE from 3 kg+)"
                  : activeZoneTab === "zone3"
                  ? "Zone 3 Localities (6–11.5 km — Express Delivery FREE from 4 kg+)"
                  : activeZoneTab === "zone4"
                  ? "Zone 4A City Core (11.5–13.5 km — Express Delivery FREE on 5 kg+)"
                  : activeZoneTab === "zone4b"
                  ? "Zone 4B Outer Corridor (13.5–16 km — Flat ₹69 on 5 kg, FREE 6 kg+)"
                  : "Beyond 16 km Localities (Counter Pickup at Malabagh Farm Hub)"}
              </span>
              {activeZoneTab !== "all" && (
                <button
                  type="button"
                  onClick={() => setActiveZoneTab("all")}
                  className="text-[10px] text-cyan-400 hover:underline"
                >
                  Show All Tiers
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
              {SRINAGAR_LOCALITY_CATALOG.filter((loc) =>
                activeZoneTab === "all" ? true : loc.tier === activeZoneTab
              ).map((loc) => (
                <button
                  key={loc.name}
                  type="button"
                  onClick={() => handleSelectLocality(loc)}
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-all cursor-pointer ${
                    loc.tier === "zone1"
                      ? "bg-emerald-950/40 border-emerald-500/30 text-emerald-300 hover:bg-emerald-900/50"
                      : loc.tier === "zone2"
                      ? "bg-sky-950/40 border-sky-500/30 text-sky-300 hover:bg-sky-900/50"
                      : loc.tier === "zone3"
                      ? "bg-purple-950/40 border-purple-500/30 text-purple-300 hover:bg-purple-900/50"
                      : loc.tier === "zone4"
                      ? "bg-amber-950/40 border-amber-500/30 text-amber-300 hover:bg-amber-900/50"
                      : loc.tier === "zone4b"
                      ? "bg-orange-950/40 border-orange-500/30 text-orange-300 hover:bg-orange-900/50"
                      : "bg-rose-950/35 border-rose-500/25 text-rose-300/80 hover:bg-rose-900/40"
                  }`}
                >
                  <span>{loc.name}</span>
                  <span className="text-[9px] opacity-75 font-mono ml-1">({loc.distKm}km)</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Footer Vending Center & Hours Callout ── */}
        <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400 text-center sm:text-left">
          <div className="flex items-center gap-1.5">
            <span className="text-cyan-400">📍</span>
            <span>
              <strong>Live Vending Center:</strong> Malabagh (Near R.P. School Girls Wing) • Open Daily <strong>9:00 AM – 8:00 PM</strong> (All 7 Days incl. Fridays).
            </span>
          </div>
          <a
            href={FARM_COORDS.mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-400 hover:underline font-semibold shrink-0"
          >
            Open in Google Maps ↗
          </a>
        </div>
      </div>
    </div>
  );
}
