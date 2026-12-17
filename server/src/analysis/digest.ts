import type { AuditScope, CheckSummary, Finding, HealthScore, StoreInfo } from "../domain.js";

export interface DigestCheck {
  checkId: string;
  title: string;
  category: string;
  severity: string;
  affectedProducts: number;
  findings: number;
  standardFix: string;
  /** A few affected products, so explanations can be concrete. */
  examples: Array<{ productId: string; productTitle: string; detail: string }>;
}

/** Everything the model is given to write its analysis from. It contains no data that is not in the findings. */
export interface Digest {
  store: StoreInfo | null;
  scope: AuditScope;
  productsAnalysed: number;
  productsScored: number;
  partialData: boolean;
  score: { overall: number | null; products: number | null; inventory: number | null; seo: number | null };
  totals: { findings: number; critical: number; warning: number; info: number };
  /** Checks with findings, already in fix-first order. */
  checks: DigestCheck[];
}

const EXAMPLES_PER_CHECK = 5;

/**
 * Condenses the findings for the model: counts per check and a handful of
 * examples, never the whole catalogue. Its size depends on the number of
 * checks (at most 24), not on the number of products.
 */
export function buildDigest(input: {
  store: StoreInfo | null;
  scope: AuditScope;
  productsAnalysed: number;
  findings: readonly Finding[];
  score: HealthScore;
  priorities: readonly CheckSummary[];
}): Digest {
  const { store, scope, productsAnalysed, findings, score, priorities } = input;
  const count = (severity: string) => findings.filter((finding) => finding.severity === severity).length;

  return {
    store,
    scope,
    productsAnalysed,
    productsScored: score.productsScored,
    partialData: score.partial,
    score: {
      overall: score.overall,
      products: score.categories.products.score,
      inventory: score.categories.inventory.score,
      seo: score.categories.seo.score,
    },
    totals: { findings: findings.length, critical: count("critical"), warning: count("warning"), info: count("info") },
    checks: priorities.map((entry) => {
      const seen = new Set<string>();
      const examples: DigestCheck["examples"] = [];
      for (const finding of findings) {
        if (finding.checkId !== entry.checkId || seen.has(finding.productId)) continue;
        seen.add(finding.productId);
        examples.push({ productId: finding.productId, productTitle: finding.productTitle, detail: finding.message });
        if (examples.length === EXAMPLES_PER_CHECK) break;
      }
      return {
        checkId: entry.checkId,
        title: entry.title,
        category: entry.category,
        severity: entry.severity,
        affectedProducts: entry.affectedProducts,
        findings: entry.findings,
        standardFix: entry.recommendation,
        examples,
      };
    }),
  };
}
