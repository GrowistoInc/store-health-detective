import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRetrievalState, handleProductsPage } from "../src/agent/retrieval.js";
import { runChecks } from "../src/checks/engine.js";
import { computeScore } from "../src/scoring/score.js";
import { defaultConfig } from "./helpers.js";

/**
 * Replays a real page captured from the development store by the PostToolUse
 * hook (17 demo products). It proves the whole deterministic path on real
 * Shopify data without a network or a model. If Shopify's response shape
 * drifts, record a new page and this test shows what changed.
 */
const recorded = readFileSync(path.join(import.meta.dirname, "fixtures/products-page-1.json"), "utf8");

const replay = () => {
  const state = createRetrievalState();
  const outcome = handleProductsPage(recorded, state, defaultConfig);
  const products = [...state.products.values()];
  const findings = runChecks(products, defaultConfig);
  return { state, outcome, products, findings };
};

describe("replay of a recorded store page", () => {
  it("validates and stores every product", () => {
    const { state, outcome, products } = replay();
    expect(outcome.ok).toBe(true);
    expect(products).toHaveLength(17);
    expect(state.complete).toBe(true);
  });

  it("finds the problems the demo products are named after", () => {
    const { findings } = replay();
    const titlesFor = (checkId: string) =>
      [...new Set(findings.filter((finding) => finding.checkId === checkId).map((finding) => finding.productTitle))].sort();

    expect(titlesFor("inventory.out_of_stock")).toEqual(["The Out of Stock Snowboard"]);
    expect(titlesFor("product.not_active")).toEqual(["The Archived Snowboard", "The Draft Snowboard"]);
    expect(titlesFor("product.no_images")).toEqual(["The Minimal Snowboard"]);
    expect(titlesFor("inventory.tracking_disabled")).toContain("The Inventory Not Tracked Snowboard");
  });

  it("does not report the gift card or the untracked product as out of stock", () => {
    const { findings } = replay();
    const outOfStock = findings.filter((finding) => finding.checkId === "inventory.out_of_stock");
    expect(outOfStock.map((finding) => finding.productTitle)).not.toContain("Gift Card");
    expect(outOfStock.map((finding) => finding.productTitle)).not.toContain("The Inventory Not Tracked Snowboard");
    expect(findings.filter((finding) => finding.productTitle === "Gift Card" && finding.category === "inventory")).toEqual([]);
  });

  it("gives the same totals and score as the live run that recorded it", () => {
    const { products, findings } = replay();
    const count = (severity: string) => findings.filter((finding) => finding.severity === severity).length;
    expect([findings.length, count("critical"), count("warning"), count("info")]).toEqual([82, 17, 53, 12]);

    const score = computeScore({ products, findings, config: defaultConfig });
    expect(score.productsScored).toBe(15);
    expect(score.overall).toBe(36);
    expect([score.categories.products.score, score.categories.inventory.score, score.categories.seo.score]).toEqual([
      0, 93, 28,
    ]);
  });
});
