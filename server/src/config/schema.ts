import { readFileSync } from "node:fs";
import { z } from "zod";

/** A length guideline. These are recommendations, not search-engine rules. */
const lengthRange = (min: number, max: number) =>
  z
    .strictObject({
      min: z.number().int().min(0).default(min),
      max: z.number().int().min(1).default(max),
    })
    .refine((range) => range.min <= range.max, { message: "min must not exceed max" })
    .prefault({});

export const auditConfigSchema = z.strictObject({
  /** Claude model used by the agent. */
  model: z.string().min(1).default("claude-opus-5-5"),

  products: z
    .strictObject({
      /** Descriptions shorter than this (plain text, tags removed) are reported as short. */
      minDescriptionLength: z.number().int().min(1).default(100),
    })
    .prefault({}),

  inventory: z
    .strictObject({
      /** A tracked variant at or below this quantity is low on stock. */
      lowStockThreshold: z.number().int().min(0).default(5),
      /** Overrides of the threshold, keyed by Shopify product type. */
      lowStockThresholdByProductType: z.record(z.string(), z.number().int().min(0)).default({}),
    })
    .prefault({}),

  seo: z
    .strictObject({
      titleLength: lengthRange(30, 60),
      descriptionLength: lengthRange(70, 160),
    })
    .prefault({}),

  scoring: z
    .strictObject({
      severityWeights: z
        .strictObject({
          critical: z.number().min(0).max(1).default(1),
          warning: z.number().min(0).max(1).default(0.4),
          info: z.number().min(0).max(1).default(0.1),
        })
        .prefault({}),
      categoryWeights: z
        .strictObject({
          products: z.number().min(0).default(0.4),
          inventory: z.number().min(0).default(0.3),
          seo: z.number().min(0).default(0.3),
        })
        .refine((weights) => Math.abs(weights.products + weights.inventory + weights.seo - 1) < 1e-6, {
          message: "category weights must add up to 1",
        })
        .prefault({}),
      /** Count draft and archived products in the score. They are always reported. */
      includeInactiveProducts: z.boolean().default(false),
    })
    .prefault({}),

  retrieval: z
    .strictObject({
      /** Products per page. Shopify allows at most 100. */
      pageSize: z.number().int().min(1).max(100).default(50),
      /** Safety cap on pages fetched in one run. */
      maxPages: z.number().int().min(1).default(200),
    })
    .prefault({}),

  agent: z
    .strictObject({
      maxTurns: z.number().int().min(1).default(60),
    })
    .prefault({}),
});

export type AuditConfig = z.infer<typeof auditConfigSchema>;

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/** Validates a raw config object. Missing values take their defaults; unknown keys are rejected. */
export function parseConfig(raw: unknown): AuditConfig {
  const result = auditConfigSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new ConfigError(`Invalid audit configuration:\n${problems}`);
  }
  return result.data;
}

/** Loads `audit.config.json`. A missing file yields the defaults. */
export function loadConfig(filePath: string): AuditConfig {
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return parseConfig({});
    throw error;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`${filePath} is not valid JSON: ${(error as Error).message}`);
  }
  return parseConfig(raw);
}
