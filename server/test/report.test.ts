import { describe, expect, it } from "vitest";
import { runChecks } from "../src/checks/engine.js";
import { parseConfig } from "../src/config/schema.js";
import type { AiAnalysis, AuditScope, Product, RunMeta } from "../src/domain.js";
import { buildReport } from "../src/report/build.js";
import { csvCell, renderCsv } from "../src/report/csv.js";
import { renderMarkdown } from "../src/report/markdown.js";
import { computeScore } from "../src/scoring/score.js";
import { defaultConfig, makeProduct, makeVariant } from "./helpers.js";

const meta = (overrides: Partial<RunMeta> = {}): RunMeta => ({
  runId: "20261216-120000-abcdef",
  scope: "full",
  request: "Analyse my store",
  status: "completed",
  startedAt: "2026-12-16T12:00:00.000Z",
  finishedAt: "2026-12-16T12:00:10.000Z",
  store: { name: "Authentic Masala", domain: "authentic-masala.myshopify.com", currency: "INR" },
  productsExpected: 3,
  productsFetched: 3,
  pagesFetched: 1,
  costUsd: 0.05,
  turns: 5,
  errors: [],
  ...overrides,
});

const analysis: AiAnalysis = {
  summary: "Most products are in good shape, but one has no description.",
  priorityNotes: "Descriptions come first because they block sales.",
  checks: [
    {
      checkId: "product.description_missing",
      whyItMatters: "Shoppers need to know what they are buying.",
      howToFix: "Write a description in the product editor.",
      exampleProductIds: [],
    },
  ],
  improvements: ["Add size charts."],
  model: "claude-opus-5-5",
  generatedAt: "2026-12-16T12:00:09.000Z",
};

const reportFor = (
  products: Product[],
  options: { scope?: AuditScope; meta?: Partial<RunMeta>; analysis?: AiAnalysis | null; config?: typeof defaultConfig } = {},
) => {
  const config = options.config ?? defaultConfig;
  const scope = options.scope ?? "full";
  const findings = runChecks(products, config, scope);
  const runMeta = meta({ scope, ...options.meta });
  const score = computeScore({ products, findings, config, scope, partial: runMeta.status !== "completed" });
  return buildReport({ meta: runMeta, scope, products, findings, score, config, analysis: options.analysis ?? null });
};

const catalogue = () => [
  makeProduct({ title: "Turmeric", descriptionText: "" }),
  makeProduct({ title: "Cumin", seoTitle: null, variants: [makeVariant({ title: "250g", inventoryQuantity: 2 })] }),
  makeProduct({ title: "Saffron" }),
];

describe("buildReport", () => {
  it("counts findings by severity and category, and the totals agree", () => {
    const report = reportFor(catalogue());
    expect(report.totals).toEqual({
      productsAnalysed: 3,
      findings: 3,
      bySeverity: { critical: 1, warning: 2, info: 0 },
      byCategory: { products: 1, inventory: 1, seo: 1 },
    });
    const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
    expect(sum(report.totals.bySeverity)).toBe(report.findings.length);
    expect(sum(report.totals.byCategory)).toBe(report.findings.length);
  });

  it("gives every finding a product name, an ID, a description and a fix", () => {
    for (const finding of reportFor(catalogue()).findings) {
      expect(finding.productTitle).not.toBe("");
      expect(finding.productId).toMatch(/^gid:\/\/shopify\/Product\/\d+$/);
      expect(finding.message).not.toBe("");
      expect(finding.recommendation).not.toBe("");
    }
  });

  it("lists priorities that cover exactly the checks with findings", () => {
    const report = reportFor(catalogue());
    expect(report.priorities.map((entry) => entry.checkId).sort()).toEqual(
      [...new Set(report.findings.map((finding) => finding.checkId))].sort(),
    );
    expect(report.priorities[0]?.severity).toBe("critical");
  });

  it("records the settings it was produced with", () => {
    const config = parseConfig({ inventory: { lowStockThreshold: 9 } });
    expect(reportFor(catalogue(), { config }).settings.lowStockThreshold).toBe(9);
  });

  it("says whether AI text is present", () => {
    expect(reportFor(catalogue()).notes.join(" ")).toContain("contains no AI-written analysis");
    expect(reportFor(catalogue(), { analysis }).notes.join(" ")).toContain("written by an AI model");
  });

  it("explains partial data, a single-category scope and unscored products", () => {
    const products = [...catalogue(), makeProduct({ status: "DRAFT" })];
    const notes = reportFor(products, { scope: "seo", meta: { status: "partial", productsExpected: 40 } }).notes.join(" ");
    expect(notes).toContain("Partial data: 4 of 40 products were read");
    expect(notes).toContain("This was a seo audit");
    expect(notes).toContain("1 draft or archived product(s)");
    expect(notes).toContain("guidelines, not rules");
  });

  it("omits notes that do not apply", () => {
    const notes = reportFor([makeProduct()]).notes.join(" ");
    expect(notes).not.toContain("Partial data");
    expect(notes).not.toContain("SEO length");
    expect(notes).not.toContain("draft or archived");
  });
});

