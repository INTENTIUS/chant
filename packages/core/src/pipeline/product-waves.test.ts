/** #5710: the risk, replan, canary and wave mapping the products share. */
import { describe, expect, test } from "vitest";
import { pipelineFromConfig, strictestGate, wavesPerStage, type PipelineConfigInput } from "../pipeline";

const CHECK = { kind: "command", command: ["true"] };
const wave = (name: string, ...targets: string[]) => ({ name, runs: targets.map((target) => ({ target })) });
const input: PipelineConfigInput = { name: "shop", promotion: ["dev", "prod"], waves: { dev: [wave("one", "a"), wave("two", "b")], prod: [wave("one", "c")] }, defaults: { op: "shop" } };

describe("pipelineFromConfig", () => {
  test("a top-level risk and replan_dependents are the defaults, beside the holds given", () => {
    const d = pipelineFromConfig({ ...input, defaults: { op: "shop", holds: { risk: { questions: [] } as never } }, risk: { approve_above: 0.5, approval_rules: [{ count: 1 }] }, replanDependents: ["net/*"] });
    expect(d.defaults).toEqual({ op: "shop", holds: { risk: { questions: [], approveAbove: 0.5, quorum: [{ count: 1 }] } }, replanDependents: ["net/*"] });
    expect(pipelineFromConfig(input).defaults).toEqual({ op: "shop" });
    expect(() => pipelineFromConfig({ ...input, risk: { approval_rules: [{ any: [{ count: 1 }] }] } })).toThrow(/^risk\.approval_rules holds a group/);
  });

  test("a stage's risk takes the top level's approve_above when it has none", () => {
    const environments = { dev: { risk: { approval_rules: [{ count: 2 }] } }, prod: { risk: { approve_above: 0.1 } } };
    const holds = (risk?: { approve_above: number }) => pipelineFromConfig({ ...input, environments, ...(risk ? { risk } : {}) }).stages.map((s) => s.gate?.holds?.risk);
    expect(holds({ approve_above: 0.5 })).toEqual([{ approveAbove: 0.5, quorum: [{ count: 2 }] }, { approveAbove: 0.1 }]);
    expect(holds()).toEqual([{ quorum: [{ count: 2 }] }, { approveAbove: 0.1 }]);
  });

  test("a canary mark is refused where nothing waits for it, or taken off", () => {
    const marked = { ...input, waves: { dev: [{ ...wave("one", "a"), canary: true }, wave("two", "b")], prod: [{ ...wave("one", "c"), canary: true }] } };
    const soak = { duration: "5m", checks: [CHECK] };
    const both = { ...marked, environments: { dev: { soak }, prod: { soak } } };
    expect(() => pipelineFromConfig(both)).toThrow(/only wave/);
    const marks = (i: PipelineConfigInput) => pipelineFromConfig({ ...i, canary: "where-it-holds" }).stages.map((s) => s.waves[0]!.canary);
    expect(marks(both)).toEqual([true, undefined]);
    expect(marks(marked)).toEqual([undefined, undefined]);
  });
});

describe("wavesPerStage", () => {
  const envOf = (t: string) => t.split("/")[0];

  test("cuts the waves to each stage's own runs, renumbered and sorted", () => {
    const waves = [wave("canary", "dev/z"), wave("next", "prod/b", "dev/c", "dev/a"), wave("last", "prod/a")];
    const out = wavesPerStage({
      stages: ["dev", "prod"],
      waves,
      run: (r, stage) => (envOf(r.target) === stage ? { target: r.target } : undefined),
      empty: "drop",
      name: (n) => `wave ${n}`,
      sort: true,
      wave: () => ({}),
      canary: (t) => t === "dev/z",
    });
    expect(out).toEqual({
      dev: [{ name: "wave 1", runs: [{ target: "dev/z" }], canary: true }, { name: "wave 2", runs: [{ target: "dev/a" }, { target: "dev/c" }] }],
      prod: [{ name: "wave 1", runs: [{ target: "prod/b" }] }, { name: "wave 2", runs: [{ target: "prod/a" }] }],
    });
  });

  test("moves each run to the stage's own target, and keeps the wave's settings and an empty wave", () => {
    const waves = [{ ...wave("one", "app/dev"), canary: true, environment: { name: "dev" } }, wave("two", "net/dev")];
    const out = wavesPerStage({
      stages: ["dev", "prod"],
      waves,
      run: (r, stage) => (stage === "prod" && r.target.startsWith("net/") ? undefined : { ...r, target: `${envOf(r.target)}/${stage}` }),
      empty: "keep",
      wave: ({ environment: _environment, ...rest }, runs) => ({ ...rest, gate: strictestGate(runs.map((r) => (r.target === "app/prod" ? "always" : undefined))) }),
    });
    expect(out.prod).toEqual([{ name: "one", canary: true, gate: "always", runs: [{ target: "app/prod" }] }, { name: "two", runs: [] }]);
    expect(waves[0]).toMatchObject({ environment: { name: "dev" }, runs: [{ target: "app/dev" }] });
  });

  test("a stage no run belongs to has no waves", () => {
    expect(wavesPerStage({ stages: ["x"], waves: [wave("one", "a")], run: () => undefined, empty: "drop" })).toEqual({ x: [] });
  });
});

test("strictestGate", () => {
  expect(strictestGate(["never", undefined, "on-destructive"])).toBe("on-destructive");
  expect(strictestGate(["always", "never"])).toBe("always");
  expect(strictestGate([undefined])).toBeUndefined();
});
