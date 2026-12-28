/**
 * A wave that applies on an op runtime, on GitLab: the deciding job holds the
 * plan identity, and the applying job holds only what starts the machine.
 */
import { expect, test } from "vitest";
import type { OpWave, OpWavesSpec } from "@intentius/chant/op/op-waves";
import { parseYAML } from "@intentius/chant/yaml";
import { generateGitlabOpWavesPipeline } from "./generate-op-waves-pipeline";

const role = (name: string) => ({ aws: { role: `arn:aws:iam::1:role/${name}`, audience: "sts.amazonaws.com" } }) as unknown as OpWave["cloud"];
const spec = (runtime: OpWave["runtime"]): OpWavesSpec => ({
  name: "tf-apply",
  op: "tf-apply",
  plan: ["tool", "plan", "{target}", "--out", "{plan}"],
  apply: ["tool", "apply", "{target}", "--plan", "{plan}"],
  waves: [{ name: "prod", runs: [{ target: "a" }], environment: { name: "production" }, cloud: role("plan"), idTokens: { TOOL_TOKEN: "tool.example" }, runtime }],
});
type Job = { variables: Record<string, string>; id_tokens?: Record<string, unknown>; environment?: unknown; script: string[] };
const jobsOf = (runtime: OpWave["runtime"]) => parseYAML(generateGitlabOpWavesPipeline(spec(runtime), { specFile: "w.json" }).files[0]!.yaml) as Record<string, Job>;

test("the applying job starts the run in the wave's environment, with the runtime's variables and no token", () => {
  const jobs = jobsOf({ name: "fly", variables: { CHANT_GIT_TOKEN: "$LEDGER_TOKEN" } });
  const decide = jobs["wave-1-prod-decide"]!;
  const apply = jobs["wave-1-prod-share-1"]!;
  // GitLab hands an environment's variables to each job that names it, so the deciding job names another.
  expect(apply.environment).toEqual({ name: "production" });
  expect(decide.environment).toEqual({ name: "chant-forge", action: "prepare" });
  expect(apply.variables.CHANT_GIT_TOKEN).toBe("$LEDGER_TOKEN");
  expect(apply.id_tokens).toBeUndefined();
  expect(apply.script.join("\n")).toContain("run wave --spec w.json --wave 1 --on fly --share 1");
  expect(JSON.stringify(apply)).not.toContain("role/plan");
  expect(Object.keys(decide.id_tokens!)).toContain("TOOL_TOKEN");
  expect(decide.variables).not.toHaveProperty("CHANT_GIT_TOKEN");
});

test("before merge the applying job stays at the default branch, drops the forge tokens and starts the machine after the gate", () => {
  const yaml = generateGitlabOpWavesPipeline(spec({ name: "fly", variables: { FLY_API_TOKEN: "$FLY", CHANT_GIT_READ_TOKEN: "$READS" } }), { specFile: "w.json", beforeMerge: { merge: "manual" } }).files[0]!.yaml;
  const jobs = parseYAML(yaml) as Record<string, Job & { needs?: unknown }>;
  const start = jobs["wave-1-prod-share-1"]!;
  expect(start.needs).toEqual(["wave-1-prod-gate"]);
  expect(start.id_tokens).toBeUndefined();
  expect(start.variables).toMatchObject({ FLY_API_TOKEN: "$FLY", CHANT_GIT_READ_TOKEN: "$READS" });
  const script = start.script.join("\n");
  expect(script).toContain("--on fly --share 1 --phase apply");
  expect(script).not.toContain("git checkout -q --detach");
  expect(script.indexOf("unset CHANT_FORGE_TOKEN")).toBeGreaterThan(-1);
  expect(script.indexOf("unset CHANT_FORGE_TOKEN")).toBeLessThan(script.indexOf("--phase apply"));
  expect(JSON.stringify(start)).not.toContain("role/");
  expect(JSON.stringify(jobs["wave-1-prod-plan"])).toContain("role/plan");
  expect(jobs["wave-1-prod-plan"]!.variables).not.toHaveProperty("FLY_API_TOKEN");
});

test("the job that starts the machine is the one in the wave's environment, whose protected variables the plan job is not handed", () => {
  const files = generateGitlabOpWavesPipeline(spec({ name: "fly", cloud: role("start"), variables: { FLY_API_TOKEN: "$FLY" } }), { specFile: "w.json", beforeMerge: { merge: "manual" } }).files;
  const inProduction: string[] = [];
  const starts: string[] = [];
  for (const file of files) {
    for (const [name, job] of Object.entries(parseYAML(file.yaml) as Record<string, Job & { environment?: { name?: string } }>)) {
      if (job.environment?.name === "production") inProduction.push(name);
      if (/\$FLY|role\/start/.test(JSON.stringify(job))) starts.push(name);
    }
  }
  expect(starts).toEqual(["wave-1-prod-share-1"]);
  expect(inProduction).toEqual(starts);
});

test("a runtime in a cloud gives the applying job the identity that starts the machine", () => {
  const apply = jobsOf({ name: "aws", cloud: role("start") })["wave-1-prod-share-1"]!;
  expect(JSON.stringify(apply.variables)).toContain("role/start");
  expect(Object.keys(apply.id_tokens!)).toHaveLength(1);
});
