#!/usr/bin/env -S npx tsx
/**
 * Write the `authoring` entries: the modules a page puts in place of a
 * package's main entry when it bundles a person's chant project for a browser
 * (`@intentius/chant/browser-project`).
 *
 *   npx tsx scripts/generate-authoring-entries.ts [--check] [name...]
 *
 * An entry is derived from the package's own `index.ts`: each re-export is
 * kept as written when the module it names is for writing source and its
 * closure holds no Node built-in and no package but chant's own, and left out
 * otherwise. So a name means the same thing from both entries, and a name the
 * entry lacks fails the bundle ("No matching export") instead of running wrong.
 *
 * A lexicon also gets `graph-hooks.ts`, the hooks `chant graph` calls on its
 * plugin. One with a hook a TypeScript project can reach is written by hand
 * (HAND_WRITTEN_HOOKS); the rest are written here.
 *
 * `--check` writes nothing and exits 1 when a file differs. The bundle tests
 * (`lexicons/<name>/src/authoring.test.ts`) call {@link authoringEntry} for that.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Metafile } from "esbuild";
import ts from "typescript";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The lexicons with an entry. */
export const AUTHORING_LEXICONS = [
  "aws", "azure", "azure-devops", "cedar", "cpln", "docker", "e2b", "fly", "forgejo", "fountain", "gcp", "github", "gitlab", "grafana",
  "helm", "k3d", "k3s", "k8s", "otel", "prometheus", "prow", "pulumi", "render", "sql", "terraform",
] as const;

/** Lexicon modules that are tooling, not something project source is written with, whether or not they bundle. */
const TOOLING = new RegExp(
  "^\\./(?:(?:spec|codegen|lsp|crd|import|migrate|api|lint|mcp|acp|compose|hcl|op/activities)(?:/|$)|components/|build/|(?:" +
    "plugin|capability-plugin|serializer|chant-floors|coverage|detect|deep-observe|deep-observe-hooks|receipt-store|receipts|init-templates|pin|config|config-hygiene|configmap|" +
    "validate-config|tools|run|alerting-build|behaviour|applied-state|state-ownership|plan-shape|lock-rows|lock-grain|exit-codes|disruption|health-targets|" +
    "reference-catalog|graph-edges|topology|pinnability|migration-statements|migration-replay|migration-classify|sql-files|sql-types|read|workspace-outputs|yodel-run|token-source|" +
    "avp/ownership|avp/describe-resources|avp/ambient|avp/live-export|avp/store|op/adoption|op/slo-rule-tests)$)",
);

/** Packages of others an entry may need: they run in a browser as they are, and a composite parses or writes text with them. */
const PAGE_PACKAGES = /^(?:@lezer\/[a-z]+|@prometheus-io\/lezer-promql|js-yaml|argparse)$/;

/** The lexicons whose `graph-hooks.ts` is written by hand: a hook of theirs reads a TypeScript project. */
const HAND_WRITTEN_HOOKS = new Set(["azure", "forgejo", "github", "gitlab", "otel", "sql"]);

/** The lexicons whose `graphMeta` publishes only what a build root or workspace member read, which a TypeScript project has none of. */
const MEMBER_READ_META = new Set(["aws", "helm", "k8s", "pulumi", "terraform"]);

interface Target {
  /** The directory of the entry point, relative to the repo. */
  dir: string;
  /** The entry point and the file written. Default `index.ts` and `authoring.ts`. */
  files?: { from: string; to: string };
  /** What the page asks for in place of. */
  specifier: string;
  keep(module: string): boolean;
  /** Modules taken in place of the ones the index names. The names the replacement lacks are left out. */
  instead?: Record<string, string>;
  /** Said in place of the list of names left out, where the list is most of the index. */
  rest?: string;
}

const only = (...modules: string[]) => (module: string) => modules.includes(module);

