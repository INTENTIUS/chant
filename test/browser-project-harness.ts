/**
 * What the authoring tests share: a project bundled and evaluated the way a
 * page does it (esbuild for a browser, every bare specifier on its `authoring`
 * entry, no Node global in reach) and the same project through `chant graph`.
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import vm from "node:vm";
import { gzipSync } from "node:zlib";
import { build, type Plugin } from "esbuild";
import type { GraphIR } from "../packages/core/src/graph-ir";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

/** The entry a page puts in place of a specifier project source imports. Any other subpath stays as it is. */
export function authoringSpecifier(specifier: string): string {
  if (/^@intentius\/chant(?:\/(?:op|components))?$/.test(specifier)) return `${specifier}/authoring`;
  if (/^@intentius\/chant-lexicon-[a-z0-9-]+$/.test(specifier)) return `${specifier}/authoring`;
  if (/^@intentius\/chant-lexicon-[a-z0-9-]+\/components$/.test(specifier)) return `${specifier}/builders`;
  if (/^@intentius\/chant-lexicon-sql\/(?:postgres|clickhouse)$/.test(specifier)) return `${specifier}-authoring`;
  return specifier;
}

export interface BrowserBundle {
  text: string;
  /** Bytes of the minified bundle, and gzipped. */
  size: number;
  gzip: number;
  /** Each Node built-in reached, with the file that imports it. */
  node: string[];
  warnings: string[];
}

/** Bundle `contents`, a TypeScript entry, for a browser. */
export async function bundleForPage(contents: string, options: { minify?: boolean; alias?: boolean } = {}): Promise<BrowserBundle> {
  const node: string[] = [];
  const page: Plugin = {
    name: "page",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (args.pluginData === "aliased") return undefined;
        if (args.path.startsWith("node:") || builtins.has(args.path) || builtins.has(args.path.split("/")[0]!)) {
          node.push(`${args.path} (from ${relative(REPO, args.importer)})`);
          return { path: args.path, external: true };
        }
        // Only the project's own imports, a fixture project's under src/__fixtures__ too: the entries themselves need no redirect.
        if (options.alias && !/\/(?:packages\/core|lexicons\/[a-z0-9-]+)\/(?:src|dist)\/(?!__fixtures__\/)/.test(args.importer) && args.path.startsWith("@intentius/")) {
          return b.resolve(authoringSpecifier(args.path), { resolveDir: REPO, kind: args.kind, pluginData: "aliased" });
        }
        return undefined;
      });
    },
  };
  const result = await build({
    stdin: { contents, resolveDir: REPO, loader: "ts", sourcefile: "page-entry.ts" },
    absWorkingDir: REPO,
    bundle: true,
    write: false,
    minify: options.minify ?? false,
    format: "iife",
    globalName: "page",
    platform: "browser",
    target: "es2022",
    conditions: ["@intentius/chant-source", "import", "default"],
    logLevel: "silent",
    plugins: [page],
  });
  const bytes = result.outputFiles[0]!.contents;
  return { text: result.outputFiles[0]!.text, size: bytes.length, gzip: gzipSync(bytes).length, node, warnings: result.warnings.map((w) => w.text) };
}

/** Evaluate a bundle where a page would: the language and the few web globals, and nothing of Node's but an empty `process.env`, which project source reads. */
export function evaluate(bundle: BrowserBundle): Record<string, unknown> {
  const context = vm.createContext({ process: { env: {} }, structuredClone, btoa, atob, TextEncoder, TextDecoder, URL, URLSearchParams, console });
  vm.runInContext(bundle.text, context);
  return (context as { page: Record<string, unknown> }).page;
}

/** The text files under `dir`, by absolute path. */
export function filesUnder(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) filesUnder(path, out);
    else out[path] = readFileSync(path, "utf-8");
  }
  return out;
}

export interface ProjectRead {
  ir: GraphIR;
  warnings: string[];
  /** Relative to the project. */
  files: string[];
}

const json = (value: string): string => JSON.stringify(value);

