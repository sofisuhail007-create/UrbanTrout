"use client";

import React, { useMemo } from "react";
import type { WeatherCondition } from "@/lib/weatherPolicy";

interface WeatherEffectOverlayProps {
  active: boolean;
  condition: WeatherCondition;
}

/**
 * Full-screen, non-blocking ambient rain / snow effect shown when a customer's
 * detected location is beyond the 7 km inclement-weather delivery perimeter.
 */
export default function WeatherEffectOverlay({ active, condition }: WeatherEffectOverlayProps) {
  const rainDrops = useMemo(
    () =>
      Array.from({ length: 42 }, (_, i) => ({
        id: i,
        left: `${((i * 23.7) % 100).toFixed(2)}%`,
        delay: `${-((i * 0.37) % 2.4).toFixed(2)}s`,
        duration: `${(0.75 + ((i * 17) % 10) * 0.055).toFixed(2)}s`,
        height: `${18 + ((i * 13) % 18)}px`,
        opacity: (0.28 + ((i * 7) % 5) * 0.09).toFixed(2),
      })),
    []
  );

  const snowFlakes = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        id: i,
        left: `${((i * 27.3) % 100).toFixed(2)}%`,
        delay: `${-((i * 0.65) % 6.0).toFixed(2)}s`,
        duration: `${(4.2 + ((i * 19) % 12) * 0.35).toFixed(2)}s`,
        size: `${4 + ((i * 11) % 6)}px`,
        opacity: (0.45 + ((i * 9) % 5) * 0.1).toFixed(2),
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
      {/* Subtle atmospheric top tint */}
      <div
        className="absolute inset-x-0 top-0 h-48"
        style={{
          background:
            condition === "snow"
              ? "linear-gradient(180deg, rgba(186,230,253,0.10) 0%, rgba(186,230,253,0) 100%)"
              : "linear-gradient(180deg, rgba(56,189,248,0.09) 0%, rgba(56,189,248,0) 100%)",
        }}
      />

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
