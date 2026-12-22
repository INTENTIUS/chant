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
import { memoryFs, readCloudFormationMemberGraph } from "./browser";
import { awsPlugin } from "./plugin";
import { readCloudFormationMember } from "./workspace-member";

const PLUGIN = awsPlugin;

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

const json = JSON.stringify({
  AWSTemplateFormatVersion: "2010-09-09",
  Resources: {
    Store: { Type: "AWS::S3::Bucket" },
    Policy: {
      Type: "AWS::S3::BucketPolicy",
      DependsOn: "Store",
      Properties: { Bucket: { Ref: "Store" }, PolicyDocument: { Statement: [{ Resource: { "Fn::Sub": "${Store.Arn}/*" } }] } },
    },
  },
});

const cases: Array<{ name: string; kind: "cloudformation" | "cdk"; dir: () => Promise<string>; nodes: boolean }> = [
  { name: "cloudformation YAML", kind: "cloudformation", dir: async () => join(testdata, "cfn-member"), nodes: true },
  { name: "cloudformation JSON and two templates", kind: "cloudformation", dir: () => memberWith({ "a.json": json, "b.template": json }), nodes: true },
  { name: "cdk with a cloud assembly", kind: "cdk", dir: async () => join(testdata, "cdk-member"), nodes: true },
  { name: "cdk without a cloud assembly", kind: "cdk", dir: async () => join(testdata, "cdk-unsynthesized"), nodes: false },
];

describe("browser entry reads as chant graph does", () => {
  it("has no edge or output hook to replicate", () => {
    expect(awsPlugin.graphEdges).toBeUndefined();
    expect(awsPlugin.workspaceOutputs).toBeUndefined();
  });

  for (const c of cases) {
    it(c.name, async () => {
      const dir = await c.dir();
      const member = { kind: c.kind, dir, label: "net" };
      const fs = memoryFs(filesUnder(dir));
      const node = readCloudFormationMember({ member });
      for (const detail of [0, 1, 2, 3] as const) {
        const printed = await chantGraph(dir, c.kind, detail);
        const read = readCloudFormationMemberGraph({ fs, member, detail });
        expect(read.warnings).toEqual(node.warnings);
        expect(read.report).toEqual(node.report);
        expect(read.entities).toEqual(node.entities);
        expect(JSON.parse(JSON.stringify(read.ir))).toEqual(printed.ir);
      }
      expect(node.entities.size > 0).toBe(c.nodes);
    }, 60_000);
  }

  it("names a deployed stack as unread", () => {
    const fs = memoryFs({ "/m/cloudformation-stacks.json": '{ "stacks": ["web"], "region": "eu-west-1" }', "/m/t.json": json });
    const read = readCloudFormationMemberGraph({ fs, member: { dir: "/m", label: "net" } });
    expect(read.report?.stacks).toEqual([
      { name: "web", region: "eu-west-1", read: false, reason: expect.stringContaining("chant graph"), resources: [], outputs: {} },
    ]);
    expect(read.warnings).toHaveLength(1);
    expect(read.ir.nodes.map((n) => n.id)).toEqual(["net/Policy", "net/Store"]);
  });
});
