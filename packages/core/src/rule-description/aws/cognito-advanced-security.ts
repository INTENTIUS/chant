/**
 * A Cognito user pool without advanced security: WAW050 (CloudFormation) and
 * TF207 (Terraform, aws set). Only `AUDIT` and `ENFORCED` pass:
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_user_pool#user_pool_add_ons
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const cognitoAdvancedSecurity = describeRule({
  key: "aws/cognito-advanced-security",
  cloud: "aws",
  types: { mode: "string" },
  require: { attr: "mode", op: "within", value: ["AUDIT", "ENFORCED"] },
  faces: {
    cloudformation: {
      id: "WAW050",
      description: "Cognito UserPool does not have advanced security (risk-based auth) enabled",
      level: "error",
      resources: [{ type: "AWS::Cognito::UserPool", attrs: { mode: "UserPoolAddOns.AdvancedSecurityMode" } }],
      unknown: "pass",
      message: 'Cognito UserPool "{name}" does not have advanced security enabled — set UserPoolAddOns.AdvancedSecurityMode to AUDIT or ENFORCED',
    },
    terraform: {
      id: "TF207",
      description: "Cognito user pool does not have advanced security enabled",
      level: "error",
      resources: [{ type: "aws_cognito_user_pool", attrs: { mode: "user_pool_add_ons.advanced_security_mode" } }],
      message: "does not set `user_pool_add_ons { advanced_security_mode }` to `AUDIT` or `ENFORCED`, so risk-based authentication is off.",
      notDetermined: "TF207 does not evaluate expressions, so it cannot tell whether this pool has advanced security.",
      plan: {
        message: "plans a pool without `user_pool_add_ons { advanced_security_mode }` set to `AUDIT` or `ENFORCED`, so risk-based authentication is off.",
        notDetermined: "so TF207 cannot tell whether the pool has advanced security. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Cognito user pool does not have advanced security enabled",
        remediation: "Add `user_pool_add_ons { advanced_security_mode = \"AUDIT\" }` (or `ENFORCED`).",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
