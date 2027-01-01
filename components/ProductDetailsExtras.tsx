"use client";

import { useState } from "react";
import { SiteIcon, type SiteIconName } from "@/components/ui/SiteIcon";

const FARM_STEPS: Array<{
  step: string;
  icon: SiteIconName;
  title: string;
  desc: string;
}> = [
  {
    step: "01",
    icon: "fish",
    title: "Harvested Live to Order",
    desc: "Never frozen or pre-slaughtered. Caught fresh from chilled oxygenated Malabagh RAS tanks after you order.",
  },
  {
    step: "02",
    icon: "sliders",
    title: "Machine Descaled & Gutted",
    desc: "Precision descaling and complete viscera removal by our farm butchers for clean, zero-odor flesh.",
  },
  {
    step: "03",
    icon: "knife",
    title: "Pan-Ready Chef Steaks",
    desc: "Sliced cleanly into uniform pan-ready steaks (including tail and head cut) ready for tawa, curry, or grill.",
  },
  {
    step: "04",
    icon: "leaf",
    title: "0% Ice Sealed Pack",
    desc: "Packed in food-grade biodegradable polythene inside insulated dry boxes — zero melted ice waterlogging.",
  },
];

const PDP_FAQS = [
  {
    q: "How much final pan-ready meat will I get after cleaning?",
    a: "Every trout is weighed live before cleaning so pricing stays 100% transparent. Descaling & gutting removes ~15–20% viscera weight — for example, a 2 kg live order yields ~1.6–1.7 kg of pure, pan-ready steaks with zero kitchen waste.",
  },
  {
    q: "Why do you deliver with 0% ice instead of ice-packed boxes?",
    a: "Because we harvest minutes before dispatch and deliver within 90–120 minutes across Srinagar, packed trout stays naturally firm inside insulated PVC boxes without melting ice soaking or diluting the delicate Himalayan flavor.",
  },
  {
    q: "Is the skin kept on, or do you offer boneless fillets?",
    a: "Rainbow trout has ultra-fine, edible skin with zero coarse scales after machine descaling — it crisps up golden in pan-searing and locks in natural Omega-3 juiciness. We deliver classic bone-in pan-ready steaks only (no boneless/skinless).",
  },
  {
    q: "What are the delivery charges & walk-in pickup timings?",
    a: "Orders 2 kg+ within 4 km of Malabagh (Naseem Bagh, Zakura, Habak, Lal Bazar, Soura, Tailbal, etc.) enjoy FREE express delivery. Wider Srinagar zones (up to 16 km) have tiered free-delivery thresholds, or visit our Malabagh Live Vending Center daily (9 AM – 8 PM) for instant pickup with ₹0 delivery fee.",
  },
];

export default function ProductDetailsExtras() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="space-y-12 mt-14">
      {/* ─── 4-Step Farm-to-Pan Craftsmanship Strip ─── */}
      <section aria-label="How We Prepare Your Trout">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-6">
          <div>
            <span
              style={{
                fontFamily: '"Inter", sans-serif',
                fontSize: "10px",
                letterSpacing: "0.22em",
                textTransform: "uppercase",
                color: "#72ddfd",
                fontWeight: 700,
              }}
            >
              From Cold-Water Tanks to Your Kitchen
            </span>
            <h2
              style={{
                fontFamily: '"Space Grotesk", sans-serif',
                fontSize: "clamp(1.5rem, 3vw, 2rem)",
                fontWeight: 800,
                color: "#dfedf9",
                letterSpacing: "-0.03em",
                margin: "4px 0 0",
              }}
            >
              How Your Order Is Prepared
            </h2>
          </div>
          <span className="text-xs font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-3 py-1 rounded-full self-start sm:self-auto">
            ✓ Zero Cold-Storage Stock
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {FARM_STEPS.map((item) => (
            <div
              key={item.step}
              className="p-6 rounded-2xl relative overflow-hidden"
              style={{
                background: "#071620",
                border: "1px solid rgba(114,221,253,0.14)",
              }}
            >
              <div className="flex items-center justify-between mb-4">
                <div className="w-10 h-10 rounded-xl bg-cyan-950/80 border border-cyan-500/25 flex items-center justify-center text-cyan-300">
                  <SiteIcon name={item.icon} className="w-5 h-5" />
                </div>
                <span className="text-[11px] font-mono font-bold text-cyan-400/80 bg-cyan-950/60 border border-cyan-500/20 px-2.5 py-0.5 rounded-md">
                  STEP {item.step}
                </span>
              </div>
              <h3
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "1rem",
                  fontWeight: 700,
                  color: "#f1f5f9",
                  marginBottom: "6px",
                }}
              >
                {item.title}
              </h3>
              <p
                style={{
                  fontFamily: '"Manrope", sans-serif',
                  fontSize: "0.8rem",
                  color: "#9fadb8",
                  lineHeight: 1.6,
                  margin: 0,
                }}
              >
                {item.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ─── Buyer FAQs Accordion ─── */}
      <section aria-label="Product Questions and Answers">
        <div className="mb-5">
          <span
            style={{
              fontFamily: '"Inter", sans-serif',
              fontSize: "10px",
              letterSpacing: "0.22em",
              textTransform: "uppercase",
              color: "#72ddfd",
              fontWeight: 700,
            }}
          >
            Buyer Clarity
          </span>
          <h2
            style={{
              fontFamily: '"Space Grotesk", sans-serif',
              fontSize: "clamp(1.45rem, 2.8vw, 1.85rem)",
              fontWeight: 800,
              color: "#dfedf9",
              letterSpacing: "-0.03em",
              margin: "4px 0 0",
            }}
          >
            Frequently Asked Questions
          </h2>
        </div>

        <div className="space-y-2.5">
          {PDP_FAQS.map((faq, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={faq.q}
                className="rounded-2xl overflow-hidden transition-all"
                style={{
                  background: isOpen ? "rgba(16,33,44,0.9)" : "rgba(16,33,44,0.55)",
                  border: isOpen ? "1px solid rgba(114,221,253,0.35)" : "1px solid rgba(61,74,83,0.45)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left cursor-pointer"
                >
                  <span
                    style={{
                      fontFamily: '"Space Grotesk", sans-serif',
                      fontSize: "0.95rem",
                      fontWeight: 700,
                      color: isOpen ? "#72ddfd" : "#e2e8f0",
                    }}
                  >
                    {faq.q}
                  </span>
                  <span className="text-cyan-400 font-mono text-lg flex-shrink-0">
                    {isOpen ? "−" : "+"}
                  </span>
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 pt-0">
                    <p
                      style={{
                        fontFamily: '"Manrope", sans-serif',
                        fontSize: "0.84rem",
                        color: "#cbd5e1",
                        lineHeight: 1.7,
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
      </section>
    </div>
  );
}
