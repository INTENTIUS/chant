/**
 * `@intentius/chant/workspace/browser`: `chant workspace graph` with no Node
 * import, for a page that reads a folder a person picked.
 *
 * {@link readWorkspaceGraph} gives the document `chant workspace graph <root>
 * --detail <n>` prints, or with no declaration the one `--discover` prints.
 * The declaration, the discovery, the plan, the composition, the links, the
 * migration and dbt readers and the reference-catalog pass are the modules the
 * command runs. What the command starts a process for, reading a member, is a
 * function the caller passes per lexicon, with that lexicon's kinds file and
 * reference catalog: core imports no lexicon.
 *
 * ## What the document does not have, and why
 *
 * - `meta.lint` on a member: the lexicons' checks run on Node, and a member
 *   reader reports none.
 * - The member cache, which is a directory on the machine: `cached` is false
 *   and `stamp` null on every composed member.
 * - `at` is null: `--at` reads git objects, and a folder in a page has none.
 *   `workspace.root` is `root`, the absolute path the command prints for a
 *   directory outside a git repository.
 * - `workspace.repo` is null: the origin is in git's config. With no
 *   repository to compare with, the catalogs' path rules (an Argo CD
 *   Application's `spec.source.path`) read no path, so none is in `dangling`.
 * - Members of kind `workspace` and `repo`: each is read by its own `chant
 *   workspace graph`, in a process, after a fetch for `repo`. The member is
 *   `failed` with `command-failed`.
 * - Members of kind `chant`, unless `readers.chant` is given: reading one runs
 *   its TypeScript. The member is `skipped` with `kind-not-run`.
 * - Members of a kind read by a module in its package (`graph.reader`): the
 *   page does not load it. `skipped` with `kind-not-run`, as is a member whose
 *   lexicon has no entry in `readers`.
 * - Reads between members a lexicon finds in their files
 *   (`workspaceStackReads`, Pulumi's `StackReference`): the plugin hook reads
 *   the disk, so those nodes and edges are absent.
 * - Records (`--kind`): `records` is empty, since a record kind is a module.
 * - `--live`, `--env`, `--member`, `--runs-on`, the capability view,
 *   `--composites` and `--intent`, which are flags of the command.
 *
 * ## Where a read differs
 *
 * - A pin is matched to the kinds the caller passes by package name. A version
 *   other than the pinned one is a warning, where the command refuses it; a
 *   path pin's kinds are not read. A pin on `@intentius/chant` does not stop
 *   the read either: on a machine that chant would be started.
 * - The schemas validate here as on Node, but the rules of the `ci` and
 *   `identity.gates` blocks that no schema states are not checked. Nothing in
 *   the document comes from those blocks.
 * - The listing cover's `sha256` is null for a file that is not UTF-8 text,
 *   since {@link ReadOnlyFs} holds text.
 *
 * Nothing here compiles code from text, so a page whose content security
 * policy has no `'unsafe-eval'` can run it: the schemas are checked by
 * `./schema-validators.data.ts`, which `scripts/workspace-validators.ts` writes
 * from them with ajv ahead of time.
 *
 * `./browser.test.ts` bundles this file for the browser and fails on any Node
 * built-in it reaches and on `eval`, and holds its document equal to the command's.
 */

import type { DetailLevel } from "../graph-detail";
import type { GraphIR } from "../graph-ir";
import type { NamedCatalog, ReferenceCatalog } from "../graph-refs";
import * as posixPath from "../posix-path";
import { treeOf, type ReadOnlyFs } from "../read-host";
import { graphBox, plantability } from "./box-factory";
import { composeWorkspaceGraph, type ComposeInput, type WorkspaceGraph } from "./compose-graph";
import { CHANT_PACKAGE, DECLARATION_FILES, readDeclarationWith, WorkspaceReadError, type Declaration, type DeclarationHost, type DeclarationValidate } from "./declaration-core";
import { declares, discover, discoveredTree, workspaceNameOf, type DiscoveredEntry } from "./discover-core";
import { compose, GRAPH_CONTRACT_VERSION, GRAPH_OUTPUT_SCHEMA_ID, placeCatalogs, runsOnOf, treeFileReader, type GraphDocument, type MemberAnswer } from "./graph-document";
import { readKindLinks } from "./kind-link-readers";
import { createKindRegistry, KIND_LINK_READERS, lexiconPackageName, parseKindDataWith, REPO_KIND, substituteGraphConfig, type KindDataValidate, type KindRegistry, type MemberKind } from "./kinds-core";
import { planEntries, type RunUnit, type SkippedEntry } from "./member-plan";
import { validateDeclaration, validateKindData } from "./schema-validators.data";
import type { WorkspaceTree } from "./tree-path";

