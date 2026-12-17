import { getCheck } from "../checks/registry.js";
import type { AuditConfig } from "../config/schema.js";
import {
  CATEGORIES,
  SEVERITIES,
  type AuditScope,
  type Category,
  type CategoryScore,
  type CheckSummary,
  type Finding,
  type HealthScore,
  type Product,
} from "../domain.js";

export interface ScoreInput {
  products: readonly Product[];
  findings: readonly Finding[];
  config: AuditConfig;
  scope?: AuditScope;
  /** True when part of the catalogue could not be fetched. */
  partial?: boolean;
}

const inScope = (category: Category, scope: AuditScope): boolean => scope === "full" || scope === category;

/**
 * The health score. Method (see docs/scoring-methodology.md):
 *
 *   affected ratio  = scored products with the problem / scored products
 *   category penalty = sum over checks of (severity weight × affected ratio), at most 1
 *   category score   = round(100 × (1 − penalty))
 *   overall score    = round(weighted mean of the category scores in scope)
 *
 * Only active products are scored unless the config says otherwise.
 */
export function computeScore({ products, findings, config, scope = "full", partial = false }: ScoreInput): HealthScore {
  const { severityWeights, categoryWeights, includeInactiveProducts } = config.scoring;

  const scoredIds = new Set(
    products.filter((product) => includeInactiveProducts || product.status === "ACTIVE").map((product) => product.id),
  );
  const scored = scoredIds.size;

  const categories = {} as Record<Category, CategoryScore>;
  for (const category of CATEGORIES) {
    const inCategory = findings.filter((finding) => finding.category === category);
    if (!inScope(category, scope) || scored === 0) {
      categories[category] = { score: null, findings: inCategory.length };
      continue;
    }

    // A product counts once per check, however many of its variants are affected.
    const affectedByCheck = new Map<string, { weight: number; products: Set<string> }>();
    for (const finding of inCategory) {
      if (!scoredIds.has(finding.productId)) continue;
      const entry = affectedByCheck.get(finding.checkId) ?? {
        weight: severityWeights[finding.severity],
        products: new Set<string>(),
      };
      entry.products.add(finding.productId);
      affectedByCheck.set(finding.checkId, entry);
    }

    let penalty = 0;
    for (const { weight, products: affected } of affectedByCheck.values()) {
      penalty += weight * (affected.size / scored);
    }
    categories[category] = {
      score: Math.round(100 * (1 - Math.min(1, penalty))),
      findings: inCategory.length,
    };
  }

  let weighted = 0;
  let totalWeight = 0;
  for (const category of CATEGORIES) {
    const score = categories[category].score;
    if (score === null) continue;
    weighted += categoryWeights[category] * score;
    totalWeight += categoryWeights[category];
  }

  return {
    overall: totalWeight > 0 ? Math.round(weighted / totalWeight) : null,
    categories,
    productsScored: scored,
    partial,
  };
}

/**
 * The order in which to fix things: severity first, then how many products
 * are affected, then the category's weight. Fixed by code; the AI may explain
 * this order but cannot change it.
 */
export function buildPriorities(findings: readonly Finding[], config: AuditConfig): CheckSummary[] {
  const groups = new Map<string, { sample: Finding; products: Set<string>; count: number }>();
  for (const finding of findings) {
    const group = groups.get(finding.checkId) ?? { sample: finding, products: new Set<string>(), count: 0 };
    group.products.add(finding.productId);
    group.count += 1;
    groups.set(finding.checkId, group);
  }

  const weights = config.scoring.categoryWeights;
  return [...groups.entries()]
    .map(([checkId, { sample, products, count }]): CheckSummary => ({
      checkId,
      title: getCheck(checkId)?.title ?? checkId,
      category: sample.category,
      severity: sample.severity,
      recommendation: sample.recommendation,
      affectedProducts: products.size,
      findings: count,
    }))
    .sort(
      (a, b) =>
        SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
        b.affectedProducts - a.affectedProducts ||
        weights[b.category] - weights[a.category] ||
        a.checkId.localeCompare(b.checkId),
    );
}
