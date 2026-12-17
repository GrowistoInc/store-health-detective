import type { AuditConfig } from "../config/schema.js";
import { CATEGORIES, SEVERITIES, type AuditScope, type Finding, type Product } from "../domain.js";
import { checksForScope } from "./registry.js";
import { normalizeSeoTitle } from "./seo.js";
import { isBlank, type CheckContext } from "./types.js";

/** Removes repeated products, which can occur if a page is fetched twice. The first copy wins. */
export function uniqueProducts(products: readonly Product[]): Product[] {
  const seen = new Map<string, Product>();
  for (const product of products) {
    if (!seen.has(product.id)) seen.set(product.id, product);
  }
  return [...seen.values()];
}

export function buildContext(products: readonly Product[], config: AuditConfig): CheckContext {
  const seoTitleUse = new Map<string, number>();
  for (const product of products) {
    if (isBlank(product.seoTitle)) continue;
    const key = normalizeSeoTitle(product.seoTitle!);
    seoTitleUse.set(key, (seoTitleUse.get(key) ?? 0) + 1);
  }
  return { config, seoTitleUse };
}

export const findingId = (checkId: string, productId: string, variantId: string | null): string =>
  `${checkId}|${productId}|${variantId ?? "-"}`;

const compareFindings = (a: Finding, b: Finding): number =>
  SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
  CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) ||
  a.checkId.localeCompare(b.checkId) ||
  a.productTitle.localeCompare(b.productTitle) ||
  a.id.localeCompare(b.id);

/**
 * Runs every check in scope over every product.
 * Deterministic: the same products and config always give the same findings in the same order.
 */
export function runChecks(products: readonly Product[], config: AuditConfig, scope: AuditScope = "full"): Finding[] {
  const catalogue = uniqueProducts(products);
  const context = buildContext(catalogue, config);
  const findings = new Map<string, Finding>();

  for (const check of checksForScope(scope)) {
    for (const product of catalogue) {
      for (const hit of check.run(product, context)) {
        const variantId = hit.variant?.id ?? null;
        const id = findingId(check.id, product.id, variantId);
        if (findings.has(id)) continue;
        findings.set(id, {
          id,
          checkId: check.id,
          category: check.category,
          severity: check.severity,
          productId: product.id,
          productTitle: product.title,
          variantId,
          variantTitle: hit.variant?.title ?? null,
          message: hit.message,
          recommendation: check.recommendation,
          evidence: hit.evidence,
        });
      }
    }
  }

  return [...findings.values()].sort(compareFindings);
}
