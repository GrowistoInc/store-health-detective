import type { AuditConfig } from "../config/schema.js";
import type { Product, Variant } from "../domain.js";
import type { Check } from "./types.js";

/** Variants that hold physical stock. Gift cards have none. */
const stockVariants = (product: Product): Variant[] => (product.isGiftCard ? [] : product.variants);

/**
 * Variants whose quantity means something. An untracked variant reports 0,
 * which must never be read as "out of stock".
 */
const trackedWithQuantity = (product: Product): Array<Variant & { inventoryQuantity: number }> =>
  stockVariants(product).filter(
    (variant): variant is Variant & { inventoryQuantity: number } =>
      variant.tracked && variant.inventoryQuantity !== null,
  );

export function lowStockThresholdFor(product: Product, config: AuditConfig): number {
  const overrides = config.inventory.lowStockThresholdByProductType;
  const override = Object.hasOwn(overrides, product.productType) ? overrides[product.productType] : undefined;
  return override ?? config.inventory.lowStockThreshold;
}

export const inventoryChecks: Check[] = [
  {
    id: "inventory.out_of_stock",
    category: "inventory",
    severity: "critical",
    title: "Out of stock",
    recommendation: "Restock the variant, or allow overselling if you accept backorders.",
    run: (product) =>
      trackedWithQuantity(product)
        .filter((variant) => variant.inventoryQuantity <= 0 && variant.inventoryPolicy === "DENY")
        .map((variant) => ({
          variant,
          message: `The variant has ${variant.inventoryQuantity} in stock and does not allow overselling, so it cannot be bought.`,
          evidence: { quantity: variant.inventoryQuantity, policy: variant.inventoryPolicy },
        })),
  },
  {
    id: "inventory.low_stock",
    category: "inventory",
    severity: "warning",
    title: "Low stock",
    recommendation: "Reorder before the variant sells out.",
    run: (product, { config }) => {
      const threshold = lowStockThresholdFor(product, config);
      return trackedWithQuantity(product)
        .filter((variant) => variant.inventoryQuantity > 0 && variant.inventoryQuantity <= threshold)
        .map((variant) => ({
          variant,
          message: `The variant has ${variant.inventoryQuantity} in stock; the low-stock threshold is ${threshold}.`,
          evidence: { quantity: variant.inventoryQuantity, threshold },
        }));
    },
  },
  {
    id: "inventory.tracking_disabled",
    category: "inventory",
    severity: "info",
    title: "Inventory tracking disabled",
    recommendation: "Turn on inventory tracking if the item has limited stock, so it cannot be oversold.",
    run: (product) =>
      stockVariants(product)
        .filter((variant) => !variant.tracked)
        .map((variant) => ({
          variant,
          message: "Inventory is not tracked for this variant, so its stock level is unknown.",
          evidence: { tracked: false },
        })),
  },
  {
    id: "inventory.negative_quantity",
    category: "inventory",
    severity: "warning",
    title: "Negative stock quantity",
    recommendation: "Recount the stock and correct the quantity; a negative value usually means oversold units.",
    run: (product) =>
      trackedWithQuantity(product)
        .filter((variant) => variant.inventoryQuantity < 0)
        .map((variant) => ({
          variant,
          message: `The variant's quantity is ${variant.inventoryQuantity}.`,
          evidence: { quantity: variant.inventoryQuantity },
        })),
  },
  {
    id: "inventory.oversell_allowed",
    category: "inventory",
    severity: "warning",
    title: "Selling with no stock",
    recommendation: "Confirm that backorders are intended; otherwise stop selling when out of stock.",
    run: (product) =>
      trackedWithQuantity(product)
        .filter((variant) => variant.inventoryQuantity <= 0 && variant.inventoryPolicy === "CONTINUE")
        .map((variant) => ({
          variant,
          message: `The variant has ${variant.inventoryQuantity} in stock but can still be ordered.`,
          evidence: { quantity: variant.inventoryQuantity, policy: variant.inventoryPolicy },
        })),
  },
  {
    id: "inventory.total_mismatch",
    category: "inventory",
    severity: "warning",
    title: "Product total differs from its variants",
    recommendation: "Review the stock of each variant and location for this product.",
    run: (product) => {
      // Only meaningful when every variant was read.
      if (product.isGiftCard || !product.variantsComplete || product.totalInventory === null) return [];
      const sum = product.variants.reduce((total, variant) => total + (variant.inventoryQuantity ?? 0), 0);
      if (sum === product.totalInventory) return [];
      return [
        {
          message: `Shopify reports a product total of ${product.totalInventory}, but its variants add up to ${sum}.`,
          evidence: { totalInventory: product.totalInventory, variantSum: sum },
        },
      ];
    },
  },
];
