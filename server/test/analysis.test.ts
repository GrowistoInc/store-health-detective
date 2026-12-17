import { describe, expect, it } from "vitest";
import {
  acceptAnalysis,
  createAuditSession,
  MAX_ANALYSIS_ATTEMPTS,
  performChecks,
  type AuditSession,
} from "../src/agent/auditSteps.js";
import type { Digest } from "../src/analysis/digest.js";
import { validateAnalysis } from "../src/analysis/grounding.js";
import type { AnalysisInput } from "../src/analysis/schema.js";
import { runChecks } from "../src/checks/engine.js";
import type { Product } from "../src/domain.js";
import { defaultConfig, makeProduct, makeVariant } from "./helpers.js";

const WHY = "Shoppers cannot judge a product they know nothing about.";
const HOW = "Open the product in Shopify admin and fill in the missing field.";

/** A session whose retrieval has finished with the given products. */
const sessionWith = (products: Product[], forcedScope: Parameters<typeof createAuditSession>[0] = null): AuditSession => {
  const session = createAuditSession(forcedScope);
  for (const product of products) session.retrieval.products.set(product.id, product);
  session.retrieval.complete = true;
  return session;
};

/** An analysis that explains every check in the digest, as a well-behaved model would. */
const analysisFor = (digest: Digest, overrides: Partial<AnalysisInput> = {}): AnalysisInput => ({
  summary: "The store has a small number of issues, and the most serious concern missing product descriptions.",
  priorityNotes: "Critical issues that stop a sale come first.",
  checks: digest.checks.map((check) => ({
    checkId: check.checkId,
    whyItMatters: WHY,
    howToFix: HOW,
    exampleProductIds: check.examples.slice(0, 1).map((example) => example.productId),
  })),
  improvements: [],
  ...overrides,
});

const catalogue = () => [
  makeProduct({ title: "Turmeric", descriptionText: "" }),
  makeProduct({ title: "Cumin", seoTitle: null, variants: [makeVariant({ inventoryQuantity: 2 })] }),
  makeProduct({ title: "Saffron" }),
];

describe("performChecks", () => {
  it("refuses to run before retrieval has ended", () => {
    const session = sessionWith(catalogue());
    session.retrieval.complete = false;
    expect(performChecks(session, "full", defaultConfig)).toMatchObject({ ok: false });
    expect(session.findings).toBeNull();
  });

  it("refuses to run with no products", () => {
    expect(performChecks(sessionWith([]), "full", defaultConfig)).toMatchObject({
      ok: false,
      text: expect.stringContaining("No products were retrieved"),
    });
  });

  it("returns a digest with counts, examples and the fix-first order", () => {
    const session = sessionWith(catalogue());
    const result = performChecks(session, "full", defaultConfig);
    const digest = JSON.parse(result.text) as Digest;

    expect(result.ok).toBe(true);
    expect(digest.productsAnalysed).toBe(3);
    expect(digest.totals).toEqual({ findings: 3, critical: 1, warning: 2, info: 0 });
    expect(digest.checks.map((check) => check.checkId)).toEqual([
      "product.description_missing",
      "inventory.low_stock",
      "seo.title_missing",
    ]);
    expect(digest.checks[0]).toMatchObject({ severity: "critical", affectedProducts: 1 });
    expect(digest.checks[0]!.examples[0]).toMatchObject({ productTitle: "Turmeric" });
    expect(session.findings).toHaveLength(3);
  });

  it("uses the agent's scope when none is fixed", () => {
    const session = sessionWith(catalogue());
    const digest = JSON.parse(performChecks(session, "seo", defaultConfig).text) as Digest;
    expect(session.scope).toBe("seo");
    expect(digest.checks.map((check) => check.checkId)).toEqual(["seo.title_missing"]);
    expect(digest.score.products).toBeNull();
  });

  it("keeps a fixed scope whatever the agent asks for, and says so", () => {
    const session = sessionWith(catalogue(), "inventory");
    const result = performChecks(session, "full", defaultConfig);
    expect(session.scope).toBe("inventory");
    expect(result.text).toContain('fixed to "inventory"');
  });

  it("marks the digest as partial when retrieval was stopped early", () => {
    const session = sessionWith(catalogue());
    session.retrieval.complete = false;
    session.retrieval.stopped = true;
    const digest = JSON.parse(performChecks(session, "full", defaultConfig).text) as Digest;
    expect(digest.partialData).toBe(true);
  });

  it("gives at most five examples per check, one per product", () => {
    const many = Array.from({ length: 8 }, () =>
      makeProduct({ variants: [makeVariant({ sku: null }), makeVariant({ sku: null })] }),
    );
    const digest = JSON.parse(performChecks(sessionWith(many), "products", defaultConfig).text) as Digest;
    const examples = digest.checks[0]!.examples;
    expect(digest.checks[0]).toMatchObject({ affectedProducts: 8, findings: 16 });
    expect(examples).toHaveLength(5);
    expect(new Set(examples.map((example) => example.productId)).size).toBe(5);
  });

  it("does not grow with the size of the catalogue", () => {
    const size = (count: number) =>
      performChecks(sessionWith(Array.from({ length: count }, () => makeProduct({ vendor: "" }))), "full", defaultConfig)
        .text.length;
    expect(size(500)).toBeLessThan(size(10) * 1.2);
  });
});

