/**
 * TF311: VM without boot diagnostics. The Terraform port of AZR024, in the `azure` rule set (#5679).
 *
 * Built from the rule description `vmBootDiagnosticsTf` in
 * `@intentius/chant/rule-description/azure`, which also builds the plan rule
 * `TF311` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. AZR024
 * stays as it is in its own lexicon. Off until a person turns the `azure`
 * set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { vmBootDiagnosticsTf } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf311: PostSynthCheck = {
  id: "TF311",
  description: "VM without boot diagnostics",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(vmBootDiagnosticsTf, "TF311"),
};
