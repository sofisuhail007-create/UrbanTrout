/**
 * Shared customer GPS location, Maps QR normalization, and WhatsApp address cleanup helpers
 * for 2-Up A4 Invoice / Rider Dispatch Slips and Orders management.
 */

export interface ParsedOrderAddress {
  cleanAddress: string;
  slotText: string;
  gpsUrl: string;
  distanceText: string;
  paymentRefText: string;
}

/** Convert raw coordinates ("34.1445, 74.8245") or Google Maps links into a clean navigation URL. */
export function normalizeMapsUrlForQr(rawInput?: string | null): string {
  const s = String(rawInput || "").trim();
  if (!s) return "";

  const rawCoordMatch = s.match(/^\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})\s*$/);
  if (rawCoordMatch) {
    return `https://www.google.com/maps/dir/?api=1&destination=${rawCoordMatch[1]},${rawCoordMatch[2]}`;
  }

  const embeddedCoordMatch = s.match(/(?:\?q=|destination=|@|query=)(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/i);
  if (embeddedCoordMatch) {
    return `https://www.google.com/maps/dir/?api=1&destination=${embeddedCoordMatch[1]},${embeddedCoordMatch[2]}`;
  }

  const urlMatch = s.match(/https?:\/\/(?:www\.|maps\.)?(?:google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)\S*/i);
  if (urlMatch) {
    return urlMatch[0].replace(/[),.;]+$/, "");
  }

  return "";
}

/** Extract compact human-readable coordinates ("34.1445, 74.8245") from a Maps URL or string. */
export function extractCoordsFromMapsUrl(rawUrl?: string | null): string | null {
  const s = String(rawUrl || "").trim();
  if (!s) return null;
  const m = s.match(/(?:destination=|q=|query=|@|^\s*)(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})/i);
  if (!m) return null;
  return `${Number(m[1]).toFixed(4)}, ${Number(m[2]).toFixed(4)}`;
}

/** Split system metadata tokens out of customer_address so the printed slip stays clean and rider-friendly. */
export function parseOrderAddressMetadata(rawAddress?: string | null): ParsedOrderAddress {
  const text = String(rawAddress || "").trim();
  if (!text) {
    return { cleanAddress: "", slotText: "", gpsUrl: "", distanceText: "", paymentRefText: "" };
  }

  let gpsUrl = "";
  const exactGpsMatch = text.match(/Exact GPS:\s*(https?:\/\/\S+)/i);
  if (exactGpsMatch?.[1]) {
    gpsUrl = normalizeMapsUrlForQr(exactGpsMatch[1]);
  } else {
    gpsUrl = normalizeMapsUrlForQr(text);
  }

  let slotText = "";
  const slotPipeMatch = text.match(/\|\s*Slot:\s*([^|\n]+)/i);
  const schedMatch = text.match(/\[SCHEDULED DELIVERY:\s*([^|\]]+)\s*\|\s*Slot:\s*([^\]]+)\]/i);
  if (schedMatch) {
    slotText = `${schedMatch[1].trim()} (${schedMatch[2].trim()})`;
  } else if (slotPipeMatch) {
    slotText = slotPipeMatch[1].trim();
  }

  let distanceText = "";
  const distMatch = text.match(/\(~?\s*(\d+(?:\.\d+)?\s*km)\)/i);
  if (distMatch) distanceText = distMatch[1].replace(/\s+/g, " ").trim();

  let paymentRefText = "";
  const refMatch = text.match(/Ref:\s*#?([A-Za-z0-9_-]+)/i);
  if (refMatch) paymentRefText = `#${refMatch[1]}`;

  let cleaned = text
    .replace(/\|?\s*📍?\s*Exact GPS:\s*https?:\/\/\S+/gi, "")
    .replace(/\|\s*Slot:\s*[^|\n]+/gi, "")
    .replace(/\[SCHEDULED DELIVERY:[^\]]+\]/gi, "")
    .replace(/\[CATCH-WEIGHT SLIP GENERATED[^\]]*\]/gi, "")
    .replace(/\(Ref:\s*[^)]+\)/gi, "")
    .replace(/https?:\/\/(?:www\.|maps\.)?(?:google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)\S*/gi, "")
    .replace(/\s*\|\s*$/, "")
    .replace(/^\s*\|\s*/, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    cleanAddress: cleaned,
    slotText,
    gpsUrl,
    distanceText,
    paymentRefText,
  };
}

/** Extract GPS Maps URL from a single Supabase Order object. */
export function getDirectOrderMapsUrl(order: any): string {
  if (!order) return "";
  if (order.google_maps_url) {
    const n = normalizeMapsUrlForQr(order.google_maps_url);
    if (n) return n;
  }
  if (order.latitude != null && order.longitude != null && !Number.isNaN(Number(order.latitude)) && !Number.isNaN(Number(order.longitude))) {
    return `https://www.google.com/maps/dir/?api=1&destination=${order.latitude},${order.longitude}`;
  }
  return parseOrderAddressMetadata(order.customer_address).gpsUrl;
}

/**
 * Find the latest GPS location shared by this customer:
 * checks all orders matching the same 10-digit phone (newest first), then falls back to the current order.
 */
export function resolveLatestCustomerMapsUrl(
  order: any,
  allOrders: any[] = []
): { url: string; label: string; isFromAnotherOrder: boolean } {
  const direct = getDirectOrderMapsUrl(order);
  const cleanPhone = String(order?.customer_phone || "").replace(/\D/g, "").slice(-10);

  if (cleanPhone && Array.isArray(allOrders) && allOrders.length > 0) {
    const matchingWithGps = allOrders
      .filter((o) => o && String(o.customer_phone || "").replace(/\D/g, "").slice(-10) === cleanPhone)
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

    for (const candidate of matchingWithGps) {
      const candidateUrl = getDirectOrderMapsUrl(candidate);
      if (candidateUrl) {
        const coords = extractCoordsFromMapsUrl(candidateUrl);
        const isCurrent = candidate.id === order?.id;
        return {
          url: candidateUrl,
          label: coords || (isCurrent ? "Order GPS Pin" : "Latest Customer Pin"),
          isFromAnotherOrder: !isCurrent,
        };
      }
    }
  }

  if (direct) {
    const coords = extractCoordsFromMapsUrl(direct);
    return { url: direct, label: coords || "Customer GPS Pin", isFromAnotherOrder: false };
  }

  return { url: "", label: "", isFromAnotherOrder: false };
}
