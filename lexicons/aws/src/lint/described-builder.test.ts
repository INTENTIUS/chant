/**
 * The CloudFormation builder's own options (#5679): a face's `fullTierLevel`
 * on the full/production tier, and resource shapes passed in by a rule file
 * whose types come from the lexicon's data.
 */
import { describe, expect, test } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { describeRule } from "@intentius/chant/rule-description";
import { cloudFormationCheck } from "./described";

const d = describeRule({
  key: "aws/test-builder",
  cloud: "aws",
  require: { attr: "on", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "ZZZ100",
      description: "d",
      level: "warning",
      fullTierLevel: "error",
      resources: [{ type: "AWS::T::A", attrs: { on: "On" } }],
      unknown: "pass",
      message: '"{name}" ({type}) is off',
    },
  },
});
const ctx = (env?: string) => ({ ...createPostSynthContext({ aws: { Resources: { A: { Type: "AWS::T::A", Properties: {} }, B: { Type: "AWS::T::B", Properties: { Switch: false } } } } }), env });

describe("cloudFormationCheck", () => {
  test("reports at the face's level, and at fullTierLevel on the full/production tier", () => {
    const check = cloudFormationCheck(d, "ZZZ100");
    expect(check(ctx()).map((f) => f.severity)).toEqual(["warning"]);
    expect(check(ctx("dev")).map((f) => f.severity)).toEqual(["warning"]);
    for (const env of ["prod", "production", "full"]) expect(check(ctx(env)).map((f) => f.severity)).toEqual(["error"]);
  });

  test("takes the resource shapes a rule file passes, checked like the face's own", () => {
    const check = cloudFormationCheck(d, "ZZZ100", [{ type: "AWS::T::B", attrs: { on: "Switch" } }]);
    expect(check(ctx()).map((f) => f.message)).toEqual(['"B" (AWS::T::B) is off']);
    expect(() => cloudFormationCheck(d, "ZZZ100", [{ type: "AWS::T::B", attrs: {} }])).toThrow(/no path for "on"/);
  });
});