export { memoryFs, type ReadOnlyFs } from "../read-host";
export { WORKSPACE_BROWSER_ENTRY_FLOOR } from "../release-floors";
export type { GraphIR } from "../graph-ir";
export type { GraphDocument as WorkspaceGraphDocument } from "./graph-document";

/** What a member reader is called with. */
export interface MemberReaderInput {
  fs: ReadOnlyFs;
  /**
   * The kind's `graph.config` with `{member}`, `{dir}` and `{workspace}`
   * filled in, the paths absolute: what the command writes under the lexicon's
   * key in a reader project. For a `chant` member, {@link ChantMemberConfig}.
   */
  config: unknown;
  /** The detail tier to build the IR at. */
  detail: DetailLevel;
  /** The member's name, its absolute directory in `fs`, and its kind. */
  member: { name: string; dir: string; kind: string };
}

/** The `config` the `chant` reader is called with: a chant project has no kind config of its own. */
export interface ChantMemberConfig {
  /** The project's absolute directory. */
  dir: string;
  /** The workspace root, absolute. */
  workspace: string;
  /** For the root member, the other members' directories, relative to `dir`: they are not its source. */
  exclude: string[];
}

/** The graph IR `chant graph --format ir` prints for the member, and what the reader could not read. */
export interface MemberReaderResult {
  ir: GraphIR;
  warnings: string[];
  report?: unknown;
}

export type MemberReader = (input: MemberReaderInput) => MemberReaderResult | Promise<MemberReaderResult>;

/**
 * A kinds file with the package it comes from, for one that does not say: a
 * bare kinds file is taken to be the package of the lexicon its `graph` blocks
 * name, or the sql lexicon's when its kinds have only link readers.
 */
export interface NamedKinds {
  package: string;
  /** The package's version, compared with a declaration's pin. */
  version?: string;
  /** The package's `./workspace-kinds` JSON, as imported. */
  kinds: unknown;
}

export interface ReadWorkspaceGraphOptions {
  /** The folder, read-only. */
  fs: ReadOnlyFs;
  /** Absolute POSIX path of the picked folder in `fs`. */
  root: string;
  /** The name of a workspace with no declaration; the folder's own by default. */
  name?: string;
  /** Each lexicon's `./workspace-kinds` JSON, as imported, or a {@link NamedKinds}. */
  kinds: readonly unknown[];
  /** Member readers by lexicon name (`terraform`, `k8s`), and `chant` for chant projects. */
  readers: Readonly<Record<string, MemberReader>>;
  /** Reference catalogs by lexicon name. */
  catalogs?: Readonly<Record<string, unknown>>;
  /** `chant workspace graph --detail`, 2 by default as there. */
  detail?: DetailLevel;
  /**
   * `auto`: read the declaration at `root`, or with none discover the members.
   * `always`: discover, leaving a declaration at `root` unread. `never`: a
   * folder with no declaration is the `declaration-missing` error.
   */
  discover?: "auto" | "always" | "never";
  /**
   * The version of `@intentius/chant` the page was built with: the document's
   * `chant`, and what a declaration's `minReader` is compared with. With none,
   * `chant` is `unknown` and `minReader` is not compared.
   */
  chant?: string;
}

const describe = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const hasOwn = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The package a bare kinds file is, from the lexicon its kinds name. */
function packageOf(file: unknown): string | undefined {
  const kinds = isRecord(file) && Array.isArray(file.kinds) ? file.kinds.filter(isRecord) : [];
  for (const k of kinds) if (isRecord(k.graph) && typeof k.graph.lexicon === "string") return lexiconPackageName(k.graph.lexicon);
  // The kinds whose links chant reads itself ship in the sql lexicon.
  return kinds.some((k) => (KIND_LINK_READERS as readonly unknown[]).includes(k.reader)) ? lexiconPackageName("sql") : undefined;
}

interface PassedKinds {
  kinds: MemberKind[];
  /** The version of each package that gave one. */
  versions: Map<string, string | undefined>;
  problems: string[];
}

/** The caller's kinds files, parsed and checked as the command checks an installed package's. */
function parseKinds(files: readonly unknown[]): PassedKinds {
  const out: PassedKinds = { kinds: [], versions: new Map(), problems: [] };
  files.forEach((given, i) => {
    const named = isRecord(given) && typeof given.package === "string" ? (given as unknown as NamedKinds) : undefined;
    const file = named ? named.kinds : given;
    const source = named?.package ?? packageOf(file);
    if (source === undefined) {
      out.problems.push(`kinds[${i}] does not say which package it is; pass { package, kinds }`);
      return;
    }
    if (out.versions.has(source)) {
      out.problems.push(`kinds[${i}] is ${source}, which is given already; the first is read`);
      return;
    }
    out.versions.set(source, named?.version);
    const read = parseKindDataWith(validateKindData as KindDataValidate, JSON.stringify(file) ?? "", source);
    out.problems.push(...read.problems);
    for (const k of read.kinds) {
      // A page has no package directory; the plan only asks whether the kind came from a package.
      k.packageDir = source;
      if (k.graph?.lexicon && source !== lexiconPackageName(k.graph.lexicon)) {
        out.problems.push(`${source}: kind ${k.name} reads its members with lexicon ${k.graph.lexicon}, which is ${lexiconPackageName(k.graph.lexicon)}; the kind is kept, and its members are listed with kind-not-run`);
        delete k.graph;
      }
      out.kinds.push(k);
    }
  });
  // As the command orders the packages it finds.
  out.kinds.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
  return out;
}

