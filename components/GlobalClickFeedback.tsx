"use client";

import { useEffect, useState, useRef, Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const COMPACT_CLICK_SELECTOR =
  'button:not(:disabled), nav a[href], header a[href], [role="button"]:not([aria-disabled="true"]), input[type="submit"]:not(:disabled), input[type="button"]:not(:disabled), a[href].inline-flex, a[href].flex';

interface LiquidLens {
  id: number;
  top: number;
  left: number;
  width: number;
  height: number;
  borderRadius: string;
}

function GlobalClickFeedbackInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams?.toString() || "";

  const [navState, setNavState] = useState<"idle" | "loading" | "finishing">("idle");
  const [lenses, setLenses] = useState<LiquidLens[]>([]);
  const lensIdRef = useRef(0);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const navTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigatingElRef = useRef<HTMLElement | null>(null);

  // Finish navigation progress bar & clear pending highlight when route updates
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

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    };

    const handleClick = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
        return;
      }

      // Skip scroll drags on touch screens (> 10px finger movement)
      if (pointerDownPosRef.current) {
        const dx = Math.abs(e.clientX - pointerDownPosRef.current.x);
        const dy = Math.abs(e.clientY - pointerDownPosRef.current.y);
        if (dx > 10 || dy > 10) return;
      }

      const rawTarget = e.target as HTMLElement | null;
      if (!rawTarget || typeof rawTarget.closest !== "function") return;

      // 1. Trigger Liquid Glass refraction lens ONLY on storefront compact controls (skip Admin/Invoice where own motion primitives handle feedback)
      const isStorefrontRoute =
        !window.location.pathname.startsWith("/admin") &&
        !window.location.pathname.startsWith("/invoice");

      if (!prefersReducedMotion && isStorefrontRoute) {
        const control = rawTarget.closest(COMPACT_CLICK_SELECTOR) as HTMLElement | null;
        if (control) {
          const rect = control.getBoundingClientRect();
          if (
            rect.width >= 20 &&
            rect.height >= 20 &&
            rect.width <= Math.min(460, window.innerWidth * 0.92) &&
            rect.height <= 96
          ) {
            const style = window.getComputedStyle(control);
            const id = ++lensIdRef.current;
            setLenses((prev) => [
              ...prev.slice(-3),
              {
                id,
                top: rect.top,
                left: rect.left,
                width: rect.width,
                height: rect.height,
                borderRadius: style.borderRadius || "12px",
              },
            ]);
            window.setTimeout(() => {
              setLenses((prev) => prev.filter((item) => item.id !== id));
            }, 340);
          }
        }
      }

      // 2. Instant navigation highlight + top progress bar for internal links
      if (e.defaultPrevented) return;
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

    document.addEventListener("pointerdown", handlePointerDown, { passive: true, capture: true });
    document.addEventListener("click", handleClick, { passive: true });

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, { capture: true });
      document.removeEventListener("click", handleClick);
      if (navTimeoutRef.current) clearTimeout(navTimeoutRef.current);
      if (finishTimeoutRef.current) clearTimeout(finishTimeoutRef.current);
    };
  }, []);

  return (
    <>
      {/* ─── 1. Top Liquid Progress Bar ─── */}
      {navState !== "idle" && (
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
      )}

      {/* ─── 2. Instant Liquid Glass Specular Lens on Confirmed Click/Tap ─── */}
      {lenses.map((lens) => (
        <div
          key={lens.id}
          aria-hidden="true"
          className="ut-liquid-tap-lens pointer-events-none z-[99998] print:hidden"
          style={{
            position: "fixed",
            top: `${lens.top}px`,
            left: `${lens.left}px`,
            width: `${lens.width}px`,
            height: `${lens.height}px`,
            borderRadius: lens.borderRadius,
          }}
        />
      ))}
    </>
  );
}

export default function GlobalClickFeedback() {
  return (
    <Suspense fallback={null}>
      <GlobalClickFeedbackInner />
    </Suspense>
  );
}
