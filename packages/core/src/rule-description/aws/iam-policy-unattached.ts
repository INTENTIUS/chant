/**
 * An IAM policy attached to no principal: WAW060 (CloudFormation).
 *
 * An `AWS::IAM::Policy` or `AWS::IAM::ManagedPolicy` passes when one of
 * `Roles`, `Users` or `Groups` is a non-empty list or an intrinsic, or when a
 * resource that is not an IAM policy, or the `Outputs` section, refers to it.
 */
import { describeRule, type Condition } from "../../rule-description";

const POLICIES = ["AWS::IAM::Policy", "AWS::IAM::ManagedPolicy"];
const principals = (attr: string): Condition => ({ all: [{ attr, op: "is_list" }, { attr, op: "is_not_empty" }] });
const attrs = {
  roles: "Roles",
  users: "Users",
  groups: "Groups",
  referrers: { related: "*" as const, exceptTypes: POLICIES, by: { refersFrom: "*" }, attrs: {} },
};

export const iamPolicyUnattached = describeRule({
  key: "aws/iam-policy-unattached",
  cloud: "aws",
  require: { any: [principals("roles"), principals("users"), principals("groups"), { some: "referrers" }] },
  faces: {
    cloudformation: {
      id: "WAW060",
      description: "IAM policy attached to no principal — it grants nothing",
      level: "warning",
      resources: POLICIES.map((type) => ({ type, attrs, expressionContainersAsAbsent: true })),
      unknown: "pass",
      message: (m) =>
        `${m.type === "AWS::IAM::ManagedPolicy" ? "Managed policy" : "Policy"} "${m.name}" is attached to no principal — no Roles/Users/Groups and nothing in the template references it; an unattached policy grants nothing`,
    },
  },
});
