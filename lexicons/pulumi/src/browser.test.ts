// The browser entry (`./browser.ts`) bundles for a browser with no Node built-in, and reads a
// member as `chant graph` does: the same graph IR, less `meta.lint`, and the same entities and
// warnings as the Node reader.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GraphIR } from "@intentius/chant/graph-ir";
import { runGraph } from "@intentius/chant/cli/handlers/graph";
import { build, type Plugin } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readPackageKinds, substituteGraphConfig } from "../../../packages/core/src/workspace/kinds";
import { memoryFs, readPulumiMemberGraph } from "./browser";
import { pulumiPlugin } from "./plugin";
import { readPulumiMember } from "./workspace-member";

const PLUGIN = pulumiPlugin;

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..");
const testdata = join(here, "testdata");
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

async function bundleForBrowser(file: string): Promise<{ errors: unknown[]; found: string[] }> {
  const found: string[] = [];
  const result = await build({
    entryPoints: [file],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    conditions: ["@intentius/chant-source", "import", "default"],
    logLevel: "silent",
    plugins: [nodeImports(found)],
  });
  return { errors: result.errors, found };
}

describe("browser bundle", () => {
  for (const name of ["browser", "reference-catalog"]) {
    it(`${name} bundles for platform browser with no Node built-in`, async () => {
      const r = await bundleForBrowser(join(here, `${name}.ts`));
      expect(r.errors).toEqual([]);
      expect(r.found).toEqual([]);
    }, 60_000);
  }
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

async function memberWith(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "chant-browser-member-"));
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** `chant graph . --format ir --detail <n>` over the reader project the kind's graph config describes, less `meta.lint`. */
async function chantGraph(dir: string, kind: string, detail: number): Promise<{ ir: GraphIR; err: string }> {
  const graph = readPackageKinds(packageDir).kinds.find((k) => k.name === kind)!.graph!;
  const config = substituteGraphConfig(graph.config, { member: "net", dir, workspace: dirname(dir) });
  const project = await mkdtemp(join(tmpdir(), "chant-browser-project-"));
  await writeFile(
    join(project, "chant.config.json"),
    JSON.stringify({ lexicons: [graph.lexicon], [graph.lexicon!]: config, graph: { lint: "report" } }),
  );
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void err.push(String(line)));
  const cwd = process.cwd();
  process.chdir(project);
  try {
    const exit = await runGraph({ args: { command: "graph", path: ".", format: "ir", detail } as never, plugins: [PLUGIN], serializers: [] });
    expect(exit, err.join("\n")).toBe(0);
    const ir = JSON.parse(out.join("\n")) as GraphIR;
    if (ir.meta) {
      delete (ir.meta as Record<string, unknown>).lint;
      if (Object.keys(ir.meta).length === 0) delete ir.meta;
    }
    return { ir, err: err.join("\n") };
  } finally {
    process.chdir(cwd);
    vi.restoreAllMocks();
  }
}

describe("browser entry reads as chant graph does", () => {
  it("has no edge or output hook to replicate", () => {
    expect(pulumiPlugin.graphEdges).toBeUndefined();
    expect(pulumiPlugin.workspaceOutputs).toBeUndefined();
  });

  const cases = { "with an export": "pulumi-member", "on plunge": "plunge-member", "three-cloud aws": "three-cloud-aws", "without an export": "pulumi-unexported" };
  for (const [name, fixture] of Object.entries(cases)) {
    it(name, async () => {
      const dir = join(testdata, fixture);
      const member = { dir, label: "net" };
      const fs = memoryFs(filesUnder(dir));
      const node = readPulumiMember({ member });
      for (const detail of [0, 1, 2, 3] as const) {
        const printed = await chantGraph(dir, "pulumi", detail);
        const read = readPulumiMemberGraph({ fs, member, detail });
        expect(read.warnings).toEqual(node.warnings);
        expect(read.report).toEqual(node.report);
        expect(read.entities).toEqual(node.entities);
        expect(JSON.parse(JSON.stringify(read.ir))).toEqual(printed.ir);
      }
      expect(node.report.exported).toBe(fixture !== "pulumi-unexported");
    }, 60_000);
  }

  it("never reads process", () => {
    const fs = memoryFs(filesUnder(join(testdata, "pulumi-member")));
    const dir = join(testdata, "pulumi-member");
    vi.stubGlobal("process", undefined);
    try {
      expect(readPulumiMemberGraph({ fs, member: { dir, label: "net" } }).report.exported).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
