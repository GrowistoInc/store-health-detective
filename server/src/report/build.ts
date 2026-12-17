import type { AuditConfig } from "../config/schema.js";
import {
  CATEGORIES,
  SEVERITIES,
  type AiAnalysis,
  type AuditScope,
  type Category,
  type Finding,
  type HealthScore,
  type Product,
  type Report,
  type RunMeta,
  type Severity,
} from "../domain.js";
import { buildPriorities } from "../scoring/score.js";

export interface ReportInput {
  meta: RunMeta;
  scope: AuditScope;
  products: readonly Product[];
  findings: readonly Finding[];
  score: HealthScore;
  config: AuditConfig;
  analysis: AiAnalysis | null;
}

const countBy = <Key extends string>(keys: readonly Key[], values: readonly Key[]): Record<Key, number> => {
  const counts = Object.fromEntries(keys.map((key) => [key, 0])) as Record<Key, number>;
  for (const value of values) counts[value] += 1;
  return counts;
};

/** Caveats that depend on what this particular run found. */
function buildNotes({ meta, scope, products, findings, score, config, analysis }: ReportInput): string[] {
  const notes: string[] = [];

  if (meta.status !== "completed") {
    const expected = meta.productsExpected === null ? "an unknown number" : String(meta.productsExpected);
    notes.push(
      `Partial data: ${products.length} of ${expected} products were read. The findings and the score cover only those products.`,
    );
  }
  if (scope !== "full") {
    notes.push(`This was a ${scope} audit. The other categories were not checked and have no score.`);
  }
  const inactive = products.filter((product) => product.status !== "ACTIVE").length;
  if (inactive > 0 && !config.scoring.includeInactiveProducts) {
    notes.push(
      `${inactive} draft or archived product(s) are listed in the findings but are not counted in the score, because customers cannot see them.`,
    );
  }
  if (score.overall === null) {
    notes.push("No score was calculated because there were no active products to score.");
  }
  if (findings.some((finding) => finding.category === "seo")) {
    notes.push(
      "SEO length ranges are configurable guidelines, not rules published or guaranteed by search engines. Where no custom SEO title or meta description is set, Shopify uses the product's own title and description.",
    );
  }
  if (products.some((product) => !product.variantsComplete)) {
    notes.push("Some products have more variants than the audit read. Variant findings for those products may be incomplete.");
  }
  if (findings.some((finding) => finding.checkId === "inventory.total_mismatch")) {
    notes.push(
      "A product total that differs from its variants can be normal on stores with several stock locations. Treat it as a prompt to review, not as proof of an error.",
    );
  }
  notes.push(
    analysis
      ? "The summary, the explanations of why issues matter and the fix suggestions marked as AI-generated were written by an AI model from the findings. All counts, product names, severities and the score were produced by code."
      : "This report contains no AI-written analysis. Everything in it was produced by code from the store's data.",
  );
  notes.push("The health score is this tool's own measure. It is not a Shopify metric and does not predict sales or search ranking.");
  return notes;
}

/** Assembles the final report. Everything here is derived; nothing is fetched or generated. */
export function buildReport(input: ReportInput): Report {
  const { meta, scope, products, findings, score, config, analysis } = input;
  return {
    generatedAt: new Date().toISOString(),
    meta,
    scope,
    totals: {
      productsAnalysed: products.length,
      findings: findings.length,
      bySeverity: countBy<Severity>(SEVERITIES, findings.map((finding) => finding.severity)),
      byCategory: countBy<Category>(CATEGORIES, findings.map((finding) => finding.category)),
    },
    score,
    priorities: buildPriorities(findings, config),
    findings: [...findings],
    analysis,
    settings: {
      minDescriptionLength: config.products.minDescriptionLength,
      lowStockThreshold: config.inventory.lowStockThreshold,
      seoTitleLength: config.seo.titleLength,
      seoDescriptionLength: config.seo.descriptionLength,
      severityWeights: config.scoring.severityWeights,
      categoryWeights: config.scoring.categoryWeights,
      includeInactiveProducts: config.scoring.includeInactiveProducts,
    },
    notes: buildNotes(input),
  };
}
