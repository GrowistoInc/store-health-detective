import type { AuditConfig } from "../config/schema.js";
import type { Category, Finding, Product, Severity, Variant } from "../domain.js";

/** One occurrence of a problem on a product, or on one of its variants. */
export interface CheckHit {
  variant?: Variant;
  /** What is wrong, stated as fact, with the values that show it. */
  message: string;
  evidence: Finding["evidence"];
}

/** What every check can see besides the product in front of it. */
export interface CheckContext {
  config: AuditConfig;
  /** How many products use each normalised SEO title. */
  seoTitleUse: ReadonlyMap<string, number>;
}

/**
 * A deterministic rule. `run` is a pure function: the same product and
 * context always give the same hits, and it never performs I/O.
 */
export interface Check {
  id: string;
  category: Category;
  severity: Severity;
  /** Short name shown in the report. */
  title: string;
  /** The standard fix. */
  recommendation: string;
  run(product: Product, context: CheckContext): CheckHit[];
}

export const isBlank = (value: string | null | undefined): boolean =>
  value === null || value === undefined || value.trim() === "";
