// The browser entry (`./browser.ts`) bundles for a browser with no Node built-in, runs with none of
// Node's globals, and gives the document `chant workspace graph` gives. The members here are read by
// a stub: a fake chant that prints the member's `ir.json`, and a page reader that returns the same
// file. The lexicons' own readers are held equal in test/workspace-browser.e2e.test.ts.
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { build, type Plugin } from "esbuild";
import { afterAll, describe, expect, it } from "vitest";
import { cleanScratch, contract, declaration, repo } from "./__fixtures__/contract-repo";
import { memoryFs, readWorkspaceGraph, type MemberReader, type ReadWorkspaceGraphOptions, type WorkspaceGraphDocument } from "./browser";
import { readerVersion } from "./declaration";
import { discover } from "./discover";
import { workspaceGraph } from "./graph-cli";
import schema from "./graph.schema.json";
import { createKindRegistry, parseKindData } from "./kinds";
import { workingTree } from "./tree";

afterAll(cleanScratch);

const { expectValid } = contract(schema);
const entry = fileURLToPath(new URL("./browser.ts", import.meta.url));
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

const PACKAGE = "@intentius/chant-lexicon-fake";
const KINDS = {
  schema: 1,
  kinds: [
    { name: "tf", description: "a root", precedence: 400, probe: { anyFile: ["*.tf"] }, outputs: ["vpc_id"], graph: { lexicon: "fake", config: { workspace: "{workspace}", roots: { "{member}": { dir: "{dir}" } } } } },
    { name: "goosey", description: "goose migrations", precedence: 300, probe: { anyLine: { in: ["*.sql"], starts: ["-- +goose"] } }, reader: "goose-dir", fields: { dialect: { type: "string", description: "the dialect", default: "postgres" } } },
    { name: "module-read", description: "read by a module", precedence: 200, probe: { anyFile: ["module.txt"] }, graph: { reader: "reader.mjs", config: {} } },
  ],
};
// The command drops the `graph` of a kind whose module its package does not hold, so the module kind is left out of a compared workspace.
const COMPARED = { ...KINDS, kinds: KINDS.kinds.slice(0, 2) };

/** Prints the member's `ir.json`: the file its reader project's config points at. */
const FAKE_CHANT = `#!/bin/sh
[ "$1" = graph ] || { echo "Error: Unknown command: $1" >&2; exit 1; }
dir=$(sed -n 's/.*"dir": "\\(.*\\)".*/\\1/p' chant.config.json)
cat "$dir/ir.json"
`;

const fakeReader: MemberReader = ({ fs, config, member }) => {
  const { dir } = (config as { roots: Record<string, { dir: string }> }).roots[member.name]!;
  return { ir: JSON.parse(fs.readFileSync(`${dir}/ir.json`, "utf-8")), warnings: [] };
};

const ir = (id: string, extra: object = {}) =>
  JSON.stringify({ version: 1, nodes: [{ id, kind: "Thing", lexicon: "fake", attrs: { ref: { $ref: `${id}.arn` } } }], edges: [], groups: { byLexicon: { fake: [id] } }, ...extra });

const FILES: Record<string, string> = {
  "chant.workspace.json": declaration(
    [
      { name: "net", dir: "infra/net", kind: "tf" },
      { name: "app", dir: "infra/app", kind: "tf", links: [{ member: "net", output: "vpc_id" }] },
      { name: "gone", dir: "infra/gone", kind: "tf" },
      { name: "db", dir: "db", kind: "goosey" },
      { name: "docs", dir: "docs", kind: "other", because: "prose", box: { services: [{ name: "web", cmd: "serve", httpPort: 8080 }], listing: { published: true, title: "Docs", line: "The docs", cover: "docs/cover.svg" } } },
      { name: "odd", dir: "docs2", kind: "nobody" },
    ],
    { pins: [{ package: PACKAGE, version: "1.0.0" }] },
  ),
  "infra/net/main.tf": 'module "vpc" {\n  source = "../modules/vpc"\n}\n',
  "infra/net/ir.json": ir("vpc", { exports: [{ name: "vpcId", node: "vpc" }], meta: { note: "kept" } }),
  "infra/app/main.tf": "",
  "infra/app/ir.json": ir("web", { dangling: [{ from: "web", kind: "ref", path: "x", value: "y" }] }),
  "infra/modules/vpc/main.tf": "",
  "db/1_init.sql": "-- +goose Up\ncreate table t (id int);\n",
  "docs/README.md": "",
  "docs/cover.svg": "<svg/>\n",
  "docs2/x": "",
};

