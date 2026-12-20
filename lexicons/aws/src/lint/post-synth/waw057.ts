/**
 * WAW057: SCP Guardrail Attached to No Targets
 *
 * Flags SERVICE_CONTROL_POLICY resources with no TargetIds. A defined but
 * unattached SCP enforces nothing — the usual shape of a guardrail that was
 * "kept" in a template while being detached from the root or its OUs.
 *
 * The condition is the rule description `scpAttached`
 * (packages/core/src/rule-description/aws/scp-attached.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { scpAttached } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkScpUnattached = cloudFormationCheck(scpAttached, "WAW057");

export const waw057: PostSynthCheck = {
  id: "WAW057",
  description: "SCP guardrail is attached to no targets — it enforces nothing",
  check: checkScpUnattached,
};
