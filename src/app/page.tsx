import { cacheLife, cacheTag } from "next/cache";
import { createPublicClient } from "@/lib/supabase/public";
import type {
  Brand,
  Category,
  ProductWithVariants,
  StoreSettings,
} from "@/types/database";
import { StorefrontClient } from "@/components/store/StorefrontClient";

const DEFAULT_SETTINGS: StoreSettings = {
  id: 1,
  store_name: "ZOÉ COSMETICS",
  wholesale_threshold: 100000,
  whatsapp_number: "573007117844",
  featured_product_id: null,
  promo_title: null,
  promo_text: null,
  instagram_url: null,
  tiktok_url: null,
  updated_at: "2026-01-01T00:00:00.000Z",
};

async function getCatalogData(): Promise<{
  settings: StoreSettings;
  categories: Category[];
  brands: Brand[];
  products: ProductWithVariants[];
}> {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog");

  const supabase = createPublicClient();

  const [settingsRes, categoriesRes, brandsRes, productsRes] =
    await Promise.all([
      supabase
        .from("store_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle(),
      supabase
        .from("categories")
        .select("id, name, slug, sort_order, created_at")
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("brands")
        .select("id, name, slug, sort_order, created_at")
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("products")
        .select(
          `
          *,
          product_variants (
            id,
            product_id,
            shade_name,
            shade_hex,
            stock,
            image_url,
            is_active,
            created_at
          )
        `
        )
        .eq("is_active", true)
        .eq("product_variants.is_active", true)
        .order("created_at", { ascending: false }),
    ]);

  if (
    settingsRes.error ||
    categoriesRes.error ||
    brandsRes.error ||
    productsRes.error
  ) {
    throw new Error(
      productsRes.error?.message ||
        categoriesRes.error?.message ||
        brandsRes.error?.message ||
        settingsRes.error?.message ||
        "Error al cargar el catálogo desde Supabase."
    );
  }

  const settings: StoreSettings =
    (settingsRes.data as StoreSettings | null) ?? DEFAULT_SETTINGS;
  const categories: Category[] = (categoriesRes.data as Category[] | null) ?? [];
  const brands: Brand[] = (brandsRes.data as Brand[] | null) ?? [];
  const products: ProductWithVariants[] = (
    (productsRes.data as ProductWithVariants[] | null) ?? []
  ).map((p) => ({
    ...p,
    product_variants: (p.product_variants ?? []).sort((a, b) =>
      a.shade_name.localeCompare(b.shade_name, "es")
    ),
  }));

  return { settings, categories, brands, products };
}

export default async function HomePage() {
  const { settings, categories, brands, products } = await getCatalogData();

  return (
    <StorefrontClient
      settings={settings}
      categories={categories}
      brands={brands}
      products={products}
    />
  );
}
