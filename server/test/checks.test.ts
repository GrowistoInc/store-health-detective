import { describe, expect, it } from "vitest";
import { runChecks } from "../src/checks/engine.js";
import { ALL_CHECKS } from "../src/checks/registry.js";
import { parseConfig } from "../src/config/schema.js";
import type { Product } from "../src/domain.js";
import { defaultConfig, makeProduct, makeVariant } from "./helpers.js";

/** Check ids raised for the first product of the list. */
const idsFor = (products: Product[], config = defaultConfig): string[] =>
  runChecks(products, config)
    .filter((finding) => finding.productId === products[0]!.id)
    .map((finding) => finding.checkId);

/** One product (or catalogue) that should trigger each check. */
const failingCases: Record<string, () => Product[]> = {
  "product.title_missing": () => [makeProduct({ title: "   " })],
  "product.description_missing": () => [makeProduct({ descriptionText: "" })],
  "product.description_short": () => [makeProduct({ descriptionText: "Too short." })],
  "product.no_images": () => [makeProduct({ mediaCount: 0, featuredMediaAlt: null })],
  "product.image_alt_missing": () => [makeProduct({ featuredMediaAlt: null })],
  "product.vendor_missing": () => [makeProduct({ vendor: "" })],
  "product.type_missing": () => [makeProduct({ productType: "" })],
  "product.tags_missing": () => [makeProduct({ tags: [] })],
  "product.variant_sku_missing": () => [makeProduct({ variants: [makeVariant({ sku: null })] })],
  "product.variant_price_zero": () => [makeProduct({ variants: [makeVariant({ price: 0 })] })],
  "product.not_active": () => [makeProduct({ status: "DRAFT" })],
  "product.not_on_online_store": () => [makeProduct({ publishedAt: null })],
  "product.variants_partial": () => [makeProduct({ variantsComplete: false, variantsCount: 30 })],
  "inventory.out_of_stock": () => [makeProduct({ variants: [makeVariant({ inventoryQuantity: 0 })] })],
  "inventory.low_stock": () => [makeProduct({ variants: [makeVariant({ inventoryQuantity: 3 })] })],
  "inventory.tracking_disabled": () => [
    makeProduct({ variants: [makeVariant({ tracked: false, inventoryQuantity: 0 })] }),
  ],
  "inventory.negative_quantity": () => [makeProduct({ variants: [makeVariant({ inventoryQuantity: -2 })] })],
  "inventory.oversell_allowed": () => [
    makeProduct({ variants: [makeVariant({ inventoryQuantity: 0, inventoryPolicy: "CONTINUE" })] }),
  ],
  "inventory.total_mismatch": () => [makeProduct({ totalInventory: 99 })],
  "seo.title_missing": () => [makeProduct({ seoTitle: null })],
  "seo.description_missing": () => [makeProduct({ seoDescription: null })],
  "seo.title_length": () => [makeProduct({ seoTitle: "Short" })],
  "seo.description_length": () => [makeProduct({ seoDescription: "Short" })],
  "seo.title_duplicate": () => [
    makeProduct({ seoTitle: "Garam Masala Spice Blend 100g Pack" }),
    makeProduct({ seoTitle: "  garam masala  spice blend 100G pack " }),
  ],
};

describe("every check", () => {
  it("passes a healthy product", () => {
    expect(runChecks([makeProduct()], defaultConfig)).toEqual([]);
  });

  it("has a failing case in this test file", () => {
    expect(Object.keys(failingCases).sort()).toEqual(ALL_CHECKS.map((check) => check.id).sort());
  });

  it.each(Object.entries(failingCases))("%s fires on its failing case", (checkId, build) => {
    expect(idsFor(build())).toContain(checkId);
  });

  it("has a unique id, a title and a recommendation", () => {
    const ids = ALL_CHECKS.map((check) => check.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const check of ALL_CHECKS) {
      expect(check.id.startsWith(`${check.category === "products" ? "product" : check.category}.`)).toBe(true);
      expect(check.title.length).toBeGreaterThan(0);
      expect(check.recommendation.length).toBeGreaterThan(0);
    }
  });
});

