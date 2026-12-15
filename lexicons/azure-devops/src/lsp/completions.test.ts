import { describe, expect, it } from "vitest";
import { completions } from "./completions";

const at = (linePrefix: string, wordAtCursor = "") => ({
  uri: "file:///pipeline.ts",
  content: linePrefix,
  position: { line: 0, character: linePrefix.length },
  wordAtCursor,
  linePrefix,
});

describe("azure-devops LSP completions", () => {
  it("offers Pipeline after new", () => {
    const items = completions(at("const p = new P", "P"));
    expect(items.map((i) => i.label)).toEqual(["Pipeline"]);
    expect(items[0]!.detail).toBe("AzureDevOps::Pipeline");
  });

  it("offers Pipeline's keys inside its object", () => {
    const labels = completions(at("new Pipeline({ ")).map((i) => i.label);
    for (const p of ["trigger", "schedules", "stages", "pool"]) expect(labels).toContain(p);
  });
});
