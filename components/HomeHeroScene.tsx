"use client";

import React, { useEffect, useRef } from "react";
import Image from "next/image";

/**
 * Full-Bleed, Low-Key Lighting, Type-in-the-Scene & Multi-Plane Depth-of-Field Hero stage.
 * Uses GPU CSS variables (`--hx`, `--hy`) updated via rAF pointer tracking with zero React re-renders.
 */
export default function HomeHeroScene({
  children,
}: {
  children: React.ReactNode;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let raf = 0;
    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      targetX = ((e.clientX - rect.left) / rect.width - 0.5) * 2; // -1 .. 1
      targetY = ((e.clientY - rect.top) / rect.height - 0.5) * 2; // -1 .. 1
      if (!raf) raf = requestAnimationFrame(loop);
    };

    const onPointerLeave = () => {
      targetX = 0;
      targetY = 0;
      if (!raf) raf = requestAnimationFrame(loop);
    };

    const loop = () => {
      curX += (targetX - curX) * 0.08;
      curY += (targetY - curY) * 0.08;
      el.style.setProperty("--hx", curX.toFixed(4));
      el.style.setProperty("--hy", curY.toFixed(4));
      if (Math.abs(targetX - curX) > 0.002 || Math.abs(targetY - curY) > 0.002) {
        raf = requestAnimationFrame(loop);
      } else {
        raf = 0;
      }
    };

    el.addEventListener("pointermove", onPointerMove, { passive: true });
    el.addEventListener("pointerleave", onPointerLeave, { passive: true });
    return () => {
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerleave", onPointerLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section
      ref={sectionRef}
      className="ut-hero-scene relative min-h-[100svh] w-full flex items-center justify-center overflow-hidden pt-24 sm:pt-28 pb-16"
      aria-label="Hero — Fresh Rainbow Trout in Srinagar, Kashmir"
      style={
        {
          background: "#02090f",
          "--hx": 0,
          "--hy": 0,
        } as React.CSSProperties
      }
    >
      {/* ─── LAYER 1: FAR BACKGROUND DEPTH-OF-FIELD WATER COLUMN ─── */}
      <div
        className="absolute -inset-6 z-0 pointer-events-none"
        aria-hidden="true"
        style={{
          transform:
            "translate3d(calc(var(--hx, 0) * -10px), calc(var(--hy, 0) * -8px), 0) scale(1.06)",
          transition: "transform 120ms linear",
        }}
      >
        {/* Out-of-focus deep water ambient photo duplicate for optical rim softness */}
        <Image
          src="/images/hero-trout-bg.webp"
          alt=""
          fill
          priority
          unoptimized
          sizes="100vw"
          className="object-cover"
          style={{
            filter: "brightness(0.24) contrast(1.22) saturate(0.75) blur(10px)",
            opacity: 0.9,
          }}
        />
      </div>

      {/* ─── LAYER 2: TYPE IN THE SCENE (Atmospheric Deep-Water Watermark Plane) ─── */}
      <div
        className="absolute inset-0 z-[1] flex flex-col items-center justify-center pointer-events-none select-none overflow-hidden"
        aria-hidden="true"
        style={{
          transform:
            "translate3d(calc(var(--hx, 0) * -16px), calc(var(--hy, 0) * -10px), 0)",
        }}
      >
        <div
          className="text-center leading-[0.84] tracking-[-0.055em] font-black uppercase whitespace-nowrap"
          style={{
            fontFamily: 'var(--font-space-grotesk), "Space Grotesk", sans-serif',
            fontSize: "clamp(3.6rem, 13.5vw, 11.2rem)",
            color: "rgba(114, 221, 253, 0.048)",
            WebkitMaskImage:
              "radial-gradient(ellipse 75% 65% at 50% 48%, rgba(0,0,0,0.9) 25%, transparent 82%)",
            maskImage:
              "radial-gradient(ellipse 75% 65% at 50% 48%, rgba(0,0,0,0.9) 25%, transparent 82%)",
            filter: "blur(1.2px)",
          }}
        >
          <div>MALABAGH · 10°C</div>
          <div style={{ fontSize: "0.78em", letterSpacing: "-0.04em" }}>
            HIMALAYAN TROUT
          </div>
        </div>
      </div>

      {/* ─── LAYER 3: FOCAL PLANE — CRISP LOW-KEY RAINBOW TROUT ─── */}
      <div
        className="absolute -inset-4 z-[2] pointer-events-none overflow-hidden"
        aria-hidden="true"
        style={{
          transform:
            "translate3d(calc(var(--hx, 0) * -6px), calc(var(--hy, 0) * -5px), 0) scale(1.03)",
          WebkitMaskImage:
            "radial-gradient(ellipse 68% 62% at 52% 46%, #000 32%, rgba(0,0,0,0.45) 66%, transparent 94%)",
          maskImage:
            "radial-gradient(ellipse 68% 62% at 52% 46%, #000 32%, rgba(0,0,0,0.45) 66%, transparent 94%)",
        }}
      >
        <Image
          src="/images/hero-trout-bg.webp"
          alt="Fresh Rainbow Trout in Srinagar Kashmir - Urban Trout Farm"
          fill
          priority
          fetchPriority="high"
          unoptimized
          sizes="100vw"
          className="animate-hero-drift object-cover"
          style={{
            filter: "brightness(0.48) contrast(1.22) saturate(1.08)",
          }}
        />
      </div>

      {/* ─── LAYER 4: LOW-KEY CHIAROSCURO LIGHTING & CAUSTIC KEY BEAM ─── */}
      {/* Deep edge darkness vignette */}
      <div
        className="absolute inset-0 z-[3] pointer-events-none"
        aria-hidden="true"
        style={{
          background:
            "radial-gradient(ellipse 72% 66% at 50% 45%, rgba(2,9,15,0.12) 0%, rgba(2,8,14,0.72) 58%, #02090f 96%)",
        }}
      />
      {/* Directional cold top-right volumetric spotlight */}
      <div
        className="absolute -top-24 left-1/2 -translate-x-1/2 w-[110vw] max-w-[1200px] h-[75vh] z-[4] pointer-events-none"
        aria-hidden="true"
        style={{
          background:
            "conic-gradient(from 165deg at 54% 0%, transparent 0deg, rgba(114,221,253,0.09) 24deg, rgba(58,173,204,0.04) 44deg, transparent 70deg)",
          filter: "blur(28px)",
          transform:
            "translate3d(calc(var(--hx, 0) * 10px), 0, 0)",
        }}
      />
      {/* Bottom seamless blend into next storefront section (#031018) */}
      <div
        className="absolute inset-x-0 bottom-0 h-44 z-[5] pointer-events-none"
        aria-hidden="true"
        style={{
          background: "linear-gradient(to bottom, transparent 0%, #031018 100%)",
        }}
      />

      {/* ─── LAYER 5: FOREGROUND FOCAL COPY & INTERACTIVE CTAs ─── */}
      <div className="relative z-10 w-full">{children}</div>

      {/* ─── LAYER 6: NEAR-LENS OUT-OF-FOCUS BOKEH PARTICLES (DEPTH OF FIELD) ─── */}
      <div
        className="absolute inset-0 z-[15] pointer-events-none overflow-hidden"
        aria-hidden="true"
        style={{
          transform:
            "translate3d(calc(var(--hx, 0) * 18px), calc(var(--hy, 0) * 14px), 0)",
        }}
      >
        <div
          className="ambient-bubble"
          style={{
            left: "8%",
            width: "54px",
            height: "54px",
            filter: "blur(6px)",
            opacity: 0.28,
            animationDelay: "0s",
            animationDuration: "16s",
          }}
        />
        <div
          className="ambient-bubble"
          style={{
            left: "88%",
            width: "68px",
            height: "68px",
            filter: "blur(8px)",
            opacity: 0.24,
            animationDelay: "2s",
            animationDuration: "19s",
          }}
        />
        <div
          className="ambient-bubble"
          style={{
            left: "20%",
            width: "26px",
            height: "26px",
            filter: "blur(3.5px)",
            opacity: 0.3,
            animationDelay: "6s",
            animationDuration: "13s",
          }}
        />
        <div
          className="ambient-bubble"
          style={{
            left: "76%",
            width: "34px",
            height: "34px",
            filter: "blur(4.5px)",
            opacity: 0.26,
            animationDelay: "9s",
            animationDuration: "17s",
          }}
        />
      </div>
    </section>
  );
}
