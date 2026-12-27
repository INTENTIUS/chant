/**
 * The modules both CI products build on (#5710) bundle without chant's lint,
 * codegen or CLI, and name no engine outside a comment.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build, transform } from "esbuild";
import { expect, test } from "vitest";
import { REPO } from "../workspace/__fixtures__/contract-repo";

const SRC = join(REPO, "packages", "core", "src");
const MODULES = [
  "product/defaults",
  "product/drift-policy",
  "product/envelope",
  "product/query",
  "product/config-lookup",
  "product/viewer",
  "product/trust-plan",
  "product/trust-policy",
  "product/config-normalise",
  "product/image-ref",
  "product/import/spacelift",
  "product/import/env0",
  "product/import/hcl",
  "pipeline/product-waves",
  "pipeline/wave-order",
  "forge-remote",
  "parallelism",
  "ref-gate-init",
];

test.each(MODULES)("%s bundles without lint, codegen or cli", async (name) => {
  const r = await build({ entryPoints: [join(SRC, `${name}.ts`)], bundle: true, platform: "node", format: "esm", packages: "external", write: false, metafile: true, outdir: "out", logLevel: "silent" });
  expect(Object.keys(r.metafile.inputs).filter((i) => /src\/(lint|codegen|cli)\//.test(i))).toEqual([]);
});

// The scanner's one mention is a file extension it reads.
test.each(MODULES.filter((m) => m.startsWith("product/") && m !== "product/import/hcl"))("%s names no engine", async (name) => {
  const { code } = await transform(readFileSync(join(SRC, `${name}.ts`), "utf-8"), { loader: "ts", legalComments: "none" });
  expect(code).not.toMatch(/terraform|tofu|terragrunt|choudoufu|pulumi|plunge|terragucci|plywood/i);
});
