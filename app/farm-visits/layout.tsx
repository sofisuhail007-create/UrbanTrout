import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Plan Your Malabagh Farm Visit",
  description:
    "Schedule your visit to Urban Trout Aquaculture Farm in Malabagh, Srinagar. Explore biosecure cold-water RAS tanks and live harvest demonstrations.",
  alternates: {
    canonical: "https://urbantrout.in/farm-visits",
  },
  openGraph: {
    title: "Plan Your Malabagh Farm Visit | Urban Trout",
    description:
      "Schedule your visit to Urban Trout's cold-water RAS aquaculture farm in Malabagh, Srinagar.",
    url: "https://urbantrout.in/farm-visits",
    siteName: "Urban Trout Srinagar",
    images: [
      {
        url: "https://urbantrout.in/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "Urban Trout Aquaculture Farm Visit - Malabagh, Srinagar",
      },
    ],
  },
};

export default function FarmVisitsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
