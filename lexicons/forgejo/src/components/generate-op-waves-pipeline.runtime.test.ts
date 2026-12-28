/** A wave that applies on an op runtime, on Forgejo: the applying job starts the run and holds no identity. */
import { expect, test } from "vitest";
import type { OpWavesSpec } from "@intentius/chant/op/op-waves";
import { parseYAML } from "@intentius/chant/yaml";
import { generateForgejoOpWavesPipeline } from "./generate-op-waves-pipeline";

test("before merge the applying job hands the machine no job token, which writes on Forgejo, and hands its record on as outputs", () => {
  const spec: OpWavesSpec = {
    name: "deploy",
    op: "pulumi-up",
    plan: ["./bin/plan", "{target}", "{plan}"],
    waves: [{ name: "prod", runs: [{ target: "prod" }], runtime: { name: "fly", variables: { CHANT_GIT_READ_TOKEN: "${{ secrets.READS }}" } } }],
  };
  const { jobs } = parseYAML(generateForgejoOpWavesPipeline(spec, { specFile: "waves.json", beforeMerge: { merge: "manual" } }).files[0]!.yaml) as { jobs: Record<string, { needs: string[]; outputs?: object; env: Record<string, string>; steps: { name?: string; env?: Record<string, string>; run?: string }[] }> };
  const start = jobs["wave-1-prod-share-1"]!;
  expect(start.needs).toEqual(["wave-1-prod-gate"]);
  expect(start.env.CHANT_GIT_READ_TOKEN).toBe("${{ secrets.READS }}");
  const holders = start.steps.filter((s) => /github\.token|GITHUB_TOKEN/.test(JSON.stringify(s.env ?? {})));
  expect(holders.map((s) => s.name)).toEqual(["Check the job runs where the spec set it to run", "Check out the default branch and fetch the pull request's decided head, with the token in this step alone"]);
  expect(start.steps.find((s) => s.run?.includes("--phase apply"))!.run!.split("\n")[0]).toContain("unset");
  expect(start.outputs).toBeDefined();
});

test("the secret that starts the machine is in the applying job alone, which waits for the gate and never has the change's code", () => {
  const spec: OpWavesSpec = {
    name: "deploy",
    op: "pulumi-up",
    plan: ["./bin/plan", "{target}", "{plan}"],
    waves: [{ name: "prod", runs: [{ target: "prod" }], runtime: { name: "fly", variables: { FLY_API_TOKEN: "${{ secrets.FLY_API_TOKEN }}" } } }],
  };
  const { jobs } = parseYAML(generateForgejoOpWavesPipeline(spec, { specFile: "waves.json", beforeMerge: { merge: "manual" } }).files[0]!.yaml) as { jobs: Record<string, { needs?: string | string[]; steps: unknown[] }> };
  const holds = Object.keys(jobs).filter((name) => JSON.stringify(jobs[name]).includes("FLY_API_TOKEN"));
  expect(holds).toEqual(["wave-1-prod-share-1"]);
  expect(jobs[holds[0]!]!.needs).toEqual(["wave-1-prod-gate"]);
  expect(JSON.stringify(jobs[holds[0]!]!.steps)).not.toContain("git checkout -q --detach");
});

test("the applying job starts the run with the runtime's variables, which the deciding job is not given", () => {
  const spec: OpWavesSpec = {
    name: "deploy",
    op: "pulumi-up",
    plan: ["./bin/plan", "{target}", "{plan}"],
    waves: [{ name: "prod", runs: [{ target: "prod" }], idTokens: { CLOUD_TOKEN: "aud" }, runtime: { name: "fly", variables: { FLY_API_TOKEN: "${{ secrets.FLY_API_TOKEN }}" } } }],
  };
  const { jobs } = parseYAML(generateForgejoOpWavesPipeline(spec, { specFile: "waves.json" }).files[0]!.yaml) as { jobs: Record<string, { env: Record<string, string>; steps: unknown[] }> };
  const apply = jobs["wave-1-prod-share-1"]!;
  expect(JSON.stringify(apply.steps)).toContain("run wave --spec waves.json --wave 1 --on fly --share 1");
  expect(apply.env.FLY_API_TOKEN).toBe("${{ secrets.FLY_API_TOKEN }}");
  expect(apply.env).not.toHaveProperty("CLOUD_TOKEN_AUDIENCE");
  expect(jobs["wave-1-prod-decide"]!.env).not.toHaveProperty("FLY_API_TOKEN");
});
