"use client";

import { useState } from "react";

export interface HomeFaqItem {
  q: string;
  a: string;
}

export default function HomeFaqAccordion({ faqs }: { faqs: HomeFaqItem[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <div className="space-y-3">
      {faqs.map((faq, i) => {
        const isOpen = openIndex === i;
        return (
          <div
            key={i}
            className="rounded-2xl overflow-hidden transition-all"
            style={{
              background: isOpen ? "rgba(16,33,44,0.88)" : "rgba(16,33,44,0.58)",
              border: isOpen ? "1px solid rgba(114,221,253,0.35)" : "1px solid rgba(61,74,83,0.45)",
            }}
          >
            <button
              type="button"
              onClick={() => setOpenIndex(isOpen ? null : i)}
              aria-expanded={isOpen}
              className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left cursor-pointer"
            >
              <h3
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "1.02rem",
                  fontWeight: 700,
                  color: isOpen ? "#72ddfd" : "#dfedf9",
                  margin: 0,
                  letterSpacing: "-0.01em",
                }}
              >
                {faq.q}
              </h3>
              <span className="text-cyan-400 font-mono text-xl flex-shrink-0 leading-none">
                {isOpen ? "−" : "+"}
              </span>
            </button>
            {isOpen && (
              <div className="px-6 pb-5 pt-0">
                <p
                  style={{
                    fontFamily: '"Manrope", sans-serif',
                    fontSize: "0.88rem",
                    color: "#9fadb8",
                    lineHeight: 1.75,
                    margin: 0,
                  }}
                >
                  {faq.a}
                </p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
