/**
 * TF409: GKE node pool with the cloud-platform scope on the default service account. The Terraform port of WGC203, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `nodePoolBroadScope` in
 * `@intentius/chant/rule-description/gcp`, which also builds the plan rule
 * `TF409` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. WGC203
 * stays as it is in its own lexicon. Off until a person turns the `gcp`
 * set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { nodePoolBroadScope } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf409: PostSynthCheck = {
  id: "TF409",
  description: "GKE node pool with the cloud-platform scope on the default service account",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(nodePoolBroadScope, "TF409"),
};
