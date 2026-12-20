/**
 * A Cognito user pool that does not require MFA: WAW052 (CloudFormation).
 * Anything but a literal `ON` fails, an unset value included; an intrinsic is
 * not judged. A warning, and an error on the full/production tier (#894).
 */
import { describeRule } from "../../rule-description";

export const cognitoMfaRequired = describeRule({
  key: "aws/cognito-mfa-required",
  cloud: "aws",
  require: { attr: "mfa", op: "equals", value: "ON" },
  faces: {
    cloudformation: {
      id: "WAW052",
      description: "Cognito UserPool does not require MFA (full tier)",
      level: "warning",
      fullTierLevel: "error",
      resources: [{ type: "AWS::Cognito::UserPool", attrs: { mfa: "MfaConfiguration" }, expressionContainersAsAbsent: true }],
      unknown: "pass",
      message: 'Cognito UserPool "{name}" does not require MFA (MfaConfiguration: ON) — require it on the full/production tier',
    },
  },
});
