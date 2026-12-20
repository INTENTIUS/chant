/**
 * WAW056: SCP Guardrail Denies Nothing
 *
 * Flags SERVICE_CONTROL_POLICY resources whose document contains no Deny
 * statement. SCPs never grant permissions — they only filter — so an SCP
 * without a Deny is a no-op guardrail: the posture it appears to declare
 * does not exist.
 *
 * The condition is the rule description `scpDeniesNothing`
 * (packages/core/src/rule-description/aws/scp-denies-nothing.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { scpDeniesNothing } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkScpDeniesNothing = cloudFormationCheck(scpDeniesNothing, "WAW056");

export const waw056: PostSynthCheck = {
  id: "WAW056",
  description: "SCP guardrail has no Deny statement — it constrains nothing",
  check: checkScpDeniesNothing,
};
