import { unstable_cache, revalidateTag } from "next/cache";
import { getAquariumDbClient } from "@/lib/aquariumStock";
import { getLiveAquariumStock, type AquariumStockSummary } from "@/lib/aquariumStock";

export interface ShopCatalogData {
  settingsRows: Array<{ key: string; value: string }>;
  invData: Array<Record<string, any>>;
  metaRows: Array<{ key: string; value: string }>;
  liveStock: AquariumStockSummary | null;
}

/**
 * Caches public shop & product page Supabase reads in Vercel Data Cache for 30s
 * so SSR pages avoid slow per-request cold DB waterfalls while keeping
 * getBusinessHoursInfo(new Date(), overrides) real-time per request.
 */
export const getCachedShopCatalogData = unstable_cache(
  async (): Promise<ShopCatalogData> => {
    const db = getAquariumDbClient();
    const [settingsRes, invRes, metaRes, liveStockRes] = await Promise.all([
      db
        .from("app_settings")
        .select("key, value")
        .in("key", [
          "store_manually_closed",
          "farm_maintenance_active",
          "allow_friday_orders",
          "force_store_open",
          "primary_phone",
          "google_rating",
          "google_reviews_count",
        ]),
      db
        .from("inventory")
        .select("*")
        .eq("available", true)
        .order("product_name"),
      db
        .from("app_settings")
        .select("key, value")
        .like("key", "product_meta_%"),
      getLiveAquariumStock(db).catch((err) => {
        console.error("Failed to calculate live aquarium stock:", err);
        return null;
      }),
    ]);

    return {
      settingsRows: (settingsRes.data as Array<{ key: string; value: string }>) || [],
      invData: (invRes.data as Array<Record<string, any>>) || [],
      metaRows: (metaRes.data as Array<{ key: string; value: string }>) || [],
      liveStock: liveStockRes,
    };
  },
  ["shop-catalog-data-v1"],
  {
    revalidate: 30,
    tags: ["shop-data", "aquarium-stock"],
  }
);

/** Immediately invalidates the shared 30s shop Data Cache after admin mutations. */
export function invalidateShopCache() {
  try {
    revalidateTag("shop-data", { expire: 0 });
    revalidateTag("aquarium-stock", { expire: 0 });
  } catch {
    // Ignore outside request/build contexts
  }
}
