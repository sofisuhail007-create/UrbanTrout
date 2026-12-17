import crypto from "crypto";

function getInvoiceSigningSecret(): string | null {
  return (
    process.env.INVOICE_SIGNING_SECRET ||
    process.env.ADMIN_API_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    null
  );
}

/**
 * Canonicalizes numeric / UT-INV-XXXX / VL-... / UUID invoice IDs so
 * both `/invoice/3986` and `/invoice/UT-INV-3986` resolve to the same token.
 */
export function canonicalizeInvoiceId(invoiceId: string): string {
  const trimmed = String(invoiceId || "").trim();
  if (!trimmed) return "";
  const cleanDigits = trimmed.replace(/\D/g, "");
  if (cleanDigits && /^(?:ut-inv-)?\d+$/i.test(trimmed)) {
    return cleanDigits;
  }
  return trimmed.toUpperCase();
}

/**
 * Generates a 24-char URL-safe HMAC-SHA256 token scoped to an invoice ID.
 * Returns null if no signing secret is configured (fail-closed).
 */
export function signInvoiceToken(invoiceId: string): string | null {
  const secret = getInvoiceSigningSecret();
  const canonical = canonicalizeInvoiceId(invoiceId);
  if (!secret || !canonical) return null;

  return crypto
    .createHmac("sha256", secret)
    .update(`ut_invoice:${canonical}`)
    .digest("base64url")
    .slice(0, 24);
}

export function verifyInvoiceToken(invoiceId: string, token: string | null): boolean {
  if (!token) return false;
  const expected = signInvoiceToken(invoiceId);
  if (!expected) return false;

  const trimmedToken = token.trim();
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(trimmedToken, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
