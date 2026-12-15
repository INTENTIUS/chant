import { describe, expect, it } from "vitest";
import { hover } from "./hover";

const on = (word: string, lineText: string, content = lineText) => ({
  uri: "file:///pipeline.ts",
  content,
  position: { line: 0, character: 0 },
  word,
  lineText,
});

describe("azure-devops LSP hover", () => {
  it("describes Pipeline with its keys", () => {
    const info = hover(on("Pipeline", "new Pipeline({})"));
    expect(info?.contents).toContain("AzureDevOps::Pipeline");
    expect(info?.contents).toContain("`schedules?: object[]`");
  });

  it("describes a key in a file that declares a Pipeline, and stays quiet elsewhere", () => {
    expect(hover(on("schedules", "  schedules: [],", "new Pipeline({\n  schedules: [],\n})"))?.contents).toContain("UTC");
    expect(hover(on("schedules", "const schedules = []"))).toBeUndefined();
    expect(hover(on("x", "const x = 1"))).toBeUndefined();
  });
});
