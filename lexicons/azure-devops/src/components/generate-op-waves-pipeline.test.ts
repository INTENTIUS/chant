import { describe, expect, test } from "vitest";
import type { OpWavesSpec } from "@intentius/chant/op/op-waves";
import { parseYAMLDocument } from "@intentius/chant/yaml";
import { generateAzureDevOpsOpWavesPipeline } from "./generate-op-waves-pipeline";

const spec: OpWavesSpec = {
  name: "migrations",
  op: "migrate",
  plan: ["./bin/plan", "{target}", "{plan}"],
  notify: { slack: "SLACK_WEBHOOK_URL", webhook: "CHANT_WEBHOOK_URL", key: "CHANT_WEBHOOK_KEY" },
  waves: [
    { name: "dev", runs: [{ target: "dev" }], gate: "never", runner: "dev-pool" },
    { name: "prod", runs: [{ target: "a" }, { target: "b" }], shares: 2, environment: { name: "production" }, variables: { STAGE: "apply" } },
  ],
};

type Stage = { stage: string; dependsOn: string[]; jobs: Array<Record<string, unknown> & { steps?: Array<Record<string, unknown>>; strategy?: { runOnce: { deploy: { steps: Array<Record<string, unknown>> } } } }> };
const stepsOf = (job: Stage["jobs"][number]) => job.steps ?? job.strategy!.runOnce.deploy.steps;

