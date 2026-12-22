// The browser entry (`./browser.ts`) bundles for a browser with no Node built-in, and reads a
// member as `chant graph` does on a machine with no kustomize binary: the same entities, warnings,
// report and graph IR, over an in-memory file system holding the fixture's files at the same paths.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runGraph } from "@intentius/chant/cli/handlers/graph";
import type { LexiconPlugin } from "@intentius/chant/lexicon";
import { build, type Plugin } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryFs, readK8sMemberGraph, type K8sMemberConfig } from "./browser";
import type { KustomizeRunner } from "./kustomize/render";
import { k8sPlugin } from "./plugin";
import { readK8sMember, setLastMemberReport } from "./workspace-member";

const entry = fileURLToPath(new URL("./browser.ts", import.meta.url));
const TESTDATA = fileURLToPath(new URL("./testdata", import.meta.url));
const members = join(TESTDATA, "workspace-members");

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

const noBinary: KustomizeRunner = async () => {
  throw new Error("spawn kustomize ENOENT: command not found");
};

/** The k8s plugin with the member's kustomize render finding no binary. */
const plugin: LexiconPlugin = {
  ...k8sPlugin,
  buildRoots: async (ctx) => {
    const member = (ctx.config as { k8s?: { member?: K8sMemberConfig } }).k8s?.member;
    const read = await readK8sMember({ member: member!, run: noBinary });
    setLastMemberReport(read.report);
    return { entities: read.entities, warnings: read.warnings };
  },
};

afterEach(() => void vi.restoreAllMocks());

/** What `chant graph . --format ir` prints in the reader project of `member`. */
async function chantGraph(member: K8sMemberConfig, detail: number): Promise<unknown> {
  const project = await mkdtemp(join(tmpdir(), "chant-k8s-browser-"));
  await writeFile(join(project, "chant.config.json"), JSON.stringify({ lexicons: ["k8s"], k8s: { member }, graph: { lint: "report" } }));
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const cwd = process.cwd();
  process.chdir(project);
  try {
    expect(await runGraph({ args: { command: "graph", path: ".", format: "ir", detail } as never, plugins: [plugin], serializers: [] })).toBe(0);
  } finally {
    process.chdir(cwd);
    vi.restoreAllMocks();
  }
  // The browser entry runs no checks, so it has no `meta.lint` to hold equal.
  const ir = JSON.parse(out.join("\n")) as { meta?: Record<string, unknown> };
  delete ir.meta?.lint;
  return ir;
}

const at = (kind: K8sMemberConfig["kind"], dir: string, workspace = dirname(dir)): K8sMemberConfig => ({ kind, dir, label: "m", workspace });

const cases: Record<string, K8sMemberConfig> = {
  "argo-app": at("argo-app", join(members, "argo")),
  "argo-app, ApplicationSet": at("argo-app", join(members, "argo-set")),
  "argo-app, cluster Secrets": at("argo-app", join(members, "argo-clusters")),
  "flux-kustomization": at("flux-kustomization", join(members, "flux")),
  manifests: at("manifests", join(members, "plain")),
  "manifests, cluster Secrets": at("manifests", join(members, "argo-clusters")),
  "manifests, templates and bad YAML": at("manifests", join(members, "templated")),
  "manifests, listed by a kustomization": at("manifests", join(TESTDATA, "kustomize-root", "base"), TESTDATA),
  kustomize: at("kustomize", join(TESTDATA, "kustomize-root", "overlays", "prod"), TESTDATA),
  "kustomize, helmCharts": at("kustomize", join(TESTDATA, "helm-chart-root"), TESTDATA),
};

describe("browser entry reads as the Node path does", () => {
  const files = filesUnder(TESTDATA);

  for (const [name, member] of Object.entries(cases)) {
    it(name, async () => {
      const node = await readK8sMember({ member, run: noBinary });
      const read = await readK8sMemberGraph({ fs: memoryFs(files), member, detail: 3 });

      // The one difference: why a kustomization was not rendered is worded for a page.
      const nodeReason = node.report.reason?.startsWith("Cannot render kustomization") ? node.report.reason : undefined;
      const asNode = (value: unknown) => {
        const text = JSON.stringify(value);
        if (!nodeReason) return JSON.parse(text) as unknown;
        return JSON.parse(text.split(JSON.stringify(read.report.reason).slice(1, -1)).join(JSON.stringify(nodeReason).slice(1, -1))) as unknown;
      };

      expect(asNode(read.warnings)).toEqual(node.warnings);
      expect(asNode(read.report)).toEqual(node.report);
      expect([...read.entities.keys()]).toEqual([...node.entities.keys()]);
      expect(read.entities).toEqual(node.entities);
      expect(asNode(read.ir)).toEqual(await chantGraph(member, 3));
    }, 60_000);
  }

  it("says what renders a kustomization, without asking for an install", async () => {
    const { report } = await readK8sMemberGraph({ fs: memoryFs(files), member: cases.kustomize! });
    expect(report.rendered).toBe(false);
    expect(report.reason).toMatch(/needs `kustomize`.*`chant graph` on the machine renders it/);
    expect(report.reason).not.toMatch(/install/i);
  });
});