describe("renderCsv", () => {
  it("writes a header and one row per finding", () => {
    const report = reportFor(catalogue());
    const lines = renderCsv(report).replace("﻿", "").trimEnd().split("\r\n");
    expect(lines).toHaveLength(report.findings.length + 1);
    expect(lines[0]).toBe(
      "severity,category,check_id,check,product_title,product_id,variant_title,variant_id,issue,recommended_fix",
    );
    expect(lines[1]).toContain('"critical","products","product.description_missing","Missing description","Turmeric"');
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell('Salt, "pink"\nfine')).toBe('"Salt, ""pink""\nfine"');
    expect(csvCell(null)).toBe('""');
  });

  it.each(["=HYPERLINK(\"http://x\")", "+1", "-1", "@SUM(A1)"])("stops %s from running as a formula", (value) => {
    expect(csvCell(value).startsWith(`"'`)).toBe(true);
  });

  it("keeps a malicious product title as text", () => {
    const csv = renderCsv(reportFor([makeProduct({ title: "=cmd|' /C calc'!A0", vendor: "" })]));
    expect(csv).toContain(`"'=cmd|' /C calc'!A0"`);
  });
});

describe("renderMarkdown", () => {
  it("shows the store, the score and the totals", () => {
    const markdown = renderMarkdown(reportFor(catalogue()));
    expect(markdown).toContain("# Store health report: Authentic Masala (authentic-masala.myshopify.com)");
    expect(markdown).toMatch(/\| Health score \| \*\*\d+ \/ 100\*\* \|/);
    expect(markdown).toContain("| Issues found | 3 |");
    expect(markdown).toContain("| Critical | 1 |");
  });

  it("lists each affected product with its ID, and the variant where relevant", () => {
    const report = reportFor(catalogue());
    const markdown = renderMarkdown(report);
    const turmericId = report.findings[0]!.productId.split("/").pop();
    expect(markdown).toContain(`**Turmeric** (product ${turmericId})`);
    expect(markdown).toContain('variant "250g"');
  });

  it("labels every piece of AI text and keeps it out when there is none", () => {
    const withAi = renderMarkdown(reportFor(catalogue(), { analysis }));
    expect(withAi).toContain("## Summary (AI-generated)");
    expect(withAi).toContain("**Why it matters (AI-generated):** Shoppers need to know");
    expect(withAi).toContain("## Further improvements (AI-generated)");

    const without = renderMarkdown(reportFor(catalogue()));
    expect(without).not.toContain("AI-generated");
    expect(without).toContain("**Recommended fix:**");
  });

  it("says so when nothing was found", () => {
    expect(renderMarkdown(reportFor([makeProduct()]))).toContain("No issues were found by the checks that ran.");
  });

  it("shows unaudited categories as not scored", () => {
    expect(renderMarkdown(reportFor(catalogue(), { scope: "seo" }))).toContain("| Products | not scored |");
  });

  it("neutralises Markdown in store text", () => {
    const markdown = renderMarkdown(reportFor([makeProduct({ title: "Chilli | *Hot* <b>", vendor: "" })]));
    expect(markdown).toContain("Chilli \\| \\*Hot\\* \\<b\\>");
  });

  it("reports problems that occurred during the audit", () => {
    const markdown = renderMarkdown(reportFor(catalogue(), { meta: { status: "partial", errors: ["Page 2: timeout"] } }));
    expect(markdown).toContain("## Problems during the audit");
    expect(markdown).toContain("(partial data)");
  });
});
