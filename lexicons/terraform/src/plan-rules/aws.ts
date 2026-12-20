/**
 * The aws rule set over a plan (#5679): every Terraform rule in the `aws` set
 * as a plan policy, built from its rule description.
 *
 * ```ts
 * // policy/aws.ts
 * export * from "@intentius/chant-lexicon-terraform/plan-rules/aws";
 * ```
 *
 * TF030 and TF036, which are in the `recommended` preset rather than a set,
 * stay in `@intentius/chant-lexicon-terraform/plan-rules`.
 */
import { kmsKeyRotation, rdsPubliclyAccessible } from "@intentius/chant/rule-description/aws";
import { terraformPlanRule } from "../described/plan";

export const TF200 = terraformPlanRule(rdsPubliclyAccessible, "TF200");
export const TF201 = terraformPlanRule(kmsKeyRotation, "TF201");