const installed = {
  "node_modules/.bin/chant": { text: FAKE_CHANT, mode: 0o755 },
  [`node_modules/${PACKAGE}/package.json`]: JSON.stringify({ name: PACKAGE, version: "1.0.0", exports: { ".": "./index.js", "./workspace-kinds": "./workspace-kinds.json" } }),
  [`node_modules/${PACKAGE}/workspace-kinds.json`]: JSON.stringify(COMPARED),
};

function page(root: string, files: Record<string, string>, extra: Partial<ReadWorkspaceGraphOptions> = {}): Promise<WorkspaceGraphDocument & { warnings: string[] }> {
  return readWorkspaceGraph({
    fs: memoryFs(Object.entries(files).map(([p, t]) => [`${root}/${p}`, t] as const)),
    root,
    kinds: [KINDS],
    readers: { fake: fakeReader },
    chant: readerVersion(),
    ...extra,
  });
}

type Result = Extract<WorkspaceGraphDocument, { nodes: unknown }>;
function result<T extends WorkspaceGraphDocument>(doc: T): T & Result {
  if ("error" in doc) throw new Error(`${doc.error.code}: ${doc.error.message}`);
  return doc as T & Result;
}

/** What each side has of its own: the member cache's fields, the toolchain's version, and where the root is. */
function comparable(doc: WorkspaceGraphDocument): unknown {
  const { warnings: _warnings, ...d } = structuredClone(result(doc)) as Result & { warnings?: string[] };
  for (const m of d.members) {
    delete m.cached;
    delete m.stamp;
    m.chant = null;
  }
  d.workspace.root = ".";
  return d;
}

describe("workspace browser entry bundle", () => {
  it("names no Node built-in and no eval, and reads a folder with neither Node's globals nor code from text", async () => {
    const found: string[] = [];
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "entry",
      platform: "browser",
      target: "es2022",
      conditions: ["@intentius/chant-source", "import", "default"],
      logLevel: "silent",
      plugins: [nodeImports(found)],
    });
    expect(built.errors).toEqual([]);
    expect(found).toEqual([]);

    // The page's policy is `script-src 'self' 'wasm-unsafe-eval'`: no code from text, reached or not.
    const text = built.outputFiles[0]!.text;
    expect(text.match(/.{0,80}(?:\bFunction\s*\(|\beval\s*\().{0,40}/g) ?? []).toEqual([]);

    const files = Object.fromEntries(Object.entries(FILES).map(([p, t]) => [`/w/${p}`, t]));
    const page = createContext({ TextEncoder, TextDecoder, structuredClone, URL, console, input: JSON.stringify({ files, kinds: [KINDS] }) }, { codeGeneration: { strings: false, wasm: true } });
    for (const source of ['eval("1")', 'new Function("return 1")', '(() => {}).constructor("return 1")']) expect(() => runInContext(source, page), source).toThrow(/Code generation from strings disallowed/);
    runInContext(text, page);
    const answer = (await runInContext(
      `(async () => {
        const { files, kinds } = JSON.parse(input);
        const fake = ({ fs, config, member }) => ({ ir: JSON.parse(fs.readFileSync(config.roots[member.name].dir + "/ir.json", "utf-8")), warnings: [] });
        const opts = { fs: entry.memoryFs(files), root: "/w", kinds, readers: { fake } };
        return JSON.stringify([await entry.readWorkspaceGraph(opts), await entry.readWorkspaceGraph({ ...opts, discover: "always" })]);
      })()`,
      page,
    )) as string;
    const [declared, discovered] = JSON.parse(answer) as Result[];
    expect(declared!.members.map((m) => [m.name, m.status])).toEqual([["net", "composed"], ["app", "composed"], ["gone", "failed"], ["db", "skipped"], ["docs", "skipped"], ["odd", "failed"]]);
    expect(discovered!.members.map((m) => m.name)).toEqual(["db", "infra-app", "infra-net"]);
  }, 60_000);
});

