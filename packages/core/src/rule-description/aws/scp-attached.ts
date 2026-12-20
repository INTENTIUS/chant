/**
 * A service control policy attached to no target: WAW057 (CloudFormation).
 * Only a non-empty `TargetIds` list passes; an intrinsic is not judged.
 */
import { describeRule } from "../../rule-description";

export const scpAttached = describeRule({
  key: "aws/scp-attached",
  cloud: "aws",
  when: { attr: "type", op: "equals", value: "SERVICE_CONTROL_POLICY" },
  require: { all: [{ attr: "targetIds", op: "is_type", value: "list" }, { attr: "targetIds", op: "is_not_empty" }] },
  faces: {
    cloudformation: {
      id: "WAW057",
      description: "SCP guardrail is attached to no targets — it enforces nothing",
      level: "error",
      resources: [{ type: "AWS::Organizations::Policy", attrs: { type: "Type", targetIds: "TargetIds" } }],
      unknown: "pass",
      message: 'SCP "{name}" is attached to no targets — a detached guardrail enforces nothing; attach it to the root or an OU via TargetIds',
    },
  },
});
