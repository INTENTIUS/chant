/**
 * WGC501: Org Policy Guardrail Not Enforced
 *
 * Flags OrgPolicyPolicy resources whose rules switch enforcement off or that
 * reset the constraint to its default. A disabled org policy is the GCP
 * shape of a weakened guardrail: the constraint stays visible in the tree
 * while constraining nothing.
 *
 * The condition is the rule description `orgPolicyNotEnforced`
 * (packages/core/src/rule-description/gcp/org-policy-not-enforced.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { orgPolicyNotEnforced } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc501: PostSynthCheck = {
  id: "WGC501",
  description: "Org Policy guardrail not enforced — a disabled policy constrains nothing",
  check: configConnectorCheck(orgPolicyNotEnforced, "WGC501"),
};
