"use client";

import { useEffect, useState, useRef, Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";

function GlobalClickFeedbackInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams?.toString() || "";

  const [navState, setNavState] = useState<"idle" | "loading" | "finishing">("idle");
  const navTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigatingElRef = useRef<HTMLElement | null>(null);

  // Finish navigation progress bar whenever route actually changes
  useEffect(() => {
    if (navigatingElRef.current) {
      navigatingElRef.current.classList.remove("ut-navigating");
      navigatingElRef.current = null;
    }
    if (navTimeoutRef.current) {
      clearTimeout(navTimeoutRef.current);
      navTimeoutRef.current = null;
    }

    setNavState((prev) => {
      if (prev === "loading") {
        if (finishTimeoutRef.current) clearTimeout(finishTimeoutRef.current);
        finishTimeoutRef.current = setTimeout(() => {
          setNavState("idle");
        }, 320);
        return "finishing";
      }
      return "idle";
    });
  }, [pathname, searchKey]);

  // Top progress indicator when navigating between internal routes
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
        return;
      }

      const rawTarget = e.target as HTMLElement | null;
      if (!rawTarget || typeof rawTarget.closest !== "function") return;

      const anchor = rawTarget.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;

      const href = anchor.getAttribute("href") || "";
      if (
        !href ||
        href.startsWith("#") ||
        href.startsWith("mailto:") ||
        href.startsWith("tel:") ||
        href.startsWith("upi:") ||
        href.startsWith("phonepe:") ||
        href.startsWith("tez:") ||
        href.startsWith("paytmmp:") ||
        href.startsWith("javascript:") ||
        anchor.target === "_blank" ||
        anchor.hasAttribute("download")
      ) {
        return;
      }

      try {
        const dest = new URL(anchor.href, window.location.origin);
        if (dest.origin !== window.location.origin) return;
        const currentFull = window.location.pathname + window.location.search;
        const destFull = dest.pathname + dest.search;
        if (destFull === currentFull) return;

        if (finishTimeoutRef.current) clearTimeout(finishTimeoutRef.current);
        if (navTimeoutRef.current) clearTimeout(navTimeoutRef.current);

        if (navigatingElRef.current) {
          navigatingElRef.current.classList.remove("ut-navigating");
        }
        anchor.classList.add("ut-navigating");
        navigatingElRef.current = anchor;

        setNavState("loading");

        navTimeoutRef.current = setTimeout(() => {
          setNavState("idle");
          if (navigatingElRef.current) {
            navigatingElRef.current.classList.remove("ut-navigating");
            navigatingElRef.current = null;
          }
        }, 8000);
      } catch {
        // Ignore malformed URLs
      }
    };

    document.addEventListener("click", handleClick, { passive: true });

    return () => {
      document.removeEventListener("click", handleClick);
      if (navTimeoutRef.current) clearTimeout(navTimeoutRef.current);
      if (finishTimeoutRef.current) clearTimeout(finishTimeoutRef.current);
    };
  }, []);

  if (navState === "idle") return null;

  return (
    <div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 z-[99999] h-[3px] pointer-events-none overflow-hidden print:hidden"
    >
      <div
        className={`h-full bg-gradient-to-r from-[#26aadb] via-[#72ddfd] to-emerald-400 shadow-[0_0_12px_rgba(114,221,253,0.9),0_0_4px_rgba(38,170,219,1)] ${
          navState === "loading" ? "ut-nav-bar-loading" : "ut-nav-bar-finishing"
        }`}
      />
    </div>
  );
}

export default function GlobalClickFeedback() {
  return (
    <Suspense fallback={null}>
      <GlobalClickFeedbackInner />
    </Suspense>
  );
}
