import React from "react";
import Image from "next/image";

/**
 * Full-Bleed, Low-Key Lighting, Type-in-the-Scene & Depth-of-Field Hero stage.
 * Renders the razor-sharp 16:9 Rainbow Trout cleanly with zero blurred duplicate
 * layers or edge masks overlapping the fish.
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
      {/* ─── LAYER 1: CRISP FULL-BLEED 16:9 LOW-KEY RAINBOW TROUT ─── */}
      <div
        className="absolute inset-0 z-0 pointer-events-none overflow-hidden"
        aria-hidden="true"
      >
        <Image
          src="/images/hero-trout-bg.webp"
          alt="Fresh Rainbow Trout in Srinagar Kashmir - Urban Trout Farm"
          fill
          priority
          fetchPriority="high"
          unoptimized
          sizes="100vw"
          className="object-cover object-center"
          style={{
            filter: "brightness(0.55) contrast(1.06)",
          }}
        />
      </div>

      {/* ─── LAYER 2: TYPE IN THE SCENE (Subtle Mid-Water Editorial Watermark) ─── */}
      <div
        className="absolute inset-0 z-[1] flex flex-col items-center justify-center pointer-events-none select-none overflow-hidden"
        aria-hidden="true"
      >
        <div
          className="text-center leading-[0.84] tracking-[-0.055em] font-black uppercase whitespace-nowrap"
          style={{
            fontFamily: 'var(--font-space-grotesk), "Space Grotesk", sans-serif',
            fontSize: "clamp(3.6rem, 13.5vw, 11.2rem)",
            color: "rgba(114, 221, 253, 0.045)",
            WebkitMaskImage:
              "radial-gradient(ellipse 75% 65% at 50% 48%, rgba(0,0,0,0.9) 25%, transparent 82%)",
            maskImage:
              "radial-gradient(ellipse 75% 65% at 50% 48%, rgba(0,0,0,0.9) 25%, transparent 82%)",
          }}
        >
          <div>MALABAGH · 10°C</div>
          <div style={{ fontSize: "0.78em", letterSpacing: "-0.04em" }}>
            HIMALAYAN TROUT
          </div>
        </div>
      </div>

      {/* ─── LAYER 3: LOW-KEY CHIAROSCURO VIGNETTE & CAUSTIC SPOTLIGHT ─── */}
      <div
        className="absolute inset-0 z-[2] pointer-events-none"
        aria-hidden="true"
        style={{
          background:
            "radial-gradient(ellipse 75% 68% at 52% 46%, rgba(2,9,15,0.16) 0%, rgba(2,8,14,0.68) 62%, #02090f 98%)",
        }}
      />
      <div
        className="absolute -top-24 left-1/2 -translate-x-1/2 w-[110vw] max-w-[1200px] h-[75vh] z-[3] pointer-events-none"
        aria-hidden="true"
        style={{
          background:
            "conic-gradient(from 165deg at 54% 0%, transparent 0deg, rgba(114,221,253,0.07) 24deg, rgba(58,173,204,0.025) 44deg, transparent 70deg)",
          filter: "blur(24px)",
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-44 z-[4] pointer-events-none"
        aria-hidden="true"
        style={{
          background: "linear-gradient(to bottom, transparent 0%, #031018 100%)",
        }}
      />

      {/* ─── LAYER 4: FOREGROUND FOCAL COPY & INTERACTIVE CTAs ─── */}
      <div className="relative z-10 w-full">{children}</div>
    </section>
  );
}
