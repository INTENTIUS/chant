/**
 * WAW053: ECR Image Scanning Disabled
 *
 * Flags ECR repositories without ImageScanningConfiguration.ScanOnPush: true
 * — pushed images aren't scanned for known CVEs — unless the template has a
 * registry scanning rule (scan on push or continuous) with the filter `*`.
 *
 * The condition is the rule description `ecrScanOnPush`
 * (packages/core/src/rule-description/aws/ecr-scan-on-push.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ecrScanOnPush } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkEcrScanOnPush = cloudFormationCheck(ecrScanOnPush, "WAW053");

export const waw053: PostSynthCheck = {
  id: "WAW053",
  description: "ECR repository does not scan images on push",
  check: checkEcrScanOnPush,
};
