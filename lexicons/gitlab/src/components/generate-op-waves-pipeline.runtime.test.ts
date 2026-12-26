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
  expect(apply.environment).toEqual(decide.environment);
  expect(apply.variables.CHANT_GIT_TOKEN).toBe("$LEDGER_TOKEN");
  expect(apply.id_tokens).toBeUndefined();
  expect(apply.script.join("\n")).toContain("run wave --spec w.json --wave 1 --on fly --share 1");
  expect(JSON.stringify(apply)).not.toContain("role/plan");
  expect(Object.keys(decide.id_tokens!)).toContain("TOOL_TOKEN");
  expect(decide.variables).not.toHaveProperty("CHANT_GIT_TOKEN");
});

test("a runtime in a cloud gives the applying job the identity that starts the machine", () => {
  const apply = jobsOf({ name: "aws", cloud: role("start") })["wave-1-prod-share-1"]!;
  expect(JSON.stringify(apply.variables)).toContain("role/start");
  expect(Object.keys(apply.id_tokens!)).toHaveLength(1);
});
