/**
 * WAW020: IAM Wildcard Action
 *
 * Flags IAM policies with Action: "*" in any statement.
 * Checks IAM::Policy, IAM::Role, and IAM::ManagedPolicy resource types.
 *
 * The condition is the rule description `iamWildcardAction`
 * (packages/core/src/rule-description/aws/iam-wildcard-action.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { iamWildcardAction } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkIamWildcardAction = cloudFormationCheck(iamWildcardAction, "WAW020");

export const waw020: PostSynthCheck = {
  id: "WAW020",
  description: "IAM policy uses wildcard Action — use specific actions following least privilege",
  check: checkIamWildcardAction,
};