const CORE_TARGETS: Record<string, Target> = {
  core: {
    dir: "packages/core/src",
    specifier: "@intentius/chant",
    keep: only(
      "./declarable", "./held-elsewhere", "./composite", "./provenance", "./secret-provenance", "./effect-receipt", "./build-params", "./intrinsic",
      "./types", "./errors", "./attrref", "./utils", "./lexicon-output", "./runtime", "./resource-attributes", "./stack-output", "./child-project", "./op/index",
    ),
    instead: { "./op/index": "./op/authoring" },
    rest: "the build, lint, lifecycle, codegen and CLI modules",
  },
  "core/op": {
    dir: "packages/core/src/op",
    specifier: "@intentius/chant/op",
    keep: only("./builders", "./resource", "./cron", "./composites", "./step-output-ref", "./converge-rule", "./steward", "./op-verb-class", "./activity-profiles", "./activity-failure", "./gate-name"),
    instead: { "./step-output-ref": "./step-output" },
    rest: "the modules that run, check and discover Ops",
  },
  "core/components": {
    dir: "packages/core/src/components",
    specifier: "@intentius/chant/components",
    keep: only("./component", "./builders", "./verbs/index"),
    instead: { "./verbs/index": "./verbs/member-outputs-component" },
    rest: "the capabilities, the driver and the CLI's component commands",
  },
};

/** A lexicon's second entry point for source: a database dialect. */
const sqlDialect = (name: string): Target => ({
  dir: "lexicons/sql/src",
  files: { from: `${name}.ts`, to: `${name}-authoring.ts` },
  specifier: `@intentius/chant-lexicon-sql/${name}`,
  keep: (module) => !TOOLING.test(module),
});

const OTHER_TARGETS: Record<string, Target> = {
  ...CORE_TARGETS,
  "sql/clickhouse": sqlDialect("clickhouse"),
  "sql/postgres": sqlDialect("postgres"),
};

/** Lexicon modules with a sibling that builds the same thing with no Node import. */
const PORTABLE: Record<string, Record<string, string>> = {
  azure: { "./deploy-scopes": "./deployment-scope" },
  terraform: {
    "./composites/terraform-apply-op": "./composites/portable-apply-op",
    "./composites/terraform-watch-op": "./composites/portable-watch-op",
  },
};

const lexiconTarget = (name: string): Target => ({
  dir: `lexicons/${name}/src`,
  specifier: `@intentius/chant-lexicon-${name}`,
  instead: PORTABLE[name],
  keep: (module) => !TOOLING.test(module),
});

export const targetOf = (name: string): Target => OTHER_TARGETS[name] ?? lexiconTarget(name);
export const TARGETS: readonly string[] = [...Object.keys(OTHER_TARGETS).reverse(), ...AUTHORING_LEXICONS];

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

/** What `module`, imported from `dir`, needs that a page does not carry: Node built-ins, and packages other than chant's. */
async function needs(dir: string, module: string): Promise<string[]> {
  const found = new Set<string>();
  let metafile: Metafile;
  try {
    ({ metafile } = await build({
      stdin: { contents: `export * from ${JSON.stringify(module)};`, resolveDir: dir, loader: "ts" },
      absWorkingDir: REPO,
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: "es2022",
      conditions: ["@intentius/chant-source", "import", "default"],
      metafile: true,
      logLevel: "silent",
      plugins: [
        {
          name: "node-imports",
          setup(b) {
            b.onResolve({ filter: /.*/ }, (args) => {
              if (!BUILTINS.has(args.path) && !BUILTINS.has(args.path.split("/")[0]!)) return undefined;
              found.add(args.path.replace(/^node:/, ""));
              return { path: args.path, external: true };
            });
          },
        },
      ],
    }));
  } catch (err) {
    return [`a bundle (${(err as Error).message.split("\n")[1] ?? "it does not build"})`];
  }
  for (const input of Object.keys(metafile.inputs)) {
    const at = input.lastIndexOf("node_modules/");
    if (at < 0) continue;
    const [scope, pkg] = input.slice(at + "node_modules/".length).split("/");
    const name = scope!.startsWith("@") ? `${scope}/${pkg}` : scope!;
    if (name !== "@intentius/chant" && !name.startsWith("@intentius/chant-lexicon-") && !PAGE_PACKAGES.test(name)) found.add(name);
  }
  return [...found].sort();
}

