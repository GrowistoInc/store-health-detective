import { parseConfig, type AuditConfig } from "../src/config/schema.js";
import type { Product, Variant } from "../src/domain.js";

let counter = 0;

export const defaultConfig: AuditConfig = parseConfig({});

/** A variant with nothing wrong: tracked, well stocked, priced, with a SKU. */
export function makeVariant(overrides: Partial<Variant> = {}): Variant {
  counter += 1;
  return {
    id: `gid://shopify/ProductVariant/${counter}`,
    title: "Default Title",
    sku: `SKU-${counter}`,
    price: 499,
    inventoryQuantity: 20,
    inventoryPolicy: "DENY",
    tracked: true,
    ...overrides,
  };
}

/**
 * A product that passes every check with the default config. Tests override
 * the one field they are about, so each test shows exactly what triggers a rule.
 * `totalInventory` follows the variants unless it is overridden.
 */
export function makeProduct(overrides: Partial<Product> = {}): Product {
  counter += 1;
  const variants = overrides.variants ?? [makeVariant()];
  return {
    id: `gid://shopify/Product/${counter}`,
    title: `Test product ${counter}`,
    handle: `test-product-${counter}`,
    status: "ACTIVE",
    descriptionText:
      "A carefully described product with enough detail about materials, size, usage and benefits to pass the minimum length.",
    vendor: "Test Vendor",
    productType: "spice",
    isGiftCard: false,
    tags: ["test"],
    publishedAt: "2026-08-19T10:20:46Z",
    onlineStoreUrl: null,
    totalInventory: variants.reduce((sum, variant) => sum + (variant.inventoryQuantity ?? 0), 0),
    tracksInventory: true,
    seoTitle: `Healthy test product number ${counter} title`,
    seoDescription:
      "A meta description long enough to sit inside the configured guideline range for product pages.",
    mediaCount: 1,
    featuredMediaAlt: "A photo of the product",
    variantsCount: variants.length,
    variantsComplete: true,
    ...overrides,
    variants,
  };
}

/** One product as Shopify returns it for the audit query. */
export function makeRawProduct(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  counter += 1;
  return {
    id: `gid://shopify/Product/${counter}`,
    title: `Raw product ${counter}`,
    handle: `raw-product-${counter}`,
    status: "ACTIVE",
    descriptionHtml: "<p>Plain <strong>description</strong></p>",
    vendor: "Test Vendor",
    productType: "spice",
    isGiftCard: false,
    tags: ["test"],
    publishedAt: "2026-08-19T10:20:46Z",
    onlineStoreUrl: null,
    totalInventory: 10,
    tracksInventory: true,
    seo: { title: null, description: null },
    mediaCount: { count: 1 },
    featuredMedia: { id: "gid://shopify/MediaImage/1", alt: "A photo" },
    variantsCount: { count: 1 },
    variants: {
      pageInfo: { hasNextPage: false, endCursor: "v1" },
      nodes: [
        {
          id: `gid://shopify/ProductVariant/${counter}`,
          title: "Default Title",
          sku: "SKU-1",
          price: "785.95",
          inventoryQuantity: 10,
          inventoryPolicy: "DENY",
          inventoryItem: { id: "gid://shopify/InventoryItem/1", tracked: true },
        },
      ],
    },
    ...overrides,
  };
}

/** A page of the audit query's response. */
export function makeRawPage(
  nodes: Array<Record<string, unknown>>,
  pageInfo: { hasNextPage: boolean; endCursor: string | null } = { hasNextPage: false, endCursor: "end" },
): { data: { products: { pageInfo: typeof pageInfo; nodes: typeof nodes } } } {
  return { data: { products: { pageInfo, nodes } } };
}
