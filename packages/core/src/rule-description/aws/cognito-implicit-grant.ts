/**
 * A Cognito user pool client that allows the implicit OAuth grant: WAW051
 * (CloudFormation). Only a list of flows is judged.
 */
import { describeRule } from "../../rule-description";

export const cognitoImplicitGrant = describeRule({
  key: "aws/cognito-implicit-grant",
  cloud: "aws",
  require: { not: { attr: "flows", op: "contains_item", value: "implicit" } },
  faces: {
    cloudformation: {
      id: "WAW051",
      description: "Cognito UserPoolClient allows the deprecated implicit OAuth grant",
      level: "error",
      resources: [{ type: "AWS::Cognito::UserPoolClient", attrs: { flows: "AllowedOAuthFlows" } }],
      unknown: "pass",
      message: 'Cognito UserPoolClient "{name}" allows the implicit OAuth grant — use the authorization code grant instead',
    },
  },
});
