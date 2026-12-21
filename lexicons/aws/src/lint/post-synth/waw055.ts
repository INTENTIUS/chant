/**
 * WAW055: CloudWatch Logs Retention Not Set
 *
 * Flags Logs::LogGroup resources without RetentionInDays — an unset
 * retention means "Never expire," which is rarely the intended cost/
 * compliance posture. A DELIVERY log group, whose retention is fixed, is not
 * judged.
 *
 * The condition is the rule description `logGroupRetention`
 * (packages/core/src/rule-description/aws/log-group-retention.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { logGroupRetention } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkLogsRetention = cloudFormationCheck(logGroupRetention, "WAW055");

export const waw055: PostSynthCheck = {
  id: "WAW055",
  description: "CloudWatch Logs log group has no retention period set",
  check: checkLogsRetention,
};
