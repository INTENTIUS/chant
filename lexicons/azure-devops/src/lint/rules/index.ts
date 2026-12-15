import type { LintRule } from "@intentius/chant/lint/rule";
import { explicitTriggerRule } from "./explicit-trigger";

export { explicitTriggerRule } from "./explicit-trigger";

/** All lint rules the azure-devops lexicon provides. */
export const rules: LintRule[] = [explicitTriggerRule];