const parse = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(file, "utf-8"), ts.ScriptTarget.Latest, true);

/** The file a specifier names, for the relative ones and chant's own packages. */
function fileOf(from: string, specifier: string): string | undefined {
  let base: string;
  const pkg = /^@intentius\/chant(?:-lexicon-([a-z0-9-]+))?(?:\/(.+))?$/.exec(specifier);
  if (specifier.startsWith(".")) base = join(dirname(from), specifier);
  else if (pkg) base = join(REPO, pkg[1] ? `lexicons/${pkg[1]}/src` : "packages/core/src", pkg[2] ?? "index");
  else return undefined;
  return [`${base}.ts`, `${base}/index.ts`].find((f) => existsSync(f));
}

/** Every value name a module exports. */
export function valueNames(file: string, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  if (seen.has(file)) return out;
  seen.add(file);
  for (const st of parse(file).statements) {
    if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      if (st.exportClause && ts.isNamedExports(st.exportClause)) for (const e of st.exportClause.elements) { if (!e.isTypeOnly) out.add(e.name.text); }
      else if (st.exportClause) out.add(st.exportClause.name.text);
      else if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = fileOf(file, st.moduleSpecifier.text);
        if (target) for (const n of valueNames(target, seen)) out.add(n);
      }
      continue;
    }
    if (!ts.canHaveModifiers(st) || !ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) { if (ts.isIdentifier(d.name)) out.add(d.name.text); }
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) out.add(st.name.text);
  }
  return out;
}

export interface AuthoringEntry {
  file: string;
  text: string;
  /** Module to the value names left out with it, and why. */
  left: Array<{ module: string; names: string[]; needs: string[] }>;
}

/** The `authoring.ts` of a target, derived from its `index.ts`. */
export async function authoringEntry(name: string): Promise<AuthoringEntry> {
  const target = targetOf(name);
  const dir = join(REPO, target.dir);
  const index = join(dir, target.files?.from ?? "index.ts");
  const source = parse(index);
  const kept: string[] = [];
  const left: AuthoringEntry["left"] = [];
  const starred = new Set<string>();
  const cache = new Map<string, Promise<string[]>>();

  for (const st of source.statements) {
    if (ts.isImportDeclaration(st) && !st.importClause?.isTypeOnly) throw new Error(`${relative(REPO, index)} imports ${st.moduleSpecifier.getText()} and an entry is derived only from re-exports`);
    if (!ts.isExportDeclaration(st) || !st.moduleSpecifier || !ts.isStringLiteral(st.moduleSpecifier)) {
      if (ts.canHaveModifiers(st) && ts.getModifiers(st)?.length) left.push({ module: "./index", names: [st.getText(source).split("\n")[0]!], needs: [] });
      continue;
    }
    if (st.isTypeOnly) continue;
    const named = st.exportClause && ts.isNamedExports(st.exportClause) ? st.exportClause.elements : undefined;
    if (named?.every((e) => e.isTypeOnly)) continue;
    const module = st.moduleSpecifier.text;
    const names = () => (named ? named.filter((e) => !e.isTypeOnly).map((e) => e.name.text) : [...valueNames(fileOf(index, module)!)]);
    if (!target.keep(module)) {
      left.push({ module, names: names(), needs: [] });
      continue;
    }
    const lexicon = /^@intentius\/chant-lexicon-[a-z0-9-]+$/.test(module);
    const from = target.instead?.[module] ?? (lexicon ? `${module}/authoring` : module);
    const need = await (cache.get(from) ?? cache.set(from, needs(dir, from)).get(from)!);
    if (need.length > 0) {
      left.push({ module, names: names(), needs: need });
      continue;
    }
    if (from === module) {
      kept.push(st.getText(source));
      if (!named) for (const n of names()) starred.add(n);
      continue;
    }
    const has = valueNames(fileOf(index, from)!);
    const [here, gone] = [names().filter((n) => has.has(n)), names().filter((n) => !has.has(n))];
    if (gone.length > 0) left.push({ module, names: gone, needs: [] });
    if (here.length > 0) kept.push(`export {\n${here.map((n) => `  ${n},\n`).join("")}} from ${JSON.stringify(from)};`);
  }

  // A name the index takes from a module left out must not come from an `export *` instead: it would be another thing under the same name.
  const shadowed = left.flatMap((l) => l.names).filter((n) => starred.has(n));
  if (shadowed.length > 0) throw new Error(`${target.specifier}: ${shadowed.join(", ")} would come from another module than in ./index`);

  // Said in general terms: which built-ins it reaches changes with code far from here.
  const why = (l: AuthoringEntry["left"][number]) => (l.needs.length === 0 ? "" : " (does not run in a browser)");
  const wrap = (text: string) => text.replace(/(.{1,150})(?:\s+|$)/g, "//   $1\n").trimEnd();
  const text = [
    `// Code generated by scripts/generate-authoring-entries.ts from ./${target.files?.from ?? "index.ts"}. DO NOT EDIT.`,
    "//",
    `// What a project's source may import from ${target.specifier} in a browser: a page that bundles`,
    `// the source puts this module in place of ./${target.files?.from ?? "index.ts"} (@intentius/chant/browser-project). No Node import.`,
    ...(target.rest
      ? ["//", `// Left out: ${target.rest}.`]
      : left.length > 0
        ? ["//", `// Left out of ./${target.files?.from ?? "index.ts"}:`, ...left.map((l) => wrap(`${l.module}${why(l)}: ${l.names.join(", ")}`))]
        : []),
    "",
    ...kept,
    "",
  ].join("\n");
  return { file: join(dir, target.files?.to ?? "authoring.ts"), text, left };
}

