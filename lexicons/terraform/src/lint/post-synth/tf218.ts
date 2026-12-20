/**
 * TF218: HTTP listener does not redirect to HTTPS. The Terraform port of WAW044, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `httpListenerRedirect` in
 * `../../described/aws.ts`, which also builds the plan rule `TF218` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { httpListenerRedirect } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf218: PostSynthCheck = {
  id: "TF218",
  description: "HTTP listener does not redirect to HTTPS",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(httpListenerRedirect, "TF218"),
};
