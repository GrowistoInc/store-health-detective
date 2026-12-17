/**
 * The only GraphQL documents the audit may send. The PreToolUse hook refuses
 * any query that is not one of these, so the model cannot improvise a query.
 * Both were run against the store and are valid for its Admin API schema.
 */

export const PRODUCTS_COUNT_QUERY = `query AuditCounts { productsCount { count precision } }`;

export const AUDIT_PRODUCTS_QUERY = `query AuditProducts($first: Int!, $after: String) {
  products(first: $first, after: $after, sortKey: ID) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title handle status descriptionHtml vendor productType isGiftCard tags
      publishedAt onlineStoreUrl totalInventory tracksInventory
      seo { title description }
      mediaCount { count }
      featuredMedia { id alt }
      variantsCount { count }
      variants(first: 25) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id title sku price inventoryQuantity inventoryPolicy
          inventoryItem { id tracked }
        }
      }
    }
  }
}`;

export type QueryKind = "count" | "products";

/** Layout differences do not matter; anything else does. */
export const canonicalQuery = (query: string): string => query.replace(/\s+/g, " ").trim();

const REGISTERED = new Map<string, QueryKind>([
  [canonicalQuery(PRODUCTS_COUNT_QUERY), "count"],
  [canonicalQuery(AUDIT_PRODUCTS_QUERY), "products"],
]);

/** Which registered query this is, or null if it is not one of ours. */
export function identifyQuery(query: unknown): QueryKind | null {
  if (typeof query !== "string") return null;
  return REGISTERED.get(canonicalQuery(query)) ?? null;
}
