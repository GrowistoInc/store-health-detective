import { CATEGORIES, type Finding, type Report } from "../domain.js";

const CATEGORY_LABEL = { products: "Products", inventory: "Inventory", seo: "SEO" } as const;
const SEVERITY_LABEL = { critical: "Critical", warning: "Warning", info: "Info" } as const;

/** Store text goes into tables and lists, so characters with meaning in Markdown are neutralised. */
const escape = (text: string): string =>
  text.replace(/\r?\n/g, " ").replace(/([\\|`*_<>[\]])/g, "\\$1").trim();

const shortId = (gid: string): string => gid.slice(gid.lastIndexOf("/") + 1);
const showScore = (score: number | null): string => (score === null ? "not scored" : `${score} / 100`);

function findingLine(finding: Finding): string {
  const product = `**${escape(finding.productTitle) || "(untitled product)"}** (product ${shortId(finding.productId)})`;
  const variant =
    finding.variantId && finding.variantTitle && finding.variantTitle !== "Default Title"
      ? `, variant "${escape(finding.variantTitle)}" (${shortId(finding.variantId)})`
      : "";
  return `- ${product}${variant}: ${escape(finding.message)}`;
}

/** The report as a document a person can read from top to bottom. */
export function renderMarkdown(report: Report): string {
  const { meta, totals, score, priorities, analysis } = report;
  const lines: string[] = [];
  const add = (...text: string[]): void => void lines.push(...text);

  const store = meta.store ? `${meta.store.name} (${meta.store.domain})` : "Unknown store";
  add(`# Store health report: ${escape(store)}`, "");
  add(
    `Audit scope: ${report.scope}. Status: ${meta.status}. Generated ${report.generatedAt.slice(0, 16).replace("T", " ")} UTC.`,
    "",
  );

  add("## Overview", "");
  add("| | |", "|---|---|");
  add(`| Health score | **${showScore(score.overall)}**${score.partial ? " (partial data)" : ""} |`);
  add(`| Products analysed | ${totals.productsAnalysed} |`);
  add(`| Products scored | ${score.productsScored} |`);
  add(`| Issues found | ${totals.findings} |`);
  add(`| Critical | ${totals.bySeverity.critical} |`);
  add(`| Warnings | ${totals.bySeverity.warning} |`);
  add(`| Informational | ${totals.bySeverity.info} |`, "");

  add("| Category | Score | Issues |", "|---|---|---|");
  for (const category of CATEGORIES) {
    add(`| ${CATEGORY_LABEL[category]} | ${showScore(score.categories[category].score)} | ${totals.byCategory[category]} |`);
  }
  add("");

  if (analysis) {
    add("## Summary (AI-generated)", "", analysis.summary.trim(), "");
  }

  if (priorities.length === 0) {
    add("## Issues", "", "No issues were found by the checks that ran.", "");
  } else {
    add("## What to fix first", "");
    add("The order is fixed by rule: severity, then number of products affected, then category weight.", "");
    add("| # | Issue | Severity | Category | Products |", "|---|---|---|---|---|");
    priorities.forEach((entry, index) => {
      add(
        `| ${index + 1} | ${escape(entry.title)} | ${SEVERITY_LABEL[entry.severity]} | ${CATEGORY_LABEL[entry.category]} | ${entry.affectedProducts} |`,
      );
    });
    add("");
    if (analysis?.priorityNotes.trim()) {
      add(`*AI-generated note on this order:* ${analysis.priorityNotes.trim()}`, "");
    }

    add("## Issues in detail", "");
    const explained = new Map((analysis?.checks ?? []).map((entry) => [entry.checkId, entry]));
    for (const entry of priorities) {
      const affected = report.findings.filter((finding) => finding.checkId === entry.checkId);
      add(`### ${escape(entry.title)}`, "");
      add(
        `${SEVERITY_LABEL[entry.severity]} · ${CATEGORY_LABEL[entry.category]} · ${entry.affectedProducts} product(s), ${entry.findings} finding(s)`,
        "",
      );
      add(`**Recommended fix:** ${entry.recommendation}`, "");
      const explanation = explained.get(entry.checkId);
      if (explanation) {
        add(`**Why it matters (AI-generated):** ${explanation.whyItMatters.trim()}`, "");
        add(`**How to fix it (AI-generated):** ${explanation.howToFix.trim()}`, "");
      }
      add("Affected:", "", ...affected.map(findingLine), "");
    }
  }

  if (analysis && analysis.improvements.length > 0) {
    add("## Further improvements (AI-generated)", "", ...analysis.improvements.map((item) => `- ${item.trim()}`), "");
  }

  add("## Notes", "", ...report.notes.map((note) => `- ${note}`), "");

  if (meta.errors.length > 0) {
    add("## Problems during the audit", "", ...meta.errors.map((error) => `- ${escape(error)}`), "");
  }

  add("## Settings used", "");
  add(`- Minimum description length: ${report.settings.minDescriptionLength} characters`);
  add(`- Low-stock threshold: ${report.settings.lowStockThreshold}`);
  add(`- SEO title length guideline: ${report.settings.seoTitleLength.min}–${report.settings.seoTitleLength.max} characters`);
  add(
    `- Meta description length guideline: ${report.settings.seoDescriptionLength.min}–${report.settings.seoDescriptionLength.max} characters`,
    "",
  );

  return lines.join("\n");
}
