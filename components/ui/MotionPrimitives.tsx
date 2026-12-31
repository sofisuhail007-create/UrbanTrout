"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/* ═══════════════════════════════════════════════════════════════════════
   URBAN TROUT TACTILE MOTION PRIMITIVES
   1. SkeletonHandoff     - Shimmer placeholder -> cross-fade/de-blur live UI
   2. GlidingTabBar       - Spring-eased sliding pill indicator
   3. SharedModalSurface  - FLIP shared-element rect morph from trigger -> modal
   4. RollingNumber       - rAF eased tabular-nums number rolling
   5. StackRecedeSurface  - Depth-scaled background layer behind modals
   6. HoldToConfirmButton - Press-and-hold radial/sweep guard for risky actions
   7. ProgressActionButton- Idle -> Spinner -> Animated Check -> Idle morph
   ═══════════════════════════════════════════════════════════════════════ */

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/* ─── 1. SKELETON HANDOFF ──────────────────────────────────────────── */

export function AdminSkeletonBox({
  className = "h-4 w-full rounded-lg",
}: {
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`ut-shimmer border border-white/[0.04] ${className}`}
    />
  );
}

export function AdminSkeletonStatGrid({ count = 4 }: { count?: number }) {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="bg-[#0a0a0a] border border-white/[0.06] rounded-xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <AdminSkeletonBox className="h-3 w-20 rounded" />
            <AdminSkeletonBox className="h-7 w-7 rounded-lg" />
          </div>
          <AdminSkeletonBox className="h-7 w-28 rounded-md" />
          <AdminSkeletonBox className="h-2.5 w-24 rounded" />
        </div>
      ))}
    </div>
  );
}

export function AdminSkeletonList({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="space-y-2.5">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="bg-[#0a0a0a] border border-white/[0.06] rounded-xl px-4 py-3.5 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <AdminSkeletonBox className="h-9 w-9 rounded-lg shrink-0" />
            <div className="space-y-2 flex-1 max-w-xs">
              <AdminSkeletonBox className="h-3.5 w-40 rounded" />
              <AdminSkeletonBox className="h-2.5 w-28 rounded" />
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <AdminSkeletonBox className="h-6 w-16 rounded-full" />
            <AdminSkeletonBox className="h-7 w-20 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonHandoff({
  loading,
  skeleton,
  children,
  className = "",
}: {
  loading: boolean;
  skeleton: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const wasLoadingRef = useRef(loading);
  const [handoffActive, setHandoffActive] = useState(false);

  useEffect(() => {
    if (wasLoadingRef.current && !loading) {
      setHandoffActive(true);
      const t = window.setTimeout(() => setHandoffActive(false), 380);
      wasLoadingRef.current = false;
      return () => window.clearTimeout(t);
    }
    wasLoadingRef.current = loading;
  }, [loading]);

  if (loading) {
    return <div className={className}>{skeleton}</div>;
  }

  return (
    <div className={`${handoffActive ? "ut-handoff-enter" : ""} ${className}`}>
      {children}
    </div>
  );
}

/* ─── 2. TAB PILL GLIDE ────────────────────────────────────────────── */

export interface GlidingTabOption<T extends string = string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  disabled?: boolean;
}

