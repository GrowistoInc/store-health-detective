import { isBlank, type Check } from "./types.js";

export const productChecks: Check[] = [
  {
    id: "product.title_missing",
    category: "products",
    severity: "critical",
    title: "Missing product title",
    recommendation: "Add a clear title that names the product.",
    run: (product) => (isBlank(product.title) ? [{ message: "The product has no title.", evidence: {} }] : []),
  },
  {
    id: "product.description_missing",
    category: "products",
    severity: "critical",
    title: "Missing description",
    recommendation: "Write a description covering what the product is, who it is for and its key details.",
    run: (product) =>
      isBlank(product.descriptionText) ? [{ message: "The product has no description.", evidence: {} }] : [],
  },
  {
    id: "product.description_short",
    category: "products",
    severity: "warning",
    title: "Short description",
    recommendation: "Expand the description with materials, dimensions, usage and benefits.",
    run: (product, { config }) => {
      const length = product.descriptionText.trim().length;
      const minimum = config.products.minDescriptionLength;
      if (length === 0 || length >= minimum) return [];
      return [
        {
          message: `The description is ${length} characters; the configured minimum is ${minimum}.`,
          evidence: { length, minimum },
        },
      ];
    },
  },
  {
    id: "product.no_images",
    category: "products",
    severity: "critical",
    title: "No product images",
    recommendation: "Add at least one clear image of the product.",
    run: (product) =>
      product.mediaCount === 0 ? [{ message: "The product has no images or other media.", evidence: {} }] : [],
  },
  {
    id: "product.image_alt_missing",
    category: "products",
    severity: "info",
    title: "Featured image without alt text",
    recommendation: "Add alt text describing the image, for accessibility and image search.",
    run: (product) =>
      product.mediaCount > 0 && isBlank(product.featuredMediaAlt)
        ? [{ message: "The featured image has no alt text.", evidence: {} }]
        : [],
  },
  {
    id: "product.vendor_missing",
    category: "products",
    severity: "info",
    title: "Missing vendor",
    recommendation: "Set the vendor so the product can be filtered and reported by brand.",
    run: (product) => (isBlank(product.vendor) ? [{ message: "The product has no vendor.", evidence: {} }] : []),
  },
  {
    id: "product.type_missing",
    category: "products",
    severity: "info",
    title: "Missing product type",
    recommendation: "Set a product type so the product can be grouped and filtered.",
    run: (product) =>
      isBlank(product.productType) ? [{ message: "The product has no product type.", evidence: {} }] : [],
  },
  {
    id: "product.tags_missing",
    category: "products",
    severity: "info",
    title: "No tags",
    recommendation: "Add tags if you use them for collections, search or filtering.",
    run: (product) => (product.tags.length === 0 ? [{ message: "The product has no tags.", evidence: {} }] : []),
  },
  {
    id: "product.variant_sku_missing",
    category: "products",
    severity: "warning",
    title: "Variant without SKU",
    recommendation: "Assign a unique SKU to each variant so stock and orders can be tracked.",
    run: (product) =>
      product.isGiftCard
        ? []
        : product.variants
            .filter((variant) => isBlank(variant.sku))
            .map((variant) => ({ variant, message: "The variant has no SKU.", evidence: {} })),
  },
  {
    id: "product.variant_price_zero",
    category: "products",
    severity: "warning",
    title: "Variant priced at zero",
    recommendation: "Set a price, or confirm that the item is meant to be free.",
    run: (product) =>
      product.variants
        .filter((variant) => variant.price === 0)
        .map((variant) => ({ variant, message: "The variant's price is 0.", evidence: { price: 0 } })),
  },
  {
    id: "product.not_active",
    category: "products",
    severity: "info",
    title: "Draft or archived product",
    recommendation: "Activate the product if it should be on sale; otherwise no action is needed.",
    run: (product) =>
      product.status === "DRAFT" || product.status === "ARCHIVED"
        ? [
            {
              message: `The product's status is ${product.status}, so customers cannot buy it.`,
              evidence: { status: product.status },
            },
          ]
        : [],
  },
  {
    id: "product.not_on_online_store",
    category: "products",
    severity: "warning",
    title: "Active but not published to the online store",
    recommendation: "Publish the product to the Online Store sales channel if it should be visible there.",
    run: (product) =>
      product.status === "ACTIVE" && product.publishedAt === null
        ? [
            {
              message: "The product is active but has no online store publication date.",
              evidence: { status: product.status, publishedAt: null },
            },
          ]
        : [],
  },
  {
    id: "product.variants_partial",
    category: "products",
    severity: "info",
    title: "Variants only partially analysed",
    recommendation: "No action on the product. The audit read only part of its variants, so variant findings may be incomplete.",
    run: (product) =>
      product.variantsComplete
        ? []
        : [
            {
              message: `The audit read ${product.variants.length} of ${product.variantsCount} variants.`,
              evidence: { variantsRead: product.variants.length, variantsTotal: product.variantsCount },
            },
          ],
  },
];
