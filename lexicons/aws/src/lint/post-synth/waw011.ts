/**
 * WAW011: Deprecated Lambda Runtime
 *
 * Checks Lambda function resources for deprecated or approaching-EOL runtimes.
 * Emits error for "deprecated" runtimes and warning for "approaching_eol".
 *
 * The condition is the rule description `lambdaDeprecatedRuntime`
 * (packages/core/src/rule-description/aws/lambda-deprecated-runtime.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { lambdaDeprecatedRuntime } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const waw011: PostSynthCheck = {
  id: "WAW011",
  description: "Deprecated Lambda runtime — flags deprecated or approaching-EOL Lambda runtimes",
  check: cloudFormationCheck(lambdaDeprecatedRuntime, "WAW011"),
};