describe("validateAnalysis", () => {
  const products = catalogue();
  const findings = runChecks(products, defaultConfig);
  const digest = JSON.parse(performChecks(sessionWith(products), "full", defaultConfig).text) as Digest;

  it("accepts an analysis that covers every check with real IDs", () => {
    expect(validateAnalysis(analysisFor(digest), findings)).toEqual([]);
  });

  it("rejects a check that was not found", () => {
    const analysis = analysisFor(digest);
    analysis.checks.push({ checkId: "product.price_too_high", whyItMatters: WHY, howToFix: HOW, exampleProductIds: [] });
    expect(validateAnalysis(analysis, findings)).toEqual([expect.stringContaining('"product.price_too_high" is not a check')]);
  });

  it("rejects a missing check", () => {
    const analysis = analysisFor(digest);
    analysis.checks.pop();
    expect(validateAnalysis(analysis, findings)).toEqual([expect.stringContaining("has no entry")]);
  });

  it("rejects a check explained twice", () => {
    const analysis = analysisFor(digest);
    analysis.checks.push({ ...analysis.checks[0]! });
    expect(validateAnalysis(analysis, findings)).toEqual([expect.stringContaining("more than once")]);
  });

  it("rejects an invented product ID", () => {
    const analysis = analysisFor(digest);
    analysis.checks[0]!.exampleProductIds = ["gid://shopify/Product/999999999"];
    expect(validateAnalysis(analysis, findings)).toEqual([expect.stringContaining("is not affected by")]);
  });

  it("rejects a real product cited under a check it does not have", () => {
    const analysis = analysisFor(digest);
    // Saffron is healthy; Turmeric has only the description problem.
    analysis.checks.find((entry) => entry.checkId === "seo.title_missing")!.exampleProductIds = [products[0]!.id];
    expect(validateAnalysis(analysis, findings)).toHaveLength(1);
  });

  it("rejects an invented ID written into a sentence", () => {
    const analysis = analysisFor(digest, {
      summary: "The worst case is gid://shopify/Product/424242, which has no description at all and needs attention.",
    });
    expect(validateAnalysis(analysis, findings)).toEqual([expect.stringContaining("does not appear in the findings")]);
  });

  it("accepts a real ID written into a sentence", () => {
    const analysis = analysisFor(digest, { priorityNotes: `Start with ${products[0]!.id}.` });
    expect(validateAnalysis(analysis, findings)).toEqual([]);
  });

  it("accepts an empty analysis for a store with no findings", () => {
    const analysis = analysisFor({ ...digest, checks: [] });
    expect(validateAnalysis(analysis, [])).toEqual([]);
  });
});

describe("acceptAnalysis", () => {
  const ready = () => {
    const session = sessionWith(catalogue());
    const digest = JSON.parse(performChecks(session, "full", defaultConfig).text) as Digest;
    return { session, digest };
  };

  it("requires the checks to have run", () => {
    const session = sessionWith(catalogue());
    expect(acceptAnalysis(session, {}, defaultConfig)).toMatchObject({
      ok: false,
      text: expect.stringContaining("Call run_health_checks first"),
    });
    expect(session.analysisAttempts).toBe(0);
  });

  it("stores a valid analysis with the model and the time", () => {
    const { session, digest } = ready();
    expect(acceptAnalysis(session, analysisFor(digest), defaultConfig).ok).toBe(true);
    expect(session.analysis).toMatchObject({ model: defaultConfig.model, checks: expect.any(Array) });
    expect(session.analysis?.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("explains what to correct and how many attempts remain", () => {
    const { session, digest } = ready();
    const bad = analysisFor(digest);
    bad.checks.pop();
    const result = acceptAnalysis(session, bad, defaultConfig);
    expect(result.ok).toBe(false);
    expect(result.text).toContain("has no entry");
    expect(result.text).toContain("2 attempts left");
    expect(session.analysis).toBeNull();
  });

  it("rejects an analysis of the wrong shape and names the field", () => {
    const { session } = ready();
    const result = acceptAnalysis(session, { summary: "short" }, defaultConfig);
    expect(result.ok).toBe(false);
    expect(result.text).toContain("wrong shape");
    expect(result.text).toContain("summary");
  });

  it("accepts a corrected analysis on a later attempt", () => {
    const { session, digest } = ready();
    acceptAnalysis(session, { summary: "short" }, defaultConfig);
    expect(acceptAnalysis(session, analysisFor(digest), defaultConfig).ok).toBe(true);
    expect(session.analysisAttempts).toBe(2);
  });

  it("stops accepting after the last attempt", () => {
    const { session, digest } = ready();
    for (let attempt = 0; attempt < MAX_ANALYSIS_ATTEMPTS; attempt += 1) {
      acceptAnalysis(session, { summary: "short" }, defaultConfig);
    }
    const result = acceptAnalysis(session, analysisFor(digest), defaultConfig);
    expect(result).toMatchObject({ ok: false, text: expect.stringContaining("No further submissions") });
    expect(session.analysis).toBeNull();
  });

  it("does not replace an analysis that was already accepted", () => {
    const { session, digest } = ready();
    acceptAnalysis(session, analysisFor(digest), defaultConfig);
    const first = session.analysis;
    acceptAnalysis(session, analysisFor(digest, { summary: "A different summary that is long enough to pass validation." }), defaultConfig);
    expect(session.analysis).toBe(first);
  });
});
