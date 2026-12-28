import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { findProductConfig, ProductConfigLookupError, productConfigDirs } from "./config-lookup";

const names = ["acme.yml", "acme.yaml"];

/** A directory tree. `.git` is a directory, or a file as a worktree has it. */
function tree(files: readonly string[], git?: "dir" | "file"): string {
  const root = mkdtempSync(join(tmpdir(), "chant-config-lookup-"));
  if (git === "dir") mkdirSync(join(root, ".git"));
  if (git === "file") writeFileSync(join(root, ".git"), "gitdir: elsewhere\n");
  for (const f of files) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), "");
  }
  return root;
}

describe("findProductConfig", () => {
  test("a config in the directory is used with nothing printed", () => {
    const root = tree(["acme.yml", "envs/dev/acme.yaml"], "dir");
    expect(findProductConfig(root, { names, product: "terragucci" })).toEqual({ path: join(root, "acme.yml"), dir: root });
    // The nearest one wins over the root's.
    const dev = join(root, "envs", "dev");
    expect(findProductConfig(dev, { names, product: "terragucci" })).toEqual({ path: join(dev, "acme.yaml"), dir: dev });
  });

  test.each(["dir", "file"] as const)("a run in a folder with none uses the root's and names it (.git is a %s)", (git) => {
    const root = tree(["acme.yml", "envs/dev/main.tf"], git);
    const found = (product: "terragucci" | "plywood") => findProductConfig(join(root, "envs", "dev"), { names, product });
    expect(found("plywood")).toEqual({ path: join(root, "acme.yml"), dir: root, notice: "plywood: using ../../acme.yml" });
    expect(found("terragucci")!.notice).toBe("terragucci: using ../../acme.yml; before, a run here used no config");
  });

  test("the walk stops at the repository's root, and outside a repository at the directory", () => {
    const outer = tree(["acme.yml", "repo/.git/HEAD", "repo/app/x"]);
    expect(findProductConfig(join(outer, "repo", "app"), { names, product: "plywood" })).toBeUndefined();
    expect(productConfigDirs(join(outer, "repo", "app"))).toEqual([join(outer, "repo", "app"), join(outer, "repo")]);
    const loose = tree(["acme.yml", "app/x"]);
    expect(findProductConfig(join(loose, "app"), { names, product: "plywood" })).toBeUndefined();
    expect(findProductConfig(loose, { names, product: "plywood" })?.path).toBe(join(loose, "acme.yml"));
  });

  test("a directory of the config's name is no config", () => {
    const root = tree(["acme.yml", "app/acme.yml/x", "both/acme.yml/x", "both/acme.yaml"], "dir");
    expect(findProductConfig(join(root, "app"), { names, product: "plywood" })?.path).toBe(join(root, "acme.yml"));
    expect(findProductConfig(join(root, "both"), { names, product: "plywood" })?.path).toBe(join(root, "both", "acme.yaml"));
  });

  test("two names in one directory are refused, unless the product takes the first", () => {
    const root = tree(["acme.yml", "acme.yaml"], "dir");
    expect(() => findProductConfig(root, { names, product: "terragucci" })).toThrow(ProductConfigLookupError);
    expect(findProductConfig(root, { names, product: "plywood", several: "first" })?.path).toBe(join(root, "acme.yml"));
  });
});
