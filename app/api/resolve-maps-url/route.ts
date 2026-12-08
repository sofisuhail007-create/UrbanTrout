import { NextRequest, NextResponse } from "next/server";
import dns from "node:dns/promises";
import net from "node:net";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const ALLOWED_GOOGLE_HOSTS = new Set([
  "maps.app.goo.gl",
  "app.goo.gl",
  "goo.gl",
  "g.co",
  "maps.google.com",
  "www.google.com",
  "google.com",
  "consent.google.com",
  "maps.google.co.in",
  "www.google.co.in",
  "google.co.in",
  "maps.google.co.uk",
  "www.google.co.uk",
  "maps.google.ca",
  "maps.google.com.au",
  "maps.google.ae",
]);

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80")) {
      return true;
    }
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

function isInKashmirBounds(lat: number, lng: number): boolean {
  return lat >= 32 && lat <= 36 && lng >= 73 && lng <= 77;
}

function isAllowedGoogleMapsHost(rawUrl: string): URL | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return null;
    if (u.port && u.port !== "443") return null;
    if (u.username || u.password) return null;
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_GOOGLE_HOSTS.has(host)) return null;
    if (host === "goo.gl" && !u.pathname.startsWith("/maps")) return null;
    return u;
  } catch {
    return null;
  }
}

function extractMapsUrlToken(rawInput: string): string {
  const s = String(rawInput || "").trim();
  if (!s) return "";
  const full = s.match(/https?:\/\/\S+/i);
  if (full) return full[0].replace(/[),.;\]]+$/, "");
  const bare = s.match(/\b(?:maps\.app\.goo\.gl|goo\.gl\/maps|app\.goo\.gl|maps\.google\.[a-z.]+|(?:www\.)?google\.[a-z.]+\/maps|g\.co)\S*/i);
  if (bare) return `https://${bare[0].replace(/[),.;\]]+$/, "")}`;
  return s;
}

function decodeHtmlAndUri(text: string): string {
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text.replace(/%2C/gi, ",").replace(/%20/gi, " ");
  }
  return decoded.replace(/&amp;/gi, "&").replace(/\+/g, " ");
}

