import { isBlank, type Check } from "./types.js";

/** Titles that differ only in case or spacing count as the same title. */
export const normalizeSeoTitle = (title: string): string => title.trim().replace(/\s+/g, " ").toLowerCase();

const GUIDELINE = "The length range is a configurable guideline, not a search-engine rule.";

export const seoChecks: Check[] = [
  {
    id: "seo.title_missing",
    category: "seo",
    severity: "warning",
    title: "SEO title not set",
    recommendation:
      "Write an SEO title with the main search term. Until then Shopify uses the product title in search results.",
    run: (product) =>
      isBlank(product.seoTitle)
        ? [{ message: "No custom SEO title is set; Shopify falls back to the product title.", evidence: {} }]
        : [],
  },
  {
    id: "seo.description_missing",
    category: "seo",
    severity: "warning",
    title: "Meta description not set",
    recommendation:
      "Write a meta description that summarises the product. Until then Shopify uses the start of the product description.",
    run: (product) =>
      isBlank(product.seoDescription)
        ? [
            {
              message: "No custom meta description is set; Shopify falls back to the product description.",
              evidence: {},
            },
          ]
        : [],
  },
  {
    id: "seo.title_length",
    category: "seo",
    severity: "info",
    title: "SEO title length outside the guideline",
    recommendation: `Adjust the SEO title towards the configured range. ${GUIDELINE}`,
    run: (product, { config }) => {
      if (isBlank(product.seoTitle)) return [];
      const length = product.seoTitle!.trim().length;
      const { min, max } = config.seo.titleLength;
      if (length >= min && length <= max) return [];
      return [
        {
          message: `The SEO title is ${length} characters; the configured range is ${min}–${max}.`,
          evidence: { length, min, max },
        },
      ];
    },
  },
  {
    id: "seo.description_length",
    category: "seo",
    severity: "info",
    title: "Meta description length outside the guideline",
    recommendation: `Adjust the meta description towards the configured range. ${GUIDELINE}`,
    run: (product, { config }) => {
      if (isBlank(product.seoDescription)) return [];
      const length = product.seoDescription!.trim().length;
      const { min, max } = config.seo.descriptionLength;
      if (length >= min && length <= max) return [];
      return [
        {
          message: `The meta description is ${length} characters; the configured range is ${min}–${max}.`,
          evidence: { length, min, max },
        },
      ];
    },
  },
  {
    id: "seo.title_duplicate",
    category: "seo",
    severity: "warning",
    title: "Duplicate SEO title",
    recommendation: "Give each product its own SEO title so search engines can tell the pages apart.",
    run: (product, { seoTitleUse }) => {
      if (isBlank(product.seoTitle)) return [];
      const sharedBy = seoTitleUse.get(normalizeSeoTitle(product.seoTitle!)) ?? 0;
      if (sharedBy < 2) return [];
      return [
        {
          message: `${sharedBy} products share the SEO title "${product.seoTitle!.trim()}".`,
          evidence: { seoTitle: product.seoTitle!.trim(), sharedBy },
        },
      ];
    },
  },
];