describe("product checks", () => {
  it("treats the description minimum as inclusive", () => {
    const config = parseConfig({ products: { minDescriptionLength: 20 } });
    expect(idsFor([makeProduct({ descriptionText: "x".repeat(19) })], config)).toEqual(["product.description_short"]);
    expect(idsFor([makeProduct({ descriptionText: "x".repeat(20) })], config)).toEqual([]);
  });

  it("reports an empty description as missing, not also as short", () => {
    expect(idsFor([makeProduct({ descriptionText: "  " })])).toEqual(["product.description_missing"]);
  });

  it("reports a product without images once, not also for alt text", () => {
    expect(idsFor([makeProduct({ mediaCount: 0, featuredMediaAlt: null })])).toEqual(["product.no_images"]);
  });

  it("raises one SKU finding per variant and names the variant", () => {
    const small = makeVariant({ title: "Small", sku: null });
    const large = makeVariant({ title: "Large", sku: "" });
    const findings = runChecks([makeProduct({ variants: [small, large, makeVariant()] })], defaultConfig);
    expect(findings.map((finding) => finding.variantTitle).sort()).toEqual(["Large", "Small"]);
    expect(findings.every((finding) => finding.checkId === "product.variant_sku_missing")).toBe(true);
  });

  it("does not ask gift cards for a SKU", () => {
    const giftCard = makeProduct({ isGiftCard: true, variants: [makeVariant({ sku: null })] });
    expect(idsFor([giftCard])).not.toContain("product.variant_sku_missing");
  });

  it("does not flag a variant whose price is unknown", () => {
    expect(idsFor([makeProduct({ variants: [makeVariant({ price: null })] })])).toEqual([]);
  });

  it("does not flag an unpublished draft as missing from the online store", () => {
    expect(idsFor([makeProduct({ status: "DRAFT", publishedAt: null })])).toEqual(["product.not_active"]);
  });
});

describe("inventory checks", () => {
  const withQuantity = (inventoryQuantity: number | null, extra = {}) =>
    makeProduct({ variants: [makeVariant({ inventoryQuantity, ...extra })] });

  it("treats the low-stock threshold as inclusive and zero as out of stock", () => {
    expect(idsFor([withQuantity(6)])).toEqual([]);
    expect(idsFor([withQuantity(5)])).toEqual(["inventory.low_stock"]);
    expect(idsFor([withQuantity(1)])).toEqual(["inventory.low_stock"]);
    expect(idsFor([withQuantity(0)])).toEqual(["inventory.out_of_stock"]);
  });

  it("uses the configured threshold", () => {
    const config = parseConfig({ inventory: { lowStockThreshold: 25 } });
    expect(idsFor([withQuantity(20)], config)).toEqual(["inventory.low_stock"]);
  });

  it("never reports low stock when the threshold is 0", () => {
    const config = parseConfig({ inventory: { lowStockThreshold: 0 } });
    expect(idsFor([withQuantity(1)], config)).toEqual([]);
  });

  it("applies a per-product-type threshold only to that type", () => {
    const config = parseConfig({ inventory: { lowStockThresholdByProductType: { spice: 50 } } });
    expect(idsFor([withQuantity(20)], config)).toEqual(["inventory.low_stock"]);
    expect(idsFor([makeProduct({ productType: "snowboard" })], config)).toEqual([]);
  });

  it("is not confused by a product type named like an object property", () => {
    expect(idsFor([makeProduct({ productType: "constructor" })])).toEqual([]);
  });

  it("never reports an untracked variant as out of stock", () => {
    expect(idsFor([withQuantity(0, { tracked: false })])).toEqual(["inventory.tracking_disabled"]);
  });

  it("skips a tracked variant whose quantity is unknown", () => {
    expect(idsFor([withQuantity(null)])).toEqual([]);
  });

  it("separates sold-out from backorder-enabled variants", () => {
    expect(idsFor([withQuantity(0, { inventoryPolicy: "CONTINUE" })])).toEqual(["inventory.oversell_allowed"]);
  });

  it("reports a negative quantity as both a discrepancy and out of stock", () => {
    expect(idsFor([withQuantity(-2)]).sort()).toEqual(["inventory.negative_quantity", "inventory.out_of_stock"]);
  });

  it("runs no inventory check on a gift card", () => {
    const giftCard = makeProduct({
      isGiftCard: true,
      totalInventory: 0,
      variants: [makeVariant({ inventoryQuantity: 0 }), makeVariant({ inventoryQuantity: 0 })],
    });
    expect(idsFor([giftCard])).toEqual([]);
  });

  it("does not compare totals when variants were only partly read", () => {
    const product = makeProduct({ totalInventory: 500, variantsComplete: false, variantsCount: 40 });
    expect(idsFor([product])).toEqual(["product.variants_partial"]);
  });

  it("does not compare totals when Shopify gives no total", () => {
    expect(idsFor([makeProduct({ totalInventory: null })])).toEqual([]);
  });
});

