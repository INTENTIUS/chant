import { describe, expect, test } from "vitest";
import type { Declarable } from "@intentius/chant/declarable";
import type { PostSynthContext } from "@intentius/chant/lint/post-synth";
import { Pipeline, type PipelineProps } from "../../resources";
import { postSynthChecks } from "./index";
import { ado101 } from "./ado101-schedule-always";

function ctx(...pipelines: Array<[string, PipelineProps]>): PostSynthContext {
  const entities = new Map(pipelines.map(([n, p]) => [n, new Pipeline(p) as unknown as Declarable]));
  return { outputs: new Map(), entities, buildResult: { outputs: new Map(), entities, warnings: [], errors: [], sourceFileCount: 1 } };
}

describe("ADO101: a schedule says whether it runs when nothing changed", () => {
  test("the barrel lists the check", () => {
    expect(postSynthChecks.map((c) => c.id)).toEqual(["ADO101"]);
  });

  test("warns on each schedule with no always, naming it", () => {
    const diags = ado101.check(ctx(["nightly", { trigger: "none", schedules: [{ cron: "0 3 * * *" }, { cron: "0 4 * * 0", always: true }, { cron: "0 5 * * *" }] }]));
    expect(diags.map((d) => d.message)).toEqual([expect.stringContaining("schedule 1 (0 3 * * *)"), expect.stringContaining("schedule 3 (0 5 * * *)")]);
    expect(diags[0]).toMatchObject({ checkId: "ADO101", severity: "warning", entity: "nightly", lexicon: "azure-devops" });
  });

  test("passes always set either way, and a pipeline with no schedule", () => {
    expect(ado101.check(ctx(["a", { trigger: "none", schedules: [{ cron: "0 3 * * *", always: false }] }], ["b", { trigger: "none" }]))).toEqual([]);
  });
});
