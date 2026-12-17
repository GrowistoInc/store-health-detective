import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, parseConfig } from "../src/config/schema.js";

const projectConfig = path.resolve(import.meta.dirname, "../../audit.config.json");

describe("audit configuration", () => {
  it("fills every value with a default when given an empty object", () => {
    const config = parseConfig({});
    expect(config.inventory.lowStockThreshold).toBe(5);
    expect(config.products.minDescriptionLength).toBe(100);
    expect(config.seo.titleLength).toEqual({ min: 30, max: 60 });
    expect(config.seo.descriptionLength).toEqual({ min: 70, max: 160 });
    expect(config.scoring.severityWeights).toEqual({ critical: 1, warning: 0.4, info: 0.1 });
    expect(config.retrieval.pageSize).toBe(50);
  });

  it("keeps the other defaults when one value is overridden", () => {
    const config = parseConfig({ inventory: { lowStockThreshold: 12 } });
    expect(config.inventory.lowStockThreshold).toBe(12);
    expect(config.inventory.lowStockThresholdByProductType).toEqual({});
    expect(config.seo.titleLength.max).toBe(60);
  });

  it("accepts the project's audit.config.json and it matches the defaults", () => {
    expect(loadConfig(projectConfig)).toEqual(parseConfig({}));
  });

  it("returns the defaults when the file does not exist", () => {
    expect(loadConfig(path.join(import.meta.dirname, "no-such-config.json"))).toEqual(parseConfig({}));
  });

  it.each([
    ["a negative low-stock threshold", { inventory: { lowStockThreshold: -1 } }],
    ["a fractional low-stock threshold", { inventory: { lowStockThreshold: 2.5 } }],
    ["a page size above Shopify's limit", { retrieval: { pageSize: 101 } }],
    ["an SEO range with min above max", { seo: { titleLength: { min: 70, max: 60 } } }],
    ["category weights that do not add up to 1", { scoring: { categoryWeights: { products: 0.5, inventory: 0.5, seo: 0.5 } } }],
    ["a severity weight above 1", { scoring: { severityWeights: { critical: 2 } } }],
    ["an unknown key", { inventory: { lowStokThreshold: 3 } }],
    ["a wrong type", { model: 42 }],
  ])("rejects %s", (_label, raw) => {
    expect(() => parseConfig(raw)).toThrow(ConfigError);
  });

  it("names the offending setting in the error", () => {
    expect(() => parseConfig({ retrieval: { pageSize: 500 } })).toThrow(/retrieval\.pageSize/);
  });
});
