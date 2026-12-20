/**
 * WAW050: Cognito Advanced Security Disabled
 *
 * Flags Cognito UserPools without UserPoolAddOns.AdvancedSecurityMode set to
 * AUDIT or ENFORCED — without it, Cognito does not evaluate risk (compromised
 * credentials, adaptive auth) on sign-in/sign-up.
 *
 * The condition is the rule description `cognitoAdvancedSecurity`
 * (packages/core/src/rule-description/aws/cognito-advanced-security.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cognitoAdvancedSecurity } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkCognitoAdvancedSecurity = cloudFormationCheck(cognitoAdvancedSecurity, "WAW050");

export const waw050: PostSynthCheck = {
  id: "WAW050",
  description: "Cognito UserPool does not have advanced security (risk-based auth) enabled",
  check: checkCognitoAdvancedSecurity,
};
