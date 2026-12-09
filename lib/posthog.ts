import posthog from "posthog-js";

/** Safely captures a custom PostHog analytics event without sending PII or failing offline. */
export function phCapture(event: string, properties?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  try {
    if (/^\/(admin|invoice|qr)\b/.test(window.location.pathname || "")) return;
    posthog.capture(event, properties);
  } catch {
    // Non-blocking telemetry
  }
}
