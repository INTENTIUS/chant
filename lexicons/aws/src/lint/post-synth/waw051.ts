/**
 * WAW051: Cognito Implicit OAuth Grant Allowed
 *
 * Flags UserPoolClients whose AllowedOAuthFlows include the deprecated
 * "implicit" grant — it returns tokens directly in the redirect URL (exposed
 * in browser history/referrer headers) instead of via a code exchange.
 *
 * The condition is the rule description `cognitoImplicitGrant`
 * (packages/core/src/rule-description/aws/cognito-implicit-grant.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cognitoImplicitGrant } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkCognitoImplicitGrant = cloudFormationCheck(cognitoImplicitGrant, "WAW051");

export const waw051: PostSynthCheck = {
  id: "WAW051",
  description: "Cognito UserPoolClient allows the deprecated implicit OAuth grant",
  check: checkCognitoImplicitGrant,
};
