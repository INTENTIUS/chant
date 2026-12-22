/**
 * The graph of a chant project, built where there is no Node: a page bundles
 * the project's TypeScript, evaluates it in a sandbox, and hands the modules'
 * exports to {@link projectGraph}, which returns what `chant graph <dir>
 * --format ir --detail <n>` prints. Nothing reachable from here imports Node.
 *
 * It calls the functions the command calls, in its order (`runGraphView` in
 * ../cli/handlers/graph.ts, `discover` in ../discovery/index.ts). The steps of
 * that command not run here, and why:
 *
 * - The lint gate, and `meta.lint` under `graph.lint: "report"`. Lint
 *   type-checks the project on disk with its rules and policies. So a project
 *   `chant graph` refuses for a lint error is drawn here.
 * - Build parameters beyond their declared defaults. {@link applyBuildParams}
 *   takes no `--param`, `--params-file`, `env` mapping or workspace flag. A
 *   required parameter with no default throws, as the command stops for it.
 * - Build-root contributions: the objects a lexicon reads from other files
 *   (`terraform.roots`, `k8s.kustomize.roots`, a `member` namespace, a sql
 *   project's `.sql` files, a cedar schema). Reading them needs a disk or a
 *   tool. A config that names one gets a warning; the last two are found by
 *   their files, which {@link projectGraph} is not given.
 * - Op discovery. The caller finds the files with {@link opFilesOf}, evaluates
 *   them with the rest, and flags their modules `op`; they join as the command
 *   joins them. An Op file {@link sourceFilesOf} already returned needs no flag.
 * - `--live`, and what goes with it: it reads an account.
 * - `--traffic`: a prediction calls a lexicon's behaviour engine.
 * - `--lens`, `--capability-view`, and every format but `ir`. They are
 *   functions of the graph returned here.
 *
 * Every module of one read, the lexicons and this one must come from ONE
 * bundle: entities are told apart by object and class identity. Evaluate a
 * fresh bundle for each read. Nothing here keeps state between calls, but the
 * build parameters are one object for the bundle's life, and an entity keeps
 * the provenance its first graph gave it.
 */

import { resolveBuildParams, buildParamValues, type BuildParamsConfig } from "../build-params";
import type { Declarable } from "../declarable";
import { collectEntities } from "../discovery/collect";
import { buildDependencyGraph } from "../discovery/graph";
import { resolveAttrRefs } from "../discovery/resolve";
import { applyDetail, detailInertNotice, type DetailLevel } from "../graph-detail";
import { buildGraphIr, GRAPH_IR_VERSION, withInstanceNodes, type GraphIR } from "../graph-ir";
import { withGraphMeta, withLexiconEdges, withLexiconOutputs, type LexiconGraphHooks } from "../graph-lexicon-hooks";
import { joinOps } from "../graph-ops-join";
import { addExportedOps, type OpDiscoveryResult } from "../op/exported-ops";
import { params, setBuildParams } from "../params";
import { join } from "../posix-path";

export type { GraphIR } from "../graph-ir";
export type { LexiconGraphHooks } from "../graph-lexicon-hooks";
export { memoryFs, type ReadOnlyFs } from "../read-host";
export { opFilesOf, sourceFilesOf, type SourceFilesOptions } from "./source-files";
export { unavailableImports, type BundleMessage } from "./unavailable";

/** One evaluated module of the project. */
export interface ProjectModule {
  /** Its path relative to the project root, POSIX. */
  file: string;
  /** Its namespace object. */
  exports: Record<string, unknown>;
  /** Set for an Op file outside the project's source ({@link opFilesOf}): only its Ops join the graph. */
  op?: boolean;
}

export interface ProjectGraphOptions {
  /** The evaluated modules, in {@link sourceFilesOf}'s order. */
  modules: ProjectModule[];
  /** Absolute POSIX path of the directory `chant graph` would be given. */
  projectRoot: string;
  /** The evaluated `chant.config`. */
  config: Record<string, unknown>;
  /** The hooks of each lexicon the config lists, in its order: a lexicon's `./graph-hooks` export. */
  lexicons: LexiconGraphHooks[];
  /** Default 2, as the command's. */
  detail?: DetailLevel;
  /**
   * Runs the project's checks over its resolved entities and answers what
   * `chant graph` puts in `meta.lint` for a project whose `graph.lint` is
   * `"report"`: `lintEntities` of `@intentius/chant/audit/browser`, bound to
   * the lexicons the config lists. Left out, the IR has no `meta.lint`, which
   * reads as "not looked".
   */
  lint?: (entities: Map<string, Declarable>) => unknown;
}

