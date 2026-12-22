// The page entry (`./authoring.ts`, `./graph-hooks.ts`) bundles for a browser with no Node built-in,
// stays near its measured size, and a project evaluated through it draws what `chant graph` prints.
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { checkAuthoring, REPO, type AuthoringCheck } from "../../../test/browser-project-harness";

describe("aws in a page", () => {
  let read: AuthoringCheck;
  beforeAll(async () => {
    read = await checkAuthoring("aws", join(REPO, "lexicons/aws/examples/lambda-dynamodb"));
  }, 120_000);

  it("bundles whole with no Node built-in", () => {
    expect(read.whole.node).toEqual([]);
  });

  it("is at most 1530 KB minified and 295 KB gzipped, carried whole", () => {
    // Measured 1390 and 268 KB, the graph hooks included.
    expect(read.whole.size / 1024).toBeLessThan(1530);
    expect(read.whole.gzip / 1024).toBeLessThan(295);
  });

  it("draws the graph `chant graph` prints", () => {
    expect(read.node.nodes.length).toBeGreaterThan(0);
    expect(read.page.ir).toEqual(read.node);
  });
});
