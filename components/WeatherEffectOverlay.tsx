"use client";

import React, { useMemo } from "react";
import type { WeatherCondition } from "@/lib/weatherPolicy";

interface WeatherEffectOverlayProps {
  active: boolean;
  condition: WeatherCondition;
}

/**
 * Full-screen, minimal ambient rain / snow effect shown during weather holds.
 * Intentionally sparse and slow so page text and interactive items stay clear.
 */
export default function WeatherEffectOverlay({ active, condition }: WeatherEffectOverlayProps) {
  const rainDrops = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => ({
        id: i,
        left: `${((i * 29.3) % 98).toFixed(2)}%`,
        delay: `${-((i * 0.65) % 4.0).toFixed(2)}s`,
        duration: `${(1.35 + ((i * 17) % 8) * 0.08).toFixed(2)}s`,
        height: `${14 + ((i * 11) % 12)}px`,
        opacity: (0.14 + ((i * 7) % 4) * 0.04).toFixed(2),
      })),
    []
  );

  const snowFlakes = useMemo(
    () =>
      Array.from({ length: 10 }, (_, i) => ({
        id: i,
        left: `${((i * 31.7 + 7) % 96).toFixed(2)}%`,
        delay: `${-((i * 2.1) % 14.0).toFixed(2)}s`,
        duration: `${(16 + ((i * 7) % 10)).toFixed(2)}s`,
        size: `${2.5 + ((i * 3) % 3) * 0.8}px`,
        opacity: (0.18 + ((i * 5) % 4) * 0.045).toFixed(2),
      })),
    []
  );

  if (!active || (condition !== "rain" && condition !== "snow")) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-40 pointer-events-none overflow-hidden select-none"
    >
      {condition === "rain" &&
        rainDrops.map((drop) => (
          <span
            key={drop.id}
            className="ut-rain-drop"
            style={{
              left: drop.left,
              height: drop.height,
              opacity: Number(drop.opacity),
              animationDelay: drop.delay,
              animationDuration: drop.duration,
            }}
          />
        ))}

      {condition === "snow" &&
        snowFlakes.map((flake) => (
          <span
            key={flake.id}
            className="ut-snow-flake"
            style={{
              left: flake.left,
              width: flake.size,
              height: flake.size,
              opacity: Number(flake.opacity),
              animationDelay: flake.delay,
              animationDuration: flake.duration,
            }}
          />
        ))}
    </div>
  );
}
