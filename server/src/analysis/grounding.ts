import type { Finding } from "../domain.js";
import type { AnalysisInput } from "./schema.js";

const SHOPIFY_ID = /gid:\/\/shopify\/[A-Za-z]+\/\d+/g;

/**
 * Checks that the AI's analysis refers only to things the audit found.
 * Returns the problems, worded so the model can correct them; an empty list
 * means the analysis is accepted.
 *
 * What this guarantees: every check and every product ID named in the
 * analysis exists in the findings, and every check found is explained once.
 * What it cannot guarantee: that free-text sentences are accurate. That is
 * why the report shows counts and product lists from code beside the AI text.
 */
export function validateAnalysis(analysis: AnalysisInput, findings: readonly Finding[]): string[] {
  const problems: string[] = [];

  const productsByCheck = new Map<string, Set<string>>();
  const knownIds = new Set<string>();
  for (const finding of findings) {
    const products = productsByCheck.get(finding.checkId) ?? new Set<string>();
    products.add(finding.productId);
    productsByCheck.set(finding.checkId, products);
    knownIds.add(finding.productId);
    if (finding.variantId) knownIds.add(finding.variantId);
  }

  const explained = new Set<string>();
  for (const entry of analysis.checks) {
    const affected = productsByCheck.get(entry.checkId);
    if (!affected) {
      problems.push(`checks: "${entry.checkId}" is not a check in the digest. Remove it or copy a checkId exactly.`);
      continue;
    }
    if (explained.has(entry.checkId)) {
      problems.push(`checks: "${entry.checkId}" appears more than once. Keep one entry.`);
    }
    explained.add(entry.checkId);

    for (const productId of entry.exampleProductIds) {
      if (!affected.has(productId)) {
        problems.push(
          `checks: product "${productId}" is not affected by "${entry.checkId}". Use only IDs from that check's examples.`,
        );
      }
    }
  }

  for (const checkId of productsByCheck.keys()) {
    if (!explained.has(checkId)) problems.push(`checks: "${checkId}" is in the digest but has no entry. Add one.`);
  }

  // IDs written into sentences must also be real.
  const prose = [
    analysis.summary,
    analysis.priorityNotes,
    ...analysis.improvements,
    ...analysis.checks.flatMap((entry) => [entry.whyItMatters, entry.howToFix]),
  ].join("\n");
  for (const id of new Set(prose.match(SHOPIFY_ID) ?? [])) {
    if (!knownIds.has(id)) problems.push(`text: "${id}" does not appear in the findings. Remove it.`);
  }

  return problems;
}