describe("SEO checks", () => {
  const titleOf = (length: number) => makeProduct({ seoTitle: "t".repeat(length) });
  const descriptionOf = (length: number) => makeProduct({ seoDescription: "d".repeat(length) });

  it("treats both ends of the title range as inside", () => {
    expect(idsFor([titleOf(29)])).toEqual(["seo.title_length"]);
    expect(idsFor([titleOf(30)])).toEqual([]);
    expect(idsFor([titleOf(60)])).toEqual([]);
    expect(idsFor([titleOf(61)])).toEqual(["seo.title_length"]);
  });

  it("treats both ends of the description range as inside", () => {
    expect(idsFor([descriptionOf(69)])).toEqual(["seo.description_length"]);
    expect(idsFor([descriptionOf(70)])).toEqual([]);
    expect(idsFor([descriptionOf(160)])).toEqual([]);
    expect(idsFor([descriptionOf(161)])).toEqual(["seo.description_length"]);
  });

  it("uses the configured ranges", () => {
    const config = parseConfig({ seo: { titleLength: { min: 5, max: 10 } } });
    expect(idsFor([makeProduct({ seoTitle: "Seven c" })], config)).toEqual([]);
  });

  it("reports an unset title as missing, not also as too short", () => {
    expect(idsFor([makeProduct({ seoTitle: "" })])).toEqual(["seo.title_missing"]);
  });

  it("flags every product sharing a title and says how many share it", () => {
    const title = "Kashmiri Chilli Powder 200g Premium";
    const products = [makeProduct({ seoTitle: title }), makeProduct({ seoTitle: title }), makeProduct()];
    const duplicates = runChecks(products, defaultConfig).filter(
      (finding) => finding.checkId === "seo.title_duplicate",
    );
    expect(duplicates.map((finding) => finding.productId).sort()).toEqual([products[0]!.id, products[1]!.id].sort());
    expect(duplicates[0]?.evidence.sharedBy).toBe(2);
  });

  it("does not treat two unset titles as duplicates", () => {
    const products = [makeProduct({ seoTitle: null }), makeProduct({ seoTitle: null })];
    expect(idsFor(products)).toEqual(["seo.title_missing"]);
  });
});

describe("check engine", () => {
  it("fills every field of a finding", () => {
    const variant = makeVariant({ title: "250g", inventoryQuantity: 0 });
    const product = makeProduct({ title: "Turmeric", variants: [variant] });
    expect(runChecks([product], defaultConfig)).toEqual([
      {
        id: `inventory.out_of_stock|${product.id}|${variant.id}`,
        checkId: "inventory.out_of_stock",
        category: "inventory",
        severity: "critical",
        productId: product.id,
        productTitle: "Turmeric",
        variantId: variant.id,
        variantTitle: "250g",
        message: "The variant has 0 in stock and does not allow overselling, so it cannot be bought.",
        recommendation: "Restock the variant, or allow overselling if you accept backorders.",
        evidence: { quantity: 0, policy: "DENY" },
      },
    ]);
  });

  it("reports a product once even if it was fetched twice", () => {
    const product = makeProduct({ vendor: "" });
    const findings = runChecks([product, { ...product }], defaultConfig);
    expect(findings).toHaveLength(1);
    // The repeated copy must not make the product a duplicate of itself.
    expect(findings[0]?.checkId).toBe("product.vendor_missing");
  });

  it("limits the checks to the requested scope", () => {
    const product = makeProduct({ vendor: "", seoTitle: null, variants: [makeVariant({ inventoryQuantity: 0 })] });
    const categories = (scope: Parameters<typeof runChecks>[2]) => [
      ...new Set(runChecks([product], defaultConfig, scope).map((finding) => finding.category)),
    ];
    expect(categories("seo")).toEqual(["seo"]);
    expect(categories("inventory")).toEqual(["inventory"]);
    expect(categories("products")).toEqual(["products"]);
    expect(categories("full").sort()).toEqual(["inventory", "products", "seo"]);
  });

  it("orders findings by severity first and is unaffected by input order", () => {
    const products = [
      makeProduct({ title: "B", tags: [] }),
      makeProduct({ title: "A", descriptionText: "" }),
      makeProduct({ title: "C", seoTitle: null }),
    ];
    const forward = runChecks(products, defaultConfig);
    const backward = runChecks([...products].reverse(), defaultConfig);
    expect(forward.map((finding) => finding.severity)).toEqual(["critical", "warning", "info"]);
    expect(backward).toEqual(forward);
  });

  it("gives every finding a unique id", () => {
    const messy = makeProduct({
      title: "",
      descriptionText: "",
      vendor: "",
      seoTitle: null,
      seoDescription: null,
      variants: [makeVariant({ sku: null, inventoryQuantity: 0 }), makeVariant({ sku: null, inventoryQuantity: 2 })],
    });
    const ids = runChecks([messy], defaultConfig).map((finding) => finding.id);
    expect(ids.length).toBeGreaterThan(5);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
