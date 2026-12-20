/**
 * WAW023: CloudFront Without WAF
 *
 * Flags CloudFront distributions without WebACLId.
 *
 * The condition is the rule description `cloudfrontWebAcl`
 * (packages/core/src/rule-description/aws/cloudfront-web-acl.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cloudfrontWebAcl } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkCloudFrontWaf = cloudFormationCheck(cloudfrontWebAcl, "WAW023");

export const waw023: PostSynthCheck = {
  id: "WAW023",
  description: "CloudFront distribution has no WAF web ACL — consider attaching one for protection",
  check: checkCloudFrontWaf,
};
