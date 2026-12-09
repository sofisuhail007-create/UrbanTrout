import posthog from "posthog-js";

const token =
  process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN ||
  process.env.NEXT_PUBLIC_POSTHOG_KEY;

if (typeof window !== "undefined" && token) {
  const path = window.location.pathname || "";
  const isPrivateAdminRoute = /^\/(admin|invoice|qr)\b/.test(path);
  const isAutomatedBot =
    Boolean(navigator.webdriver) ||
    /bot|crawl|spider|googlebot|lighthouse|headlesschrome/i.test(navigator.userAgent);

  if (!isPrivateAdminRoute && !isAutomatedBot) {
    posthog.init(token, {
      api_host: "/ingest",
      ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
      defaults: "2026-08-30",
      person_profiles: "identified_only",
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: ".ph-no-capture",
      },
    });
  }
}
