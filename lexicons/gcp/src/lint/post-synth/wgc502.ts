/**
 * WGC502: Org Policy Guardrail Defines No Rules
 *
 * Flags OrgPolicyPolicy resources with no rules (and no reset). A rule-less
 * org policy binds a constraint to nothing — the usual leftover of a
 * guardrail whose rules were removed while the policy object was kept.
 *
 * The condition is the rule description `orgPolicyDefinesRules`
 * (packages/core/src/rule-description/gcp/org-policy-defines-rules.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { orgPolicyDefinesRules } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc502: PostSynthCheck = {
  id: "WGC502",
  description: "Org Policy guardrail defines no rules — it binds its constraint to nothing",
  check: configConnectorCheck(orgPolicyDefinesRules, "WGC502"),
};
