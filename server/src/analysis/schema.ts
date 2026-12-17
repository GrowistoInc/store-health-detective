import { z } from "zod";

/**
 * The shape of the AI's analysis. These fields are also the input schema of
 * the `submit_analysis` tool, so the model is told the shape by the tool itself.
 */
export const analysisShape = {
  summary: z
    .string()
    .min(40)
    .max(1500)
    .describe(
      "The store's overall condition in three to six sentences, for the merchant. Use only numbers that appear in the digest.",
    ),
  priorityNotes: z
    .string()
    .max(800)
    .describe("One or two sentences on why the given fix-first order makes sense for this store. Do not propose a different order."),
  checks: z
    .array(
      z.object({
        checkId: z.string().describe("A checkId from the digest, copied exactly."),
        whyItMatters: z.string().min(20).max(600).describe("Why this issue matters to the merchant or their customers."),
        howToFix: z.string().min(20).max(800).describe("Concrete steps to fix it in Shopify admin."),
        exampleProductIds: z
          .array(z.string())
          .max(5)
          .default([])
          .describe("Optional. Product IDs copied exactly from this check's examples in the digest."),
      }),
    )
    .describe("Exactly one entry for every check in the digest."),
  improvements: z
    .array(z.string().min(10).max(400))
    .max(5)
    .default([])
    .describe("Up to five further improvements that follow from the findings."),
};

export const analysisSchema = z.object(analysisShape);
export type AnalysisInput = z.infer<typeof analysisSchema>;