/** The graph of the project at `dir` as a page builds it. `lexicons` name the hooks to call. */
export async function graphInPage(dir: string, lexicons: readonly string[], detail = 2): Promise<ProjectRead> {
  const { sourceFilesOf, opFilesOf, memoryFs } = await import("../packages/core/src/browser-project/index");
  const fs = memoryFs(filesUnder(dir));
  const configFile = ["chant.config.ts", "chant.config.json"].map((n) => join(dir, n)).find((f) => fs.existsSync(f));
  const load = async (files: string[], ops: string[]): Promise<BrowserBundle> =>
    bundleForPage(
      [
        `import { applyBuildParams, projectGraph } from "@intentius/chant/browser-project";`,
        ...lexicons.map((l, i) => `import { graphHooks as hooks${i} } from "@intentius/chant-lexicon-${l}/graph-hooks";`),
        `export async function config() {`,
        `  const mod: any = ${configFile ? `await import(${json(configFile)})` : "{ default: {} }"};`,
        `  return mod.default ?? mod.config ?? {};`,
        `}`,
        `export async function graph() {`,
        `  const cfg = await config();`,
        `  applyBuildParams(cfg);`,
        `  const modules: any[] = [];`,
        ...[...files, ...ops].map((f) => `  modules.push({ file: ${json(relative(dir, f))}, exports: await import(${json(f)})${ops.includes(f) ? ", op: true" : ""} });`),
        `  const read = projectGraph({ modules, projectRoot: ${json(dir)}, config: cfg, lexicons: [${lexicons.map((_, i) => `hooks${i}`).join(", ")}], detail: ${detail} as any });`,
        `  return JSON.stringify(read);`,
        `}`,
      ].join("\n"),
      { alias: true },
    );

  const first = await load([], []);
  if (first.node.length > 0) throw new Error(`the config reaches Node: ${first.node.join(", ")}`);
  const config = JSON.parse(JSON.stringify(await (evaluate(first).config as () => Promise<unknown>)())) as Record<string, unknown>;
  const files = sourceFilesOf(fs, { projectRoot: dir, config });
  const ops = opFilesOf(fs, { projectRoot: dir, config });
  const bundle = await load(files, ops);
  if (bundle.node.length > 0) throw new Error(`the project reaches Node: ${bundle.node.join(", ")}`);
  const read = JSON.parse(await (evaluate(bundle).graph as () => Promise<string>)()) as { ir: GraphIR; warnings: string[] };
  return { ...read, files: [...files, ...ops].map((f) => relative(dir, f)) };
}

/** What `chant graph <dir> --format ir` prints, less `meta.lint`. */
export async function chantGraph(dir: string, detail = 2): Promise<GraphIR> {
  const { stdout } = await promisify(execFile)(process.execPath, [join(REPO, "packages/core/bin/chant"), "graph", dir, "--format", "ir", "--detail", String(detail)], {
    cwd: dir,
    timeout: 60_000,
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: "" },
  });
  const ir = JSON.parse(stdout) as GraphIR;
  if (ir.meta && "lint" in ir.meta) {
    const { lint: _lint, ...meta } = ir.meta;
    if (Object.keys(meta).length > 0) ir.meta = meta;
    else delete ir.meta;
  }
  return ir;
}

export interface AuthoringCheck {
  /** Bundle of a project that imports everything. */
  whole: BrowserBundle;
  page: ProjectRead;
  node: GraphIR;
}

/** What an `authoring.test.ts` asserts on: the entry bundled whole, and one project read both ways. Run it in `beforeAll`: it starts the CLI. */
export async function checkAuthoring(lexicon: string, dir: string, lexicons: readonly string[] = [lexicon]): Promise<AuthoringCheck> {
  const [whole, page, node] = await Promise.all([
    bundleForPage([`export * from "@intentius/chant-lexicon-${lexicon}/authoring";`, `export { graphHooks } from "@intentius/chant-lexicon-${lexicon}/graph-hooks";`].join("\n"), { minify: true }),
    graphInPage(dir, lexicons),
    chantGraph(dir),
  ]);
  return { whole, page, node };
}
