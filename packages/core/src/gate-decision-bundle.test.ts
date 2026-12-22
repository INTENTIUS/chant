/**
 * The gate decision bundles small (#3763, ruling #3421).
 *
 * terragucci decides its wave gates from one bundled file with no TypeScript
 * toolchain, and checked sealed approvals with its own copy of chant's seal
 * rule because `@intentius/chant/op/gate` pulls in zod and the git ledger
 * code. `@intentius/chant/gate-decision` holds the decision for a plan digest
 * under `ledger`, `pr-review` and `sealed`, the seal check over
 * node:crypto, and the `identity.gates` rule with its class check (#3862), reading the classes pinned packages supply as data, without ajv (#3888). This bundles it the way terragucci would and reads esbuild's
 * own list of what went in.
 */

import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, test } from "vitest";
import { REPO } from "./workspace/__fixtures__/contract-repo";

const FORBIDDEN = [/node_modules\//, /\/src\/workspace\/(kinds|principal-classes|pin-integrity)\.ts$/, /\/src\/fold\//, /\/src\/lint\//, /\/src\/codegen\//, /\/src\/lifecycle\/git\.ts$/, /\/src\/lifecycle\/gate-ledger\.ts$/];

describe("the gate-decision bundle", () => {
  test("holds the decision, the seal check and the plan digest, and no package or git code", async () => {
    const result = await build({
      entryPoints: [join(REPO, "packages", "core", "src", "gate-decision.ts")],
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
      // The product's words (#4550): gate and status names, no imports.
      "packages/core/src/ci-product-words.ts",
      // The refused wave summary's settings check and job variables (#5335), which the spec checks; no imports.
      "packages/core/src/ci-respond-summary-env.ts",
      "packages/core/src/content-digest.ts",
      // The control repo's settings check (#4568, #4617), which the spec checks.
      "packages/core/src/control/dispatch.ts",
      "packages/core/src/declarable.ts",
      "packages/core/src/effect-receipt.ts",
      "packages/core/src/gate-decision.ts",
      "packages/core/src/intrinsic.ts",
      "packages/core/src/lifecycle/gate-applied.ts",
      "packages/core/src/lifecycle/gate-ledger-select.ts",
      "packages/core/src/lifecycle/gate-seal.ts",
      // A passkey's seal (#4646), checked with node:crypto.
      "packages/core/src/lifecycle/gate-webauthn.ts",
      // The gated-request digest (#4551) and its sorted-key replacer.
      "packages/core/src/lifecycle/gated-request-digest.ts",
      "packages/core/src/lifecycle/plan-digest.ts",
      "packages/core/src/notify-verify.ts",
      "packages/core/src/notify.ts",
      "packages/core/src/op/gate-approval-base.ts",
      "packages/core/src/op/gate-plan-context.ts",
      "packages/core/src/op/gate-point.ts",
      // The quorum's problems, which the Op builders word without node:crypto.
      "packages/core/src/op/gate-quorum-problems.ts",
      "packages/core/src/op/gate-quorum.ts",
      // The step and holds settings checks (#4545), with no run-time imports.
      "packages/core/src/op/op-waves-capability-spec.ts",
      "packages/core/src/op/op-waves-evidence-spec.ts",
      // The release names a wave writes (#4615), checked with the spec.
      "packages/core/src/op/op-waves-release.ts",
      "packages/core/src/op/op-waves.ts",
      // The base of a repository's first commit (#5488), with only node:child_process.
      "packages/core/src/op/root-commit-base.ts",
      // A wave's soak is checked with the spec (#5326): its rules, which import only node:crypto.
      "packages/core/src/pipeline/soak.ts",
      // The digest's SHA-256, which also runs in a browser.
      "packages/core/src/sha256.ts",
      "packages/core/src/sorted-json.ts",
      "packages/core/src/wave-blocked.ts",
      "packages/core/src/wave-layout.ts",
      "packages/core/src/workspace/class-data.ts",
      "packages/core/src/workspace/identity-gate-rule.ts",
      "packages/core/src/workspace/jsonc.ts",
      "packages/core/src/workspace/trust/trust-files.ts",
    ]);
    // About 49 KB unminified today: 7 KB of it the pinned classes read as data (#3888), 6 KB the approval rules (#4290), and the base approval checks (#4404) bring it to about 55 KB, and the passkey seal check (#4646) to about 63 KB. The product words and proven approvers (#5349) bring it to about 66.5 KB, and approval rule groups and names (#5354) to about 70.7 KB. The base of a repository's first commit (#5488) brings it to about 72.1 KB, and a SHA-256 that needs no node:crypto to about 74.9 KB.
    const bytes = result.outputFiles.reduce((n, f) => n + f.contents.byteLength, 0);
    expect(bytes).toBeLessThan(76 * 1024);
  });
});
