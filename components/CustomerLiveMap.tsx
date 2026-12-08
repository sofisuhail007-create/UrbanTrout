"use client";

import { useEffect, useRef, useState } from "react";
import type * as LType from "leaflet";
import "leaflet/dist/leaflet.css";

interface CustomerLiveMapProps {
  customerLat: number;
  customerLng: number;
  farmLat?: number;
  farmLng?: number;
  deliveryRadiusKm?: number;
  distanceKm?: number;
  isInZone: boolean;
  localityName?: string;
  interactivePin?: boolean;
  accuracyMeters?: number | null;
  pinSource?: "gps" | "manual_pin" | "landmark" | "geocode" | null;
  onPinChange?: (lat: number, lng: number) => void;
  onRecenter?: () => void;
}

export default function CustomerLiveMap({
  customerLat,
  customerLng,
  farmLat = 34.144709,
  farmLng = 74.824525,
  deliveryRadiusKm = 5.0,
  distanceKm,
  isInZone,
  localityName,
  interactivePin = true,
  accuracyMeters = null,
  pinSource = null,
  onPinChange,
}: CustomerLiveMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<LType.Map | null>(null);
  const tileLayerRef = useRef<LType.TileLayer | null>(null);
  const zoneCircleRef = useRef<LType.Circle | null>(null);
  const accuracyCircleRef = useRef<LType.Circle | null>(null);
  const customerMarkerRef = useRef<LType.Marker | null>(null);
  const routeLineRef = useRef<LType.Polyline | null>(null);
  const leafletRef = useRef<any>(null);
  const onPinChangeRef = useRef(onPinChange);
  onPinChangeRef.current = onPinChange;

  const isApproxPin =
    pinSource === "landmark" ||
    pinSource === "geocode" ||
    (pinSource === "gps" && accuracyMeters !== null && accuracyMeters > 150);

  const [mapReady, setMapReady] = useState(false);
  const [mapStyle, setMapStyle] = useState<"hybrid" | "roadmap">(
    isApproxPin ? "hybrid" : "roadmap"
  );

  // Switch automatically to satellite view whenever the user needs to pinpoint an approximate address
  useEffect(() => {
    if (isApproxPin) {
      setMapStyle("hybrid");
    }
  }, [isApproxPin]);

  const canMovePin = Boolean(interactivePin && onPinChange);

  const buildCustomerPopupHtml = (
    inZone: boolean,
    dist?: number,
    locName?: string,
    movable?: boolean
  ) => `
    <div style="font-family: sans-serif; font-size: 12px; color: #000; padding: 2px;">
      <strong>${movable ? "📍 Shared Delivery Pin (Drag to Adjust)" : "Shared Delivery Pin"}</strong><br/>
      ${locName || "Verified GPS Pin"}<br/>
      <span style="color: ${inZone ? "#16a34a" : "#dc2626"}; font-weight: bold;">
        ${dist ? `${dist.toFixed(1)} km from Urban Trout Aquaculture Farm` : ""}
      </span>
    </div>
  `;

  const buildCustomerIconHtml = (inZone: boolean) => `
    <div style="position: relative; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center;">
      <div style="
        position: absolute;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        background: ${inZone ? "rgba(34,197,94,0.3)" : "rgba(239,68,68,0.3)"};
        animation: ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;
      "></div>
      <div style="
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background: ${inZone ? "#22c55e" : "#ef4444"};
        border: 3px solid #ffffff;
        box-shadow: 0 0 16px ${inZone ? "rgba(34,197,94,0.85)" : "rgba(239,68,68,0.85)"};
        z-index: 10;
      "></div>
    </div>
  `;

  // Initialize Leaflet map once and keep user's current zoom when pin moves
  useEffect(() => {
    if (typeof window === "undefined" || !mapContainerRef.current) return;

    let isMounted = true;

    async function setupMap() {
      const L = (await import("leaflet")).default || (await import("leaflet"));
      if (!isMounted || !mapContainerRef.current) return;
      leafletRef.current = L;

      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }

      const initialZoom = pinSource === "landmark" || pinSource === "manual_pin" ? 17 : 15;
      const map = L.map(mapContainerRef.current, {
        center: [customerLat, customerLng],
        zoom: initialZoom,
        zoomControl: false,
        attributionControl: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
      });

      mapInstanceRef.current = map;
      L.control.zoom({ position: "bottomright" }).addTo(map);

      const tileUrl =
        mapStyle === "hybrid"
          ? "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
          : "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}";
      tileLayerRef.current = L.tileLayer(tileUrl, {
        maxZoom: 20,
        attribution: "Google Maps",
      }).addTo(map);

      // 1. Delivery Zone Circle around Farm
      zoneCircleRef.current = L.circle([farmLat, farmLng], {
        radius: deliveryRadiusKm * 1000,
        color: isInZone ? "#22c55e" : "#ef4444",
        fillColor: isInZone ? "#22c55e" : "#ef4444",
        fillOpacity: 0.08,
        weight: 2,
        dashArray: "6, 6",
      }).addTo(map);

      // 2. GPS Uncertainty Halo (when accuracy > 25m)
      if (accuracyMeters && accuracyMeters > 25) {
        accuracyCircleRef.current = L.circle([customerLat, customerLng], {
          radius: accuracyMeters,
          color: "#f59e0b",
          fillColor: "#f59e0b",
          fillOpacity: 0.14,
          weight: 1.5,
          dashArray: "4, 4",
        }).addTo(map);
      }

      // 3. Farm Marker (Naseem Bagh Farm)
      const farmIcon = L.divIcon({
        className: "custom-farm-icon",
        html: `
          <div style="
            display: flex;
            align-items: center;
            justify-content: center;
            width: 36px;
            height: 36px;
            background: linear-gradient(135deg, #031018 0%, #10212c 100%);
            border: 2px solid #72ddfd;
            border-radius: 50%;
            box-shadow: 0 0 15px rgba(114,221,253,0.6);
            font-size: 18px;
            cursor: pointer;
          ">
            🐟
          </div>
        `,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });

      L.marker([farmLat, farmLng], { icon: farmIcon })
        .addTo(map)
        .bindPopup(`
          <div style="font-family: sans-serif; font-size: 12px; color: #000; padding: 2px;">
            <strong>Urban Trout Aquaculture Farm</strong><br/>
            Malabagh, Srinagar<br/>
            <span style="color: #22c55e; font-size: 11px;">Live Cold-Water Tank Origin</span>
          </div>
        `);

      // 4. Customer Marker (Draggable when interactivePin + onPinChange)
      const customerIcon = L.divIcon({
        className: "custom-uber-user-icon",
        html: buildCustomerIconHtml(isInZone),
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });

      const customerMarker = L.marker([customerLat, customerLng], {
        icon: customerIcon,
        draggable: canMovePin,
      }).addTo(map);
      customerMarker.bindPopup(
        buildCustomerPopupHtml(isInZone, distanceKm, localityName, canMovePin)
      );
      customerMarkerRef.current = customerMarker;

      if (canMovePin) {
        customerMarker.on("dragend", () => {
          const pos = customerMarker.getLatLng();
          onPinChangeRef.current?.(pos.lat, pos.lng);
        });
        map.on("click", (e: LType.LeafletMouseEvent) => {
          customerMarker.setLatLng(e.latlng);
          onPinChangeRef.current?.(e.latlng.lat, e.latlng.lng);
        });
      }

      // 5. Trajectory Path connecting Farm to Customer
      routeLineRef.current = L.polyline([[farmLat, farmLng], [customerLat, customerLng]], {
        color: isInZone ? "#22c55e" : "#ef4444",
        weight: 3,
        dashArray: "6, 8",
        opacity: 0.85,
      }).addTo(map);

      // Focus closely on customer's house/lane when landmark estimate or interactive mode so rooftops are easy to tap
      if (canMovePin) {
        map.setView([customerLat, customerLng], 17);
      } else {
        const bounds = L.latLngBounds([
          [farmLat, farmLng],
          [customerLat, customerLng],
        ]);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
      }

      setMapReady(true);
    }

    setupMap();

    return () => {
      isMounted = false;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      customerMarkerRef.current = null;
      routeLineRef.current = null;
      zoneCircleRef.current = null;
      accuracyCircleRef.current = null;
      tileLayerRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmLat, farmLng, deliveryRadiusKm, canMovePin]);

  // Update tile layer in-place when user toggles Satellite / Street view
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const tileUrl =
      mapStyle === "hybrid"
        ? "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
        : "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}";
    tileLayerRef.current = L.tileLayer(tileUrl, {
      maxZoom: 20,
      attribution: "Google Maps",
    }).addTo(map);
  }, [mapStyle]);

  // Update pin, accuracy halo, and route line in-place without resetting map zoom
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;

    if (customerMarkerRef.current) {
      customerMarkerRef.current.setLatLng([customerLat, customerLng]);
      if (pinSource !== "manual_pin") {
        map.panTo([customerLat, customerLng], { animate: true });
      }
      customerMarkerRef.current.setIcon(
        L.divIcon({
          className: "custom-uber-user-icon",
          html: buildCustomerIconHtml(isInZone),
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        })
      );
      customerMarkerRef.current.setPopupContent(
        buildCustomerPopupHtml(isInZone, distanceKm, localityName, canMovePin)
      );
    }

    if (routeLineRef.current) {
      routeLineRef.current.setLatLngs([[farmLat, farmLng], [customerLat, customerLng]]);
      routeLineRef.current.setStyle({ color: isInZone ? "#22c55e" : "#ef4444" });
    }

    if (zoneCircleRef.current) {
      zoneCircleRef.current.setStyle({
        color: isInZone ? "#22c55e" : "#ef4444",
        fillColor: isInZone ? "#22c55e" : "#ef4444",
      });
    }

    if (accuracyCircleRef.current) {
      map.removeLayer(accuracyCircleRef.current);
      accuracyCircleRef.current = null;
    }
    if (accuracyMeters && accuracyMeters > 25 && pinSource !== "manual_pin") {
      accuracyCircleRef.current = L.circle([customerLat, customerLng], {
        radius: accuracyMeters,
        color: "#f59e0b",
        fillColor: "#f59e0b",
        fillOpacity: 0.14,
        weight: 1.5,
        dashArray: "4, 4",
      }).addTo(map);
    }
  }, [customerLat, customerLng, farmLat, farmLng, distanceKm, isInZone, localityName, accuracyMeters, pinSource, canMovePin]);

  const handleCenterCustomer = () => {
    if (mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([customerLat, customerLng], 18, { duration: 0.8 });
    }
  };

  const handleFitRoute = () => {
    if (mapInstanceRef.current) {
      const bounds = [
        [farmLat, farmLng],
        [customerLat, customerLng],
      ];
      mapInstanceRef.current.fitBounds(bounds as any, { padding: [50, 50] });
    }
  };

  return (
    <div className="relative w-full rounded-2xl overflow-hidden border border-slate-700/80 shadow-2xl bg-[#031018]">

      {/* Map Canvas */}
      <div ref={mapContainerRef} className="w-full h-[300px] sm:h-[340px] z-0 cursor-crosshair" />

      {/* Floating Uber-Style Top Status Pill */}
      <div className="absolute top-3 left-3 right-3 z-[400] pointer-events-none flex flex-wrap items-center justify-between gap-2">
        <div
          className="pointer-events-auto px-3 py-1.5 rounded-full backdrop-blur-md border shadow-lg flex items-center gap-2 text-xs font-bold"
          style={{
            background: !isInZone
              ? "rgba(40,10,10,0.88)"
              : isApproxPin
              ? "rgba(69,39,3,0.92)"
              : "rgba(6,35,20,0.88)",
            borderColor: !isInZone
              ? "rgba(239,68,68,0.5)"
              : isApproxPin
              ? "rgba(245,158,11,0.65)"
              : "rgba(34,197,94,0.5)",
            color: !isInZone ? "#fca5a5" : isApproxPin ? "#fde68a" : "#86efac",
          }}
        >
          <span
            className="w-2 h-2 rounded-full"
            style={{
              background: !isInZone ? "#ef4444" : isApproxPin ? "#f59e0b" : "#22c55e",
              boxShadow: `0 0 8px ${!isInZone ? "#ef4444" : isApproxPin ? "#f59e0b" : "#22c55e"}`,
            }}
          />
          <span>
            {!isInZone
              ? `Outside Zone • ${distanceKm?.toFixed(1) || "0"} km`
              : isApproxPin
              ? `Area Center Only (${distanceKm?.toFixed(1) || "0"} km) — Tap Your House`
              : `${pinSource === "manual_pin" ? "Exact Pin Locked" : "GPS Verified"} • ${distanceKm?.toFixed(1) || "0"} km`}
          </span>
        </div>

        {/* Quick Map Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMapStyle((s) => (s === "hybrid" ? "roadmap" : "hybrid"))}
            title="Switch between Street & Satellite view to spot your house"
            className="px-2.5 h-8 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-cyan-300 flex items-center justify-center text-[11px] font-mono shadow-md transition-all active:scale-95 cursor-pointer"
          >
            {mapStyle === "hybrid" ? "🗺️ Street" : "🛰️ Satellite"}
          </button>
          <button
            type="button"
            onClick={handleCenterCustomer}
            title="Zoom closely onto delivery pin"
            className="w-8 h-8 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-white flex items-center justify-center text-xs shadow-md transition-all active:scale-95 cursor-pointer"
          >
            🎯
          </button>
          <button
            type="button"
            onClick={handleFitRoute}
            title="View Full Delivery Route"
            className="px-2.5 h-8 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center text-[11px] font-mono shadow-md transition-all active:scale-95 cursor-pointer"
          >
            Route
          </button>
        </div>
      </div>

      {/* Floating Bottom Drag-Pin Helper */}
      {canMovePin && (
        <div
          className={`px-3 py-2 border-t flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1.5 text-[11px] ${
            isApproxPin ? "bg-amber-950/85 border-amber-500/40" : "bg-slate-950/95 border-slate-800"
          }`}
        >
          <span className={isApproxPin ? "text-amber-200 font-semibold" : "text-cyan-200 font-medium"}>
            {pinSource === "manual_pin"
              ? "✅ Exact gate/house pin locked! Drag or tap map anytime to adjust."
              : isApproxPin
              ? "📍 Tap directly on your house rooftop/lane above (or press Use My Live GPS) to lock exact delivery pin."
              : "👆 Drag the pin or tap directly on your exact house / lane above (use Satellite 🛰️ to see rooftops)."}
          </span>
          {accuracyMeters && accuracyMeters > 40 && pinSource !== "manual_pin" && (
            <span className="text-amber-300 font-mono text-[10px] flex-shrink-0">
              GPS radius ±{Math.round(accuracyMeters)}m
            </span>
          )}
        </div>
      )}
    </div>
  );
}
