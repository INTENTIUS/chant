import type { LintRule, LintDiagnostic, LintContext } from "@intentius/chant/lint/rule";
import { at, hasProperty, pipelineLiterals } from "./pipeline-literal";

/**
 * ADO001: a Pipeline names its trigger.
 *
 * With no `trigger` key, Azure Pipelines runs the pipeline on a push to any
 * branch of the repository. A pipeline that deploys or applies then runs from
 * a feature branch as soon as one is pushed. Write `trigger: "none"` for a
 * pipeline started by hand or by a schedule, or name the branches.
 */
export const explicitTriggerRule: LintRule = {
  id: "ADO001",
  severity: "warning",
  category: "correctness",
  description: "A Pipeline should name its trigger; without one Azure Pipelines runs it on a push to any branch",

  check(context: LintContext): LintDiagnostic[] {
    const { sourceFile } = context;
    return pipelineLiterals(sourceFile)
      .filter((obj) => !hasProperty(obj, "trigger", sourceFile))
      .map((obj) => at(sourceFile, obj, "ADO001", "warning", 'This Pipeline names no trigger, so Azure Pipelines runs it on a push to any branch; write trigger: "none" or name the branches.'));
  },
};
