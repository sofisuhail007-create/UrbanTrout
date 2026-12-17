import crypto from "crypto";

const THREAD_ID_REGEX = /^[A-Za-z0-9_-]{8,80}$/;

function getLiveChatSecret(): string | null {
  return (
    process.env.LIVE_CHAT_SECRET ||
    process.env.ADMIN_API_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    null
  );
}

export function isValidLiveChatThreadId(threadId: string | null | undefined): threadId is string {
  return Boolean(threadId && THREAD_ID_REGEX.test(threadId.trim()));
}

/**
 * Generates an HMAC-SHA256 ownership token bound to a single Live Chat threadId.
 * Returns null if no server secret is configured (fail-closed).
 */
export function signLiveChatToken(threadId: string): string | null {
  const secret = getLiveChatSecret();
  if (!secret || !isValidLiveChatThreadId(threadId)) return null;

  return crypto
    .createHmac("sha256", secret)
    .update(`ut_live_chat:${threadId.trim()}`)
    .digest("base64url")
    .slice(0, 24);
}

export function verifyLiveChatToken(
  threadId: string | null | undefined,
  token: string | null | undefined
): boolean {
  if (!threadId || !token) return false;
  const expected = signLiveChatToken(threadId);
  if (!expected) return false;

  const trimmedToken = token.trim();
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(trimmedToken, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
