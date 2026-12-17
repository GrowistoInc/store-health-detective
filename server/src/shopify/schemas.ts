import { z } from "zod";

/**
 * The shape of Shopify's answers to the two audit queries. If Shopify changes
 * a field, validation fails here, loudly, instead of producing wrong findings.
 */

const pageInfo = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});

const rawVariant = z.object({
  id: z.string().min(1),
  title: z.string(),
  sku: z.string().nullable(),
  price: z.string().nullable(),
  inventoryQuantity: z.number().int().nullable(),
  inventoryPolicy: z.enum(["DENY", "CONTINUE"]),
  inventoryItem: z.object({ id: z.string(), tracked: z.boolean() }),
});

const rawProduct = z.object({
  id: z.string().min(1),
  title: z.string(),
  handle: z.string(),
  status: z.enum(["ACTIVE", "DRAFT", "ARCHIVED", "UNLISTED"]),
  descriptionHtml: z.string(),
  vendor: z.string(),
  productType: z.string(),
  isGiftCard: z.boolean(),
  tags: z.array(z.string()),
  publishedAt: z.string().nullable(),
  onlineStoreUrl: z.string().nullable(),
  totalInventory: z.number().int().nullable(),
  tracksInventory: z.boolean(),
  seo: z.object({ title: z.string().nullable(), description: z.string().nullable() }),
  mediaCount: z.object({ count: z.number().int() }).nullable(),
  featuredMedia: z.object({ id: z.string(), alt: z.string().nullable().optional() }).nullable(),
  variantsCount: z.object({ count: z.number().int() }).nullable(),
  variants: z.object({ pageInfo, nodes: z.array(rawVariant) }),
});

export const productsPageSchema = z.object({
  data: z.object({
    products: z.object({ pageInfo, nodes: z.array(rawProduct) }),
  }),
});

export const productsCountSchema = z.object({
  data: z.object({
    productsCount: z.object({ count: z.number().int().min(0) }),
  }),
});

export type RawVariant = z.infer<typeof rawVariant>;
export type RawProduct = z.infer<typeof rawProduct>;
export type ProductsPage = z.infer<typeof productsPageSchema>;

/** A short, readable account of why validation failed. */
export function describeIssues(error: z.ZodError, limit = 3): string {
  const issues = error.issues.slice(0, limit).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
  const more = error.issues.length > limit ? ` (+${error.issues.length - limit} more)` : "";
  return issues.join("; ") + more;
}
