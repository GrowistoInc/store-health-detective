/**
 * Shared domain types. Every layer (data, checks, scoring, report, API)
 * speaks these, so none of them depends on Shopify's response shape.
 */

export type Severity = "critical" | "warning" | "info";
export const SEVERITIES: readonly Severity[] = ["critical", "warning", "info"];

export type Category = "products" | "inventory" | "seo";
export const CATEGORIES: readonly Category[] = ["products", "inventory", "seo"];

/** What an audit covers. `full` means every category. */
export type AuditScope = Category | "full";

export type ProductStatus = "ACTIVE" | "DRAFT" | "ARCHIVED" | "UNLISTED";
export type InventoryPolicy = "DENY" | "CONTINUE";

export interface Variant {
  id: string;
  title: string;
  sku: string | null;
  /** Price in the store currency, or null when Shopify's value is not a number. */
  price: number | null;
  /** Null when Shopify reports no quantity. Meaningless unless `tracked` is true. */
  inventoryQuantity: number | null;
  inventoryPolicy: InventoryPolicy;
  tracked: boolean;
}

export interface Product {
  id: string;
  title: string;
  handle: string;
  status: ProductStatus;
  /** Description with HTML removed and whitespace collapsed. */
  descriptionText: string;
  vendor: string;
  productType: string;
  /** Gift cards have no physical stock, so inventory checks skip them. */
  isGiftCard: boolean;
  tags: string[];
  publishedAt: string | null;
  onlineStoreUrl: string | null;
  totalInventory: number | null;
  tracksInventory: boolean;
  /** Null means the merchant has not customised it and Shopify falls back to the product's own text. */
  seoTitle: string | null;
  seoDescription: string | null;
  mediaCount: number;
  featuredMediaAlt: string | null;
  variantsCount: number;
  variants: Variant[];
  /** False when the product has more variants than were fetched. */
  variantsComplete: boolean;
}

/** One problem on one product (or one of its variants), found by a deterministic check. */
export interface Finding {
  /** Stable key: check + product + variant. Used to de-duplicate. */
  id: string;
  checkId: string;
  category: Category;
  severity: Severity;
  productId: string;
  productTitle: string;
  variantId: string | null;
  variantTitle: string | null;
  /** What is wrong, stated as fact. */
  message: string;
  /** The standard fix for this check. AI-written advice is stored separately. */
  recommendation: string;
  /** The values the check looked at, for display and debugging. */
  evidence: Record<string, string | number | boolean | null>;
}

export interface CategoryScore {
  /** 0–100, or null when the category was not audited or no product was scored. */
  score: number | null;
  findings: number;
}

/** One check's results across the catalogue, used for the "fix first" list. */
export interface CheckSummary {
  checkId: string;
  title: string;
  category: Category;
  severity: Severity;
  recommendation: string;
  affectedProducts: number;
  findings: number;
}

export interface HealthScore {
  /** 0–100, or null when no product was scored. */
  overall: number | null;
  categories: Record<Category, CategoryScore>;
  /** Products the score is based on. */
  productsScored: number;
  /** True when some pages could not be fetched, so the score covers only part of the catalogue. */
  partial: boolean;
}

export type RunStatus = "running" | "completed" | "partial" | "failed";

export interface StoreInfo {
  name: string;
  domain: string;
  currency: string | null;
}

export interface RunMeta {
  runId: string;
  scope: AuditScope;
  /** The user's request as typed. */
  request: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  store: StoreInfo | null;
  /** From `productsCount`; null until known. */
  productsExpected: number | null;
  productsFetched: number;
  pagesFetched: number;
  /** Model cost of the run in US dollars, as reported by the Agent SDK. */
  costUsd: number | null;
  /** Agent turns used. */
  turns: number | null;
  errors: string[];
}

export interface ReportTotals {
  productsAnalysed: number;
  findings: number;
  bySeverity: Record<Severity, number>;
  byCategory: Record<Category, number>;
}

/** What the AI wrote about one check. Explanation only; the facts are in the findings. */
export interface CheckAnalysis {
  checkId: string;
  whyItMatters: string;
  howToFix: string;
  /** Products the AI chose to illustrate the issue. Always a subset of the affected products. */
  exampleProductIds: string[];
}

/** The AI-written part of a report. Validated against the findings before it is stored. */
export interface AiAnalysis {
  summary: string;
  /** Why the fix-first order makes sense for this store. The order itself comes from code. */
  priorityNotes: string;
  checks: CheckAnalysis[];
  improvements: string[];
  model: string;
  generatedAt: string;
}

/** The thresholds a report was produced with, so its numbers can be interpreted later. */
export interface ReportSettings {
  minDescriptionLength: number;
  lowStockThreshold: number;
  seoTitleLength: { min: number; max: number };
  seoDescriptionLength: { min: number; max: number };
  severityWeights: Record<Severity, number>;
  categoryWeights: Record<Category, number>;
  includeInactiveProducts: boolean;
}

export interface Report {
  generatedAt: string;
  meta: RunMeta;
  scope: AuditScope;
  totals: ReportTotals;
  score: HealthScore;
  /** Checks with findings, in the order to fix them. Decided by code. */
  priorities: CheckSummary[];
  findings: Finding[];
  /** Null when the AI analysis was not produced or did not pass validation. */
  analysis: AiAnalysis | null;
  settings: ReportSettings;
  /** Caveats a reader needs to interpret the report. */
  notes: string[];
}
