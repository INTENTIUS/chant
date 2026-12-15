import { describe, expect, it } from "vitest";
import type { Declarable } from "@intentius/chant/declarable";
import { azureDevOpsSerializer, emitPipelineYAML } from "./serializer";
import { Pipeline } from "./resources";

const serialize = (entries: Array<[string, unknown]>) => azureDevOpsSerializer.serialize(new Map(entries as Array<[string, Declarable]>)) as string;

describe("azure-devops serializer", () => {
  it("writes the one Pipeline with its header and its keys in Azure Pipelines' order", async () => {
    const yaml = serialize([
      [
        "nightly",
        new Pipeline({
          header: "Nightly drift check.\nAdd this file as a pipeline once.",
          steps: [{ checkout: "self", fetchDepth: 0 }, { script: "npx chant run drift", displayName: "chant run drift" }],
          pool: { vmImage: "ubuntu-latest" },
          schedules: [{ cron: "0 3 * * *", displayName: "nightly", branches: { include: ["main"] }, always: true }],
          pr: "none",
          trigger: "none",
        }),
      ],
    ]);
    expect(yaml.split("\n").filter((l) => /^\w/.test(l)).map((l) => l.split(":")[0])).toEqual(["trigger", "pr", "schedules", "pool", "steps"]);
    await expect(yaml).toMatchFileSnapshot("./components/__golden__/serializer-pipeline.azure-devops.yml");
  });

  it("writes an empty document for no pipeline, and refuses two in one build", () => {
    expect(serialize([])).toBe("{}\n");
    expect(() => serialize([["a", new Pipeline({ trigger: "none" })], ["b", new Pipeline({ trigger: "none" })]])).toThrow(/a, b each declare one/);
  });

  it("writes plain pipeline data without a header", () => {
    expect(emitPipelineYAML({ trigger: "none", jobs: [{ job: "a", steps: [{ script: "true" }] }] })).toBe("trigger: none\njobs:\n  - job: a\n    steps:\n      - script: 'true'\n");
  });
});
