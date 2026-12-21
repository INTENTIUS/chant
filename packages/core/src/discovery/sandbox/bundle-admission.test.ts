// The bundle guard's admission rules as pure functions (behold#1319): a table of cases taken from
// plan-policy/sandbox-boundary.test.ts, and a browser-platform bundle of the module that must reach
// no Node built-in, so `esbuild-wasm` in a page can apply the same rules.
import { builtinModules, isBuiltin } from "node:module";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { describe, expect, it } from "vitest";
import { admitFile, admitImport, isPathInside, refusalText } from "./bundle-admission";

const entry = fileURLToPath(new URL("./bundle-admission.ts", import.meta.url));

describe("admitImport", () => {
  const ctx = { kind: "import-statement", isBuiltin };
  const refused: Array<[string, string, Record<string, string> | undefined, RegExp]> = [
    ["a text attribute", "/outside/secret.txt", { type: "text" }, /import attribute type: "text"/],
    ["a file attribute", "/outside/secret.txt", { type: "file" }, /import attribute type: "file"/],
    ["a binary attribute", "/outside/secret.txt", { type: "binary" }, /import attribute type: "binary"/],
    ["a non-type attribute", "./a.json", { foo: "json" }, /import attribute foo: "json"/],
    ["a data: URL", "data:text/javascript,export default 1", undefined, /URL import/],
    ["a file: URL", "file:///outside/secret.ts", undefined, /URL import/],
    ["an http: URL", "http://example.com/a.js", undefined, /URL import/],
  ];
  it.each(refused)("refuses %s", (_name, specifier, attributes, why) => {
    const v = admitImport(specifier, "/p/p.ts", { ...ctx, attributes });
    expect(v.admitted).toBe(false);
    if (!v.admitted) expect(v.reason).toMatch(why);
  });

  const admitted: Array<[string, string, string | undefined, Record<string, string> | undefined, string]> = [
    ["a json attribute", "../outside/secret.json", "import-statement", { type: "json" }, "path"],
    ["a relative path", "./helper", "import-statement", undefined, "path"],
    ["a parent path", "../outside/secret.ts", "import-statement", undefined, "path"],
    ["an absolute path", "/outside/secret.ts", "require-call", undefined, "path"],
    ["a Windows absolute path", "C:\\outside\\secret.ts", "import-statement", undefined, "path"],
    ["node:fs", "node:fs", "import-statement", undefined, "builtin"],
    ["a bare built-in", "fs", "import-statement", undefined, "builtin"],
    ["a built-in subpath", "fs/promises", "import-statement", undefined, "builtin"],
    ["the entry point", "/bundle/driver.ts", "entry-point", undefined, "entry"],
    ["a package", "@intentius/chant/plan-policy", "import-statement", undefined, "package"],
    ["a package subpath", "lodash/get", "import-statement", undefined, "package"],
  ];
  it.each(admitted)("admits %s", (_name, specifier, kind, attributes, as) => {
    const v = admitImport(specifier, "/p/p.ts", { kind: kind!, attributes, isBuiltin });
    expect(v).toMatchObject({ admitted: true, kind: as });
  });

  it("names the package a bare specifier imports", () => {
    expect(admitImport("@intentius/chant/plan-policy", undefined, ctx)).toEqual({ admitted: true, kind: "package", packageName: "@intentius/chant" });
    expect(admitImport("lodash/get", undefined, ctx)).toEqual({ admitted: true, kind: "package", packageName: "lodash" });
  });

  it("counts only the node: scheme as a built-in when the host gives no list", () => {
    expect(admitImport("node:fs", undefined, { kind: "import-statement" })).toMatchObject({ kind: "builtin" });
    expect(admitImport("fs", undefined, { kind: "import-statement" })).toMatchObject({ kind: "package" });
  });
});

describe("admitFile", () => {
  const places = ["/work/policies", "/chant/pkg", "/tmp/bundle", "/work/policies/node_modules/dep"];
  const ok = (real: string, extra: object = {}) => admitFile(real, { namespace: "file", places, ...extra });

  it.each([
    "/work/policies/a.ts",
    "/work/policies/sub/b.mjs",
    "/work/policies/data.json",
    "/chant/pkg/dist/index.js",
    "/tmp/bundle/driver.ts",
    "/work/policies/node_modules/dep/index.js",
  ])("admits %s", (real) => expect(ok(real)).toEqual({ admitted: true }));

  it.each([
    ["/outside/secret.ts", /outside the places/],
    ["/work/policies-other/a.ts", /outside the places/],
    ["/work/secret.ts", /outside the places/],
    ["/work/policies/secret.txt", /not a code or JSON file/],
    ["/work/policies/addon.node", /not a code or JSON file/],
    ["/work/policies/README", /not a code or JSON file/],
  ])("refuses %s", (real, why) => {
    const v = ok(real);
    expect(v.admitted).toBe(false);
    if (!v.admitted) expect(v.reason).toMatch(why);
  });

  it("reads a file with a json import type as data, but still only inside the places", () => {
    expect(ok("/work/policies/blob", { importType: "json" })).toEqual({ admitted: true });
    expect(ok("/outside/blob", { importType: "json" })).toMatchObject({ admitted: false });
  });

  it("refuses a namespace other than file", () => {
    expect(admitFile("x", { namespace: "http-url", places })).toEqual({ admitted: false, reason: "it is in the http-url namespace, not a file" });
  });
});

describe("isPathInside", () => {
  it("is true for the directory and what is under it, and false for a sibling with a shared prefix", () => {
    expect(isPathInside("/a/b", "/a/b")).toBe(true);
    expect(isPathInside("/a/b/c/d.ts", "/a/b")).toBe(true);
    expect(isPathInside("/a/bc/d.ts", "/a/b")).toBe(false);
    expect(isPathInside("/a", "/a/b")).toBe(false);
    expect(isPathInside("C:\\a\\b\\c", "C:\\a\\b")).toBe(true);
    expect(isPathInside("D:\\a\\b\\c", "C:\\a\\b")).toBe(false);
  });
});

describe("refusalText", () => {
  it("names the caller, the import, the importer and the reason", () => {
    expect(refusalText("a plan policy", "../x.txt", "/p/p.ts", "because")).toBe(
      `a plan policy may not import "../x.txt" (from /p/p.ts): because. The bundle may read the policy directories, chant's own modules and installed packages only.`,
    );
  });
});

const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

function nodeImports(found: string[]): Plugin {
  return {
    name: "node-imports",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        const bare = args.path.split("/")[0]!;
        if (!args.path.startsWith("node:") && !builtins.has(args.path) && !builtins.has(bare)) return undefined;
        found.push(`${args.path} (from ${args.importer})`);
        return { path: args.path, external: true };
      });
    },
  };
}

describe("admission entry bundle", () => {
  it("bundles for platform browser and resolves no Node built-in", async () => {
    const found: string[] = [];
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: "es2022",
      conditions: ["import", "default"],
      metafile: true,
      logLevel: "silent",
      plugins: [nodeImports(found)],
    });
    expect(result.errors).toEqual([]);
    expect(found).toEqual([]);
    // The entry stands alone: it imports no other file.
    expect(Object.keys(result.metafile.inputs)).toHaveLength(1);
  }, 60_000);
});
