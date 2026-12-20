/**
 * TF406: GKE cluster without Workload Identity. The Terraform port of WGC202, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `gkeWorkloadIdentity` in
 * `@intentius/chant/rule-description/gcp`, which also builds WGC202 and the
 * plan rule `TF406` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. Off
 * until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { gkeWorkloadIdentity } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf406: PostSynthCheck = {
  id: "TF406",
  description: "GKE cluster without Workload Identity",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(gkeWorkloadIdentity, "TF406"),
};
