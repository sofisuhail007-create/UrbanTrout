import GoogleReviewsMarquee from "@/components/GoogleReviewsMarquee";
import type { GoogleReviewsData } from "@/lib/reviews";

export default function ProductReviewsSection({
  reviewsData,
}: {
  reviewsData: GoogleReviewsData;
}) {
  const ratingText = Number(reviewsData.rating || 4.9).toFixed(1);
  const reviewCount = Number(reviewsData.reviewCount || 68);
  const targetMapsUrl = reviewsData.reviewsUri || reviewsData.mapsUrl;

  return (
    <section
      id="reviews"
      aria-label="Verified Customer Reviews and Google Ratings"
      style={{
        marginTop: "5rem",
        paddingTop: "4rem",
        paddingBottom: "2rem",
        borderTop: "1px solid rgba(114,221,253,0.1)",
      }}
    >
      <div className="max-w-7xl mx-auto">
        {/* Top Rating Summary Hero */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
          <div>
            <span
              style={{
                fontFamily: '"Inter", sans-serif',
                fontSize: "10px",
                letterSpacing: "0.24em",
                textTransform: "uppercase",
                color: "#72ddfd",
                fontWeight: 700,
              }}
            >
              Real Customer Feedback
            </span>
            <h2
              style={{
                fontFamily: '"Space Grotesk", sans-serif',
                fontSize: "clamp(1.75rem, 3.6vw, 2.5rem)",
                fontWeight: 800,
                letterSpacing: "-0.03em",
                color: "#dfedf9",
                margin: "6px 0 8px",
              }}
            >
              Verified Srinagar Reviews
            </h2>
            <p
              style={{
                fontFamily: '"Manrope", sans-serif',
                fontSize: "0.9rem",
                color: "#9fadb8",
                margin: 0,
                maxWidth: "540px",
              }}
            >
              Live Google Maps ratings from customers ordering fresh harvested Rainbow Trout across Srinagar.
            </p>
          </div>

          {/* Scoreboard Card */}
          <a
            href={targetMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-4 px-5 py-4 rounded-2xl transition-all hover:-translate-y-0.5 self-start md:self-auto"
            style={{
              background: "rgba(16,33,44,0.85)",
              border: "1px solid rgba(251,191,36,0.3)",
              boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
              textDecoration: "none",
            }}
          >
            <div>
              <div
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "2.25rem",
                  fontWeight: 800,
                  lineHeight: 1,
                  color: "#fbbf24",
                }}
              >
                {ratingText}
              </div>
              <div className="text-amber-400 text-xs tracking-widest mt-1">★★★★★</div>
            </div>
            <div style={{ width: "1px", height: "42px", background: "rgba(148,163,184,0.22)" }} />
            <div>
              <div
                style={{
                  fontFamily: '"Space Grotesk", sans-serif',
                  fontSize: "0.92rem",
                  fontWeight: 700,
                  color: "#f8fafc",
                }}
              >
                {reviewCount}+ Google Reviews
              </div>
              <div className="text-[11px] font-mono text-cyan-300 mt-0.5">
                View on Google Maps ↗
              </div>
            </div>
          </a>
        </div>
      </div>

      {/* Seamless Floating Marquee (Full Width Viewport inside container) */}
      <div className="max-w-[1480px] mx-auto -mx-2 sm:mx-auto">
        <GoogleReviewsMarquee reviewsData={reviewsData} />
      </div>
    </section>
  );
}
