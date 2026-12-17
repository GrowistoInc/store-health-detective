import type { AuditScope } from "../domain.js";
import { inventoryChecks } from "./inventory.js";
import { productChecks } from "./product.js";
import { seoChecks } from "./seo.js";
import type { Check } from "./types.js";

/** Every check the audit knows. To add a rule, add it to its category file. */
export const ALL_CHECKS: readonly Check[] = [...productChecks, ...inventoryChecks, ...seoChecks];

const byId = new Map(ALL_CHECKS.map((check) => [check.id, check]));

export const getCheck = (checkId: string): Check | undefined => byId.get(checkId);

export const checksForScope = (scope: AuditScope): Check[] =>
  ALL_CHECKS.filter((check) => scope === "full" || check.category === scope);
