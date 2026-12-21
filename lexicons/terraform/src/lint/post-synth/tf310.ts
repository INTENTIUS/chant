/**
 * TF310: VM OS disk is an unmanaged VHD. The Terraform port of AZR023, in the `azure` rule set (#5679).
 *
 * Built from the rule description `vmUnmanagedOsDisk` in
 * `@intentius/chant/rule-description/azure`, which also builds the plan rule
 * `TF310` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. AZR023
 * reads the same condition (`MANAGED_OS_DISK`) from ARM. Off until a person turns the `azure`
 * set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { vmUnmanagedOsDisk } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf310: PostSynthCheck = {
  id: "TF310",
  description: "VM OS disk is an unmanaged VHD",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(vmUnmanagedOsDisk, "TF310"),
};
