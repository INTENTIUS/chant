/**
 * A service control policy with no `Deny` statement: WAW056
 * (CloudFormation). `Content` is the policy document, as an object or as JSON
 * text; text that does not parse, or a document that is not an object, is not
 * judged. A lone `Statement` object counts as one statement. An intrinsic
 * `Type` or `Content` is not judged; an intrinsic inside the document is not a
 * `Deny`.
 */
import { describeRule } from "../../rule-description";

export const scpDeniesNothing = describeRule({
  key: "aws/scp-denies-nothing",
  cloud: "aws",
  when: { all: [{ attr: "type", op: "equals", value: "SERVICE_CONTROL_POLICY" }, { attr: "content", op: "is_type", value: ["map", "list"] }] },
  require: { some: "statements", where: { attr: "effect", op: "equals", value: "Deny" } },
  faces: {
    cloudformation: {
      id: "WAW056",
      description: "SCP guardrail has no Deny statement — it constrains nothing",
      level: "error",
      resources: [
        {
          type: "AWS::Organizations::Policy",
          attrs: { type: "Type", content: "Content", statements: { list: "Content.Statement", attrs: { effect: "Effect" }, single: true } },
          expressionAsAbsent: ["type", "content"],
          jsonText: ["Content"],
        },
      ],
      unknown: "fail",
      message: 'SCP "{name}" has no Deny statement — SCPs only filter permissions, so a Deny-less SCP guards nothing',
    },
  },
});