describe("readWorkspaceGraph", () => {
  it("gives the command's document for a declared workspace, at each detail tier", async () => {
    const root = repo({ ...FILES, ...installed });
    for (const detail of [0, 1, 2, 3] as const) {
      const node = await workspaceGraph({ cwd: root, noCache: true, args: { detail }, catalog: true });
      const read = await page(root, FILES, { detail, kinds: [COMPARED] });
      expectValid(node.doc);
      expect(comparable(read)).toEqual(comparable(node.doc));
      expect(read.warnings).toEqual([]);
    }
  }, 60_000);

  it("gives the command's error document for a declaration it refuses", async () => {
    const bad: Record<string, Record<string, string>> = {
      schema: { "chant.workspace.json": '{ "name": "acme", "schema": 1, "members": [{ "name": "A b", "dir": ".", "kind": "tf" }] }' },
      json: { "chant.workspace.json": '{ "name": ' },
      placement: { "chant.workspace.json": declaration([{ name: "a", dir: "a", kind: "tf" }, { name: "b", dir: "a/b", kind: "tf" }]) },
      reader: { "chant.workspace.json": declaration([], { minReader: "999.0.0" }) },
      both: { "chant.workspace.json": declaration([]), "chant.workspace.jsonc": declaration([]) },
    };
    for (const [name, files] of Object.entries(bad)) {
      const root = repo(files);
      const { warnings, ...read } = await page(root, files);
      expect("error" in read, name).toBe(true);
      expect(read, name).toEqual((await workspaceGraph({ cwd: root })).doc);
      expect(warnings).toEqual([]);
    }
    const none = await page("/w", { "main.tf": "" }, { discover: "never" });
    expect(none).toMatchObject({ error: { code: "declaration-missing" } });
  }, 60_000);

  it("discovers a folder with no declaration, and one that is a single member", async () => {
    const { "chant.workspace.json": _, ...files } = FILES;
    const root = repo(files);
    const read = result(await page(root, files, { name: "My Estate" }));
    const kinds = createKindRegistry(parseKindData(JSON.stringify(KINDS), PACKAGE).kinds);
    expect(read.discovered).toEqual(discover(workingTree(root), { registry: kinds, packages: [], problems: [] }, "x").entries);
    expect(read.workspace.name).toBe("my-estate");
    expect(read.members.map((m) => [m.name, m.status])).toEqual([["db", "skipped"], ["infra-app", "composed"], ["infra-net", "composed"]]);
    expect(read.discovered!.find((e) => e.dir === "infra/modules/vpc")!.outcome).toBe("module");
    expectValid((({ warnings: _w, ...d }) => d)(read));

    const lone = result(await page("/lone-root", { "main.tf": "", "ir.json": ir("one") }));
    expect(lone.members.map((m) => [m.name, m.dir, m.status])).toEqual([["root", ".", "composed"]]);
    expect(lone.nodes.map((n) => n.id)).toEqual(["root/one"]);
  });

  it("discovers past a declaration when asked", async () => {
    const files = { ...FILES, "chant.workspace.jsonc": "{}" };
    expect(await page("/w", files)).toMatchObject({ error: { code: "declaration-ambiguous" } });
    expect(result(await page("/w", files, { discover: "always" })).members.map((m) => m.name)).toEqual(["db", "infra-app", "infra-net"]);
  });

  it("lists what a page cannot read, with the reason", async () => {
    const files = {
      "chant.workspace.json": declaration(
        [
          { name: "site", dir: "site", kind: "chant" },
          { name: "inner", dir: "inner", kind: "workspace" },
          { name: "far", kind: "repo", repo: { url: "https://example.com/far.git", rev: "1".repeat(40) } },
          { name: "mod", dir: "mod", kind: "module-read" },
          { name: "net", dir: "net", kind: "tf" },
        ],
        { pins: [{ package: PACKAGE, version: "2.0.0" }] },
      ),
      "site/chant.config.ts": "",
      "inner/chant.workspace.json": declaration([]),
      "mod/module.txt": "",
      "net/main.tf": "",
    };
    const read = result(await page("/w", files, { kinds: [{ package: PACKAGE, version: "1.0.0", kinds: KINDS }], readers: {} }));
    expectValid((({ warnings: _w, ...d }) => d)(read));
    expect(read.members.map((m) => [m.name, m.status, m.reason?.code])).toEqual([
      ["site", "skipped", "kind-not-run"],
      ["inner", "failed", "command-failed"],
      ["far", "failed", "command-failed"],
      ["mod", "skipped", "kind-not-run"],
      ["net", "skipped", "kind-not-run"],
    ]);
    expect(read.members[2]!.repo).toMatchObject({ url: "https://example.com/far.git", read: null });
    expect(read.warnings).toEqual([`${PACKAGE} is pinned at 2.0.0, and this page reads with 1.0.0`]);
  });

  it("calls a chant reader with the project's directory and what is not its source, and contains one that throws", async () => {
    const files = {
      "chant.workspace.json": declaration([{ name: "site", dir: ".", kind: "chant" }, { name: "net", dir: "net", kind: "tf" }], { pins: [{ package: PACKAGE, version: "1.0.0" }] }),
      "chant.config.ts": "",
      "net/main.tf": "",
    };
    const seen: unknown[] = [];
    const read = result(
      await page("/w", files, {
        readers: {
          chant: ({ config, member }) => {
            seen.push([config, member]);
            return { ir: JSON.parse(ir("page")), warnings: ["one file was not read"] };
          },
          fake: () => {
            throw new Error("no such thing");
          },
        },
      }),
    );
    expect(seen).toEqual([[{ dir: "/w", workspace: "/w", exclude: ["net"] }, { name: "site", dir: "/w", kind: "chant" }]]);
    expect(read.members.map((m) => [m.name, m.status, m.reason?.message])).toEqual([["site", "composed", undefined], ["net", "failed", "the fake reader failed: no such thing"]]);
    expect(read.warnings).toEqual(["site: one file was not read"]);
  });

  it("runs a catalog over the members' full attributes", async () => {
    const files = { "a/main.tf": "", "b/main.tf": "" };
    const tiers: number[] = [];
    const reader: MemberReader = ({ detail, member }) => {
      tiers.push(detail);
      const attrs = member.name === "a" ? { name: "a" } : { spec: detail === 3 ? { uses: "a" } : undefined };
      return { ir: { version: 1, nodes: [{ id: "n", kind: member.name === "a" ? "Target" : "Holder", lexicon: "fake", attrs }], edges: [], groups: {} }, warnings: [] };
    };
    const catalog = { identities: [{ kind: "Target", ids: ["name"] }], refs: [{ from: "Holder", path: "spec.uses", targetKind: "Target", match: "name", relation: "reference" }] };
    const read = result(await page("/w", files, { readers: { fake: reader }, catalogs: { fake: catalog, other: catalog } }));
    expect(tiers).toEqual([2, 2, 3, 3]);
    expect(read.catalog!.lexicons).toEqual(["fake"]);
    expect(read.edges.map((e) => [e.from, e.to, e.origin])).toEqual([["b/n", "a/n", "derived"]]);
  });
});
