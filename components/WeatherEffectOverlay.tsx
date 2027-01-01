"use client";

import React, { useMemo } from "react";
import type { WeatherCondition } from "@/lib/weatherPolicy";

interface WeatherEffectOverlayProps {
  active: boolean;
  condition: WeatherCondition;
}

/**
 * Full-screen, non-blocking ambient rain / snow effect shown during weather holds.
 * Balanced visibility and calm fall cadence for both mobile and desktop screens.
 */
export default function WeatherEffectOverlay({ active, condition }: WeatherEffectOverlayProps) {
  const rainDrops = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => ({
        id: i,
        left: `${((i * 23.7 + 3) % 98).toFixed(2)}%`,
        delay: `${-((i * 0.45) % 3.0).toFixed(2)}s`,
        duration: `${(1.1 + ((i * 17) % 8) * 0.06).toFixed(2)}s`,
        height: `${16 + ((i * 13) % 14)}px`,
        opacity: (0.24 + ((i * 7) % 4) * 0.07).toFixed(2),
      })),
    []
  );

  const snowFlakes = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => ({
        id: i,
        left: `${((i * 27.3 + 4) % 97).toFixed(2)}%`,
        delay: `${-((i * 0.9) % 10.0).toFixed(2)}s`,
        duration: `${(9 + ((i * 11) % 6) * 0.9).toFixed(2)}s`,
        size: `${4.5 + ((i * 5) % 4)}px`,
        opacity: (0.55 + ((i * 7) % 4) * 0.08).toFixed(2),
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
