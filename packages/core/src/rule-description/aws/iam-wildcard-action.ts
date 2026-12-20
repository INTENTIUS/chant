/**
 * An IAM policy statement with `Action: "*"`: WAW020 (CloudFormation).
 *
 * The statements are those of `PolicyDocument`, `AssumeRolePolicyDocument`
 * and each inline `Policies[].PolicyDocument`, on a policy, managed policy or
 * role. Only a `Statement` list is read, and only a literal `"*"`, alone or
 * in an `Action` list; `Effect`, `NotAction` and service wildcards are not.
 * One finding per resource.
 */
import { describeRule, type AttrMap, type Condition } from "../../rule-description";

const statements = (list: string) => ({ list, attrs: { action: "Action" } });
const ATTRS: AttrMap = {
  documentStatements: statements("PolicyDocument.Statement"),
  trustStatements: statements("AssumeRolePolicyDocument.Statement"),
  policies: { list: "Policies", attrs: { statements: statements("PolicyDocument.Statement") } },
};
const wildcard: Condition = { any: [{ attr: "action", op: "equals", value: "*" }, { attr: "action", op: "contains_item", value: "*" }] };

export const iamWildcardAction = describeRule({
  key: "aws/iam-wildcard-action",
  cloud: "aws",
  require: {
    all: [
      { none: "documentStatements", where: wildcard },
      { none: "trustStatements", where: wildcard },
      { none: "policies", where: { some: "statements", where: wildcard } },
    ],
  },
  faces: {
    cloudformation: {
      id: "WAW020",
      description: "IAM policy uses wildcard Action — use specific actions following least privilege",
      level: "warning",
      resources: ["AWS::IAM::Policy", "AWS::IAM::Role", "AWS::IAM::ManagedPolicy"].map((type) => ({ type, attrs: ATTRS })),
      unknown: "pass",
      message: 'IAM resource "{name}" has a policy statement with Action: "*" — use specific actions following least privilege',
    },
  },
});
