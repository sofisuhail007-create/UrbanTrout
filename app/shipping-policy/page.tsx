import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Shipping & Delivery Policy",
  description: "Official Urban Trout delivery coverage across our 16km Malabagh perimeter in Srinagar, 0% ice biodegradable packs, GPS delivery & farm hours.",
  alternates: {
    canonical: "https://urbantrout.in/shipping-policy",
  },
  openGraph: {
    title: "Shipping & Delivery Policy | Urban Trout Srinagar",
    description: "Tiered express delivery to your shared GPS location within 16km perimeter of our Malabagh farm within 2 hours of harvest (packed fresh in food-grade biodegradable polythene, 0% ice).",
    url: "https://urbantrout.in/shipping-policy",
    siteName: "Urban Trout",
  },
};

const C = {
  bg: "#031018",
  bgHigh: "#10212c",
  primary: "#72ddfd",
  onSurface: "#dfedf9",
  onSurfVar: "#9fadb8",
  outlineVar: "#3d4a53",
};

const sections = [
  {
    title: "1. Service Area & Delivery Coverage (16km Farm Perimeter & 5 Delivery Tiers)",
    body: "• 16km Express Delivery Perimeter: To guarantee peak live-harvest freshness within 90–120 minutes using 0% ice packaging, Urban Trout delivers across a 16.0 km perimeter from our aquaculture farm base in Malabagh, Srinagar. Express delivery requires a 2 kg minimum order across all Srinagar zones (1 kg orders are welcome via walk-in pickup at our Malabagh Live Vending Center).\n• Zone 1 (0 to 4.0 km — Core Farm Zone): Malabagh, Hazratbal, Habak, Naseem Bagh, Zakura, Lal Bazar, Soura (SKIMS), Bachpora, Illahibagh, Nowshera, Ahmad Nagar, Zadibal, etc. Express Delivery Included on all orders from 2 kg minimum.\n• Zone 2 (4.0 to 6.0 km — Mid-Near Zone): Hawal, Khanyar, Rainawari, Nowhatta, Badamwari, Eidgah, Safakadal, Shalimar, Ali Kadal, etc. Express Delivery Included on min 3 kg (or ₹79 on 2 kg minimum).\n• Zone 3 (6.0 to 11.5 km — City & Old City Srinagar): Rajouri Kadal, Bohri Kadal, Zaina Kadal, Dalgate, Boulevard, Qamarwari, Khayyam, Nishat, Karan Nagar, Parimpora, etc. Express Delivery Included on min 4 kg (or ₹89 on 3 kg / ₹119 on 2 kg minimum).\n• Zone 4A (11.5 to 13.5 km — City Core): Lal Chowk, Rajbagh, Jawahar Nagar, Batamaloo, Bemina, Natipora, Sonwar, Wazir Bagh, Chanapora, Sanat Nagar, etc. Express Delivery Included on 5 kg Family Pack (or ₹119 on 4 kg / ₹139 on 3 kg / ₹159 on 2 kg minimum).\n• Zone 4B (13.5 to 16.0 km — Outer Corridor): Rawalpora, Hyderpora, Peerbagh, Airport Road / Humhama, Nowgam, Baghat Barzulla, Lasjan, Pantha Chowk, Rangreth, etc. Express Delivery Included on 6 kg+ Pack, ₹69 flat courier fee on 5 kg (or ₹139 on 4 kg / ₹169 on 3 kg / ₹189 on 2 kg minimum).\n• Beyond 16.0 km & Outer Districts: Outside our 16 km express perimeter. Customers located in outer districts or beyond 16 km (e.g. outer Ganderbal, Pampore, Chadoora, Budgam town, Baramulla) are warmly invited to place an order for live harvest pickup directly from our dedicated Live Trout Vending Center at our Malabagh farm.",
  },
  {
    title: "2. Harvest-to-Order & Delivery Timelines",
    body: "• Farm-Fresh Quality: Every order is freshly harvested live from our pure cold-water aquaculture tanks upon order confirmation to ensure maximum freshness and taste.\n• Rapid Delivery Timeframe: Orders within our 16km perimeter are freshly harvested to order, cleaned/gutted if requested, packed in 100% food-grade biodegradable polythene (two polythenes, 0% ice), and dispatched fresh to your shared GPS location within 90–120 minutes.\n• Operating Delivery Hours: Saturday to Thursday between 8:00 AM and 8:00 PM IST (Closed on Fridays for scheduled Farm Maintenance).",
  },
  {
    title: "3. Express Delivery Tiers, 2 kg Minimum MOQ & Rush Hours",
    body: "• 2 kg Minimum Order for Express Delivery: Express delivery starts from 2 kg minimum across all Srinagar zones. 1 kg orders are always welcome via zero-fee walk-in counter pickup at Malabagh.\n• Free Express Delivery Thresholds: Included on 2+ kg in Zone 1 (0–4 km), 3+ kg in Zone 2 (4–6 km), 4+ kg in Zone 3 (6–11.5 km), 5+ kg in Zone 4A (11.5–13.5 km), and 6+ kg in Zone 4B (13.5–16 km; ₹69 flat on 5 kg).\n• Paid Delivery Slabs & Evening Rush: Below free-delivery thresholds, standard location-based express delivery charges apply (from ₹79 in Zone 2 to ₹139–₹189 in Zone 4B). During peak evening rush hours (3:00 PM – 8:00 PM IST), a +₹40 surge applies on paid delivery slabs; free-delivery packs remain 100% free.\n• Product pricing includes 100% food-grade biodegradable double polythene packaging (0% ice). There are zero hidden packing charges or surprise fees at checkout.",
  },
  {
    title: "4. Pin-Point Shared GPS Delivery Policy (No House-Number Search)",
    body: "• Google Maps Link or WhatsApp Location Pin Required: Every delivery requires an accurate Google Maps location link or WhatsApp Location Pin for pin-point navigation.\n• Strictly Shared-Location Delivery Only: Our Urban Trout Express Dispatch Partner navigates strictly to the exact GPS location point shared with your order — we do NOT search house numbers or knock on doors.\n• In-Person Handover Mandatory: Customers (or a designated recipient) must collect the fresh biodegradable package in person at the shared GPS location pin.",
  },
  {
    title: "5. Phone Reachability & Failed Delivery Attempt Pickup Policy",
    body: "• Multiple Active Live-Harvest Orders: Our Express Dispatch Partner carries multiple time-sensitive, live-harvested orders along an active scheduled route.\n• No Second Delivery Attempt & Manual Collection: Please ensure your registered mobile number remains switched on and reachable at delivery time. If a delivery attempt fails (unreachable phone, switched off, or customer unavailable at the shared GPS pin), no second delivery attempt can be made — the customer will have to collect their package manually from our Live Vending Center in Malabagh.",
  },
  {
    title: "6. Biodegradable Food-Grade Packaging (0% Ice) & Notifications",
    body: "• Biodegradable Packaging With 0% Ice: Every fish is packed immediately following live harvest in clean, food-grade biodegradable double polythene packaging with 0% ice and zero messy melting water.\n• WhatsApp & SMS Updates: You will receive harvest and dispatch updates via WhatsApp/SMS prior to our Express Dispatch Partner's arrival at your shared location pin.",
  },
  {
    title: "7. Delivery Support & Inquiries",
    body: "For questions regarding delivery areas, scheduled orders, or tracking an active delivery:\n• Helpline & WhatsApp: +91 84910 06127\n• Alternate Line: +91 70066 04148\n• Email: founder@urbantrout.in\n• Farm Location: Malabagh, Naseem Bagh, Srinagar — 190006 (Near R P School Girls Wing)",
  },
];

