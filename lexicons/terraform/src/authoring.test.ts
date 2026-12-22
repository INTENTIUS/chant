// The page entry (`./authoring.ts`, `./graph-hooks.ts`) bundles for a browser with no Node built-in,
// stays near its measured size, and a project evaluated through it draws what `chant graph` prints.
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { checkAuthoring, REPO, type AuthoringCheck } from "../../../test/browser-project-harness";

describe("terraform in a page", () => {
  let read: AuthoringCheck;
  beforeAll(async () => {
    read = await checkAuthoring("terraform", join(REPO, "lexicons/terraform/src/__fixtures__/page-project"));
  }, 120_000);

  it("bundles whole with no Node built-in", () => {
    expect(read.whole.node).toEqual([]);
  });

  it("is at most 30 KB minified and 11 KB gzipped, carried whole", () => {
    // Measured 26 and 10 KB, the graph hooks included.
    expect(read.whole.size / 1024).toBeLessThan(30);
    expect(read.whole.gzip / 1024).toBeLessThan(11);
  });

  it("draws the graph `chant graph` prints", () => {
    expect(read.node.nodes.length).toBeGreaterThan(0);
    expect(read.page.ir).toEqual(read.node);
  });
});
