/**
 * A wave's `runtime`: the spec checks, the jobs it becomes, the identity each
 * job holds, the pipeline generator's rules, and `--on` on the job.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "../cli/parse-args";
import { runOpWaveCommand } from "../cli/handlers/run-wave";
import { opWaveHostOn, opWaveMachines } from "../cli/handlers/wave-host";
import type { CommandContext } from "../cli/registry";
import { resolveCloudIdentity } from "../ci-identity";
import type { LexiconPlugin } from "../lexicon";
import { generatePipeline } from "../pipeline/generate";
import { pipelineFromConfig } from "../pipeline/product";
import { asPipelineSpec } from "../pipeline/spec";
import { assertOpWavesSpec, opWaveJobCloud, opWaveJobRuntime, opWaveJobs, type OpWave, type OpWavesSpec } from "./op-waves";
import { withProductWaveHook, type ProductWaveEnd } from "./op-waves-after-plan";
import { runOpWave } from "./op-waves-run";

const plan = { aws: { role: "arn:aws:iam::1:role/plan", audience: "sts.amazonaws.com" } } as unknown as OpWave["cloud"];
const start = { aws: { role: "arn:aws:iam::1:role/start", audience: "sts.amazonaws.com" } } as unknown as OpWave["cloud"];
const spec = (w: Partial<OpWave> = {}): OpWavesSpec => ({
  name: "tf-apply",
  op: "tf-apply",
  plan: ["tool", "plan", "{target}", "--out", "{plan}"],
  apply: ["tool", "apply", "{target}", "--plan", "{plan}"],
  waves: [{ name: "prod", runs: [{ target: "a" }, { target: "b" }], ...w }],
});
const runtime = { name: "fly", profile: "prod" };

afterEach(() => vi.restoreAllMocks());

describe("the spec", () => {
  test("one share is a deciding job and an applying job that starts the run", () => {
    const jobs = opWaveJobs(spec({ runtime }), "w.json");
    expect(jobs.map((j) => [j.jobName, j.kind, j.needs, j.command.join(" ")])).toEqual([
      ["wave-1-prod-decide", "decide", [], "chant run wave --spec w.json --wave 1 --decide"],
      ["wave-1-prod-share-1", "share", ["wave-1-prod-decide"], "chant run wave --spec w.json --wave 1 --on fly --profile prod --share 1"],
    ]);
    const grouped = opWaveJobs(spec({ runtime: { name: "k8s" }, jobs: [{ name: "all", runs: ["*"] }] }), "w.json");
    expect(grouped.at(-1)!.command.join(" ")).toBe("chant run wave --spec w.json --wave 1 --on k8s --group all");
    // Without it the wave is the one job it was.
    expect(opWaveJobs(spec(), "w.json").map((j) => j.command.join(" "))).toEqual(["chant run wave --spec w.json --wave 1"]);
  });

  test("the applying job never holds the wave's identity", () => {
    const own = spec({ cloud: plan, runtime: { ...runtime, cloud: start } });
    const [decide, apply] = opWaveJobs(own, "w.json");
    expect(opWaveJobCloud(own, decide!)).toEqual(plan);
    expect(opWaveJobCloud(own, apply!)).toEqual(start);
    expect(opWaveJobCloud(spec({ cloud: plan, runtime }), apply!)).toBeUndefined();
  });

  test("a job group's own profile stands in its jobs' commands and names its machine", () => {
    const own = spec({ runtime: { ...runtime, cloud: start }, jobs: [{ name: "one", runs: ["a"], profile: "prod-a" }, { name: "two", runs: ["b"], shares: 2 }] });
    expect(opWaveJobs(own, "w.json").slice(1).map((j) => j.command.slice(7).join(" "))).toEqual([
      "--on fly --profile prod-a --group one",
      "--on fly --profile prod --group two --share 1",
      "--on fly --profile prod --group two --share 2",
    ]);
    expect(opWaveMachines(own, "https://github.com/acme/infra.git").map((m) => [m.job, m.profile])).toEqual([["wave-1-prod-one", "prod-a"], ["wave-1-prod-two-share-1", "prod"], ["wave-1-prod-two-share-2", "prod"]]);
    expect(opWaveJobRuntime(own, { wave: 1, kind: "share", group: "one" })).toEqual({ ...runtime, profile: "prod-a", cloud: start });
    const refuses = (w: Partial<OpWave>, why: RegExp) => expect(() => assertOpWavesSpec(spec(w))).toThrow(why);
    refuses({ jobs: [{ name: "one", runs: ["*"], profile: "p" }] }, /set the wave's runtime/);
    refuses({ runtime, jobs: [{ name: "one", runs: ["*"], profile: "a b" }] }, /profile must be a profile's name/);
  });

  test("refuses a runtime no applying job could start", () => {
    const refuses = (w: Record<string, unknown>, why: RegExp) => expect(() => assertOpWavesSpec(spec(w as Partial<OpWave>))).toThrow(why);
    refuses({ runtime: "fly" }, /runtime must be/);
    refuses({ runtime: { name: "local" } }, /leave runtime out/);
    refuses({ runtime: { name: "fly; true" } }, /runtime\.name must be/);
    refuses({ runtime: { name: "fly", profile: "a b" } }, /runtime\.profile must be/);
    refuses({ runtime: { name: "fly", image: "x" } }, /runtime\.image is not a setting/);
    refuses({ runtime: { name: "fly", variables: { "a-b": "x" } } }, /runtime\.variables must be/);
    refuses({ runtime, jobs: [{ name: "all", runs: ["*"], cloud: plan }] }, /job group "all" has cloud/);
    refuses({ runtime, environment: { name: "prod" }, planEnvironment: { name: "prod" } }, /planEnvironment is "prod", the environment its applying job starts the machine from/);
    refuses({ runtime, planEnvironment: { name: "eu" }, jobs: [{ name: "all", runs: ["*"], environment: { name: "eu" } }] }, /planEnvironment is "eu"/);
    expect(() => assertOpWavesSpec(spec({ runtime, environment: { name: "prod" }, planEnvironment: { name: "prod-plan" } }))).not.toThrow();
    const rest = { ...spec({ runtime, runs: [], discover: true, rest: true }), plan: undefined, planWave: ["tool", "{runs}", "{plans}"] } as OpWavesSpec;
    expect(() => assertOpWavesSpec(rest)).toThrow(/has runtime and rest/);
  });
});

describe("the pipeline generator", () => {
  const identity = { aws: { rules: [{ plan: "arn:aws:iam::1:role/plan", apply: "arn:aws:iam::1:role/apply" }] } } as never;
  const wave = (name: string, extra: object = {}) => ({ name, runs: [{ target: name }], ...extra });
  const render = async (waves: Record<string, object[]>) => {
    const rendered: OpWavesSpec[] = [];
    const plugin = { generateOpWavesPipeline: (s: OpWavesSpec) => (rendered.push(s), { files: [], jobs: [] }), generatePipelinePromote: () => [] } as never;
    const declared = asPipelineSpec(pipelineFromConfig({ name: "shop", promotion: ["dev", "prod"], defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } }, waves: waves as never }));
    return { got: await generatePipeline(declared, "github", { identity }, plugin), rendered };
  };

  test("a runtime wave takes the stage's plan identity, and another its apply identity", async () => {
    const { got, rendered } = await render({ dev: [wave("a", { runtime }), wave("b")], prod: [wave("prod")] });
    expect(got.error).toBeUndefined();
    const want = resolveCloudIdentity(identity, "dev")!;
    expect(rendered[0]!.waves.map((w) => w.cloud)).toEqual([want.plan, want.apply]);
  });

  test("a promoted stage hands its waves on and decides with the plan identity", async () => {
    const promotes: Array<{ stages: Array<{ name: string; cloud?: unknown; waves?: { spec: OpWavesSpec; specFile: string } }> }> = [];
    const plugin = { generateOpWavesPipeline: () => ({ files: [], jobs: [] }), generatePipelinePromote: (i: (typeof promotes)[number]) => (promotes.push(i), []) } as never;
    const declared = asPipelineSpec(pipelineFromConfig({ name: "shop", promotion: ["dev", "test", "prod"], defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } }, waves: { dev: [wave("dev")], test: [wave("test")], prod: [wave("prod", { runtime }), wave("after")] } as never }));
    expect((await generatePipeline(declared, "github", { identity }, plugin)).error).toBeUndefined();
    const [test, prod] = promotes[0]!.stages;
    const want = resolveCloudIdentity(identity, "prod")!;
    expect([test!.cloud, test!.waves]).toEqual([want.apply, undefined]);
    expect(prod!.cloud).toEqual(want.plan);
    expect(prod!.waves!.specFile).toBe(".chant/op-waves/shop-prod.spec.json");
    expect(prod!.waves!.spec.waves.map((w) => w.cloud)).toEqual([want.plan, want.apply]);
  });
});

describe("the job", () => {
  test("a job that was given no runtime applies nothing", async () => {
    const opts = { spec: spec({ runtime }), specFile: "w.json", wave: 1, cwd: tmpdir(), runs: { append: async () => {} }, log: () => {} };
    await expect(runOpWave(opts)).rejects.toThrow(/applies on the fly runtime.*Run its deciding job/);
    await expect(runOpWave({ ...opts, share: 1 })).rejects.toThrow(/Run it with --on fly/);
  });

  test("a product's onEnd is told how the job ended, and one that throws changes nothing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const file = join(mkdtempSync(join(tmpdir(), "op-wave-runtime-")), "w.json");
    writeFileSync(file, JSON.stringify(spec({ runtime })));
    const ends: ProductWaveEnd[] = [];
    const args = parseArgs(["run", "wave", "--spec", file, "--wave", "1", "--share", "1"]);
    const onEnd = (end: ProductWaveEnd) => {
      ends.push(end);
      throw new Error("no report");
    };
    expect(await withProductWaveHook({ onEnd }, () => runOpWaveCommand({ args, plugins: [] } as unknown as CommandContext))).toBe(1);
    expect(ends).toMatchObject([{ wave: 1, job: "share", share: 1, error: expect.stringContaining("Run it with --on fly") }]);
    expect(err.mock.calls.flat().join("\n")).toContain("the product's report of it failed: no report");
  });

  test("--on takes an applying job, and a configured lexicon that runs a command line", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const file = join(mkdtempSync(join(tmpdir(), "op-wave-runtime-")), "w.json");
    writeFileSync(file, JSON.stringify(spec({ runtime })));
    const args = parseArgs(["run", "wave", "--spec", file, "--wave", "1", "--on", "fly", "--profile", "prod", "--decide"]);
    expect(await runOpWaveCommand({ args, plugins: [] } as unknown as CommandContext)).toBe(1);
    expect(err.mock.calls.flat().join("\n")).toContain("pass it with --share or --group");

    const provider = { name: "fly", runsCommands: true };
    const plugins = [{ name: "fly", opRuntime: provider }, { name: "old", opRuntime: { name: "old" } }, { name: "aws" }] as unknown as LexiconPlugin[];
    expect(await opWaveHostOn({ on: "fly", profile: "prod", bin: "tool", renderSpec: true, plugins, env: { CHANT_WAVES_SPEC_COMMAND: '["tool","waves"]', CHANT_LOCK_WAIT: "60", FLY_API_TOKEN: "s3cret" } })).toEqual({
      provider,
      profile: "prod",
      bin: "tool",
      args: ["--render-spec"],
      env: { CHANT_WAVES_SPEC_COMMAND: '["tool","waves"]', CHANT_LOCK_WAIT: "60" },
    });
    await expect(opWaveHostOn({ on: "old", plugins })).rejects.toThrow(/does not run a command line/);
    await expect(opWaveHostOn({ on: "aws", plugins })).rejects.toThrow(/does not host Op runs/);
    await expect(opWaveHostOn({ on: "fly", cwd: mkdtempSync(join(tmpdir(), "op-wave-runtime-")) })).rejects.toThrow(/not a configured lexicon/);
  });

  test("--on names a lexicon's further runtime, which hosts single Ops alone", async () => {
    const provider = { name: "fly", runsCommands: true };
    const plugins = [{ name: "fly", opRuntime: provider, opRuntimes: [{ name: "sprites", runsCommands: true }] }] as unknown as LexiconPlugin[];
    const cwd = mkdtempSync(join(tmpdir(), "op-wave-runtime-"));
    await expect(opWaveHostOn({ on: "sprites", plugins, cwd })).rejects.toThrow('--on sprites: the sprites runtime of lexicon "fly" runs single Ops, and no waves. Use --on fly');
  });
});