/** What a read covers, as the command's own (`./graph-cli.ts`). */
interface ReadSource {
  tree: WorkspaceTree;
  declaration: Declaration;
  kinds: KindRegistry;
  kindProblems: string[];
  discovered?: DiscoveredEntry[];
}

/** `tree` with no declaration at its root. */
function undeclared(tree: WorkspaceTree): WorkspaceTree {
  const hidden = (path: string) => (DECLARATION_FILES as readonly string[]).includes(path);
  return {
    ...tree,
    stat: (path) => (hidden(path) ? undefined : tree.stat(path)),
    list: (path) => (path === "" ? tree.list(path)?.filter((e) => !hidden(e.name)) : tree.list(path)),
  };
}

function readSource(opts: ReadWorkspaceGraphOptions, root: string, host: DeclarationHost, passed: PassedKinds, warnings: string[]): ReadSource {
  const files = treeOf(opts.fs, root);
  const mode = opts.discover ?? "auto";
  if (mode === "always" || (mode === "auto" && !declares(files))) {
    const base = undeclared(files);
    const kinds = createKindRegistry(passed.kinds);
    const found = discover(base, { registry: kinds, packages: [], problems: [] }, workspaceNameOf(opts.name ?? posixPath.basename(root)));
    const tree = discoveredTree(base, found.declaration);
    return { tree, declaration: readDeclarationWith(host, tree), kinds, kindProblems: passed.problems, discovered: found.entries };
  }

  const declaration = readDeclarationWith(host, files);
  const kindProblems = [...passed.problems];
  const pinned = new Set<string>();
  for (const pin of declaration.pins) {
    if (pin.package === null) {
      if (pin.path !== null) kindProblems.push(`the kinds of the path pin ${pin.path} are not read in a page`);
      continue;
    }
    if (pin.package === CHANT_PACKAGE) {
      if (opts.chant !== undefined && pin.version !== null && pin.version !== opts.chant) warnings.push(`the declaration pins ${CHANT_PACKAGE} ${pin.version}, and this page reads with ${opts.chant}`);
      continue;
    }
    if (!passed.versions.has(pin.package)) {
      kindProblems.push(`pinned package ${pin.package} is not one this page has`);
      continue;
    }
    pinned.add(pin.package);
    const version = passed.versions.get(pin.package);
    if (version !== undefined && pin.version !== null && version !== pin.version) warnings.push(`${pin.package} is pinned at ${pin.version}, and this page reads with ${version}`);
  }
  return { tree: files, declaration, kinds: createKindRegistry(passed.kinds.filter((k) => pinned.has(k.source))), kindProblems };
}

/** The reader and config a planned member is read with, or why the page can't read it. */
function readerOf(unit: RunUnit, root: string, readers: Readonly<Record<string, MemberReader>>): { read: MemberReader; config: unknown } | { message: string } {
  const own = (name: string) => (hasOwn(readers, name) ? readers[name] : undefined);
  if (!unit.reader) {
    const read = own("chant");
    if (!read) return { message: "a chant project is read by running its TypeScript, and this page has no reader that does" };
    return { read, config: { dir: unit.abs, workspace: root, exclude: unit.exclude } satisfies ChantMemberConfig };
  }
  if (unit.reader.reader) return { message: `kind ${unit.kind} is read by a module of ${unit.reader.packageDir}, ${unit.reader.reader}, which a page does not load` };
  const read = own(unit.reader.lexicon!);
  if (!read) return { message: `kind ${unit.kind} is read by the ${unit.reader.lexicon} lexicon, and this page has no reader for it` };
  return { read, config: substituteGraphConfig(unit.reader.config, { member: unit.member, dir: unit.abs, workspace: root }) };
}

/**
 * Read the workspace at `root`: the document `chant workspace graph` prints,
 * and in `warnings` what a member's reader, a pin or a kinds file had to say,
 * one line each. A declaration that can't be read gives the command's error
 * document; a reader that throws fails its member alone.
 */
