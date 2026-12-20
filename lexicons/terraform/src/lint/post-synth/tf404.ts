/**
 * TF404: Cloud SQL instance without automated backups. The Terraform port of WGC108, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `sqlBackupEnabled` in
 * `@intentius/chant/rule-description/gcp`, which also builds WGC108 and the
 * plan rule `TF404` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. Off
 * until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlBackupEnabled } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf404: PostSynthCheck = {
  id: "TF404",
  description: "Cloud SQL instance without automated backups",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(sqlBackupEnabled, "TF404"),
};
