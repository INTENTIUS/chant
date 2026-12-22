/**
 * The pull-request loop's report, note and forge clients bundle small
 * (#3183, ruling #3421).
 *
 * terragucci's plan stage reads the report and renders the note, and talks
 * to the forge, from one bundled file with no TypeScript toolchain. This
 * bundles `pr-loop.ts` and `pr-forge.ts` the way terragucci would and reads
 * esbuild's own list of what went in.
 */

import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, test } from "vitest";
import { REPO } from "./workspace/__fixtures__/contract-repo";

const FORBIDDEN = [/node_modules\//, /\/src\/fold\//, /\/src\/lint\//, /\/src\/codegen\//, /\/src\/workspace\//];

describe("the pull-request loop bundle", () => {
  test("holds the report, the note, the grouped summary and the forge clients, and nothing heavier", async () => {
    const result = await build({
      entryPoints: [join(REPO, "packages", "core", "src", "pr-loop.ts"), join(REPO, "packages", "core", "src", "pr-forge.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      write: false,
      metafile: true,
      outdir: "out",
      logLevel: "silent",
    });
    const inputs = Object.keys(result.metafile.inputs);
    for (const pattern of FORBIDDEN) {
      expect(inputs.filter((i) => pattern.test(i)), String(pattern)).toEqual([]);
    }
    expect(inputs.map((i) => i.replace(/^.*?packages\//, "packages/")).sort()).toEqual([
      // The change risk's record and note lines (#5325): types only.
      "packages/core/src/change-risk.ts",
      // The product's words (#4550): no imports.
      "packages/core/src/ci-product-words.ts",
      "packages/core/src/content-digest.ts",
      // The cost estimate's record and note lines (#5334): node built-ins only, and the token names above (#5416).
      "packages/core/src/cost-estimate.ts",
      "packages/core/src/declarable.ts",
      "packages/core/src/effect-receipt.ts",
      // The forge token variables' names (#5416): the cost estimate leaves them out of its command's environment. No imports.
      "packages/core/src/forge-token-vars.ts",
      "packages/core/src/intrinsic.ts",
      "packages/core/src/lifecycle/plan-digest.ts",
      "packages/core/src/plan-summary.ts",
      "packages/core/src/pr-forge.ts",
      "packages/core/src/pr-loop.ts",
      "packages/core/src/pr-migrations.ts",
      // The Pulumi URN rule (#4548, the may-appear rows): no imports.
      "packages/core/src/pulumi-urn.ts",
      // The content digest's SHA-256 (node:crypto on Node, plain JavaScript in a page): no imports.
      "packages/core/src/sha256.ts",
    ]);
    // About 89 KB today, after the hooks line (#4288), the blocked set (#4291), the scheduled-run reads (#4289) the requires checks (#4301) and the migration notes (#4407), about 97 KB; with the group lines (#4446), about 100 KB.
    // 120 KB (122,880 bytes) is the ruled ceiling: raised from 110 KB by the maintainer ruling of 2026-10-27 on #4481. It is not a figure to lower by trimming note text.
    // 125,607 bytes: that ceiling plus the 2,727 bytes the digest's SHA-256 adds now that it needs no node:crypto import, because effect-receipt.ts also runs in a page. The rest of the bundle is held to the ruled 122,880.
    expect(result.outputFiles.reduce((n, f) => n + f.contents.byteLength, 0)).toBeLessThan(122_880 + 2_727);
  });
});
