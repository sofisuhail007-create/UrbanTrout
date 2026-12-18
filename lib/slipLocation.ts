/**
 * Shared customer GPS location, Maps QR normalization, and WhatsApp address cleanup helpers
 * for 2-Up A4 Invoice / Rider Dispatch Slips and Orders management.
 */

export interface ParsedOrderAddress {
  cleanAddress: string;
  slotText: string;
  notesText: string;
  emailText: string;
  rawRefBlock: string;
  gpsUrl: string;
  distanceText: string;
  paymentRefText: string;
}

const VALID_KASHMIR_LAT = (lat: number) => Number.isFinite(lat) && lat >= -90 && lat <= 90 && lat !== 0;
const VALID_KASHMIR_LNG = (lng: number) => Number.isFinite(lng) && lng >= -180 && lng <= 180 && lng !== 0;

function tryDecodeUrlText(raw: string): string {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw.replace(/%2C/gi, ",").replace(/%20/gi, " ");
  }
  return decoded.replace(/&amp;/gi, "&");
}

/** Extract numeric lat/lng pair from any Maps URL, query param, !3d!4d token, DMS string, or plain decimal coords. */
export function parseCoordsPairFromMapsInput(rawInput?: string | null): { lat: number; lng: number } | null {
  const s = String(rawInput || "").trim();
  if (!s) return null;

  const decoded = tryDecodeUrlText(s);
  const plusAsSpace = decoded.replace(/\+/g, " ");

  // 1. Exact Google Maps pin marker (!3dLAT!4dLNG) — MUST come before viewport @LAT,LNG
  const dataPinMatch = decoded.match(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/);
  if (dataPinMatch) {
    const lat = parseFloat(dataPinMatch[1]);
    const lng = parseFloat(dataPinMatch[2]);
    if (VALID_KASHMIR_LAT(lat) && VALID_KASHMIR_LNG(lng)) return { lat, lng };
  }

  // 2. Explicit query parameters: ?q=, destination=, query=, ll=, sll=, center=
  const paramMatch = plusAsSpace.match(/(?:[?&](?:q|destination|query|ll|sll|center)=|geo:)\s*(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/i);
  if (paramMatch) {
    const lat = parseFloat(paramMatch[1]);
    const lng = parseFloat(paramMatch[2]);
    if (VALID_KASHMIR_LAT(lat) && VALID_KASHMIR_LNG(lng)) return { lat, lng };
  }

  // 3. Google Maps path coordinates: /search/lat,lng or /place/lat,lng or /dir/.../lat,lng
  const pathMatch = plusAsSpace.match(/\/(?:search|place|dir)\/[^@]*?(-?\d{1,2}\.\d{4,})[,\s]+(-?\d{1,3}\.\d{4,})/i);
  if (pathMatch) {
    const lat = parseFloat(pathMatch[1]);
    const lng = parseFloat(pathMatch[2]);
    if (VALID_KASHMIR_LAT(lat) && VALID_KASHMIR_LNG(lng)) return { lat, lng };
  }

  // 4. Viewport @lat,lng fallback
  const atMatch = decoded.match(/@(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (VALID_KASHMIR_LAT(lat) && VALID_KASHMIR_LNG(lng)) return { lat, lng };
  }

  // 5. DMS format (34°08'40.4"N 74°49'28.3"E)
  const dmsRegex = /(\d+)[°\s]+(\d+)['′\s]+([\d.]+)[″"]?\s*([NSEW])/gi;
  const dmsMatches = [...s.matchAll(dmsRegex)];
  if (dmsMatches.length >= 2) {
    const toDec = (deg: string, min: string, sec: string, dir: string) => {
      let d = parseFloat(deg) + parseFloat(min) / 60 + parseFloat(sec) / 3600;
      if (dir.toUpperCase() === "S" || dir.toUpperCase() === "W") d = -d;
      return d;
    };
    const lat = toDec(dmsMatches[0][1], dmsMatches[0][2], dmsMatches[0][3], dmsMatches[0][4]);
    const lng = toDec(dmsMatches[1][1], dmsMatches[1][2], dmsMatches[1][3], dmsMatches[1][4]);
    if (VALID_KASHMIR_LAT(lat) && VALID_KASHMIR_LNG(lng)) return { lat, lng };
  }

  // 6. Plain raw coordinate pair anywhere in string ("34.1445, 74.8245")
  const rawCoordMatch = s.match(/(?:^|[\s(,])(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})(?:$|[\s),])/);
  if (rawCoordMatch) {
    const lat = parseFloat(rawCoordMatch[1]);
    const lng = parseFloat(rawCoordMatch[2]);
    if (VALID_KASHMIR_LAT(lat) && VALID_KASHMIR_LNG(lng)) return { lat, lng };
  }

  return null;
}

/** Extract any Maps URL token (with or without https://) from user input or mixed text. */
export function extractRawMapsUrlToken(rawInput?: string | null): string {
  const s = String(rawInput || "").trim();
  if (!s) return "";

  const fullUrlMatch = s.match(
    /https?:\/\/(?:(?:www\.|maps\.)?google\.[a-z.]+|maps\.app\.goo\.gl|app\.goo\.gl|goo\.gl\/maps|g\.co\/\S+)\S*/i
  );
  if (fullUrlMatch) {
    return fullUrlMatch[0].replace(/[),.;\]]+$/, "");
  }

  const bareHostMatch = s.match(
    /\b(?:maps\.app\.goo\.gl\/\S+|goo\.gl\/maps\/\S+|app\.goo\.gl\/\S+|maps\.google\.[a-z.]+\/\S+|(?:www\.)?google\.[a-z.]+\/maps\S*|g\.co\/kgs\/\S+)/i
  );
  if (bareHostMatch) {
    return `https://${bareHostMatch[0].replace(/[),.;\]]+$/, "")}`;
  }

  return "";
}

