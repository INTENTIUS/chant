/**
 * A repository's own jobs in a pipeline file chant generates (#4769).
 *
 * chant's generators write the whole file, so a job a repository adds by
 * hand is gone at the next `chant build`. Two ways keep it:
 *
 * - a jobs file, or a map of jobs, merged after chant's jobs
 *   ({@link mergeOwnJobs}, `chant build --own-jobs <file>`). The file is in
 *   the forge's own syntax: a map of job name to job. A name chant's file
 *   already gives a job is refused, and on GitLab a top-level keyword too.
 *   terragucci's `own_jobs` works this way.
 * - the jobs of the old file that the new one lacks, put back as they were
 *   written, comments and all ({@link keepOwnJobs}, `chant build
 *   --keep-own-jobs`). A job that runs `chant` or the product's bin counts as
 *   generated and is not kept. plywood's `init` and `ci` work this way. On
 *   GitLab the old file's `include:` is kept with them, and its stages.
 *
 * Either way the jobs go after chant's, under one comment line: inside
 * `jobs:` at two spaces on GitHub and Forgejo, and at the top level on
 * GitLab. The blocks are read as text by their indentation, so a kept job
 * keeps its formatting. A file with no own jobs is returned unchanged.
 */

import { readFileSync } from "node:fs";
import { GENERATED_MARKER } from "./discovery/source-file";
import { emitYAMLEntry, parseYAMLDocument } from "./yaml";

/** The first chant with `mergeOwnJobs`, `keepOwnJobs` and `chant build --own-jobs` / `--keep-own-jobs` (#4769). Products feature-detect on it. */
export const OWN_JOBS_FLOOR = "0.124.77";

/** The forges whose pipeline files take own jobs. */
export type OwnJobsForge = "github" | "gitlab" | "forgejo";
export const OWN_JOBS_FORGES: readonly OwnJobsForge[] = ["github", "gitlab", "forgejo"];

/** The default line above the own jobs. A product passes its own as `line`. */
export const OWN_JOBS_LINE = "# Your own jobs, kept as they are when chant writes this file again.";

/** GitLab's top-level keys that are not jobs: never read as a job, never kept. */
export const GITLAB_TOP_KEYWORDS: readonly string[] = ["default", "include", "stages", "variables", "workflow", "image", "services", "cache", "before_script", "after_script", "spec"];

/** The names an own job may not take on GitLab: the keywords, and `pages`, which GitLab reads as its Pages job. */
export const GITLAB_RESERVED_JOB_NAMES: readonly string[] = [...GITLAB_TOP_KEYWORDS, "pages"];

/** A job name every forge's YAML reads as a plain key. */
export const OWN_JOB_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** An own job refused: a collision, a reserved name, or a file that is not a map of jobs. */
export class OwnJobsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OwnJobsError";
  }
}

