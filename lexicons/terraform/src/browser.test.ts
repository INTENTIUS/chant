// The browser entry (`./browser.ts`) bundles for a browser with no Node built-in, and reads a
// folder as the Node reader does: the same entities, warnings and graph IR, over an in-memory file
// system holding the fixture's files at the same paths.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyDetail } from "@intentius/chant/graph-detail";
import { buildGraphIr, GRAPH_IR_VERSION, withInstanceNodes } from "@intentius/chant/graph-ir";
import { loadHcl2json, type Hcl2Json } from "@intentius/chant/terraform/hcl2json";
import { build, type Plugin } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";
import { memoryFs, readTerraformGraph, type ReadTerraformRootsOptions } from "./browser";
import { renderTerraformRoots } from "./hcl/roots";

const entry = fileURLToPath(new URL("./browser.ts", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./__fixtures__", import.meta.url));

const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

/** Records each Node built-in an import names, with the file that imports it, and keeps it out of the bundle. */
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

/** Bundles `file` for a browser, returning the Node built-ins it names and the inputs it pulls in. */
async function bundleForBrowser(file: string): Promise<{ errors: unknown[]; found: string[]; inputs: string[] }> {
  const found: string[] = [];
  const result = await build({
    entryPoints: [file],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    conditions: ["@intentius/chant-source", "import", "default"],
    metafile: true,
    logLevel: "silent",
    plugins: [nodeImports(found)],
  });
  return { errors: result.errors, found, inputs: Object.keys(result.metafile.inputs) };
}

describe("reference catalog bundle", () => {
  // The module path behold imports it by: `@intentius/chant-lexicon-terraform/behaviour/reference-catalog`.
  it("bundles for platform browser with no Node built-in and no parser, with no redirect", async () => {
    const r = await bundleForBrowser(fileURLToPath(new URL("./behaviour/reference-catalog.ts", import.meta.url)));
    expect(r.errors).toEqual([]);
    expect(r.found).toEqual([]);
    expect(r.inputs.filter((p) => p.includes("@cdktn/hcl2json"))).toEqual([]);
    expect(r.inputs.filter((p) => /hcl\/(node-host|files)\.ts$/.test(p))).toEqual([]);
  }, 60_000);
});

describe("browser entry bundle", () => {
  it("bundles for platform browser with no Node built-in and no parser", async () => {
    const found: string[] = [];
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: "es2022",
      conditions: ["@intentius/chant-source", "import", "default"],
      metafile: true,
      logLevel: "silent",
      plugins: [nodeImports(found)],
    });
    expect(result.errors).toEqual([]);
    expect(found).toEqual([]);
    // The caller brings the parser: the wasm package is never pulled in.
    expect(Object.keys(result.metafile.inputs).filter((p) => p.includes("@cdktn/hcl2json"))).toEqual([]);
  }, 60_000);
});

/** Every file under `dir`, keyed by absolute path, as a folder picked in a page holds it. */
function filesUnder(dir: string, out = new Map<string, string>()): Map<string, string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) filesUnder(path, out);
    else out.set(path, readFileSync(path, "utf-8"));
  }
  return out;
}

type Case = Omit<ReadTerraformRootsOptions, "fs" | "hcl2json">;

const cases: Record<string, Case> = {
  "graph-roots": { projectRoot: join(FIXTURES, "graph-roots"), roots: { app: { dir: "./app" }, network: { dir: "./network" } } },
  "module-tree": {
    projectRoot: join(FIXTURES, "module-tree"),
    roots: { app: { dir: "./root" }, cycle: { dir: "./cycle" }, missing: { dir: "./missing" }, outside: { dir: "./outside/root" }, absent: { dir: "./absent" } },
  },
  "module-tree, project narrower than the modules": {
    projectRoot: join(FIXTURES, "module-tree", "outside"),
    roots: { app: { dir: "./root" } },
  },
  "module-tree, moduleRoot": {
    projectRoot: join(FIXTURES, "module-tree", "outside"),
    moduleRoot: join(FIXTURES, "module-tree"),
    roots: { app: { dir: "./root" } },
  },
  "module-tree, callModuleType all": {
    projectRoot: join(FIXTURES, "module-tree"),
    callModuleType: "all",
    roots: { app: { dir: "./root" } },
  },
  "instance-vars": { projectRoot: join(FIXTURES, "instance-vars"), roots: { app: { dir: "./app" } } },
  "config-files, tofu": { projectRoot: join(FIXTURES, "config-files"), binary: "tofu", roots: { tofu: { dir: "./tofu" }, shadow: { dir: "./shadow" } } },
  "live-sidecar, choudoufu": { projectRoot: FIXTURES, binary: "choudoufu", roots: { estate: { dir: "./live-sidecar" } } },
};

describe("browser entry reads as the Node reader does", () => {
  let parser: Hcl2Json;
  let files: Map<string, string>;
  beforeAll(async () => {
    parser = await loadHcl2json();
    files = filesUnder(FIXTURES);
  });

  for (const [name, c] of Object.entries(cases)) {
    it(name, async () => {
      // The Node reader, as `chant graph` runs it: its own file system, its own parser.
      const node = await renderTerraformRoots(c);
      const nodeIr = applyDetail(withInstanceNodes(buildGraphIr(node.entities, c.projectRoot), node.entities), 2);

      // The browser entry over the fixture's files, held in memory at the same paths.
      const read = await readTerraformGraph({ ...c, fs: memoryFs(files), hcl2json: parser });

      expect(node.entities.size).toBeGreaterThan(0);
      expect(read.warnings).toEqual(node.warnings);
      expect([...read.entities.keys()]).toEqual([...node.entities.keys()]);
      expect(read.entities).toEqual(node.entities);
      expect(read.ir).toEqual({ version: GRAPH_IR_VERSION, ...nodeIr });
    }, 60_000);
  }

  it("draws edges on the graph-roots fixture", async () => {
    const read = await readTerraformGraph({ ...cases["graph-roots"]!, fs: memoryFs(files), hcl2json: parser });
    expect(read.ir.edges.length).toBeGreaterThan(0);
    expect(read.warnings).toEqual([]);
  });
});

describe("memoryFs", () => {
  const fs = memoryFs({ "/p/a/main.tf": "x", "/p/a/modules/m/main.tf": "y", "/p/b.tf": "z" });

  it("answers the calls the reader makes", () => {
    expect(fs.existsSync("/p")).toBe(true);
    expect(fs.existsSync("/p/a/")).toBe(true);
    expect(fs.existsSync("/p/c")).toBe(false);
    expect(fs.readdirSync("/p")).toEqual(["a", "b.tf"]);
    expect(fs.readdirSync("/p/a")).toEqual(["main.tf", "modules"]);
    expect(fs.statSync("/p/a").isDirectory()).toBe(true);
    expect(fs.statSync("/p/b.tf").isFile()).toBe(true);
    expect(fs.readFileSync("/p/a/modules/m/main.tf", "utf-8")).toBe("y");
    expect(() => fs.readFileSync("/p/a", "utf-8")).toThrow(/ENOENT/);
    expect(() => fs.statSync("/nope")).toThrow(/ENOENT/);
    expect(() => fs.readdirSync("/p/b.tf")).toThrow(/ENOENT/);
  });
});
