import crypto from "crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const supabaseServer = createClient(supabaseUrl, supabaseKey);

// Whitelisted owner / super admin emails
export const SUPER_ADMIN_EMAILS = [
  "sofisuhail007@gmail.com",
  "info.urbantrout@gmail.com",
  "founder@urbantrout.in",
  "admin@urbantrout.in",
];

// Whitelisted authorized emails (owners + staff)
const DEFAULT_ALLOWED_EMAILS = [
  "sofisuhail007@gmail.com",
  "work.suhail007@gmail.com",
  "worksuhail007@gmail.com",
  "info.urbantrout@gmail.com",
];

function safeSecretMatch(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function isConfirmedAdminUser(user: any): boolean {
  if (!user || !user.email) return false;
  const provider = String(user.app_metadata?.provider || "").toLowerCase();
  return Boolean(user.email_confirmed_at || provider === "google");
}

/**
 * Strict authentication check: Only Super Admin (owners) or internal secret token allowed.
 */
export async function requireSuperAdminAuth(request: Request): Promise<NextResponse | null> {
  const adminSecret = process.env.ADMIN_API_SECRET;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const tokenHeader = request.headers.get("x-admin-token");
  if (safeSecretMatch(tokenHeader, adminSecret) || safeSecretMatch(tokenHeader, serviceKey)) {
    return null; // Authorized internal system/cron
  }

  const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
  let bearerToken: string | null = null;
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    bearerToken = authHeader.substring(7).trim();
  }

  if (bearerToken) {
    try {
      const { data: { user }, error } = await supabaseServer.auth.getUser(bearerToken);
      if (!error && isConfirmedAdminUser(user)) {
        const userEmail = user!.email!.toLowerCase().trim();
        if (SUPER_ADMIN_EMAILS.includes(userEmail)) {
          return null; // Authorized super admin
        }
      }
    } catch (err) {
      console.warn("[adminAuth] Super admin auth error:", err);
    }
  }

  return NextResponse.json(
    { success: false, error: "Forbidden: Super Admin access required." },
    { status: 403 }
  );
}

/**
 * Validates that an API request comes from an authorized admin session.
 * Checks for:
 * 1. An 'x-admin-token' matching ADMIN_API_SECRET
 * 2. A Supabase Auth Bearer token from an authorized user email
 */
export async function requireAdminAuth(request: Request): Promise<NextResponse | null> {
  // 1. Secret token header check (for cron / external webhooks / internal services)
  const adminSecret = process.env.ADMIN_API_SECRET;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const tokenHeader = request.headers.get("x-admin-token");
  if (safeSecretMatch(tokenHeader, adminSecret) || safeSecretMatch(tokenHeader, serviceKey)) {
    return null; // Authorized
  }

  // 2. Supabase Auth Bearer Token Check
  const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
  let bearerToken: string | null = null;
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    bearerToken = authHeader.substring(7).trim();
  }

  if (bearerToken) {
    try {
      const { data: { user }, error } = await supabaseServer.auth.getUser(bearerToken);
      if (!error && isConfirmedAdminUser(user)) {
        const userEmail = user!.email!.toLowerCase().trim();

        // 2a. Primary whitelisted owners
        if (DEFAULT_ALLOWED_EMAILS.includes(userEmail)) {
          return null; // Authorized
        }

        // 2b. Check database staff_permissions or admin_whitelist
        try {
          const { data: staffRow } = await supabaseServer
            .from("app_settings")
            .select("value")
            .eq("key", "staff_permissions")
            .maybeSingle();

          if (staffRow?.value) {
            const parsed = JSON.parse(staffRow.value);
            if (Array.isArray(parsed) && parsed.some((s: any) => s.email?.toLowerCase() === userEmail)) {
              return null; // Authorized staff member
            }
          }

          const { data: whitelistRow } = await supabaseServer
            .from("app_settings")
            .select("value")
            .eq("key", "admin_whitelist")
            .maybeSingle();

          if (whitelistRow?.value) {
            const allowed = whitelistRow.value.split(",").map((e: string) => e.trim().toLowerCase());
            if (allowed.includes(userEmail)) {
              return null; // Authorized whitelist
            }
          }
        } catch (_) {}
      }
    } catch (err) {
      console.warn("[adminAuth] Bearer token verification error:", err);
    }
  }

  return NextResponse.json(
    { success: false, error: "Unauthorized: Admin access required." },
    { status: 401 }
  );
}