export async function readWorkspaceGraph(opts: ReadWorkspaceGraphOptions): Promise<GraphDocument & { warnings: string[] }> {
  const head = { $schema: GRAPH_OUTPUT_SCHEMA_ID, contract: GRAPH_CONTRACT_VERSION, chant: opts.chant ?? "unknown" };
  const root = posixPath.resolve("/", opts.root);
  const level = opts.detail ?? 2;
  const warnings: string[] = [];
  try {
    const passed = parseKinds(opts.kinds);
    warnings.push(...passed.problems);
    const { tree, declaration, kinds, kindProblems, discovered } = readSource(opts, root, { reader: opts.chant ?? null, validate: validateDeclaration as DeclarationValidate }, passed, warnings);
    const plan = planEntries("graph", declaration, tree, { kinds, kindProblems, abs: (dir) => (dir === "." ? root : posixPath.join(root, dir)) });

    const skipped: SkippedEntry[] = [...plan.skipped];
    const unreadable: SkippedEntry[] = [...plan.unreadable];
    const toRead: { unit: RunUnit; read: MemberReader; config: unknown }[] = [];
    for (const unit of plan.units) {
      const found = readerOf(unit, root, opts.readers);
      if ("message" in found) skipped.push({ name: unit.member, dir: unit.dir, kind: unit.kind, reason: { code: "kind-not-run", message: found.message } });
      else toRead.push({ unit, ...found });
    }

    // The members' entries and IRs at one detail tier. An IR goes through text, as the command's does, so the document shares nothing with a reader.
    const readAt = async (detail: DetailLevel, warn: (text: string) => void): Promise<ComposeInput[]> => {
      const failed: SkippedEntry[] = [];
      const answers: MemberAnswer[] = [];
      for (const { unit, read, config } of toRead) {
        try {
          const answer = await read({ fs: opts.fs, config: structuredClone(config), detail, member: { name: unit.member, dir: unit.abs, kind: unit.kind } });
          for (const w of answer.warnings) warn(`${unit.member}: ${w}`);
          answers.push({ id: unit.id, exitCode: 0, stdout: JSON.stringify(answer.ir) ?? "", stderr: "", chant: opts.chant ?? null });
        } catch (err) {
          failed.push({ name: unit.member, dir: unit.dir, kind: unit.kind, reason: { code: "command-failed", message: `the ${unit.reader?.lexicon ?? "chant"} reader failed: ${describe(err)}` } });
        }
      }
      return compose({ skipped, unreadable: [...unreadable, ...failed] }, answers, undefined, declaration.members).inputs;
    };

    const inputs = await readAt(level, (w) => warnings.push(w));
    for (const { member } of inputs) {
      if (member.status !== "composed") continue;
      member.cached = false;
      member.stamp = null;
    }
    const graph = composeWorkspaceGraph({ name: declaration.name, root, repo: null }, inputs, { declaration, kinds, read: readKindLinks(declaration, tree, kinds) });

    const catalogs: NamedCatalog[] = [...new Set(graph.nodes.map((n) => n.lexicon))]
      .sort()
      .filter((lexicon) => opts.catalogs !== undefined && hasOwn(opts.catalogs, lexicon) && opts.catalogs[lexicon] !== undefined)
      .map((lexicon) => ({ lexicon, catalog: opts.catalogs![lexicon] as ReferenceCatalog }));
    placeCatalogs(graph, {
      inputs,
      full: catalogs.length > 0 && level !== 3 ? await readAt(3, () => {}) : inputs,
      catalogs,
      level,
      runsOn: runsOnOf(declaration.members),
      readFile: treeFileReader(tree),
      onProblem: (problem) => warnings.push(problem),
    });

    for (const member of graph.members) member.box = graphBox(declaration.members.find((m) => m.name === member.name)?.box ?? null, tree, declaration.members);
    markNested(graph, declaration, tree);
    return { ...head, at: null, plantable: plantability(declaration), ...graph, ...(discovered ? { discovered } : {}), warnings };
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    return { ...head, error: { code: err.code, message: err.message, location: err.location ?? null }, warnings };
  }
}

/** Mark the members that are other workspaces as the command marks one it could not read. */
function markNested(graph: WorkspaceGraph, declaration: Declaration, tree: WorkspaceTree): void {
  for (const m of declaration.members) {
    if (m.kind !== "workspace" && !(m.kind === REPO_KIND && m.repo !== null)) continue;
    const member = graph.members.find((x) => x.name === m.name);
    if (!member) continue;
    member.status = "failed";
    if (m.repo) {
      member.repo = { ...m.repo, read: null };
      member.reason = { code: "command-failed", message: `${m.repo.url} at ${m.repo.rev} is fetched and read by chant on a machine, not in a page` };
    } else if (tree.stat(m.dir) !== "dir") {
      member.reason = { code: "dir-missing", message: `the nested workspace's directory ${m.dir} does not exist` };
    } else {
      member.reason = { code: "command-failed", message: `the nested workspace in ${m.dir} is read by its own chant workspace graph, which a page cannot start` };
    }
  }
}
