import type { Product, Variant } from "../domain.js";
import type { RawProduct, RawVariant } from "./schemas.js";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Turns a description's HTML into the text a customer reads. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
      const lower = code.toLowerCase();
      if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
      if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
      return ENTITIES[lower] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function toVariant(raw: RawVariant): Variant {
  const price = raw.price === null ? Number.NaN : Number(raw.price);
  return {
    id: raw.id,
    title: raw.title,
    sku: raw.sku,
    price: Number.isFinite(price) ? price : null,
    inventoryQuantity: raw.inventoryQuantity,
    inventoryPolicy: raw.inventoryPolicy,
    tracked: raw.inventoryItem.tracked,
  };
}

/** Converts one validated Shopify product into the app's own format. */
export function toProduct(raw: RawProduct): Product {
  const variants = raw.variants.nodes.map(toVariant);
  return {
    id: raw.id,
    title: raw.title,
    handle: raw.handle,
    status: raw.status,
    descriptionText: htmlToText(raw.descriptionHtml),
    vendor: raw.vendor,
    productType: raw.productType,
    isGiftCard: raw.isGiftCard,
    tags: raw.tags,
    publishedAt: raw.publishedAt,
    onlineStoreUrl: raw.onlineStoreUrl,
    totalInventory: raw.totalInventory,
    tracksInventory: raw.tracksInventory,
    seoTitle: raw.seo.title,
    seoDescription: raw.seo.description,
    mediaCount: raw.mediaCount?.count ?? 0,
    featuredMediaAlt: raw.featuredMedia?.alt ?? null,
    variantsCount: raw.variantsCount?.count ?? variants.length,
    variants,
    variantsComplete: !raw.variants.pageInfo.hasNextPage,
  };
}