describe("chant run --generate azure-devops --spec waves.json", () => {
  test("one stage per wave, each depending on the one before, on a push to the spec's branches", async () => {
    const { files, jobs } = generateAzureDevOpsOpWavesPipeline(spec, { specFile: "waves.json" });
    expect(files.map((f) => f.name)).toEqual(["migrations.yml"]);
    const doc = parseYAMLDocument(files[0]!.yaml) as { trigger: unknown; pr: unknown; stages: Stage[] };
    expect(doc.trigger).toEqual({ branches: { include: ["main"] } });
    expect(doc.pr).toBe("none");
    expect(doc.stages.map((s) => [s.stage, s.dependsOn])).toEqual([
      ["wave_1_dev", []],
      ["wave_2_prod", ["wave_1_dev"]],
    ]);
    expect(jobs.map((j) => [j.jobName, j.needs])).toEqual([
      ["wave_1_dev", []],
      ["wave_2_prod_decide", ["wave_1_dev"]],
      ["wave_2_prod_share_1", ["wave_2_prod_decide"]],
      ["wave_2_prod_share_2", ["wave_2_prod_decide"]],
    ]);
    await expect(files[0]!.yaml).toMatchFileSnapshot("./__golden__/op-waves.azure-devops.yml");
  });

  test("the gates: a waiting wave fails its job, and exit 1 ends it partially succeeded", () => {
    const yaml = generateAzureDevOpsOpWavesPipeline(spec, { specFile: "waves.json" }).files[0]!.yaml;
    expect(yaml).toContain("chant run wave --spec waves.json --wave 1 || code=$?");
    expect(yaml).toContain("##vso[task.complete result=SucceededWithIssues;]");
    expect(yaml).toContain('exit "$code"');
    expect(yaml).toContain("approve the digest it prints, then rerun the stage's failed jobs");
  });

  test("a wave's environment makes its applying jobs deployment jobs, and the deciding job hands its decision on", () => {
    const doc = parseYAMLDocument(generateAzureDevOpsOpWavesPipeline(spec, { specFile: "waves.json" }).files[0]!.yaml) as { stages: Stage[] };
    const [decide, share1] = doc.stages[1]!.jobs;
    expect(decide).toMatchObject({ job: "wave_2_prod_decide", variables: { STAGE: "apply" } });
    expect(share1).toMatchObject({ deployment: "wave_2_prod_share_1", environment: "production", dependsOn: ["wave_2_prod_decide"] });
    expect(stepsOf(share1!)[0]).toEqual({ download: "none" });
    expect(JSON.stringify(stepsOf(decide!))).toContain("migrations-wave-2-decision-$(System.JobAttempt)");
    expect(JSON.stringify(stepsOf(share1!))).toContain("for b in migrations-wave-2-decision; do");
    expect(doc.stages[0]!.jobs[0]).toMatchObject({ pool: { name: "dev-pool" }, timeoutInMinutes: 180 });
  });

  test("the notify variables reach every command step from the pipeline variables of the same names", () => {
    const doc = parseYAMLDocument(generateAzureDevOpsOpWavesPipeline(spec, { specFile: "waves.json" }).files[0]!.yaml) as { stages: Stage[] };
    const commands = doc.stages.flatMap((s) => s.jobs.flatMap((j) => stepsOf(j).filter((st) => typeof st.script === "string" && String(st.script).includes("chant run wave"))));
    expect(commands).toHaveLength(4);
    for (const c of commands) {
      expect(c.env).toMatchObject({ SLACK_WEBHOOK_URL: "$(SLACK_WEBHOOK_URL)", CHANT_WEBHOOK_URL: "$(CHANT_WEBHOOK_URL)", CHANT_WEBHOOK_KEY: "$(CHANT_WEBHOOK_KEY)", CHANT_LOCK_WAIT: "10500" });
    }
  });

  test("a later job takes the newest attempt of every earlier job's outcome", () => {
    const yaml = generateAzureDevOpsOpWavesPipeline(spec, { specFile: "waves.json" }).files[0]!.yaml;
    expect(yaml).toContain("for b in migrations-wave-1-dev-outcome; do");
    expect(yaml).toContain('sort -V | tail -n 1');
    expect(yaml).toContain("artifact: migrations-wave-2-prod-share-2-outcome-$(System.JobAttempt)");
  });

  test("a wave's cloud trades the pipeline's OIDC token in its command step", async () => {
    const cloudy: OpWavesSpec = { ...spec, notify: undefined, waves: [{ name: "prod", runs: [{ target: "a" }], cloud: { azure: { clientId: "11111111-2222-3333-4444-555555555555", tenantId: "contoso.onmicrosoft.com", audience: "api://AzureADTokenExchange" } } }] };
    const { files } = generateAzureDevOpsOpWavesPipeline(cloudy, { specFile: "waves.json", azureDevOps: { serviceConnections: { azure: "6ba7b810-9dad-11d1-80b4-00c04fd430c8" }, pool: { name: "deployers" } } });
    expect(files[0]!.yaml).toContain("' 6ba7b810-9dad-11d1-80b4-00c04fd430c8)\"; export CHANT_ID_TOKEN_AZURE");
    expect(files[0]!.yaml).toContain("SYSTEM_ACCESSTOKEN: '$(System.AccessToken)'");
    expect(files[0]!.yaml).toContain("name: deployers");
    await expect(files[0]!.yaml).toMatchFileSnapshot("./__golden__/op-waves-cloud.azure-devops.yml");
  });

  test("refuses what has no Azure Pipelines form, by name", () => {
    const gen = (s: OpWavesSpec, o: Record<string, unknown> = {}) => () => generateAzureDevOpsOpWavesPipeline(s, { specFile: "waves.json", ...o });
    expect(gen({ ...spec, resume: { schedule: "*/10 * * * *" } })).toThrow(/sets resume/);
    expect(gen({ ...spec, defaultBranch: true })).toThrow(/sets defaultBranch/);
    expect(gen({ ...spec, waves: [{ ...spec.waves[0]!, approval: "pr-review" }] })).toThrow(/approval pr-review/);
    expect(gen({ ...spec, waves: [{ ...spec.waves[0]!, idTokens: { TOKEN: "aud" } }] })).toThrow(/idTokens/);
    expect(gen(spec, { applyStatus: { context: "chant/apply" } })).toThrow(/no form for the option applyStatus/);
    expect(gen(spec, { beforeMerge: { mode: "auto" } })).toThrow(/no form for the option beforeMerge/);
    expect(gen({ ...spec, waves: [{ ...spec.waves[0]!, runner: { group: "big" } }] })).toThrow(/runner group big/);
  });
});
