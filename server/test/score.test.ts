import { describe, expect, it } from "vitest";
import { runChecks } from "../src/checks/engine.js";
import { parseConfig } from "../src/config/schema.js";
import type { Product } from "../src/domain.js";
import { buildPriorities, computeScore } from "../src/scoring/score.js";
import { defaultConfig, makeProduct, makeVariant } from "./helpers.js";

const score = (products: Product[], config = defaultConfig, scope: Parameters<typeof runChecks>[2] = "full") =>
  computeScore({ products, findings: runChecks(products, config, scope), config, scope });

const soldOut = () => [makeVariant({ inventoryQuantity: 0 })];

describe("health score", () => {
  it("is 100 for a catalogue with no findings", () => {
    const result = score([makeProduct(), makeProduct()]);
    expect(result.overall).toBe(100);
    expect(result.categories.products).toEqual({ score: 100, findings: 0 });
    expect(result.productsScored).toBe(2);
    expect(result.partial).toBe(false);
  });

  it("matches a hand calculation", () => {
    // Four active products.
    //   products:  1 of 4 without description  -> critical 1.0 × 0.25 = 0.25
    //              2 of 4 without vendor       -> info     0.1 × 0.50 = 0.05   penalty 0.30 -> 70
    //   inventory: 2 of 4 out of stock         -> critical 1.0 × 0.50 = 0.50   penalty 0.50 -> 50
    //   seo:       4 of 4 without SEO title    -> warning  0.4 × 1.00 = 0.40   penalty 0.40 -> 60
    //   overall:   0.4 × 70 + 0.3 × 50 + 0.3 × 60 = 28 + 15 + 18 = 61
    const products = [
      makeProduct({ descriptionText: "", vendor: "", seoTitle: null, variants: soldOut() }),
      makeProduct({ vendor: "", seoTitle: null, variants: soldOut() }),
      makeProduct({ seoTitle: null }),
      makeProduct({ seoTitle: null }),
    ];
    const result = score(products);
    expect(result.categories.products.score).toBe(70);
    expect(result.categories.inventory.score).toBe(50);
    expect(result.categories.seo.score).toBe(60);
    expect(result.overall).toBe(61);
  });

  it("counts a product once per check however many variants are affected", () => {
    const oneVariant = score([makeProduct({ variants: soldOut() }), makeProduct()]);
    const threeVariants = score([
      makeProduct({ variants: [...soldOut(), ...soldOut(), ...soldOut()] }),
      makeProduct(),
    ]);
    expect(threeVariants.categories.inventory.score).toBe(50);
    expect(threeVariants.categories.inventory.score).toBe(oneVariant.categories.inventory.score);
    expect(threeVariants.categories.inventory.findings).toBe(3);
  });

  it("never drops a category below 0", () => {
    const broken = () =>
      makeProduct({ title: "", descriptionText: "", mediaCount: 0, featuredMediaAlt: null, vendor: "" });
    expect(score([broken(), broken()]).categories.products.score).toBe(0);
  });

  it("leaves draft and archived products out of the score but keeps their findings", () => {
    const products = [makeProduct(), makeProduct({ status: "DRAFT", descriptionText: "" })];
    const result = score(products);
    expect(result.productsScored).toBe(1);
    expect(result.categories.products.score).toBe(100);
    expect(result.categories.products.findings).toBe(2);
  });

  it("scores inactive products when the config asks for it", () => {
    const config = parseConfig({ scoring: { includeInactiveProducts: true } });
    const products = [makeProduct(), makeProduct({ status: "ARCHIVED", descriptionText: "" })];
    const result = score(products, config);
    expect(result.productsScored).toBe(2);
    // description missing: 1.0 × 0.5; not active: 0.1 × 0.5 -> penalty 0.55 -> 45
    expect(result.categories.products.score).toBe(45);
  });

  it("uses the configured severity weights", () => {
    const config = parseConfig({ scoring: { severityWeights: { warning: 1 } } });
    const products = [makeProduct({ seoTitle: null }), makeProduct()];
    expect(score(products, config).categories.seo.score).toBe(50);
    expect(score(products).categories.seo.score).toBe(80);
  });

  it("scores only the audited category in a single-category audit", () => {
    const products = [makeProduct({ seoTitle: null, descriptionText: "" }), makeProduct()];
    const result = score(products, defaultConfig, "seo");
    expect(result.categories.seo.score).toBe(80);
    expect(result.categories.products.score).toBeNull();
    expect(result.categories.inventory.score).toBeNull();
    expect(result.overall).toBe(80);
  });

  it("gives no score when there is nothing to score", () => {
    const empty = score([]);
    expect(empty.overall).toBeNull();
    expect(empty.productsScored).toBe(0);
    expect(score([makeProduct({ status: "DRAFT" })]).overall).toBeNull();
  });

  it("carries the partial-data flag", () => {
    const products = [makeProduct()];
    const result = computeScore({ products, findings: [], config: defaultConfig, partial: true });
    expect(result.partial).toBe(true);
  });
});

describe("fix-first order", () => {
  it("ranks by severity, then products affected, then category weight", () => {
    const products = [
      // critical on 1 product
      makeProduct({ descriptionText: "" }),
      // warning (seo, weight 0.3) on 2 products
      makeProduct({ seoDescription: null }),
      makeProduct({ seoDescription: null }),
      // warning (inventory, weight 0.3) on 3 products
      makeProduct({ variants: [makeVariant({ inventoryQuantity: 2 })] }),
      makeProduct({ variants: [makeVariant({ inventoryQuantity: 2 })] }),
      makeProduct({ variants: [makeVariant({ inventoryQuantity: 2 })] }),
      // info on 4 products
      makeProduct({ tags: [] }),
      makeProduct({ tags: [] }),
      makeProduct({ tags: [] }),
      makeProduct({ tags: [] }),
    ];
    const priorities = buildPriorities(runChecks(products, defaultConfig), defaultConfig);
    expect(priorities.map((entry) => [entry.checkId, entry.affectedProducts])).toEqual([
      ["product.description_missing", 1],
      ["inventory.low_stock", 3],
      ["seo.description_missing", 2],
      ["product.tags_missing", 4],
    ]);
  });

  it("breaks a tie on products affected by category weight", () => {
    const products = [makeProduct({ seoTitle: null }), makeProduct({ variants: [makeVariant({ sku: null })] })];
    const priorities = buildPriorities(runChecks(products, defaultConfig), defaultConfig);
    // Both are warnings on one product; products (0.4) outranks seo (0.3).
    expect(priorities.map((entry) => entry.checkId)).toEqual(["product.variant_sku_missing", "seo.title_missing"]);
  });

  it("counts products and findings separately and carries the check's text", () => {
    const product = makeProduct({ variants: [makeVariant({ sku: null }), makeVariant({ sku: null })] });
    const [entry] = buildPriorities(runChecks([product], defaultConfig), defaultConfig);
    expect(entry).toMatchObject({
      checkId: "product.variant_sku_missing",
      title: "Variant without SKU",
      category: "products",
      severity: "warning",
      affectedProducts: 1,
      findings: 2,
    });
  });

  it("is empty when there are no findings", () => {
    expect(buildPriorities([], defaultConfig)).toEqual([]);
  });
});