function extractCoordsFromText(text: string, { allowLoosePair = true }: { allowLoosePair?: boolean } = {}): { lat: number; lng: number } | null {
  if (!text) return null;

  const decoded = decodeHtmlAndUri(text);

  // 1. Exact Google Maps pin (!3dLAT!4dLNG) — prioritized above @LAT,LNG viewport center
  for (const m of decoded.matchAll(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/g)) {
    const lat = parseFloat(m[1]);
    const lng = parseFloat(m[2]);
    if (isInKashmirBounds(lat, lng)) return { lat, lng };
  }

  // 2. Query params: ?q=, destination=, query=, ll=, sll=, center= (handles URL-encoded %2C / staticmap)
  for (const m of decoded.matchAll(/[?&](?:q|ll|sll|center|query|destination)=(-?\d{1,2}\.\d+)[,\s]+(-?\d{1,3}\.\d+)/gi)) {
    const lat = parseFloat(m[1]);
    const lng = parseFloat(m[2]);
    if (isInKashmirBounds(lat, lng)) return { lat, lng };
  }

  // 3. Google Maps search/lat,lng or place/lat,lng or dir/.../lat,lng
  for (const m of decoded.matchAll(/\/(?:search|place|dir)\/[^@\n]*?(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/gi)) {
    const lat = parseFloat(m[1]);
    const lng = parseFloat(m[2]);
    if (isInKashmirBounds(lat, lng)) return { lat, lng };
  }

  // 4. Google Maps viewport @lat,lng fallback
  for (const m of decoded.matchAll(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/g)) {
    const lat = parseFloat(m[1]);
    const lng = parseFloat(m[2]);
    if (isInKashmirBounds(lat, lng)) return { lat, lng };
  }

  if (!allowLoosePair) return null;

  // 5. Any pair of decimal coordinates in URL/text
  for (const m of decoded.matchAll(/(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/g)) {
    const lat = parseFloat(m[1]);
    const lng = parseFloat(m[2]);
    if (isInKashmirBounds(lat, lng)) return { lat, lng };
  }

  return null;
}

export async function GET(request: NextRequest) {
  const { limited } = checkRateLimit(request, 20, 60 * 1000);
  if (limited) {
    return NextResponse.json({ error: "Too many map resolution requests" }, { status: 429 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const targetUrl = searchParams.get("url");

    if (!targetUrl || !targetUrl.trim() || targetUrl.length > 2048) {
      return NextResponse.json({ error: "Missing or invalid url parameter" }, { status: 400 });
    }

    const extracted = extractMapsUrlToken(targetUrl);

    // Direct coords check first (before any network hop)
    const directCoords = extractCoordsFromText(targetUrl) || extractCoordsFromText(extracted);
    if (directCoords) {
      return NextResponse.json({
        success: true,
        ...directCoords,
        resolvedUrl: `https://www.google.com/maps/dir/?api=1&destination=${directCoords.lat},${directCoords.lng}`,
      });
    }

    let currentUrl = extracted;
    let finalHtml = "";

    // Follow up to 5 hops manually across strictly allowlisted public Google Maps domains
    for (let hop = 0; hop < 5; hop++) {
      const safeUrl = isAllowedGoogleMapsHost(currentUrl);
      if (!safeUrl) {
        return NextResponse.json(
          { success: false, error: "Please paste a valid Google Maps link or coordinates" },
          { status: 400 }
        );
      }

      try {
        const resolvedAddrs = await dns.lookup(safeUrl.hostname, { all: true });
        if (!resolvedAddrs.length || resolvedAddrs.some((a) => isPrivateOrReservedIp(a.address))) {
          return NextResponse.json(
            { success: false, error: "Blocked non-public destination host" },
            { status: 400 }
          );
        }
      } catch {
        return NextResponse.json(
          { success: false, error: "Unable to resolve Google Maps host" },
          { status: 400 }
        );
      }

      const response = await fetch(safeUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "en-IN,en;q=0.9",
        },
        signal: AbortSignal.timeout(6000),
      });

      const locHeader = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && locHeader) {
        try {
          currentUrl = new URL(locHeader, safeUrl).toString();
        } catch {
          break;
        }
        const hopCoords = extractCoordsFromText(currentUrl);
        if (hopCoords) {
          return NextResponse.json({
            success: true,
            lat: hopCoords.lat,
            lng: hopCoords.lng,
            resolvedUrl: `https://www.google.com/maps/dir/?api=1&destination=${hopCoords.lat},${hopCoords.lng}`,
            expandedUrl: currentUrl,
          });
        }
        continue;
      }

      const rawText = await response.text();
      finalHtml = rawText.slice(0, 200_000);

      // Check meta refresh or JS window.location in case Google serves an interstitial redirect page
      const metaRefresh = finalHtml.match(/http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'\s>]+)/i);
      if (metaRefresh?.[1]) {
        const nextUrl = metaRefresh[1].replace(/&amp;/gi, "&");
        if (isAllowedGoogleMapsHost(nextUrl) && nextUrl !== currentUrl) {
          currentUrl = nextUrl;
          const refreshCoords = extractCoordsFromText(currentUrl);
          if (refreshCoords) {
            return NextResponse.json({
              success: true,
              lat: refreshCoords.lat,
              lng: refreshCoords.lng,
              resolvedUrl: `https://www.google.com/maps/dir/?api=1&destination=${refreshCoords.lat},${refreshCoords.lng}`,
              expandedUrl: currentUrl,
            });
          }
          continue;
        }
      }

      break;
    }

    let coords = extractCoordsFromText(currentUrl);
    if (!coords && finalHtml) {
      coords = extractCoordsFromText(finalHtml, { allowLoosePair: false });
    }

    if (coords) {
      return NextResponse.json({
        success: true,
        lat: coords.lat,
        lng: coords.lng,
        resolvedUrl: `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}`,
        expandedUrl: currentUrl,
      });
    }

    return NextResponse.json({
      success: false,
      error: "Could not find coordinates in this Google Maps link",
      resolvedUrl: currentUrl,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Failed to resolve Maps link" }, { status: 500 });
  }
}
