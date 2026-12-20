/**
 * WAW058: Organization Audit Trail Dropped or Scoped Down
 *
 * The audit-sink posture regressions on AWS: a trail with logging switched
 * off, an organization trail narrowed to a single region, or an organization
 * declared with no CloudTrail trail at all. Audit evidence is the layer the
 * other guardrails depend on, so losing it is merge-worthy. The condition is
 * the rule description `cloudtrailAuditTrail`
 * (packages/core/src/rule-description/aws/cloudtrail-audit-trail.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cloudtrailAuditTrail } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkAuditTrailPosture = cloudFormationCheck(cloudtrailAuditTrail, "WAW058");

export const waw058: PostSynthCheck = {
  id: "WAW058",
  description: "Organization audit trail missing, not logging, or scoped down to a single region",
  check: checkAuditTrailPosture,
};
