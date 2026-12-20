/**
 * One rule converted from a Checkov YAML policy (#5679): the rule description
 * both Terraform faces are built from, and where it came from.
 */
import type { RuleDescription } from "@intentius/chant/rule-description";

export interface CheckovSource {
  /** Checkov's own id, `CKV2_AWS_41`. The chant rule id is `checkov:<id>`. */
  id: string;
  /** The policy's `metadata.name`. */
  name: string;
  /** The policy file, relative to the Checkov repository root. */
  file: string;
  /** The policy file at the pinned release. */
  url: string;
}

export interface CheckovRule {
  source: CheckovSource;
  description: RuleDescription;
}

/** The chant rule id of a Checkov policy id. */
export function checkovRuleId(id: string): string {
  return `checkov:${id}`;
}
