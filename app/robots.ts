import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const aiDisallow = ["/admin/", "/checkout", "/account/", "/api/", "/invoice/"];
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: aiDisallow,
      },
      {
        userAgent: [
          "OAI-SearchBot",
          "ChatGPT-User",
          "PerplexityBot",
          "Claude-SearchBot",
          "Google-Extended",
        ],
        allow: "/",
        disallow: aiDisallow,
      },
    ],
    sitemap: "https://urbantrout.in/sitemap.xml",
  };
}
