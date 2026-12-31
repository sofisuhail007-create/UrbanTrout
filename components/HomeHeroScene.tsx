import React from "react";
import Image from "next/image";

/**
 * Full-Bleed, Low-Key Lighting, Type-in-the-Scene & Multi-Plane Depth-of-Field Hero stage.
 * Static optical z-planes without distracting floating glass bubbles or pointer shift.
 */
export default function HomeHeroScene({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <section
      className="ut-hero-scene relative min-h-[100svh] w-full flex items-center justify-center overflow-hidden pt-24 sm:pt-28 pb-16"
      aria-label="Hero — Fresh Rainbow Trout in Srinagar, Kashmir"
      style={{ background: "#02090f" }}
    >
      {/* ─── LAYER 1: FAR BACKGROUND DEPTH-OF-FIELD WATER COLUMN ─── */}
      <div className="absolute -inset-6 z-0 pointer-events-none" aria-hidden="true">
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
      <div
        className="absolute inset-0 z-[3] pointer-events-none"
        aria-hidden="true"
        style={{
          background:
            "radial-gradient(ellipse 72% 66% at 50% 45%, rgba(2,9,15,0.12) 0%, rgba(2,8,14,0.72) 58%, #02090f 96%)",
        }}
      />
      <div
        className="absolute -top-24 left-1/2 -translate-x-1/2 w-[110vw] max-w-[1200px] h-[75vh] z-[4] pointer-events-none"
        aria-hidden="true"
        style={{
          background:
            "conic-gradient(from 165deg at 54% 0%, transparent 0deg, rgba(114,221,253,0.085) 24deg, rgba(58,173,204,0.035) 44deg, transparent 70deg)",
          filter: "blur(28px)",
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-44 z-[5] pointer-events-none"
        aria-hidden="true"
        style={{
          background: "linear-gradient(to bottom, transparent 0%, #031018 100%)",
        }}
      />

      {/* ─── LAYER 5: FOREGROUND FOCAL COPY & INTERACTIVE CTAs ─── */}
      <div className="relative z-10 w-full">{children}</div>
    </section>
  );
}