export function GlidingTabBar<T extends string>({
  options,
  value,
  onChange,
  className = "",
  pillClassName = "bg-white/[0.11] border border-white/[0.16] shadow-[0_2px_10px_rgba(0,0,0,0.45)]",
  tabClassName = "",
  activeTextClassName = "text-white",
  inactiveTextClassName = "text-neutral-400 hover:text-neutral-200",
  size = "md",
}: {
  options: GlidingTabOption<T>[];
  value: T;
  onChange: (next: T, el: HTMLButtonElement | null) => void;
  className?: string;
  pillClassName?: string;
  tabClassName?: string;
  activeTextClassName?: string;
  inactiveTextClassName?: string;
  size?: "xs" | "sm" | "md";
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [rect, setRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    ready: boolean;
  }>({ left: 0, top: 0, width: 0, height: 0, ready: false });

  const optionsKey = options.map((o) => o.id).join("|");

  const measure = useCallback(() => {
    const activeBtn = buttonRefs.current[value];
    const container = containerRef.current;
    if (!activeBtn || !container) return;
    const nextLeft = activeBtn.offsetLeft;
    const nextTop = activeBtn.offsetTop;
    const nextWidth = activeBtn.offsetWidth;
    const nextHeight = activeBtn.offsetHeight;
    setRect((prev) => {
      if (
        prev.ready &&
        prev.left === nextLeft &&
        prev.top === nextTop &&
        prev.width === nextWidth &&
        prev.height === nextHeight
      ) {
        return prev;
      }
      return {
        left: nextLeft,
        top: nextTop,
        width: nextWidth,
        height: nextHeight,
        ready: true,
      };
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, optionsKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    Object.values(buttonRefs.current).forEach((btn) => {
      if (btn) ro.observe(btn);
    });
    return () => ro.disconnect();
  }, [measure, optionsKey]);

  const padCls =
    size === "xs"
      ? "px-2.5 py-1 text-[11px]"
      : size === "sm"
      ? "px-3 py-1.5 text-xs"
      : "px-3.5 py-2 text-xs sm:text-sm";

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={`relative inline-flex items-center p-1 rounded-xl bg-[#0b0d11] border border-white/[0.08] ${className}`}
    >
      {rect.ready && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-0 left-0 rounded-lg ${pillClassName}`}
          style={{
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
            transition: prefersReducedMotion()
              ? "none"
              : "transform 340ms cubic-bezier(0.22, 1, 0.36, 1), width 300ms cubic-bezier(0.22, 1, 0.36, 1), height 260ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        />
      )}
      {options.map((opt) => {
        const isActive = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              buttonRefs.current[opt.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={opt.disabled}
            onClick={(e) => onChange(opt.id, e.currentTarget)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors duration-200 disabled:opacity-40 disabled:cursor-not-allowed ${padCls} ${
              isActive ? activeTextClassName : inactiveTextClassName
            } ${tabClassName}`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}

/* ─── 3. SHARED ELEMENT TRANSITION (FLIP MODAL / SURFACE) ──────────── */

export interface SharedOriginRect {
  left: number;
  top: number;
  width: number;
  height: number;
  ts: number;
}

const sharedOriginRegistry = new Map<string, SharedOriginRect>();

export function captureSharedOrigin(
  source:
    | React.MouseEvent<HTMLElement>
    | HTMLElement
    | DOMRect
    | null
    | undefined,
  key = "default"
) {
  if (!source) return;
  let rect: DOMRect | null = null;
  if ("getBoundingClientRect" in source) {
    rect = source.getBoundingClientRect();
  } else if ("currentTarget" in source && source.currentTarget) {
    rect = source.currentTarget.getBoundingClientRect();
  } else if ("left" in source && "width" in source) {
    rect = source as DOMRect;
  }
  if (!rect || rect.width === 0 || rect.height === 0) return;
  sharedOriginRegistry.set(key, {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    ts: Date.now(),
  });
}

export function SharedModalSurface({
  originKey = "default",
  children,
  className = "",
  onClick,
  role = "dialog",
  "aria-modal": ariaModal = true,
}: {
  originKey?: string;
  children: React.ReactNode;
  className?: string;
  onClick?: React.MouseEventHandler<HTMLDivElement>;
  role?: string;
  "aria-modal"?: boolean;
}) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [fallbackAnim, setFallbackAnim] = useState(false);

  useLayoutEffect(() => {
    const el = surfaceRef.current;
    if (!el || prefersReducedMotion()) return;

    const origin = sharedOriginRegistry.get(originKey);
    const isFresh = origin && Date.now() - origin.ts < 1500;
    if (isFresh) {
      sharedOriginRegistry.delete(originKey);
    }

    if (!isFresh || !origin) {
      setFallbackAnim(true);
      return;
    }

    const target = el.getBoundingClientRect();
    if (target.width === 0 || target.height === 0) {
      setFallbackAnim(true);
      return;
    }

    const originCx = origin.left + origin.width / 2;
    const originCy = origin.top + origin.height / 2;
    const targetCx = target.left + target.width / 2;
    const targetCy = target.top + target.height / 2;

    const dx = originCx - targetCx;
    const dy = originCy - targetCy;
    const sx = Math.max(0.22, Math.min(1.1, origin.width / target.width));
    const sy = Math.max(0.22, Math.min(1.1, origin.height / target.height));

    const anim = el.animate(
      [
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
          opacity: 0.45,
        },
        {
          transform: "translate3d(0px, 0px, 0) scale(1, 1)",
          opacity: 1,
        },
      ],
      {
        duration: 380,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        fill: "both",
      }
    );

    return () => {
      anim.cancel();
    };
  }, [originKey]);

  return (
    <div
      ref={surfaceRef}
      role={role}
      aria-modal={ariaModal}
      onClick={onClick}
      className={`${fallbackAnim ? "ut-shared-fallback-enter" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

/* ─── 4. NUMBER ROLL ───────────────────────────────────────────────── */

export function RollingNumber({
  value,
  prefix = "",
  suffix = "",
  decimals = 0,
  formatIndian = true,
  durationMs = 440,
  className = "",
  flashOnChange = false,
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  formatIndian?: boolean;
  durationMs?: number;
  className?: string;
  flashOnChange?: boolean;
}) {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const currentRef = useRef<number>(safeTarget);
  const [flashDir, setFlashDir] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    const startVal = currentRef.current;
    const endVal = safeTarget;

    if (Math.abs(endVal - startVal) < 1e-6) {
      currentRef.current = endVal;
      setDisplayValue(endVal);
      return;
    }

    if (flashOnChange) {
      setFlashDir(endVal > startVal ? "up" : "down");
    }

    if (prefersReducedMotion()) {
      currentRef.current = endVal;
      setDisplayValue(endVal);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // Cubic ease-out for crisp deceleration
      const eased = 1 - Math.pow(1 - t, 3);
      const next = startVal + (endVal - startVal) * eased;
      currentRef.current = next;
      setDisplayValue(next);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        currentRef.current = endVal;
        setDisplayValue(endVal);
      }
    };

    rafId = requestAnimationFrame(step);
    const flashTimer = flashOnChange
      ? window.setTimeout(() => setFlashDir(null), 500)
      : undefined;

    return () => {
      cancelAnimationFrame(rafId);
      if (flashTimer) window.clearTimeout(flashTimer);
    };
  }, [safeTarget, durationMs, flashOnChange]);

  const formatted = useMemo(() => {
    const factor = Math.pow(10, decimals);
    const rounded = Math.round(displayValue * factor) / factor;
    if (formatIndian) {
      return new Intl.NumberFormat("en-IN", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(rounded);
    }
    return rounded.toFixed(decimals);
  }, [displayValue, decimals, formatIndian]);

  const flashCls =
    flashDir === "up"
      ? "text-emerald-300 transition-colors duration-300"
      : flashDir === "down"
      ? "text-amber-300 transition-colors duration-300"
      : "";

  return (
    <span className={`tabular-nums ${flashCls} ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

/* ─── 5. STACK RECEDE SURFACE ──────────────────────────────────────── */

export function StackRecedeSurface({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={`ut-recede-surface ${className}`}>{children}</div>;
}

/* ─── 6. HOLD TO CONFIRM ───────────────────────────────────────────── */

export function HoldToConfirmButton({
  onConfirm,
  children,
  holdingLabel = "Hold to confirm...",
  confirmedLabel = "Confirmed!",
  holdMs = 850,
  disabled = false,
  className = "",
  progressColorClassName = "bg-rose-500/35",
  barColorClassName = "bg-rose-400",
  title,
}: {
  onConfirm: () => void | Promise<void>;
  children: React.ReactNode;
  holdingLabel?: string;
  confirmedLabel?: string;
  holdMs?: number;
  disabled?: boolean;
  className?: string;
  progressColorClassName?: string;
  barColorClassName?: string;
  title?: string;
}) {
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef<number>(0);
  const firedRef = useRef(false);

  const stopHold = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(false);
    if (!firedRef.current) {
      setProgress(0);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const triggerComplete = useCallback(async () => {
    firedRef.current = true;
    setHolding(false);
    setProgress(100);
    setConfirmed(true);
    try {
      await onConfirm();
    } finally {
      window.setTimeout(() => {
        firedRef.current = false;
        setConfirmed(false);
        setProgress(0);
      }, 900);
    }
  }, [onConfirm]);

  const startHold = useCallback(() => {
    if (disabled || firedRef.current) return;
    if (prefersReducedMotion()) {
      void triggerComplete();
      return;
    }
    setHolding(true);
    startRef.current = performance.now();

    const tick = (now: number) => {
      const pct = Math.min(100, ((now - startRef.current) / holdMs) * 100);
      setProgress(pct);
      if (pct >= 100) {
        rafRef.current = null;
        void triggerComplete();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [disabled, holdMs, triggerComplete]);

  return (
    <button
      type="button"
      disabled={disabled}
      title={title ?? "Press and hold to confirm"}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        startHold();
      }}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onPointerCancel={stopHold}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat && !holding) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          stopHold();
        }
      }}
      className={`relative overflow-hidden select-none touch-none transition-transform duration-150 ${
        holding ? "scale-[0.97]" : "scale-100"
      } ${className}`}
    >
      {/* Liquid fill */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-0 ${progressColorClassName}`}
        style={{
          width: `${progress}%`,
          transition: holding ? "none" : "width 240ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />
      {/* Bottom crisp progress hairline */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-0 left-0 h-[2px] ${barColorClassName}`}
        style={{
          width: `${progress}%`,
          transition: holding ? "none" : "width 240ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />
      <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
        {confirmed ? (
          <>
            <svg
              className="w-3.5 h-3.5 ut-check-draw"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 13l4 4L19 7" />
            </svg>
            <span>{confirmedLabel}</span>
          </>
        ) : holding ? (
          <span>{holdingLabel}</span>
        ) : (
          children
        )}
      </span>
    </button>
  );
}

/* ─── 7. BUTTON TO PROGRESS ────────────────────────────────────────── */

export type ActionButtonPhase = "idle" | "loading" | "success" | "error";

export function ProgressActionButton({
  onClick,
  children,
  loadingLabel = "Processing...",
  successLabel = "Done!",
  errorLabel = "Failed",
  phase: controlledPhase,
  disabled = false,
  type = "button",
  className = "",
  successClassName = "!bg-emerald-500 !text-black !border-emerald-400",
  errorClassName = "!bg-rose-500/25 !text-rose-200 !border-rose-500/50 ut-micro-shake",
  title,
}: {
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void | Promise<unknown>;
  children: React.ReactNode;
  loadingLabel?: string;
  successLabel?: string;
  errorLabel?: string;
  phase?: ActionButtonPhase;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  successClassName?: string;
  errorClassName?: string;
  title?: string;
}) {
  const [internalPhase, setInternalPhase] = useState<ActionButtonPhase>("idle");
  const prevControlled = useRef<ActionButtonPhase | undefined>(controlledPhase);
  const resetTimerRef = useRef<number | null>(null);

  // Also observe controlled loading -> idle transition to show brief success state if desired
  useEffect(() => {
    if (
      prevControlled.current === "loading" &&
      controlledPhase === "idle"
    ) {
      setInternalPhase("success");
      resetTimerRef.current = window.setTimeout(
        () => setInternalPhase("idle"),
        1200
      );
    }
    prevControlled.current = controlledPhase;
  }, [controlledPhase]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const activePhase: ActionButtonPhase =
    controlledPhase && controlledPhase !== "idle"
      ? controlledPhase
      : internalPhase;

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!onClick || disabled || activePhase === "loading") return;
    if (controlledPhase !== undefined) {
      onClick(e);
      return;
    }

    try {
      const result = onClick(e);
      if (result && typeof (result as Promise<unknown>).then === "function") {
        setInternalPhase("loading");
        await result;
        setInternalPhase("success");
        resetTimerRef.current = window.setTimeout(
          () => setInternalPhase("idle"),
          1350
        );
      }
    } catch {
      setInternalPhase("error");
      resetTimerRef.current = window.setTimeout(
        () => setInternalPhase("idle"),
        1600
      );
    }
  };

  const stateCls =
    activePhase === "success"
      ? successClassName
      : activePhase === "error"
      ? errorClassName
      : "";

  return (
    <button
      type={type}
      title={title}
      disabled={disabled || activePhase === "loading"}
      onClick={handleClick}
      className={`relative inline-flex items-center justify-center gap-2 transition-all duration-250 ease-out active:scale-[0.98] disabled:cursor-not-allowed ${className} ${stateCls}`}
    >
      {activePhase === "loading" && (
        <>
          <span
            aria-hidden="true"
            className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin shrink-0"
          />
          <span>{loadingLabel}</span>
        </>
      )}
      {activePhase === "success" && (
        <>
          <svg
            className="w-4 h-4 ut-check-draw shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 13l4 4L19 7" />
          </svg>
          <span>{successLabel}</span>
        </>
      )}
      {activePhase === "error" && (
        <>
          <span className="material-symbols-outlined text-[16px] leading-none">
            error
          </span>
          <span>{errorLabel}</span>
        </>
      )}
      {activePhase === "idle" && children}
    </button>
  );
}
