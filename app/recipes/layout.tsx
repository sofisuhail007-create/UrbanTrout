import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Kashmiri Rainbow Trout Recipes",
  description:
    "Authentic Kashmiri and Himalayan Rainbow Trout recipes — Monj Haakh, Nadir, Dam Oluv, and walnut-crusted fillets from Urban Trout Srinagar.",
  alternates: {
    canonical: "https://urbantrout.in/recipes",
  },
  openGraph: {
    title: "Kashmiri Rainbow Trout Recipes | Urban Trout",
    description:
      "Authentic Kashmiri and Himalayan Rainbow Trout recipes using farm-fresh Malabagh trout.",
    url: "https://urbantrout.in/recipes",
    type: "website",
  },
};

export default function RecipesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