export default function ShippingPolicyPage() {
  return (
    <div style={{ background: C.bg, minHeight: "100vh" }}>
      <div style={{ maxWidth: "760px", margin: "0 auto", padding: "8rem 1.5rem 5rem" }}>
        <Link
          href="/"
          className="back-link inline-flex items-center gap-2 mb-10"
          style={{
            fontFamily: '"Inter", sans-serif',
            fontSize: "0.8rem",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            color: C.onSurfVar,
            textDecoration: "none",
          }}
        >
          <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          Back to Home
        </Link>

        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "1rem" }}>
          <div style={{ width: "32px", height: "1px", background: "rgba(114,221,253,0.5)" }} />
          <span style={{ fontFamily: '"Inter", sans-serif', fontSize: "10px", letterSpacing: "0.25em", textTransform: "uppercase", color: C.primary }}>
            Logistics &amp; Fulfillment
          </span>
        </div>

        <h1
          style={{
            fontFamily: '"Space Grotesk", sans-serif',
            fontSize: "clamp(2rem, 5vw, 3rem)",
            fontWeight: 800,
            letterSpacing: "-0.04em",
            color: C.onSurface,
            marginBottom: "0.5rem",
          }}
        >
          Shipping &amp; Delivery Policy
        </h1>
        <p style={{ fontFamily: '"Manrope", sans-serif', fontSize: "0.85rem", color: C.onSurfVar, marginBottom: "3rem" }}>
          Last updated: September 2026 • Urban Trout (Operated by Skindar Mohd Sideeq)
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
          {sections.map((s) => (
            <div
              key={s.title}
              style={{
                padding: "1.5rem",
                borderRadius: "14px",
                background: "rgba(16,33,44,0.6)",
                border: `1px solid rgba(61,74,83,0.4)`,
              }}
            >
              <h2
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "1.05rem",
                  fontWeight: 700,
                  color: C.onSurface,
                  marginBottom: "0.75rem",
                  letterSpacing: "-0.01em",
                }}
              >
                {s.title}
              </h2>
              <p
                style={{
                  fontFamily: '"Manrope", sans-serif',
                  fontSize: "0.88rem",
                  color: C.onSurfVar,
                  lineHeight: 1.75,
                  whiteSpace: "pre-line",
                }}
              >
                {s.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
