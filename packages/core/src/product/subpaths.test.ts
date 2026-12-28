import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { SUPPORTED_PRODUCT_SUBPATHS, TYPES_ONLY_PRODUCT_SUBPATHS } from "./subpaths";

const repoRoot = resolve(import.meta.dirname, "..", "..", "..", "..");
const exportsMap = JSON.parse(readFileSync(join(repoRoot, "packages", "core", "package.json"), "utf-8")).exports as Record<string, unknown>;

/** A listed specifier's package directory and its path inside `src/`. */
function sourceOf(specifier: string): { dir: string; rest: string } {
  const [, name, ...rest] = specifier.split("/");
  const dir = name === "chant" ? join(repoRoot, "packages", "core") : join(repoRoot, "lexicons", name!.replace("chant-lexicon-", ""));
  return { dir, rest: rest.join("/") };
}

describe("the supported product subpaths (chant#5711)", () => {
  test("each is listed once", () => {
    expect(new Set(SUPPORTED_PRODUCT_SUBPATHS).size).toBe(SUPPORTED_PRODUCT_SUBPATHS.length);
  });

  test("core's export map names each of core's explicitly", () => {
    const unnamed = SUPPORTED_PRODUCT_SUBPATHS.filter((s) => s === "@intentius/chant" || s.startsWith("@intentius/chant/")).filter(
      (s) => !Object.keys(exportsMap).includes(`.${s.slice("@intentius/chant".length)}`),
    );
    expect(unnamed).toEqual([]);
  });

  test("each has a source module", () => {
    const missing = SUPPORTED_PRODUCT_SUBPATHS.filter((s) => {
      const { dir, rest } = sourceOf(s);
      return ![`${rest || "index"}.ts`, join(rest, "index.ts")].some((f) => existsSync(join(dir, "src", f)));
    });
    expect(missing).toEqual([]);
  });

  test("release delivery's generators are listed for the three forges, and each lexicon's export map serves them", () => {
    for (const forge of ["github", "gitlab", "forgejo"]) {
      for (const name of ["generate-pipeline-promote", "generate-pipeline-release-cut"]) expect(SUPPORTED_PRODUCT_SUBPATHS).toContain(`@intentius/chant-lexicon-${forge}/components/${name}`);
      expect(JSON.parse(readFileSync(join(repoRoot, "lexicons", forge, "package.json"), "utf-8")).exports).toHaveProperty(["./*"]);
    }
  });

  test("the runner start check a product renders is listed", () => {
    expect(SUPPORTED_PRODUCT_SUBPATHS).toContain("@intentius/chant/runner-start");
  });

  test("a supported entry names what `pr-env check` answers with, for a product that writes those jobs itself", async () => {
    expect(SUPPORTED_PRODUCT_SUBPATHS).toContain("@intentius/chant/components/pr-environment");
    const entry = await import("../components/pr-environment");
    expect([entry.PR_ENV_APPROVED_VAR, entry.PR_ENV_APPROVED_FILE]).toEqual(["CHANT_PR_ENV_APPROVED", ".chant/pr-env-approved.env"]);
  });

  test("the apply stage is listed, for a product that writes an apply job itself", async () => {
    expect(SUPPORTED_PRODUCT_SUBPATHS).toContain("@intentius/chant/ci-apply-stage");
    expect(typeof (await import("../ci-apply-stage")).applyStage).toBe("function");
  });

  test("the Forgejo identity handover and GitLab's secret scoping are listed, for a product that writes those jobs itself", async () => {
    for (const name of ["ci-identity-handover", "ci-gitlab-secrets"]) expect(SUPPORTED_PRODUCT_SUBPATHS).toContain(`@intentius/chant/${name}`);
    expect(typeof (await import("../ci-identity-handover")).planIdentityJobName).toBe("function");
    expect(typeof (await import("../ci-gitlab-secrets")).gitlabRefuseSecrets).toBe("function");
  });

  test("the types-only entries are listed", () => {
    expect(TYPES_ONLY_PRODUCT_SUBPATHS.filter((s) => !SUPPORTED_PRODUCT_SUBPATHS.includes(s))).toEqual([]);
  });
});