const KEY = /^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+'):(\s|$)/;
const JOBS_LINE = /^jobs:\s*(#.*)?$/;

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isContent(line: string): boolean {
  const t = line.trim();
  return t !== "" && !t.startsWith("#");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Each job's block of lines in `text`, by name, in file order. */
export function jobBlocks(text: string, forge: OwnJobsForge): Map<string, string> {
  const lines = text.split("\n");
  const out = new Map<string, string>();
  let start = 0;
  let end = lines.length;
  let depth = 0;
  if (forge !== "gitlab") {
    const at = lines.findIndex((l) => JOBS_LINE.test(l));
    if (at < 0) return out;
    start = at + 1;
    const next = lines.findIndex((l, i) => i > at && indentOf(l) === 0 && isContent(l));
    end = next < 0 ? lines.length : next;
    depth = 2;
  }
  let name: string | undefined;
  let body: string[] = [];
  const flush = (): void => {
    if (name !== undefined) {
      while (body.length > 0 && body[body.length - 1]!.trim() === "") body.pop();
      out.set(name, body.join("\n"));
    }
    name = undefined;
    body = [];
  };
  for (let i = start; i < end; i++) {
    const line = lines[i]!;
    if (isContent(line) && indentOf(line) === depth) {
      const m = KEY.exec(line.slice(depth));
      flush();
      if (m) {
        name = m[1]!.replace(/^["']|["']$/g, "");
        body = [line];
      }
      continue;
    }
    if (isContent(line) && indentOf(line) < depth) {
      flush();
      continue;
    }
    if (name !== undefined) body.push(line);
  }
  flush();
  if (forge === "gitlab") for (const k of [...out.keys()]) if (GITLAB_TOP_KEYWORDS.includes(k)) out.delete(k);
  return out;
}

/** The job names of a pipeline file. */
export function jobNames(text: string, forge: OwnJobsForge): string[] {
  return [...jobBlocks(text, forge).keys()];
}

/** `generated` with `blocks` after chant's jobs, under `line`. */
function withBlocks(generated: string, blocks: string[], forge: OwnJobsForge, line: string): string {
  if (blocks.length === 0) return generated;
  const indent = forge === "gitlab" ? "" : "  ";
  const block = [`${indent}${line}`, ...blocks].join("\n");
  const lines = generated.replace(/\n+$/, "").split("\n");
  if (forge !== "gitlab") {
    const at = lines.findIndex((l) => JOBS_LINE.test(l));
    if (at >= 0) {
      const next = lines.findIndex((l, i) => i > at && indentOf(l) === 0 && isContent(l));
      if (next >= 0) {
        let cut = next;
        while (cut > at + 1 && lines[cut - 1]!.trim() === "") cut--;
        return [...lines.slice(0, cut), block, ...lines.slice(cut)].join("\n") + "\n";
      }
    }
  }
  return [...lines, block].join("\n") + "\n";
}

/** The problems with `own` as a map of job name to job; `where` names it in each. */
export function ownJobsProblems(own: unknown, where: string): string[] {
  if (own === null || typeof own !== "object" || Array.isArray(own)) return [`${where} must be a map of job name to job`];
  const problems: string[] = [];
  for (const [name, job] of Object.entries(own as Record<string, unknown>)) {
    if (!OWN_JOB_NAME.test(name)) problems.push(`${where}: ${JSON.stringify(name)} is not a job name; use letters, digits, "_" and "-"`);
    else if (job === null || typeof job !== "object" || Array.isArray(job) || Object.keys(job).length === 0) problems.push(`${where}.${name} must be a job: a map of its keys, in the forge's own syntax`);
  }
  return problems;
}

/** The map of jobs a YAML file holds. Throws {@link OwnJobsError} when it is missing, not YAML, or not a map of jobs. */
export function readOwnJobsFile(path: string, where = path): Record<string, Record<string, unknown>> {
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch {
    throw new OwnJobsError(`${where}: no such file`);
  }
  let doc: unknown;
  try {
    doc = parseYAMLDocument(text);
  } catch (e) {
    throw new OwnJobsError(`${where} is not YAML (${(e as Error).message})`);
  }
  const problems = ownJobsProblems(doc, where);
  if (problems.length > 0) throw new OwnJobsError(problems.join("; "));
  return doc as Record<string, Record<string, unknown>>;
}

export interface MergeOwnJobsOptions {
  /** The line above the jobs. Default {@link OWN_JOBS_LINE}. */
  line?: string;
  /** What the jobs are called in a refusal, such as `own_jobs` or the file's path. Default `own jobs`. */
  where?: string;
  /** Names the generated file's jobs take, when the caller knows them; default: read from `generated`. */
  generatedJobs?: readonly string[];
}

/**
 * The YAML of `own`, as it goes after chant's jobs: {@link OWN_JOBS_LINE} (or
 * `line`), then each job as it is. Empty for no jobs. Throws
 * {@link OwnJobsError} on a name in `ours` or, on GitLab, a reserved one.
 */
export function ownJobsYAML(own: Record<string, unknown> | undefined, ours: readonly string[], forge: OwnJobsForge, options: Omit<MergeOwnJobsOptions, "generatedJobs"> = {}): string {
  if (!own || Object.keys(own).length === 0) return "";
  const where = options.where ?? "own jobs";
  const problems = ownJobsProblems(own, where);
  if (problems.length > 0) throw new OwnJobsError(problems.join("; "));
  for (const name of Object.keys(own)) {
    if (ours.includes(name)) throw new OwnJobsError(`${where}.${name}: chant's file has a job of that name; give yours another`);
    if (forge === "gitlab" && GITLAB_RESERVED_JOB_NAMES.includes(name)) throw new OwnJobsError(`${where}.${name}: GitLab reads ${name} as a keyword, not a job; give yours another name`);
  }
  const indent = forge === "gitlab" ? 0 : 1;
  return [`${forge === "gitlab" ? "" : "  "}${options.line ?? OWN_JOBS_LINE}`, ...Object.entries(own).map(([name, job]) => emitYAMLEntry(name, job, indent))].join("\n") + "\n";
}

/** `generated` with `own` after chant's jobs (terragucci's `own_jobs` model). Unchanged for no jobs. */
export function mergeOwnJobs(generated: string, forge: OwnJobsForge, own: Record<string, unknown> | undefined, options: MergeOwnJobsOptions = {}): string {
  if (!own || Object.keys(own).length === 0) return generated;
  const ours = options.generatedJobs ?? jobNames(generated, forge);
  const rendered = ownJobsYAML(own, ours, forge, options).replace(/\n$/, "");
  const [line, ...rest] = rendered.split("\n");
  // The rendered text starts with the indented line; withBlocks adds the indent itself.
  return withBlocks(generated, [rest.join("\n")], forge, line!.trimStart());
}

/** The bins whose lines mark a job as generated: `chant`, and each of `bins` with its last word (`npx --no-install plywood` and `plywood`). */
function generatedLine(bins: readonly string[]): RegExp {
  const names = new Set<string>(["chant"]);
  for (const bin of bins) {
    const b = bin.trim();
    if (b === "") continue;
    names.add(b);
    names.add(b.split(/\s+/).pop()!.split("/").pop()!);
  }
  const alt = [...names].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  return new RegExp(`(^|[\\s"'(]|\\$\\()(?:${alt}) (?=[a-z])`, "m");
}

/** Whether a job's block runs `chant` or one of `bins`: a job chant's generator wrote. */
export function isGeneratedJob(block: string, bins: readonly string[] = []): boolean {
  return generatedLine(bins).test(block);
}

export interface KeepOwnJobsOptions {
  /** The product's bin, such as `npx --no-install plywood`: a job that runs it is generated. `chant` always counts. */
  bins?: readonly string[];
  /** The line above the kept jobs. Default {@link OWN_JOBS_LINE}. */
  line?: string;
}

/** The jobs of `previous` that `generated` lacks and that run neither `chant` nor a bin of `bins`. */
export function ownJobsOf(previous: string, generated: string, forge: OwnJobsForge, bins: readonly string[] = []): Map<string, string> {
  const ours = jobBlocks(generated, forge);
  const out = new Map<string, string>();
  for (const [name, block] of jobBlocks(previous, forge)) {
    if (ours.has(name) || isGeneratedJob(block, bins)) continue;
    out.set(name, block);
  }
  return out;
}

/**
 * `stages` with each of `more` it lacks, in `more`'s order: one that comes
 * before a stage both have goes right before it, and the rest go last. A
 * root GitLab file's `stages:` replaces the list of every file it includes,
 * so the root has to name the stages of them all.
 */
export function mergeGitlabStages(stages: readonly string[], more: readonly string[]): string[] {
  const out = [...stages];
  let waiting: string[] = [];
  for (const s of more) {
    if (s === ".pre" || s === ".post" || waiting.includes(s)) continue;
    const at = out.indexOf(s);
    if (at < 0) waiting.push(s);
    else {
      out.splice(at, 0, ...waiting);
      waiting = [];
    }
  }
  return [...out, ...waiting];
}

/** The lines of a top-level key of a GitLab file, `[from, to)`, its list items at column 0 among them. */
function topKeyLines(lines: readonly string[], key: string): [number, number] | undefined {
  const from = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (from < 0) return undefined;
  let to = from + 1;
  while (to < lines.length && (lines[to]!.trim() === "" || indentOf(lines[to]!) > 0 || /^-(\s|$)/.test(lines[to]!))) to++;
  while (lines[to - 1]!.trim() === "") to--;
  return [from, to];
}

const stageOf = (block: string): string => /^\s+stage:\s*["']?([^"'#\n]+?)["']?\s*(?:#.*)?$/m.exec(block)?.[1] ?? "test";
const stageList = (doc: Record<string, unknown>): string[] => (Array.isArray(doc.stages) ? doc.stages.filter((s): s is string => typeof s === "string") : []);

/**
 * A person's `include:` in the old root file, and the stages the new one
 * lacks, put into the new file. chant's generators write no `include:`, so
 * the old one is the person's: it names chant's other files and their own.
 * The stages of the old file stay too, since the included files' jobs may
 * be in them, and so do the stages of the own jobs.
 */
function keepGitlabTop(previous: string, generated: string, own: ReadonlyMap<string, string>): { text: string; keys: string[] } {
  const keys: string[] = [];
  let lines = generated.split("\n");
  const old = previous.split("\n");
  const include = topKeyLines(old, "include");
  if (include && !topKeyLines(lines, "include")) {
    const first = lines.findIndex((l) => isContent(l) && l.trim() !== "---");
    const at = first < 0 ? lines.length : first;
    lines = [...lines.slice(0, at), ...old.slice(...include), "", ...lines.slice(at)];
    keys.push("include");
  }
  const place = topKeyLines(lines, "stages");
  if (place && (include || own.size > 0)) {
    const oldStages = topKeyLines(old, "stages");
    const doc = oldStages ? (parseYAMLDocument(`${old.slice(...oldStages).join("\n")}\n`) as Record<string, unknown> | null) : null;
    const had = stageList(parseYAMLDocument(generated) as Record<string, unknown>);
    const used = [...own.values()].map(stageOf);
    const before = stageList(doc ?? {}).filter((s) => include || used.includes(s) || had.includes(s));
    const all = mergeGitlabStages(mergeGitlabStages(had, before), used);
    if (all.length > had.length) {
      lines = [...lines.slice(0, place[0]), ...emitYAMLEntry("stages", all, 0).replace(/\n+$/, "").split("\n"), ...lines.slice(place[1])];
      keys.push("stages");
    }
  }
  return { text: lines.join("\n"), keys };
}

/**
 * The old file's own jobs carried into the new one (plywood's model):
 * `previous` undefined means there was no file. `kept` names them. On GitLab
 * the old file's `include:` stays too, with the stages the new file lacks,
 * and `keys` names which of the two were put in.
 */
export function keepOwnJobs(previous: string | undefined, generated: string, forge: OwnJobsForge, options: KeepOwnJobsOptions = {}): { text: string; kept: string[]; keys: string[] } {
  if (previous === undefined) return { text: generated, kept: [], keys: [] };
  const own = ownJobsOf(previous, generated, forge, options.bins ?? []);
  const top = forge === "gitlab" ? keepGitlabTop(previous, generated, own) : { text: generated, keys: [] };
  return { text: withBlocks(top.text, [...own.values()], forge, options.line ?? OWN_JOBS_LINE), kept: [...own.keys()], keys: top.keys };
}

/** GitLab's root pipeline file, the one it reads. */
export const GITLAB_ROOT_FILE = ".gitlab-ci.yml";

/** The stages GitLab gives a pipeline that lists none. */
const GITLAB_DEFAULT_STAGES: readonly string[] = [".pre", "build", "test", "deploy", ".post"];

export interface GitlabRootOptions {
  /** The included file's path from the repository's root, such as `.gitlab/<product>.yml`. */
  path: string;
  /** The included file's text. */
  content: string;
  /** The product's name, for the comment and the messages. */
  product: string;
  /** The product's bin, as in {@link KeepOwnJobsOptions}. */
  bins?: readonly string[];
  /** Texts that mark a root file as generated whole, beside chant's `Generated by chant` line: a product's older first line. */
  markers?: readonly string[];
  /** The product's jobs were in the root file before, and it wrote the file with no marker: a root with one of the included file's jobs, running chant or a bin, is that file. */
  wroteRoot?: boolean;
  /**
   * The text of a file the root includes by `local:`, by its path from the
   * repository's root, or undefined when there is none. With it the root's
   * `stages:` names the stages of the person's included files too. An include
   * of another kind, or a path with a wildcard, is not read.
   */
  read?: (path: string) => string | undefined;
  /** The comment lines that head a root file this writes. Default: two that say where the product's jobs are and that the rest is the person's. */
  head?: readonly string[];
  /**
   * Who lists the stages of a root that has no `stages:`. `root` (the default)
   * writes the list there, so that no include a person adds later drops one.
   * `included` leaves them to the included file, which holds while no include
   * after it lists stages; a root the product wrote whole still gets a list
   * when a job it keeps is in a stage the included file lacks.
   */
  stages?: "root" | "included";
}

export interface GitlabRoot {
  /** The root file's text. */
  text: string;
  /** `new`: there was none. `moved`: the root held the generated jobs, which the included file has now. `included`: the include, or the stages, went into a person's file. `unchanged`: nothing to write. */
  how: "new" | "moved" | "included" | "unchanged";
  /** On `moved`, the person's jobs kept in the root, and `include:` when it had one. */
  kept: string[];
  /** On `moved`, the line the product prints once. */
  notice?: string;
}

const localOf = (v: unknown): string | undefined => {
  const path = typeof v === "string" ? v : v && typeof v === "object" ? (v as Record<string, unknown>).local : undefined;
  return typeof path === "string" ? path.replace(/^\.?\//, "") : undefined;
};
const asList = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** `text` with `- local: <path>` first in its `include:`, and nothing else changed. */
function withInclude(text: string, doc: Record<string, unknown>, path: string): string {
  const entry = `- local: ${path}`;
  const lines = text.split("\n");
  const at = topKeyLines(lines, "include");
  if (!at) {
    // Below the comments and the document marker that head the file, above the first key.
    const first = lines.findIndex((l) => isContent(l) && l.trim() !== "---");
    const to = first < 0 ? lines.length : first;
    return [...lines.slice(0, to), "include:", `  ${entry}`, "", ...lines.slice(to)].join("\n");
  }
  const item = lines.slice(at[0] + 1, at[1]).find(isContent);
  const indent = Array.isArray(doc.include) && item ? /^(\s*)-(\s|$)/.exec(item)?.[1] : undefined;
  if (indent !== undefined) return [...lines.slice(0, at[0] + 1), `${indent}${entry}`, ...lines.slice(at[0] + 1)].join("\n");
  // One file, or a list on one line: written as a block list.
  const block = emitYAMLEntry("include", [{ local: path }, ...asList(doc.include)], 0).replace(/^\n+|\n+$/g, "");
  return [...lines.slice(0, at[0]), ...block.split("\n"), ...lines.slice(at[1])].join("\n");
}

/** How the comment above a `stages:` list {@link gitlabRootFile} wrote starts: it adds to such a list, and asks a person to add to theirs. */
const ROOT_STAGES_LINE = "# The stages of every included file.";

const stagesBlock = (stages: readonly string[]): string => emitYAMLEntry("stages", [...stages], 0).replace(/^\n+|\n+$/g, "");

/** The stages block a root gets, under its comment. */
const rootStagesBlock = (stages: readonly string[], product: string): string =>
  [`${ROOT_STAGES_LINE} GitLab reads this list in place of theirs, in any order of the includes.`, `# ${product} adds the ones its file gains; add yours here.`, stagesBlock(stages)].join("\n");

/** The texts of the files `doc` includes by `local:`, nested ones too, as far as `read` gives them. */
function localIncludes(doc: Record<string, unknown>, read: GitlabRootOptions["read"], seen: Set<string>): string[] {
  return asList(doc.include).flatMap((entry): string[] => {
    const path = localOf(entry);
    if (path === undefined || seen.has(path)) return [];
    seen.add(path);
    const text = read?.(path);
    if (text === undefined) return [];
    let nested: unknown;
    try {
      nested = parseYAMLDocument(text);
    } catch {
      // The person's file; GitLab says what is wrong with it.
      return [];
    }
    return [text, ...(nested && typeof nested === "object" ? localIncludes(nested as Record<string, unknown>, read, seen) : [])];
  });
}

/**
 * The stages a root has to list so that none of its files loses one, since
 * GitLab replaces a `stages:` list and never merges two. `files` are the
 * included file first and the person's included files; `jobs` the job blocks
 * of the root. Empty when no file lists stages: GitLab's defaults hold then.
 */
function unionStages(files: readonly string[], jobs: ReadonlyMap<string, string>, more: readonly string[] = []): string[] {
  const listed = [...files.map((text) => stageList((parseYAMLDocument(text) ?? {}) as Record<string, unknown>)), [...more]];
  if (listed.every((l) => l.length === 0)) return [];
  const blocks = [...jobs, ...files.slice(1).flatMap((text) => [...jobBlocks(text, "gitlab")])];
  // A hidden block is no job, so it counts where it names a stage.
  const used = blocks.filter(([name, block]) => !name.startsWith(".") || /^\s+stage:/m.test(block)).map(([, block]) => stageOf(block));
  const rank = (s: string): number => GITLAB_DEFAULT_STAGES.indexOf(s);
  return mergeGitlabStages(listed.reduce<string[]>(mergeGitlabStages, []), used.sort((a, b) => rank(a) - rank(b)));
}

/**
 * What `.gitlab-ci.yml` becomes when a product's jobs are in a file of their
 * own that it includes. `previous` is the file now, undefined when there is
 * none.
 *
 * - A root the product generated whole, which is how a product that wrote
 *   its jobs there left it, is replaced: the jobs that run chant or a bin
 *   go, since the included file has them, and the person's jobs, their
 *   `include:` and the stages those need stay. This happens once.
 * - A person's root keeps every line and gains the include. A job name both
 *   files have is refused, since GitLab would merge the two, and so is a
 *   `stages:` list of the person's without the included file's stages.
 *
 * GitLab replaces a `stages:` list and never merges two: the root's wins,
 * else that of the last include with one. So where an included file lists
 * stages, the root lists them all itself, and the order of the includes does
 * not matter. A list this wrote is under a comment saying so, gains the
 * stages its files gain and follows the included file's order.
 */
export function gitlabRootFile(previous: string | undefined, options: GitlabRootOptions): GitlabRoot {
  const { path, content, product } = options;
  const heading = options.head ?? [`# ${product}'s jobs are in ${path}, which ${product} writes and this file includes.`, "# The jobs you add here are yours and stay as they are."];
  const head = heading.map((l) => `${l}\n`).join("");
  const bare = `${head}include:\n  - local: ${path}\n`;
  const leaves = options.stages === "included";
  const withStages = (text: string, stages: readonly string[]): string => {
    const known = leaves ? [...GITLAB_DEFAULT_STAGES, ...stageList((parseYAMLDocument(content) ?? {}) as Record<string, unknown>)] : [];
    return stages.every((s) => known.includes(s)) ? text : `${text}\n${rootStagesBlock(stages, product)}\n`;
  };
  if (previous === undefined || previous.trim() === "") return { text: withStages(bare, unionStages([content], new Map())), how: "new", kept: [] };

  const parse = (text: string, at: string): Record<string, unknown> => {
    let doc: unknown;
    try {
      doc = parseYAMLDocument(text);
    } catch (e) {
      throw new OwnJobsError(`${at} does not parse as YAML, so ${product} cannot add its include of ${path} (${(e as Error).message})`);
    }
    if (doc === null || doc === undefined) return {};
    if (typeof doc !== "object" || Array.isArray(doc)) throw new OwnJobsError(`${at} is not a map of jobs, so ${product} cannot add its include of ${path}`);
    return doc as Record<string, unknown>;
  };
  const doc = parse(previous, GITLAB_ROOT_FILE);
  const included = parse(content, path);
  const theirs = localIncludes(doc, options.read, new Set([path]));
  const has = asList(doc.include).some((v) => localOf(v) === path);

  const top = previous.split("\n").slice(0, 3).join("\n");
  const blocks = jobBlocks(previous, "gitlab");
  const clash = jobNames(content, "gitlab").filter((j) => blocks.has(j));
  const generated = options.wroteRoot === true && clash.some((j) => isGeneratedJob(blocks.get(j)!, options.bins ?? []));
  if (generated || [GENERATED_MARKER, ...(options.markers ?? [])].some((m) => top.includes(m))) {
    const own = ownJobsOf(previous, content, "gitlab", options.bins ?? []);
    const lines = previous.split("\n");
    const include = topKeyLines(lines, "include");
    const old = include ? `${lines.slice(...include).join("\n")}\n` : "";
    const used = [...own.values()].map(stageOf);
    const before = stageList(doc).filter((s) => include || used.includes(s));
    const text = withStages(include === undefined ? bare : `${head}${has ? old : withInclude(old, doc, path)}`, unionStages([content, ...theirs], own, before));
    const kept = [...own.keys(), ...(include ? ["include:"] : [])];
    return {
      text: own.size > 0 ? `${text}\n${[...own.values()].join("\n\n")}\n` : text,
      how: "moved",
      kept,
      notice: `${product}: the GitLab jobs are in ${path} now, and ${GITLAB_ROOT_FILE} includes it${kept.length > 0 ? `; ${GITLAB_ROOT_FILE} keeps your ${kept.join(", ")}` : ""}. Commit both files`,
    };
  }

  if (clash.length > 0) throw new OwnJobsError(`${GITLAB_ROOT_FILE} has ${clash.length === 1 ? "a job" : "jobs"} named ${clash.join(", ")}, as ${path} does, and GitLab would merge the two; rename yours`);
  let text = has ? previous : withInclude(previous, doc, path);
  const lines = text.split("\n");
  const place = topKeyLines(lines, "stages");
  let listed = Array.isArray(doc.stages) ? (doc.stages as unknown[]) : undefined;
  // The comment lines right above the list say whether this wrote it.
  let above = place ? place[0] : 0;
  while (above > 0 && lines[above - 1]!.startsWith("#")) above--;
  const wrote = place !== undefined && lines.slice(above, place[0]).some((l) => l.startsWith(ROOT_STAGES_LINE));
  const ours = stageList(included).filter((s) => !GITLAB_DEFAULT_STAGES.includes(s) || jobStages(content).has(s));
  const inOrder = (list: readonly unknown[]): boolean => {
    const at = ours.map((s) => list.indexOf(s));
    return at.every((n, i) => n >= 0 && (i === 0 || n >= at[i - 1]!));
  };
  if (doc.stages === undefined) {
    const all = leaves ? [] : unionStages([content, ...theirs], blocks);
    const include = topKeyLines(lines, "include")!;
    if (all.length > 0) text = [...lines.slice(0, include[1]), "", ...rootStagesBlock(all, product).split("\n"), ...lines.slice(include[1])].join("\n");
  } else if (wrote) {
    const had = stageList(doc);
    const files = unionStages([content, ...theirs], blocks);
    const grown = mergeGitlabStages(had, files);
    const all = inOrder(grown) ? grown : mergeGitlabStages(files, had);
    if (all.length > had.length || all !== grown) text = [...lines.slice(0, place[0]), ...stagesBlock(all).split("\n"), ...lines.slice(place[1])].join("\n");
    listed = all;
  }
  if (listed && !inOrder(listed)) {
    throw new OwnJobsError(`${GITLAB_ROOT_FILE} lists its own stages, which GitLab reads in place of the included file's; add ${ours.join(", ")} to them, in that order`);
  }
  return { text, how: text === previous ? "unchanged" : "included", kept: [] };
}

/** The stages the jobs of a GitLab file are in. */
function jobStages(text: string): Set<string> {
  return new Set([...jobBlocks(text, "gitlab").values()].map(stageOf));
}
