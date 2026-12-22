// The browser entry (`./browser.ts`) bundles for a browser with no Node built-in, and reads a
// helm-chart member as `chant graph` does on a machine with no helm binary.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runGraph } from "@intentius/chant/cli/handlers/graph";
import type { LexiconPlugin } from "@intentius/chant/lexicon";
import { build, type Plugin } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryFs, readHelmMemberGraph, type HelmMemberConfig } from "./browser";
import { helmPlugin } from "./plugin";
import { readHelmMember, setLastMemberReport, type HelmRunner } from "./workspace-member";

const entry = fileURLToPath(new URL("./browser.ts", import.meta.url));
const chart = fileURLToPath(new URL("./testdata/web-chart", import.meta.url));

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

describe("browser entry bundle", () => {
  it("bundles for platform browser with no Node built-in", async () => {
    const found: string[] = [];
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: "es2022",
      conditions: ["@intentius/chant-source", "import", "default"],
      logLevel: "silent",
      plugins: [nodeImports(found)],
    });
    expect(result.errors).toEqual([]);
    expect(found).toEqual([]);
    // Node globals are no import, so the text is checked for them too.
    expect(result.outputFiles[0]!.text).not.toMatch(/\bBuffer\.|\bprocess\.env\b/);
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

const noBinary: HelmRunner = async () => {
  throw Object.assign(new Error("spawn helm ENOENT"), { code: "ENOENT" });
};

const plugin: LexiconPlugin = {
  ...helmPlugin,
  buildRoots: async (ctx) => {
    const member = (ctx.config as { helm?: { member?: HelmMemberConfig } }).helm?.member;
    const read = await readHelmMember({ member: member!, run: noBinary });
    setLastMemberReport(read.report);
    return { entities: read.entities, warnings: read.warnings };
  },
};

afterEach(() => void vi.restoreAllMocks());

/** What `chant graph . --format ir` prints in the reader project of `member`. */
async function chantGraph(member: HelmMemberConfig): Promise<unknown> {
  const project = await mkdtemp(join(tmpdir(), "chant-helm-browser-"));
  await writeFile(join(project, "chant.config.json"), JSON.stringify({ lexicons: ["helm"], helm: { member }, graph: { lint: "report" } }));
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const cwd = process.cwd();
  process.chdir(project);
  try {
    expect(await runGraph({ args: { command: "graph", path: ".", format: "ir" } as never, plugins: [plugin], serializers: [] })).toBe(0);
  } finally {
    process.chdir(cwd);
    vi.restoreAllMocks();
  }
  // The browser entry runs no checks, so it has no `meta.lint` to hold equal.
  const ir = JSON.parse(out.join("\n")) as { meta?: Record<string, unknown> };
  delete ir.meta?.lint;
  return ir;
}

describe("browser entry reads as the Node path does", () => {
  it("a chart with no helm binary", async () => {
    const member = { dir: chart, label: "web" };
    const node = await readHelmMember({ member, run: noBinary });
    const read = await readHelmMemberGraph({ fs: memoryFs(filesUnder(chart)), member });

    // The one difference: why the chart was not rendered is worded for a page.
    const asNode = (value: unknown) =>
      JSON.parse(JSON.stringify(value).split(JSON.stringify(read.report.reason).slice(1, -1)).join(JSON.stringify(node.report.reason).slice(1, -1))) as unknown;

    expect(asNode(read.warnings)).toEqual(node.warnings);
    expect(asNode(read.report)).toEqual(node.report);
    expect(read.entities).toEqual(node.entities);
    expect(asNode(read.ir)).toEqual(await chantGraph(member));
    expect(read.report.reason).toMatch(/needs `helm`.*`chant graph` on the machine renders it/);
    expect(read.report.reason).not.toMatch(/install/i);
  }, 60_000);
});
