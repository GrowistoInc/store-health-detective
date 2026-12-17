import { describe, expect, it } from "vitest";
import { htmlToText, toProduct } from "../src/shopify/normalize.js";
import { AUDIT_PRODUCTS_QUERY, identifyQuery, PRODUCTS_COUNT_QUERY } from "../src/shopify/queries.js";
import { productsPageSchema, type RawProduct } from "../src/shopify/schemas.js";
import { makeRawPage, makeRawProduct } from "./helpers.js";

const parseOne = (overrides: Record<string, unknown> = {}): RawProduct =>
  productsPageSchema.parse(makeRawPage([makeRawProduct(overrides)])).data.products.nodes[0]!;

describe("registered queries", () => {
  it("recognises both audit queries", () => {
    expect(identifyQuery(AUDIT_PRODUCTS_QUERY)).toBe("products");
    expect(identifyQuery(PRODUCTS_COUNT_QUERY)).toBe("count");
  });

  it("ignores differences in spacing and line breaks", () => {
    expect(identifyQuery(`\n  ${AUDIT_PRODUCTS_QUERY.replace(/\s+/g, "   ")}\n`)).toBe("products");
  });

  it.each([
    ["a mutation", "mutation { productDelete(input: {id: \"gid://shopify/Product/1\"}) { deletedProductId } }"],
    ["a different query", "query { customers(first: 10) { nodes { id email } } }"],
    ["the audit query with a field added", AUDIT_PRODUCTS_QUERY.replace("id title handle", "id title handle createdAt")],
    ["the audit query with a larger variant page", AUDIT_PRODUCTS_QUERY.replace("first: 25", "first: 100")],
    ["something that is not a string", { query: AUDIT_PRODUCTS_QUERY }],
    ["nothing", undefined],
  ])("rejects %s", (_label, query) => {
    expect(identifyQuery(query)).toBeNull();
  });

  it("requests no customer or order data", () => {
    expect(AUDIT_PRODUCTS_QUERY).not.toMatch(/customer|order|email|address/i);
  });
});

describe("htmlToText", () => {
  it.each([
    ["<p>Hello <strong>world</strong></p>", "Hello world"],
    ["", ""],
    ["<p></p><br>", ""],
    ["<p>Line one</p>\n<p>Line   two</p>", "Line one Line two"],
    ["Salt &amp; pepper &lt;3 &quot;hot&quot; &#39;mild&#39; &#x41;", "Salt & pepper <3 \"hot\" 'mild' A"],
    ["a&nbsp;b", "a b"],
    ["<style>p{color:red}</style><p>Visible</p><script>alert(1)</script>", "Visible"],
    ["Plain text", "Plain text"],
    ["Unknown &madeup; entity", "Unknown &madeup; entity"],
  ])("%j -> %j", (html, text) => {
    expect(htmlToText(html)).toBe(text);
  });
});

describe("toProduct", () => {
  it("maps a product to the app's format", () => {
    const product = toProduct(parseOne({ title: "Turmeric" }));
    expect(product).toMatchObject({
      title: "Turmeric",
      status: "ACTIVE",
      descriptionText: "Plain description",
      isGiftCard: false,
      seoTitle: null,
      seoDescription: null,
      mediaCount: 1,
      featuredMediaAlt: "A photo",
      variantsCount: 1,
      variantsComplete: true,
    });
    expect(product.variants[0]).toMatchObject({ sku: "SKU-1", price: 785.95, inventoryQuantity: 10, tracked: true });
  });

  it("treats an HTML-only description as empty", () => {
    expect(toProduct(parseOne({ descriptionHtml: "<p><br></p>" })).descriptionText).toBe("");
  });

  it("handles a product with no media and no variants", () => {
    const product = toProduct(
      parseOne({
        mediaCount: null,
        featuredMedia: null,
        variantsCount: null,
        variants: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
      }),
    );
    expect(product.mediaCount).toBe(0);
    expect(product.featuredMediaAlt).toBeNull();
    expect(product.variants).toEqual([]);
    expect(product.variantsCount).toBe(0);
  });

  it("marks variants as incomplete when Shopify has more", () => {
    const raw = makeRawProduct();
    (raw.variants as { pageInfo: { hasNextPage: boolean } }).pageInfo.hasNextPage = true;
    raw.variantsCount = { count: 40 };
    const product = toProduct(productsPageSchema.parse(makeRawPage([raw])).data.products.nodes[0]!);
    expect(product.variantsComplete).toBe(false);
    expect(product.variantsCount).toBe(40);
  });

  it("gives a null price when Shopify's value is missing or not a number", () => {
    const withPrice = (price: unknown) => {
      const raw = makeRawProduct();
      (raw.variants as { nodes: Array<Record<string, unknown>> }).nodes[0]!.price = price;
      return toProduct(productsPageSchema.parse(makeRawPage([raw])).data.products.nodes[0]!).variants[0]!.price;
    };
    expect(withPrice(null)).toBeNull();
    expect(withPrice("abc")).toBeNull();
    expect(withPrice("0.00")).toBe(0);
  });
});

describe("response validation", () => {
  it.each([
    ["an unknown status", { status: "PAUSED" }],
    ["a missing title", { title: undefined }],
    ["tags that are not a list", { tags: "a,b" }],
    ["a missing gift-card flag", { isGiftCard: undefined }],
  ])("rejects a product with %s", (_label, overrides) => {
    expect(productsPageSchema.safeParse(makeRawPage([makeRawProduct(overrides)])).success).toBe(false);
  });

  it("rejects a response without page information", () => {
    expect(productsPageSchema.safeParse({ data: { products: { nodes: [] } } }).success).toBe(false);
  });

  it("ignores fields it does not use", () => {
    expect(productsPageSchema.safeParse(makeRawPage([makeRawProduct({ somethingNew: 1 })])).success).toBe(true);
  });
});
