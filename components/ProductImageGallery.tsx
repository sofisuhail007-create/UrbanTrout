"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { SharedModalSurface, captureSharedOrigin } from "@/components/ui/MotionPrimitives";

export interface GalleryImageItem {
  src: string;
  alt: string;
  caption?: string;
}

export default function ProductImageGallery({
  images,
  badges = [],
}: {
  images: GalleryImageItem[];
  badges?: string[];
}) {
  const safeImages = images.length > 0 ? images : [{ src: "/images/gutted-trout-v2.webp", alt: "Fresh Rainbow Trout" }];
  const [activeIdx, setActiveIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const current = safeImages[activeIdx] || safeImages[0];

  useEffect(() => {
    const root = document.documentElement;
    if (lightboxOpen) {
      root.setAttribute("data-store-overlay-open", "true");
    } else {
      root.removeAttribute("data-store-overlay-open");
    }
    return () => {
      root.removeAttribute("data-store-overlay-open");
    };
  }, [lightboxOpen]);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Main Hero Photo (Click to FLIP Zoom) */}
      <div
        onClick={(e) => {
          captureSharedOrigin(e, "pdp-gallery-zoom");
          setLightboxOpen(true);
        }}
        className="relative overflow-hidden rounded-2xl group cursor-zoom-in"
        style={{
          aspectRatio: "4/3",
          background: "#10212c",
          border: "1px solid rgba(114,221,253,0.18)",
          boxShadow: "0 16px 40px rgba(0,0,0,0.45)",
        }}
      >
        <Image
          key={current.src}
          className="object-cover transition-transform duration-700 group-hover:scale-[1.03]"
          src={current.src}
          alt={current.alt}
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 58vw"
        />
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: "linear-gradient(to top, rgba(3,16,24,0.68) 0%, transparent 45%)" }}
        />

        {/* Prev / Next arrows when multiple images */}
        {safeImages.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveIdx((i) => (i - 1 + safeImages.length) % safeImages.length);
              }}
              aria-label="Previous product photo"
              className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-slate-950/75 hover:bg-slate-900 border border-white/15 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer z-20"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveIdx((i) => (i + 1) % safeImages.length);
              }}
              aria-label="Next product photo"
              className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-slate-950/75 hover:bg-slate-900 border border-white/15 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer z-20"
            >
              ›
            </button>
          </>
        )}

        {/* Badges + Caption */}
        <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2 pointer-events-none z-10">
          <div className="flex flex-wrap gap-2">
            {badges.map((badge) => (
              <span
                key={badge}
                style={{
                  padding: "4px 11px",
                  background: "rgba(16,33,44,0.88)",
                  backdropFilter: "blur(12px)",
                  borderRadius: "6px",
                  border: "1px solid rgba(114,221,253,0.25)",
                  fontFamily: '"Inter", sans-serif',
                  fontSize: "10px",
                  letterSpacing: "0.14em",
                  textTransform: "uppercase",
                  color: "#72ddfd",
                }}
              >
                {badge}
              </span>
            ))}
          </div>
          {current.caption && (
            <span className="px-2.5 py-1 rounded-md bg-slate-950/80 border border-white/10 text-[11px] font-mono text-slate-200">
              {current.caption}
            </span>
          )}
        </div>
      </div>

      {/* Interactive Thumbnails */}
      {safeImages.length > 1 && (
        <div className="grid grid-cols-4 gap-2.5">
          {safeImages.map((img, i) => {
            const isSelected = i === activeIdx;
            return (
              <button
                key={`${img.src}-${i}`}
                type="button"
                onClick={() => setActiveIdx(i)}
                aria-label={`View ${img.caption || img.alt}`}
                className="relative overflow-hidden rounded-xl transition-all cursor-pointer group/thumb"
                style={{
                  aspectRatio: "1/1",
                  background: "#10212c",
                  border: isSelected ? "2px solid #72ddfd" : "1px solid rgba(61,74,83,0.45)",
                  boxShadow: isSelected ? "0 0 18px rgba(114,221,253,0.25)" : "none",
                  opacity: isSelected ? 1 : 0.72,
                }}
              >
                <Image
                  className="object-cover transition-transform duration-300 group-hover/thumb:scale-105"
                  src={img.src}
                  alt={img.alt}
                  fill
                  sizes="(max-width: 1024px) 25vw, 180px"
                />
              </button>
            );
          })}
        </div>
      )}

      {/* Shared Element Gallery Lightbox */}
      {lightboxOpen && (
        <div
          onClick={() => setLightboxOpen(false)}
          className="ut-backdrop-fade fixed inset-0 z-[100] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 cursor-zoom-out"
        >
          <SharedModalSurface
            originKey="pdp-gallery-zoom"
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-3xl aspect-[4/3] rounded-2xl overflow-hidden bg-[#06131c] border border-cyan-500/35 shadow-2xl cursor-default"
          >
            <Image
              src={current.src}
              alt={current.alt}
              fill
              sizes="100vw"
              className="object-cover"
            />
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="absolute top-3 right-3 w-9 h-9 rounded-xl bg-black/75 border border-white/15 text-white flex items-center justify-center hover:bg-black cursor-pointer z-20"
              aria-label="Close expanded photo"
            >
              ✕
            </button>
            {current.caption && (
              <div className="absolute bottom-3 left-3 px-3 py-1 rounded-lg bg-black/75 border border-white/10 text-xs font-mono text-cyan-200">
                {current.caption}
              </div>
            )}
          </SharedModalSurface>
        </div>
      )}
    </div>
  );
}
