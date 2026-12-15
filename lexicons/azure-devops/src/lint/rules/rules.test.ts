import { describe, expect, test } from "vitest";
import * as ts from "typescript";
import type { LintContext } from "@intentius/chant/lint/rule";
import { explicitTriggerRule } from "./index";

function ctx(code: string): LintContext {
  return { sourceFile: ts.createSourceFile("pipeline.ts", code, ts.ScriptTarget.Latest, true), entities: [], filePath: "pipeline.ts" };
}

describe("ADO001: a Pipeline names its trigger", () => {
  test("flags a Pipeline with no trigger, at its line", () => {
    const diags = explicitTriggerRule.check(ctx(`export const p = new Pipeline({\n  steps: [],\n});`));
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ ruleId: "ADO001", severity: "warning", line: 1 });
    expect(diags[0]!.message).toContain('trigger: "none"');
  });

  test("passes a named trigger, a shorthand one, and other constructors", () => {
    expect(explicitTriggerRule.check(ctx(`new Pipeline({ trigger: "none", steps: [] });`))).toHaveLength(0);
    expect(explicitTriggerRule.check(ctx(`const trigger = "none"; new ado.Pipeline({ trigger });`))).toHaveLength(0);
    expect(explicitTriggerRule.check(ctx(`new Template({ steps: [] });`))).toHaveLength(0);
  });
});