export interface ProjectGraph {
  ir: GraphIR & { version: number };
  /** What the command prints as warnings, and what a config names that is not read here. */
  warnings: string[];
}

/** The config paths that name files a lexicon reads through its `buildRoots` hook. */
const BUILD_ROOTS: readonly string[] = [
  "aws.member", "helm.member", "k8s.kustomize.roots", "k8s.member", "pulumi.member", "terraform.roots",
];

const at = (config: unknown, path: string): unknown => path.split(".").reduce<unknown>((v, key) => (v as Record<string, unknown> | undefined)?.[key], config);

const declaresParams = (config: Record<string, unknown>): BuildParamsConfig | undefined => config.buildParams as BuildParamsConfig | undefined;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Set `@intentius/chant/params` to the declared defaults of the config's
 * `buildParams`. Call it once the config is evaluated and BEFORE any project
 * source is: source reads the parameters as it loads. Throws, naming each, when
 * a required parameter has no default.
 */
export function applyBuildParams(config: Record<string, unknown>): void {
  const resolution = resolveBuildParams(declaresParams(config), {});
  if (resolution.errors.length > 0) throw new Error(resolution.errors.join("\n"));
  setBuildParams(buildParamValues(resolution.provenance));
}

/**
 * The graph of a project from its evaluated modules. Throws, with the messages
 * `chant graph` prints, for what stops that command: a name two files of one
 * directory export, a reference to a resource nothing exports, a cycle.
 */
export function projectGraph(opts: ProjectGraphOptions): ProjectGraph {
  const { projectRoot, config, lexicons } = opts;
  const level = opts.detail ?? 2;
  const warnings: string[] = [];
  const warn = (text: string): void => {
    warnings.push(text);
  };

  if (Object.values(declaresParams(config) ?? {}).some((def) => def.default !== undefined) && Object.keys(params).length === 0) {
    warn("the config declares buildParams, and applyBuildParams was not called before the project's source ran: it read them as undefined");
  }
  for (const path of BUILD_ROOTS) {
    const named = at(config, path);
    if (named === undefined || named === null || Object.keys(named).length === 0) continue;
    warn(`the config's ${path} names files that are not project source; what \`chant graph\` adds from them is left out`);
  }

  const modules = opts.modules.map((m) => ({ ...m, file: join(projectRoot, m.file) }));
  const source = modules.filter((m) => !m.op);
  const entities: Map<string, Declarable> = collectEntities(source, projectRoot);
  const errors: string[] = [];
  for (const step of [resolveAttrRefs, buildDependencyGraph]) {
    try {
      step(entities);
    } catch (err) {
      errors.push(message(err));
    }
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));

  const found: OpDiscoveryResult = { ops: new Map(), errors: [] };
  for (const m of modules) if (m.op) addExportedOps(found, m.file, m.exports);
  joinOps(entities, source.map((m) => m.file), found);
  found.errors.forEach(warn);

  let ir: GraphIR = withInstanceNodes(buildGraphIr(entities, projectRoot), entities);
  ir = withLexiconEdges(ir, lexicons, entities, warn);
  ir = withLexiconOutputs(ir, lexicons, entities, warn);
  ir = withGraphMeta(ir, lexicons, entities, warn);
  const detailed = applyDetail(ir, level);
  if (level === 3) {
    const notice = detailInertNotice(ir, detailed);
    if (notice) warn(notice);
  }
  // Last, as `chant graph` adds it, so no detail pass can drop it: the findings are about the whole source read.
  let lint: unknown;
  if (opts.lint) {
    try {
      lint = opts.lint(entities);
    } catch (err) {
      warn(`the project's checks did not run: ${message(err)}`);
    }
  }
  const withLint = lint === undefined ? detailed : { ...detailed, meta: { ...(detailed.meta ?? {}), lint } };
  return { ir: { version: GRAPH_IR_VERSION, ...withLint }, warnings };
}
