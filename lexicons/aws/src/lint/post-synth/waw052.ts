/**
 * WAW052: Cognito MFA Not Required (full tier)
 *
 * Flags UserPools without MfaConfiguration: ON. Tier-aware (#894), same
 * seam as WAW040: a relaxed "light" stack only warns; the strict
 * "full"/production tier fails the build.
 *
 * The condition is the rule description `cognitoMfaRequired`
 * (packages/core/src/rule-description/aws/cognito-mfa-required.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cognitoMfaRequired } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkCognitoMfaRequired = cloudFormationCheck(cognitoMfaRequired, "WAW052");

export const waw052: PostSynthCheck = {
  id: "WAW052",
  description: "Cognito UserPool does not require MFA (full tier)",
  check: checkCognitoMfaRequired,
};
