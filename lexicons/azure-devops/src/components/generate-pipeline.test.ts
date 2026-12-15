import { describe, expect, test } from "vitest";
import type { DriverComponent } from "@intentius/chant/components/driver";
import { parseYAMLDocument } from "@intentius/chant/yaml";
import { generateAzureDevOpsPipeline } from "./generate-pipeline";

const components: DriverComponent[] = [
  { name: "network", dependsOn: [], deploy: [] },
  { name: "db", dependsOn: ["network"], deploy: [] },
  { name: "api", dependsOn: ["network", "db"], deploy: [] },
];

describe("chant build --components --generate azure-devops", () => {
  test("the deploy pipeline: a stage per wave, a job per component, outputs handed to dependents, run by hand", async () => {
    const result = generateAzureDevOpsPipeline(components, { env: "staging" });
    expect(result.env).toBe("staging");
    expect(result.stages).toEqual(["wave-1", "wave-2", "wave-3"]);
    expect(result.jobs.map((j) => [j.jobName, j.needs])).toEqual([
      ["network", []],
      ["db", ["network"]],
      ["api", ["db", "network"]],
    ]);
    const doc = parseYAMLDocument(result.yaml) as { trigger: unknown; variables: Record<string, string>; stages: Array<{ stage: string; dependsOn: string[] }> };
    expect(doc.trigger).toBe("none");
    expect(doc.variables).toEqual({ CHANT_ENV: "staging" });
    expect(doc.stages.map((s) => [s.stage, s.dependsOn])).toEqual([
      ["wave_1", []],
      ["wave_2", ["wave_1"]],
      ["wave_3", ["wave_2"]],
    ]);
    expect(result.yaml).toContain("chant run --components api --env staging --seed-outputs network.outputs.json --seed-outputs db.outputs.json");
    expect(result.yaml).toContain("for b in components-staging-network components-staging-db; do");
    await expect(result.yaml).toMatchFileSnapshot("./__golden__/components-deploy.azure-devops.yml");
  });

  test("the gated-wave pipeline: a stage per wave behind its gate, the attempt record handed on", async () => {
    const result = generateAzureDevOpsPipeline(components, { env: "prod", gatedWaves: { gate: "rollout" } });
    expect(result.jobs.map((j) => j.jobName)).toEqual(["wave_1", "wave_2", "wave_3"]);
    expect(result.yaml).toContain("chant components fan-out --base HEAD~1 --env prod --wave-gate rollout --wave 2 --resume .chant/fan-out.json");
    expect(result.yaml).toContain("for b in components-prod-fan-out-wave-1; do");
    await expect(result.yaml).toMatchFileSnapshot("./__golden__/components-gated-waves.azure-devops.yml");
  });

  test("with promoteTo, the building job keeps its archive and digest, and a promote stage promotes this run's digest", async () => {
    const promoted: DriverComponent[] = [
      { name: "shared-alb", dependsOn: [], deploy: [] },
      {
        name: "api",
        dependsOn: ["shared-alb"],
        deploy: [
          { phase: "Build", steps: [{ kind: "docker-build", context: ".", into: "dist/api.tar" }] },
          { phase: "Publish", steps: [{ kind: "publish-image", from: "archive:dist/api.tar" }] },
        ],
      },
    ];
    const result = generateAzureDevOpsPipeline(promoted, { env: "staging", promoteTo: "prod" });
    expect(result.stages).toEqual(["wave-1", "wave-2"]);
    expect(result.jobs.at(-1)).toEqual({ jobName: "promote_prod", component: "promote-prod", stage: "promote-prod", needs: ["api", "shared_alb"] });
    expect(result.yaml).toContain("for p in dist/api.tar api.digest; do");
    expect(result.yaml).toContain('chant components promote --from staging --to prod --digest "api=$(cut -d= -f2- api.digest)"');
    expect(result.yaml).toContain("for b in components-staging-api; do");
    await expect(result.yaml).toMatchFileSnapshot("./__golden__/components-promote.azure-devops.yml");
  });

  test("refuses a pull request loop option with no Azure Pipelines form by name, and a cycle as the other generators do", () => {
    expect(() => generateAzureDevOpsPipeline(components, { prLoop: { applyOnMerge: true } })).toThrow(/--generate azure-devops: .*applyOnMerge/);
    expect(() => generateAzureDevOpsPipeline([{ name: "a", dependsOn: ["b"], deploy: [] }, { name: "b", dependsOn: ["a"], deploy: [] }])).toThrow();
    expect(() => generateAzureDevOpsPipeline(components, { gatedWaves: { gate: "g" }, promoteTo: "prod" })).toThrow(/no promote job/);
  });
});