/** A lexicon's generated `graph-hooks.ts`, or undefined when it is written by hand. */
export function graphHooksEntry(name: string): { file: string; text: string } | undefined {
  if (HAND_WRITTEN_HOOKS.has(name)) return undefined;
  const plugin = readFileSync(join(REPO, "lexicons", name, "src/plugin.ts"), "utf-8");
  const hooks = ["graphEdges", "workspaceOutputs", "graphMeta"].filter((h) => new RegExp(`^  (?:async )?${h}\\b`, "m").test(plugin));
  const meta = MEMBER_READ_META.has(name);
  const reach = hooks.filter((h) => !(h === "graphMeta" && meta));
  if (reach.length > 0) throw new Error(`the ${name} lexicon's plugin has ${reach.join(", ")}: write lexicons/${name}/src/graph-hooks.ts by hand and add it to HAND_WRITTEN_HOOKS`);
  return {
    file: join(REPO, "lexicons", name, "src/graph-hooks.ts"),
    text: [
      "// Code generated by scripts/generate-authoring-entries.ts. DO NOT EDIT.",
      "//",
      "// The hooks `chant graph` calls on this lexicon's plugin for a TypeScript project, with no Node import.",
      meta
        ? "// The plugin's `graphMeta` publishes what a build root or a workspace member read; such a project has neither, so it adds nothing."
        : "// The plugin has none.",
      `import type { LexiconGraphHooks } from "@intentius/chant/graph-lexicon-hooks";`,
      "",
      `export const graphHooks: LexiconGraphHooks = { name: ${JSON.stringify(name)} };`,
      "",
    ].join("\n"),
  };
}

async function main(argv: string[]): Promise<number> {
  const check = argv.includes("--check");
  const names = argv.filter((a) => !a.startsWith("--"));
  let stale = 0;
  for (const name of names.length > 0 ? names : TARGETS) {
    const entry = await authoringEntry(name);
    const hooks = name in OTHER_TARGETS ? undefined : graphHooksEntry(name);
    for (const f of [entry, ...(hooks ? [hooks] : [])]) {
      if (existsSync(f.file) && readFileSync(f.file, "utf-8") === f.text) continue;
      stale++;
      console.log(`${check ? "stale" : "wrote"} ${relative(REPO, f.file)}`);
      if (!check) writeFileSync(f.file, f.text);
    }
  }
  return check && stale > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main(process.argv.slice(2));
