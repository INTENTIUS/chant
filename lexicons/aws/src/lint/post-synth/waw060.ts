/**
 * WAW060: IAM Policy Attached to No Principal
 *
 * Flags AWS::IAM::Policy / AWS::IAM::ManagedPolicy resources with empty or
 * absent Roles, Users, and Groups that no other part of the template
 * references. A policy attached to no principal grants nothing — the same
 * detached-guardrail shape WAW057 catches for SCPs. Any Ref/GetAtt edge to
 * the policy from a resource that is not an IAM policy, or from a stack
 * Output, keeps it quiet. The condition is the rule description
 * `iamPolicyUnattached` (packages/core/src/rule-description/aws/iam-policy-unattached.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { iamPolicyUnattached } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkPolicyUnattached = cloudFormationCheck(iamPolicyUnattached, "WAW060");

export const waw060: PostSynthCheck = {
  id: "WAW060",
  description: "IAM policy attached to no principal — it grants nothing",
  check: checkPolicyUnattached,
};