/** True if the link is a shortened/share URL without coordinates directly embedded yet. */
export function isShortOrResolvableMapsUrl(rawInput?: string | null): boolean {
  const token = extractRawMapsUrlToken(rawInput);
  if (!token) return false;
  if (/maps\.app\.goo\.gl|goo\.gl\/maps|app\.goo\.gl|g\.co/i.test(token)) return true;
  if (/google\.[a-z.]+\/maps/i.test(token) && !parseCoordsPairFromMapsInput(token)) return true;
  return false;
}

/** Convert raw coordinates ("34.1445, 74.8245") or Google Maps links into a clean navigation URL. */
export function normalizeMapsUrlForQr(rawInput?: string | null): string {
  const s = String(rawInput || "").trim();
  if (!s) return "";

  const parsedCoords = parseCoordsPairFromMapsInput(s);
  if (parsedCoords) {
    return `https://www.google.com/maps/dir/?api=1&destination=${parsedCoords.lat},${parsedCoords.lng}`;
  }

  return extractRawMapsUrlToken(s);
}

/** Extract compact human-readable coordinates ("34.1445, 74.8245") from a Maps URL or string. */
export function extractCoordsFromMapsUrl(rawUrl?: string | null): string | null {
  const parsed = parseCoordsPairFromMapsInput(rawUrl);
  if (!parsed) return null;
  return `${parsed.lat.toFixed(4)}, ${parsed.lng.toFixed(4)}`;
}

/** Split system metadata tokens out of customer_address so the printed slip stays clean and rider-friendly. */
export function parseOrderAddressMetadata(rawAddress?: string | null): ParsedOrderAddress {
  const text = String(rawAddress || "").trim();
  if (!text) {
    return {
      cleanAddress: "",
      slotText: "",
      notesText: "",
      emailText: "",
      rawRefBlock: "",
      gpsUrl: "",
      distanceText: "",
      paymentRefText: "",
    };
  }

  let gpsUrl = "";
  const exactGpsMatch = text.match(/Exact GPS:\s*(https?:\/\/\S+|maps\.app\.goo\.gl\/\S+|goo\.gl\/maps\/\S+)/i);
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

  let notesText = "";
  const notesMatch = text.match(/\|\s*Notes:\s*([^|\n]+)/i);
  if (notesMatch) {
    notesText = notesMatch[1].trim();
  }

  let emailText = "";
  const emailMatch = text.match(/\(Email:\s*([^)]+)\)/i);
  if (emailMatch) {
    emailText = emailMatch[1].trim();
  }

  let distanceText = "";
  const distMatch = text.match(/\(~?\s*(\d+(?:\.\d+)?\s*km)\)/i);
  if (distMatch) distanceText = distMatch[1].replace(/\s+/g, " ").trim();

  let paymentRefText = "";
  let rawRefBlock = "";
  const rawRefMatch = text.match(/\((?:Ref|Cashfree|Razorpay|HDFC|Manual)[^)]+\)/i);
  if (rawRefMatch) rawRefBlock = rawRefMatch[0].trim();
  const refMatch = text.match(/Ref:\s*#?([A-Za-z0-9_-]+)/i);
  if (refMatch) paymentRefText = `#${refMatch[1]}`;

  const cleaned = text
    .replace(/\|?\s*📍?\s*Exact GPS:\s*\S+/gi, "")
    .replace(/\|?\s*\[SCHEDULED DELIVERY:[^\]]*\]/gi, "")
    .replace(/\|?\s*\[SCHEDULED DELIVERY:[^|\n]*/gi, "")
    .replace(/\|?\s*\[CATCH-WEIGHT SLIP GENERATED[^\]]*\]/gi, "")
    .replace(/\|\s*Slot:\s*[^|\n]+/gi, "")
    .replace(/\|\s*Notes:\s*[^|\n]+/gi, "")
    .replace(/\(Email:\s*[^)]+\)/gi, "")
    .replace(/\(Cashfree:\s*[^)]+\)/gi, "")
    .replace(/\(Ref:\s*[^)]+\)/gi, "")
    .replace(/https?:\/\/(?:(?:www\.|maps\.)?google\.[a-z.]+|maps\.app\.goo\.gl|app\.goo\.gl|goo\.gl\/maps)\S*/gi, "")
    .replace(/\b(?:maps\.app\.goo\.gl|goo\.gl\/maps)\/\S+/gi, "")
    .replace(/\s*\|\s*$/g, "")
    .replace(/^\s*\|\s*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    cleanAddress: cleaned,
    slotText,
    notesText,
    emailText,
    rawRefBlock,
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
