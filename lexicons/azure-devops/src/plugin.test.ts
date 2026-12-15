import { describe, expect, it } from "vitest";
import { isLexiconPlugin } from "@intentius/chant/lexicon";
import { azureDevOpsPlugin } from "./plugin";

describe("azure-devops plugin", () => {
  it("is a valid LexiconPlugin with the azure-devops serializer", () => {
    expect(isLexiconPlugin(azureDevOpsPlugin)).toBe(true);
    expect(azureDevOpsPlugin.name).toBe("azure-devops");
    expect(azureDevOpsPlugin.serializer.name).toBe("azure-devops");
    expect(azureDevOpsPlugin.serializer.rulePrefix).toBe("ADO");
  });

  it("wires the three generators chant run --generate and chant build --components --generate load", () => {
    const ops = azureDevOpsPlugin.generateOpPipeline!([{ name: "drift", schedule: "0 3 * * *" }], {});
    expect(ops.files.map((f) => f.name)).toEqual(["drift.yml"]);
    const waves = azureDevOpsPlugin.generateOpWavesPipeline!({ name: "m", op: "migrate", plan: ["./plan", "{target}", "{plan}"], waves: [{ name: "dev", runs: [{ target: "dev" }] }] }, { specFile: "waves.json" });
    expect(waves.files.map((f) => f.name)).toEqual(["m.yml"]);
    const deploy = azureDevOpsPlugin.generateComponentPipeline!([{ name: "a", dependsOn: [], deploy: [] }], {});
    expect(deploy.yaml).toContain("stage: wave_1");
  });

  it("ships a lint rule and a post-synth check under the ADO prefix, every check catalogued", () => {
    expect((azureDevOpsPlugin.lintRules?.() ?? []).map((r) => r.id)).toEqual(["ADO001"]);
    const checks = (azureDevOpsPlugin.postSynthChecks?.() ?? []).map((c) => c.id);
    expect(checks).toEqual(["ADO101"]);
    for (const id of checks) expect(azureDevOpsPlugin.auditCatalog?.()[id]).toBeDefined();
  });

  it("registers completion, hover and docs, and loads its skill", () => {
    expect(typeof azureDevOpsPlugin.completionProvider).toBe("function");
    expect(typeof azureDevOpsPlugin.hoverProvider).toBe("function");
    expect(typeof azureDevOpsPlugin.docs).toBe("function");
    const skills = azureDevOpsPlugin.skills?.() ?? [];
    expect(skills.map((s) => s.name)).toEqual(["chant-azure-devops"]);
    expect(skills[0]!.content).toContain("chant run --generate azure-devops");
  });
});
