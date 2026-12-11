/**
 * Member kinds (#2524 D3, #2535; ws-031 for the plugin shape, ws-051 for
 * `examples`).
 *
 * A kind is data: a name, a precedence and a probe that says what its
 * directory holds. Probes run no code (K3). Five kinds are built in: the
 * member kinds `chant`, `workspace`, `design` and `other`, and the group kind
 * `examples`. Every other kind comes from a pinned package, which publishes
 * its kinds as a JSON file at a `./workspace-kinds` subpath, the way a
 * lexicon publishes a slim `./detect` entry (#426). chant finds that file
 * through the package's `package.json` and reads it with the file system, so
 * reading kinds never imports the package and never loads a lexicon.
 *
 * The vocabulary is closed: a member whose kind no registry knows fails
 * closed, and the message lists the known kinds. When the probes of several
 * kinds claim one directory, the highest precedence decides, and a tie
 * fails ({@link resolveKind}).
 *
 * Two pinned packages may supply one kind name, as every forge warden
 * supplies `forge-governance` (#5598). The registry keeps both, and a member
 * of that kind names the package that reads it in `kindPackage`.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import schema from "./workspace-kinds.schema.json" with { type: "json" };
import type { WorkspaceTree } from "./tree";
import { joinPath, skippedDir } from "./tree";
import { checkPinIntegrity } from "./pin-integrity";
import { CHANT_INSTALL, dataExportTarget, findInstalledPackage } from "./class-data";
import { loadAjv2020 } from "./ajv2020";
import yaml from "js-yaml";

export const KINDS_SCHEMA_ID = schema.$id;

/** The subpath a package publishes its kinds at. */
export const KINDS_SUBPATH = "./workspace-kinds";

/**
 * The probe a package's kind carries (#2535, #2545). It passes when any of
 * its clauses does. A name in either clause may use `*`, which matches any
 * run of characters in one file name, so `*.tf` is every Terraform file, and
 * `[0-9]` matches one digit (#4400), so `[0-9]*_*.sql` is a file that opens
 * with a version number.
 */
export interface FileProbe {
  /** A file matching one of these names sits directly in the directory. */
  anyFile?: string[];
  /**
   * A file directly in the directory whose name matches one of `in` has a
   * line that opens an unlabelled block named in `blocks`: leading space,
   * the name, optional space, then `{`. This is how a choudoufu root's
   * `live {` block is found without parsing HCL (#2545).
   */
  anyBlock?: { in: string[]; blocks: string[] };
  /**
   * A file directly in the directory whose name matches one of `in` parses
   * as JSON and has a value at one of `pointers`, each a JSON Pointer. This
   * is how an app member's `package.json` with a `start` script is found
   * without claiming every Node package (#3151).
   */
  anyJsonKey?: { in: string[]; pointers: string[] };
  /**
   * A file directly in the directory whose name matches one of `in` has a
   * line that starts, after leading space and ignoring case, with one of
   * `starts` (#4400). This is how a goose directory is told from any other
   * directory of `.sql` files: its files carry `-- +goose Up`.
   */
  anyLine?: { in: string[]; starts: string[] };
  /**
   * A file directly in the directory whose name matches one of `in` parses
   * as YAML or JSON (every document of a multi-document file is read), and
   * one document satisfies one of the `match` entries. An entry maps JSON
   * Pointers to the values allowed there, and a document satisfies it when
   * every pointer holds a value that matches one of its patterns. A `*` in
   * a pattern matches any run of characters, so `["*"]` means "has a
   * value". This is how an Argo Application, a Flux Kustomization and a
   * CloudFormation template are found by what they say, not by their file
   * names (#3179). A file that doesn't parse is no evidence either way.
   */
  anyDocument?: { in: string[]; match: Record<string, string[]>[] };
}

/** A string, integer or boolean field a kind declares for its members (#3151). */
export interface ScalarKindField {
  type: "string" | "integer" | "boolean";
  description: string;
  /** The value a member that doesn't set the field gets; null when the kind gives none. */
  default?: string | number | boolean;
  /** For a string field, a regular expression the value must match. */
  pattern?: string;
}

/** An object field: named scalar fields, each with its own default (#3151). */
export interface ObjectKindField {
  type: "object";
  description: string;
  properties: Record<string, ScalarKindField>;
}

export type KindField = ScalarKindField | ObjectKindField;

/** What a kind's probe checks in a directory. */
export type KindProbe =
  /** Files, or blocks in files, sit directly in the directory. */
  | FileProbe
  /** The directory exists; nothing else is checked (`other`). */
  | { directory: true }
  /** The directory holds a chant project, as {@link holdsChantProject} says (`examples`). */
  | { chantProject: true }
  /** Nothing local: the member names another repository's workspace (`repo`, #3168). */
  | { repo: true };

/**
 * Which outputs a member of a kind exposes as link targets (#2524 D6,
 * #2539). A member link may only name an output its producer exposes.
 */
export type KindOutputs =
  /** The chant project's own outputs, read from its source without running it (`chant`). */
  | { from: "chant-source" }
  /** None: the member is opaque to links (`workspace`, and the group kind `examples`). */
  | { from: "none" }
  /** The names listed here, plus any the member entry lists in `outputs` (`other`, and kinds from a package). */
  | { from: "declared"; names: string[] };

/**
 * How `chant workspace graph` reads a member of a package's kind (#2874): a
 * lexicon, by name, and that lexicon's config namespace for a reader project
 * chant writes itself. See {@link substituteGraphConfig} for the placeholders.
 */
export interface KindGraph {
  /** The lexicon that reads the member; unset when `reader` is. */
  lexicon?: string;
  /**
   * A graph reader module (#4413), as the kinds file names it: a path inside
   * the supplying package, which may be any package. Unset when `lexicon` is.
   */
  reader?: string;
  /** The reader module, absolute; set once the package directory is known. */
  readerFile?: string;
  config: Record<string, unknown>;
}

/**
 * How `chant workspace drift --member` reads a member of a package's kind
 * (#5068): a drift reader module the package ships, and the config it is
 * called with. See `./drift-reader.ts` for the contract and
 * {@link substituteGraphConfig} for the placeholders.
 */
export interface KindDrift {
  /** The drift reader module, as the kinds file names it: a path inside the supplying package. */
  reader: string;
  /** The reader module, absolute; set once the package directory is known. */
  readerFile?: string;
  config: Record<string, unknown>;
}

export interface MemberKind {
  name: string;
  /** One line for listings and error messages. */
  description: string;
  probe: KindProbe;
  /**
   * When several kinds' probes claim one directory, the highest precedence
   * decides; equal highest precedences are a tie, and a tie fails. `other`
   * and `examples` are never claimants.
   */
  precedence: number;
  /** A member kind, or the kind of an example group (ws-051). */
  shape: "member" | "group";
  /** The outputs a member of this kind exposes as link targets (#2539). */
  outputs: KindOutputs;
  /** Where the kind comes from: `builtin`, or the package that supplies it. */
  source: string;
  /** The supplying package's directory, absolute; unset for a built-in kind. */
  packageDir?: string;
  /** How `workspace graph` reads a member of this kind (#2874); unset, the member is `kind-not-run`. */
  graph?: KindGraph;
  /** How `workspace drift` reads a member of this kind (#5068); unset, the member answers `no-drift-read` unless chant reads its kind itself. */
  drift?: KindDrift;
  /** The fields a member entry of this kind may set, with their defaults (#3151); unset, the kind declares none. */
  fields?: Record<string, KindField>;
  /**
   * The link reader chant runs over a member's own files (#3932), by name, from
   * {@link KIND_LINK_READERS}. It derives the member's links offline, from
   * files it parses as data; unset, the member's links are only those its
   * entry states.
   */
  reader?: KindLinkReaderName;
  /** A file every member of the kind has, and the JSON Schema it must pass (#3672); unset, the kind checks no member file. */
  memberFile?: KindMemberFile;
}

/**
 * A kind's member file (#3672): `path` in each member's directory must pass
 * the JSON Schema at `schema` in the supplying package. `chant workspace
 * check` reads and validates it (WSP012). The schema is read as data when the
 * package's kinds are read, so a schema that is missing or doesn't compile is
 * a load problem (WSP002), and `validate` is unset.
 */
export interface KindMemberFile {
  /** The file, relative to the member's directory. */
  path: string;
  /** The schema, as the kinds file names it, relative to the package. */
  schema: string;
  /** The schema, absolute; unset until the package directory is known. */
  schemaFile?: string;
  /** The compiled schema; unset when it could not be read or compiled. */
  validate?: MemberFileValidate;
}

/** A compiled member-file schema, in Ajv's shape. */
export type MemberFileValidate = ((data: unknown) => boolean) & { errors?: { instancePath: string; message?: string; params?: Record<string, unknown> }[] | null };

/**
 * The link readers chant ships (#3932). A kind names one in its kinds file as
 * `reader`. The readers are chant's own code, not the package's: a kinds file
 * stays data, and chant never imports the package that supplies it. Closed:
 * a kind naming another reader is kept without one, and the load reports it.
 */
export const KIND_LINK_READERS = ["dbt-project", "goose-dir", "golang-migrate-dir", "clickhouse-migrations-dir", "flyway-dir"] as const;
export type KindLinkReaderName = (typeof KIND_LINK_READERS)[number];

/**
 * What a member entry says about its kind (#5598): the name, and the pinned
 * package that supplies it when two pinned packages supply that name.
 */
export interface KindRef {
  kind: string;
  kindPackage?: string | null;
}

export interface KindRegistry {
  /** The one kind of this name; undefined when no kind has it, or when two pinned packages both supply it (#5598). */
  get(name: string): MemberKind | undefined;
  /** Every member kind's name, sorted, each once, for "unknown kind" messages. */
  names(): string[];
  /** Every kind, group kinds included, in registration order. A name two packages supply is here once for each. */
  all(): MemberKind[];
  /** Every kind of this name, one per supplier, in registration order (#5598); empty when no kind has it. */
  suppliers(name: string): MemberKind[];
  /**
   * The kind a member entry reads as (#5598). With `kindPackage`, the kind of
   * that name the named package supplies, and undefined when it supplies none.
   * Without, the one kind of that name, as {@link get} gives it.
   */
  forMember(ref: KindRef): MemberKind | undefined;
}

/**
 * Why a member's kind can't be picked (#5598), or undefined when it can, or
 * when no kind has its name (WSP003 says that with the known kinds). `pinned`
 * is what the declaration pins: a package name, or a path pin's path.
 */
export function memberKindProblem(kinds: KindRegistry, member: KindRef & { name: string }, pinned: readonly string[]): { field: "kind" | "kindPackage"; message: string } | undefined {
  const suppliers = kinds.suppliers(member.kind);
  const pkg = member.kindPackage ?? null;
  if (pkg === null) {
    if (suppliers.length < 2) return undefined;
    return {
      field: "kind",
      message: `member ${member.name} has kind ${member.kind}, which ${suppliers.map((k) => k.source).join(" and ")} ${suppliers.length === 2 ? "both" : "all"} supply; set kindPackage to the one that reads it, and chant picks neither until it is set`,
    };
  }
  if (suppliers.some((k) => k.source === "builtin")) {
    return { field: "kindPackage", message: `member ${member.name} names kindPackage ${pkg}, and kind ${member.kind} is built in, so no package supplies it; remove kindPackage` };
  }
  if (!pinned.includes(pkg)) {
    return { field: "kindPackage", message: `member ${member.name} names kindPackage ${pkg}, which the workspace does not pin; pin it, or name one of ${pinned.join(", ") || "no pins"}` };
  }
  if (!suppliers.some((k) => k.source === pkg)) {
    const by = suppliers.map((k) => k.source);
    return {
      field: "kindPackage",
      message: `member ${member.name} names kindPackage ${pkg}, which does not supply kind ${member.kind}${by.length > 0 ? `; ${by.join(" and ")} ${by.length === 1 ? "supplies" : "supply"} it` : ""}`,
    };
  }
  return undefined;
}

/** The group kind (ws-051). An entry of this kind is a group, not a member. */
export const EXAMPLES_KIND = "examples";

/** The member kind that names another repository's workspace by URL and pinned revision (#3168). */
export const REPO_KIND = "repo";

/** The data member kind that holds design artifacts (#2549, ws-062). */
export const DESIGN_KIND = "design";

export const BUILTIN_KINDS: readonly MemberKind[] = [
  {
    name: "chant",
    description: "a chant project, with a chant.config.ts or chant.config.json in its directory",
    probe: { anyFile: ["chant.config.ts", "chant.config.json"] },
    precedence: 500,
    shape: "member",
    outputs: { from: "chant-source" },
    source: "builtin",
  },
  {
    name: "workspace",
    description: "a nested workspace, with its own chant.workspace.json; the outer one reads it through its own chant workspace graph and never writes inside it",
    probe: { anyFile: ["chant.workspace.json", "chant.workspace.jsonc"] },
    precedence: 1000,
    shape: "member",
    outputs: { from: "none" },
    source: "builtin",
  },
  {
    name: REPO_KIND,
    description: "another repository's workspace, named by URL and pinned revision; chant reads it through that repository's own chant workspace graph and never writes there",
    probe: { repo: true },
    precedence: 0,
    shape: "member",
    outputs: { from: "none" },
    source: "builtin",
  },
  {
    name: "other",
    description: "a directory chant does not read; the entry says why in `because`",
    probe: { directory: true },
    precedence: 0,
    shape: "member",
    outputs: { from: "declared", names: [] },
    source: "builtin",
  },
  {
    name: DESIGN_KIND,
    description: "a data member holding the design artifacts the workspace owns; chant reads its files for record pins and builds nothing",
    probe: { directory: true },
    precedence: 0,
    shape: "member",
    outputs: { from: "declared", names: [] },
    source: "builtin",
  },
  {
    name: EXAMPLES_KIND,
    description: "an example group: every directory its glob matches that holds a chant project is built and linted",
    probe: { chantProject: true },
    precedence: 0,
    shape: "group",
    outputs: { from: "none" },
    source: "builtin",
  },
];

export const BUILTIN_KIND_NAMES: readonly string[] = BUILTIN_KINDS.map((k) => k.name);

/**
 * A registry holding the built-in kinds and then `extra`. Two kinds in
 * `extra` may share a name when their sources differ (#5598): the registry
 * keeps both, keyed by name and source, and a member picks one with
 * `kindPackage`. A built-in name, or one name twice from one source, throws.
 */
export function createKindRegistry(extra: readonly MemberKind[] = []): KindRegistry {
  const byName = new Map<string, MemberKind[]>();
  const order: MemberKind[] = [];
  for (const k of [...BUILTIN_KINDS, ...extra]) {
    const have = byName.get(k.name) ?? [];
    if (have.some((h) => h.source === "builtin" || h.source === k.source) || (have.length > 0 && k.source === "builtin")) throw new Error(`kind ${k.name} is registered twice`);
    byName.set(k.name, [...have, k]);
    order.push(k);
  }
  const get = (name: string) => {
    const have = byName.get(name);
    return have?.length === 1 ? have[0] : undefined;
  };
  return {
    get,
    names: () => [...byName.entries()].filter(([, ks]) => ks[0].shape === "member").map(([name]) => name).sort(),
    all: () => [...order],
    suppliers: (name) => [...(byName.get(name) ?? [])],
    forMember: (ref) => {
      if (ref.kindPackage === undefined || ref.kindPackage === null) return get(ref.kind);
      return byName.get(ref.kind)?.find((k) => k.source !== "builtin" && k.source === ref.kindPackage);
    },
  };
}

export function builtinKindRegistry(): KindRegistry {
  return createKindRegistry();
}

/** Whether `dir` (tree-relative) passes `kind`'s probe. The directory is known to exist. */
export function probeKind(kind: MemberKind, tree: WorkspaceTree, dir: string): boolean {
  if ("directory" in kind.probe) return true;
  if ("chantProject" in kind.probe) return holdsChantProject(tree, dir);
  if ("repo" in kind.probe) return true;
  const { anyFile, anyBlock, anyJsonKey, anyLine, anyDocument } = kind.probe;
  if (anyFile && filesMatching(tree, dir, anyFile).length > 0) return true;
  if (anyJsonKey) {
    for (const file of filesMatching(tree, dir, anyJsonKey.in)) {
      try {
        const json = JSON.parse(tree.read(file)) as unknown;
        if (anyJsonKey.pointers.some((p) => atPointer(json, p) !== undefined)) return true;
      } catch {
        // A file that isn't JSON is no evidence either way.
      }
    }
  }
  if (anyLine) {
    const starts = anyLine.starts.map((t) => t.toLowerCase());
    for (const file of filesMatching(tree, dir, anyLine.in)) {
      try {
        if (tree.read(file).split(/\r?\n/).some((l) => starts.some((t) => l.trimStart().toLowerCase().startsWith(t)))) return true;
      } catch {
        // An unreadable file is no evidence either way.
      }
    }
  }
  if (anyDocument) {
    for (const file of filesMatching(tree, dir, anyDocument.in)) {
      try {
        if (documentsOf(tree.read(file)).some((doc) => anyDocument.match.some((m) => documentMatches(doc, m)))) return true;
      } catch {
        // An unreadable file is no evidence either way.
      }
    }
  }
  if (anyBlock) {
    const opener = new RegExp(`^\\s*(?:${anyBlock.blocks.map(escapeRegExp).join("|")})\\s*\\{`, "m");
    for (const file of filesMatching(tree, dir, anyBlock.in)) {
      try {
        if (opener.test(tree.read(file))) return true;
      } catch {
        // An unreadable file is no evidence either way.
      }
    }
  }
  return false;
}

/** Whether a probe looks at the directory's files, and so can claim it. */
function isFileProbe(probe: KindProbe): probe is FileProbe {
  return !("directory" in probe) && !("chantProject" in probe) && !("repo" in probe);
}

/**
 * The files directly in `dir` (tree-relative paths) whose names match one of
 * `names`. A name without `*` is looked up directly, so the common case needs
 * no listing.
 */
function filesMatching(tree: WorkspaceTree, dir: string, names: readonly string[]): string[] {
  const out: string[] = [];
  const globs = names.filter((n) => n.includes("*"));
  for (const name of names) {
    if (!name.includes("*") && tree.stat(joinPath(dir, name)) === "file") out.push(joinPath(dir, name));
  }
  if (globs.length > 0) {
    const patterns = globs.map((g) => new RegExp(`^${g.split("*").map((part) => escapeRegExp(part).replace(/\\\[0-9\\\]/g, "[0-9]")).join("[^/]*")}$`));
    for (const e of tree.list(dir) ?? []) {
      if (e.type === "file" && patterns.some((p) => p.test(e.name))) out.push(joinPath(dir, e.name));
    }
  }
  return out.sort();
}

/**
 * The documents in `text`, read as YAML (which holds JSON). A CloudFormation
 * short-form tag such as `!Ref` or `!Sub` is not YAML js-yaml knows, so a
 * file that fails to parse is read again with those tags dropped. Text that
 * still doesn't parse has no documents.
 */
function documentsOf(text: string): unknown[] {
  try {
    return yaml.loadAll(text);
  } catch {
    try {
      return yaml.loadAll(text.replace(/(^|[\s:\-[,{])!(?:[A-Za-z][\w]*:?)+/gm, "$1"));
    } catch {
      return [];
    }
  }
}

/** Whether every pointer in `match` holds a value matching one of its patterns. */
function documentMatches(doc: unknown, match: Record<string, string[]>): boolean {
  const pointers = Object.entries(match);
  return (
    pointers.length > 0 &&
    pointers.every(([pointer, patterns]) => {
      const value = atPointer(doc, pointer);
      if (value === undefined) return false;
      return patterns.some((pattern) => new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`).test(String(value)));
    })
  );
}

/** The value at JSON Pointer `pointer` in `json`, or undefined when there is none. */
function atPointer(json: unknown, pointer: string): unknown {
  let at: unknown = json;
  for (const raw of pointer.split("/").slice(1)) {
    const token = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (at === null || typeof at !== "object" || !Object.prototype.hasOwnProperty.call(at, token)) return undefined;
    at = (at as Record<string, unknown>)[token];
  }
  return at;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface KindResolution {
  /** Every member kind whose probe claims the directory, highest precedence first. */
  claims: MemberKind[];
  /** The kind the precedence order picks, when exactly one has the highest precedence. */
  winner: MemberKind | undefined;
  /**
   * The kinds sharing the highest precedence, when there are two or more. A
   * tie fails. When the kind the order would pick has a name two packages
   * supply, and the probes of both claim the directory, those suppliers are
   * the tie too (#5598): nothing says which package reads it.
   */
  tie: MemberKind[];
}

/** Whether a tie is two or more suppliers of one kind name (#5598), not kinds of different names. */
export function isSharedNameTie(tie: readonly MemberKind[]): boolean {
  return tie.length > 1 && tie.every((k) => k.name === tie[0].name);
}

/**
 * Which kind's probe claims `dir` (tree-relative). Only member kinds whose
 * probe looks at the directory take part: `other` claims every directory and
 * so claims none, and `examples` is a group kind. `exclude` leaves kinds out,
 * such as `workspace` for the root member, whose directory holds the
 * workspace's own declaration.
 */
export function resolveKind(kinds: KindRegistry, tree: WorkspaceTree, dir: string, exclude: readonly string[] = []): KindResolution {
  const claims = kinds
    .all()
    .filter((k) => k.shape === "member" && isFileProbe(k.probe) && !exclude.includes(k.name) && probeKind(k, tree, dir))
    .sort((a, b) => b.precedence - a.precedence || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.source < b.source ? -1 : 1));
  const top = claims.filter((k) => k.precedence === claims[0]?.precedence);
  if (top.length === 1) {
    // Another supplier of the same name claims it too, at any precedence: the name wins, and no package is picked (#5598).
    const same = claims.filter((k) => k.name === top[0].name);
    if (same.length > 1) return { claims, winner: undefined, tie: same };
  }
  return { claims, winner: top.length === 1 ? top[0] : undefined, tie: top.length > 1 ? top : [] };
}

const CONFIG_FILES = ["chant.config.ts", "chant.config.json"];
const PROJECT_SEARCH_DEPTH = 4;

/**
 * Whether directory `dir` holds a chant project, for an example group's
 * matches (ws-051). That is true when a chant config sits in it or up to four
 * levels below it (many examples keep theirs in `src/`), or when its own
 * `package.json` depends on `@intentius/chant` or a chant lexicon, which is
 * how an example with no config names its lexicon.
 */
export function holdsChantProject(tree: WorkspaceTree, dir: string): boolean {
  const pkg = joinPath(dir, "package.json");
  if (tree.stat(pkg) === "file") {
    try {
      const json = JSON.parse(tree.read(pkg)) as Record<string, unknown>;
      for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
        const deps = json[field];
        if (deps && typeof deps === "object" && Object.keys(deps).some(isChantPackage)) return true;
      }
    } catch {
      // An unreadable package.json names no lexicon; fall through to the config search.
    }
  }
  const search = (at: string, depth: number): boolean => {
    const entries = tree.list(at) ?? [];
    if (entries.some((e) => e.type === "file" && CONFIG_FILES.includes(e.name))) return true;
    if (depth === PROJECT_SEARCH_DEPTH) return false;
    return entries.some((e) => e.type === "dir" && !skippedDir(e.name) && search(joinPath(at, e.name), depth + 1));
  };
  return search(dir, 0);
}

function isChantPackage(name: string): boolean {
  return name === "@intentius/chant" || name.startsWith("@intentius/chant-lexicon-");
}

// ── Kinds as data ────────────────────────────────────────────────────────────

interface AjvError {
  instancePath: string;
  message?: string;
}
type Validate = ((data: unknown) => boolean) & { errors?: AjvError[] | null };

let compiled: Validate | undefined;
function validator(): Validate {
  if (compiled) return compiled;
  const Ajv = loadAjv2020() as new (opts: object) => { compile(s: object): Validate };
  compiled = new Ajv({ allErrors: true, strict: true }).compile(schema);
  return compiled;
}

export interface KindData {
  kinds: MemberKind[];
  /** Why the data can't be used, one line each. Empty when it can. */
  problems: string[];
}

/**
 * Check the text of a kinds file against `workspace-kinds.schema.json` and
 * the rules the schema can't say: no built-in name, and no name twice.
 * `source` names the package in the kinds and in the messages.
 */
export function parseKindData(text: string, source: string): KindData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { kinds: [], problems: [`${source}: the kinds file is not JSON (${(err as Error).message})`] };
  }
  const validate = validator();
  if (!validate(raw)) {
    const problems = (validate.errors ?? []).map((e) => `${source}: ${e.instancePath || "the kinds file"} ${e.message ?? "is invalid"}`);
    return { kinds: [], problems: [...new Set(problems)] };
  }
  const problems: string[] = [];
  const kinds: MemberKind[] = [];
  const seen = new Set<string>();
  for (const k of (raw as { kinds: { name: string; description: string; precedence: number; probe: FileProbe; outputs?: string[]; graph?: KindGraph; drift?: { reader: string; config?: Record<string, unknown> }; fields?: Record<string, KindField>; reader?: string; memberFile?: { path: string; schema: string } }[] }).kinds) {
    if (BUILTIN_KIND_NAMES.includes(k.name)) {
      problems.push(`${source}: kind ${k.name} is built in and can't be supplied by a package`);
      continue;
    }
    if (seen.has(k.name)) {
      problems.push(`${source}: kind ${k.name} is listed twice`);
      continue;
    }
    seen.add(k.name);
    kinds.push({
      name: k.name,
      description: k.description,
      probe: {
        ...(k.probe.anyFile ? { anyFile: [...k.probe.anyFile] } : {}),
        ...(k.probe.anyBlock ? { anyBlock: { in: [...k.probe.anyBlock.in], blocks: [...k.probe.anyBlock.blocks] } } : {}),
        ...(k.probe.anyJsonKey ? { anyJsonKey: { in: [...k.probe.anyJsonKey.in], pointers: [...k.probe.anyJsonKey.pointers] } } : {}),
        ...(k.probe.anyLine ? { anyLine: { in: [...k.probe.anyLine.in], starts: [...k.probe.anyLine.starts] } } : {}),
        ...(k.probe.anyDocument ? { anyDocument: { in: [...k.probe.anyDocument.in], match: k.probe.anyDocument.match.map((m) => structuredClone(m)) } } : {}),
      },
      precedence: k.precedence,
      shape: "member",
      outputs: { from: "declared", names: [...(k.outputs ?? [])] },
      source,
      ...(k.graph
        ? { graph: { ...(k.graph.lexicon ? { lexicon: k.graph.lexicon } : {}), ...(k.graph.reader ? { reader: k.graph.reader } : {}), config: structuredClone(k.graph.config ?? {}) } }
        : {}),
      ...(k.drift ? { drift: { reader: k.drift.reader, config: structuredClone(k.drift.config ?? {}) } } : {}),
      ...(k.fields ? { fields: structuredClone(k.fields) } : {}),
      ...(k.reader && (KIND_LINK_READERS as readonly string[]).includes(k.reader) ? { reader: k.reader as KindLinkReaderName } : {}),
      ...(k.memberFile ? { memberFile: { path: k.memberFile.path, schema: k.memberFile.schema } } : {}),
    });
    if (k.reader && !(KIND_LINK_READERS as readonly string[]).includes(k.reader)) {
      problems.push(`${source}: kind ${k.name} names link reader ${k.reader}, which this chant does not have (it has ${KIND_LINK_READERS.join(", ")}); the kind is kept, and its members' links are only those their entries state`);
    }
    for (const problem of fieldDefaultProblems(k.fields ?? {})) problems.push(`${source}: kind ${k.name} ${problem}`);
  }
  return { kinds, problems };
}

export interface PackageKinds extends KindData {
  /** The kinds file, absolute, or undefined when the package publishes none. */
  file: string | undefined;
}

/**
 * Where a package's `exports` send `./workspace-kinds` (or another data
 * subpath, such as `./workspace-principals`), or undefined when the package
 * doesn't export it. Only the literal key counts: a `./*` pattern maps the
 * subpath to code, which chant never runs for plugin data.
 */
export function kindsExportTarget(pkg: Record<string, unknown>, subpath: string = KINDS_SUBPATH): string | undefined | { problem: string } {
  return dataExportTarget(pkg, subpath);
}

/** Read the kinds a package directory publishes. Reads files only; imports nothing. */
export function readPackageKinds(packageDir: string, source?: string): PackageKinds {
  const manifest = join(packageDir, "package.json");
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(readFileSync(manifest, "utf-8")) as Record<string, unknown>;
  } catch {
    return { kinds: [], problems: [`${source ?? packageDir}: no readable package.json in ${packageDir}`], file: undefined };
  }
  const name = source ?? (typeof pkg.name === "string" ? pkg.name : packageDir);
  const target = kindsExportTarget(pkg);
  if (target === undefined) return { kinds: [], problems: [], file: undefined };
  if (typeof target !== "string") return { kinds: [], problems: [`${name}: ${target.problem}`], file: undefined };
  const file = resolve(packageDir, target);
  const inside = relative(packageDir, file);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    return { kinds: [], problems: [`${name}: exports["${KINDS_SUBPATH}"] points outside the package`], file: undefined };
  }
  let text: string;
  try {
    text = readFileSync(file, "utf-8");
  } catch {
    return { kinds: [], problems: [`${name}: exports["${KINDS_SUBPATH}"] names ${target}, which does not exist`], file };
  }
  const data = parseKindData(text, name);
  const packageName = typeof pkg.name === "string" ? pkg.name : undefined;
  for (const k of data.kinds) {
    k.packageDir = packageDir;
    if (k.memberFile) {
      const problem = loadMemberFileSchema(k.memberFile, packageDir);
      if (problem) data.problems.push(`${name}: kind ${k.name} ${problem}; members of the kind fail WSP012 until it is fixed`);
    }
    if (k.graph?.reader) {
      // A reader module is any package's own file (#4413): it must sit inside the package and exist. Nothing is imported here.
      const file = resolve(packageDir, ...k.graph.reader.split("/"));
      const inside = relative(packageDir, file);
      if (inside.startsWith("..") || isAbsolute(inside)) {
        data.problems.push(`${name}: kind ${k.name} names graph reader ${k.graph.reader}, which is outside the package; the kind is kept, and workspace graph lists its members with kind-not-run`);
        delete k.graph;
      } else if (!existsSync(file)) {
        data.problems.push(`${name}: kind ${k.name} names graph reader ${k.graph.reader}, which does not exist in the package; the kind is kept, and workspace graph lists its members with kind-not-run`);
        delete k.graph;
      } else {
        k.graph.readerFile = file;
      }
    } else if (k.graph?.lexicon && packageName !== lexiconPackageName(k.graph.lexicon)) {
      data.problems.push(
        `${name}: kind ${k.name} reads its members with lexicon ${k.graph.lexicon}, which is ${lexiconPackageName(k.graph.lexicon)}, ` +
          `and this package is ${packageName ?? "unnamed"}; the kind is kept, and workspace graph lists its members with kind-not-run`,
      );
      delete k.graph;
    }
    if (k.drift) {
      // A drift reader module (#5068) is the package's own file, like a graph reader: inside the package and present. Nothing is imported here.
      const file = resolve(packageDir, ...k.drift.reader.split("/"));
      const inside = relative(packageDir, file);
      if (inside.startsWith("..") || isAbsolute(inside)) {
        data.problems.push(`${name}: kind ${k.name} names drift reader ${k.drift.reader}, which is outside the package; the kind is kept, and workspace drift answers no-drift-read for its members`);
        delete k.drift;
      } else if (!existsSync(file)) {
        data.problems.push(`${name}: kind ${k.name} names drift reader ${k.drift.reader}, which does not exist in the package; the kind is kept, and workspace drift answers no-drift-read for its members`);
        delete k.drift;
      } else {
        k.drift.readerFile = file;
      }
    }
  }
  return { ...data, file };
}

/**
 * Read and compile a kind's member-file schema from `packageDir` (#3672),
 * setting `schemaFile` and `validate`. Returns why it can't be used, or
 * undefined. The schema is a JSON file inside the package; it is data, so
 * nothing is imported, and a `$ref` outside the file is not followed.
 */
export function loadMemberFileSchema(memberFile: KindMemberFile, packageDir: string): string | undefined {
  const file = resolve(packageDir, ...memberFile.schema.split("/"));
  memberFile.schemaFile = file;
  const inside = relative(packageDir, file);
  if (inside.startsWith("..") || isAbsolute(inside)) return `names member-file schema ${memberFile.schema}, which is outside the package`;
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf-8"));
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
    return missing ? `names member-file schema ${memberFile.schema}, which does not exist` : `names member-file schema ${memberFile.schema}, which is not JSON (${(err as Error).message})`;
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return `names member-file schema ${memberFile.schema}, which is not a JSON Schema object`;
  try {
    const Ajv = loadAjv2020() as new (opts: object) => { compile(s: object): MemberFileValidate };
    memberFile.validate = new Ajv({ allErrors: true, strict: false }).compile(doc);
  } catch (err) {
    return `names member-file schema ${memberFile.schema}, which does not compile as a draft 2020-12 schema (${(err as Error).message})`;
  }
  return undefined;
}

/** One reason a member's file fails its kind's schema (#3672): a JSON Pointer into the file, and why. */
export interface MemberFileProblem {
  pointer: string;
  message: string;
}

/**
 * Check a member's file text against its kind's schema (#3672). `file` is the
 * file's name, which picks the parser: YAML for `.yml` and `.yaml`, JSON
 * otherwise. The kind's schema must have loaded; when it didn't, WSP002 has
 * already said why, and this returns nothing.
 */
export function checkMemberFile(memberFile: KindMemberFile, file: string, text: string): MemberFileProblem[] {
  if (!memberFile.validate) return [];
  let data: unknown;
  try {
    data = /\.ya?ml$/i.test(file) ? yaml.load(text) : JSON.parse(text);
  } catch (err) {
    return [{ pointer: "", message: `is not ${/\.ya?ml$/i.test(file) ? "YAML" : "JSON"} (${(err as Error).message.split("\n")[0]})` }];
  }
  if (memberFile.validate(data)) return [];
  const seen = new Set<string>();
  const out: MemberFileProblem[] = [];
  for (const e of memberFile.validate.errors ?? []) {
    const extra = e.params && typeof e.params.additionalProperty === "string" ? ` (${e.params.additionalProperty})` : "";
    const message = `${e.instancePath || "the file"} ${e.message ?? "is invalid"}${extra}`;
    if (seen.has(message)) continue;
    seen.add(message);
    out.push({ pointer: e.instancePath, message });
  }
  return out;
}

/** The package a lexicon name resolves to. */
export function lexiconPackageName(lexicon: string): string {
  return `@intentius/chant-lexicon-${lexicon}`;
}

/** Where each placeholder in a kind's graph config points (#2874). */
export interface GraphPlaceholders {
  /** The member's name. */
  member: string;
  /** The member's directory, absolute. */
  dir: string;
  /** The workspace root, absolute. */
  workspace: string;
}

/**
 * A kind's graph config with `{member}`, `{dir}` and `{workspace}` replaced
 * in every string key and value. Other braces are left as they are.
 */
export function substituteGraphConfig(config: Record<string, unknown>, at: GraphPlaceholders): Record<string, unknown> {
  const text = (v: string) => v.replace(/\{(member|dir|workspace)\}/g, (_, key: keyof GraphPlaceholders) => at[key]);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)]));
    return v;
  };
  return walk(config) as Record<string, unknown>;
}

/** Where an installed package is, as Node finds a bare import (`./class-data.ts`, so the gate-decision bundle shares it). */
export { findInstalledPackage };

export interface PinLike {
  package: string | null;
  version: string | null;
  path: string | null;
  /** A path pin's content hash (#2547). Checked before anything is read from the directory. */
  integrity?: string | null;
}

export interface KindLoadProblem {
  /** The pin's index in the declaration's `pins`. */
  pin: number;
  message: string;
}

export interface LoadedKinds {
  registry: KindRegistry;
  problems: KindLoadProblem[];
  /**
   * The entries of `problems` that say two pins supply one kind name (#5598).
   * The registry keeps every supplier, and a member picks one with
   * `kindPackage`, so these are not load failures: a member that names the
   * shared kind without `kindPackage` is reported on the member instead.
   * {@link reportedKindProblems} leaves them out.
   */
  shared: KindLoadProblem[];
}

/** The load problems a caller reports: every one but those that only say two pins share a kind name (#5598). */
export function reportedKindProblems(loaded: Pick<LoadedKinds, "problems" | "shared">): KindLoadProblem[] {
  const shared = new Set(loaded.shared);
  return loaded.problems.filter((p) => !shared.has(p));
}

/**
 * The directory a pin's plugin data is read from: an installed package at
 * the pinned version, looked up from `workspaceRoot`, or a path pin's
 * directory, checked against its integrity digest when it has one. Null for
 * a pin that names neither. Shared by the kinds and the principal classes
 * (#3080), so both read a pin the same way.
 *
 * A package the checkout does not hold is looked up from `beside`, this chant's
 * own install (plywood#54): a product's image carries chant and the pinned
 * package together, and a checkout needs no copy of its own. The version check
 * below still applies.
 */
export function pinnedPackageDir(
  pin: PinLike,
  workspaceRoot: string,
  beside: string = CHANT_INSTALL,
): { dir: string; source: string } | { problem: string } | null {
  if (pin.package) {
    const dir = findInstalledPackage(pin.package, workspaceRoot) ?? findInstalledPackage(pin.package, beside);
    if (!dir) return { problem: `pinned package ${pin.package} is not installed; install it to read the kinds it supplies` };
    let installed: unknown;
    try {
      installed = (JSON.parse(readFileSync(join(dir, "package.json"), "utf-8")) as { version?: unknown }).version;
    } catch {
      installed = undefined;
    }
    if (pin.version && installed !== pin.version) return { problem: `${pin.package} is pinned at ${pin.version}, and ${String(installed ?? "an unknown version")} is installed` };
    return { dir, source: pin.package };
  }
  if (pin.path) {
    const dir = join(workspaceRoot, ...pin.path.split("/"));
    if (pin.integrity) {
      const checked = checkPinIntegrity(dir, pin.integrity, pin.path);
      if (!checked.ok) return { problem: checked.message };
    }
    return { dir, source: pin.path };
  }
  return null;
}

/**
 * Build the registry for a workspace: the built-in kinds plus the kinds
 * every pin publishes. `workspaceRoot` is the absolute workspace root; a
 * package pin is looked up from there, and a path pin is relative to it.
 * An installed version that differs from the pin and a kinds file that
 * doesn't validate are problems; the kinds involved are left out, so members
 * of those kinds read as unknown.
 *
 * A kind name two pinned packages both supply is kept once for each (#5598).
 * `get` gives neither, and a member picks one with `kindPackage`
 * ({@link KindRegistry.forMember}). Each such clash is listed in `problems`
 * and in `shared`, so a caller can tell it from a load failure. Never throws.
 */
export function loadKindRegistry(pins: readonly PinLike[], workspaceRoot: string): LoadedKinds {
  const problems: KindLoadProblem[] = [];
  const shared: KindLoadProblem[] = [];
  const extra: MemberKind[] = [];
  const owner = new Map<string, string>();
  pins.forEach((pin, i) => {
    const found = pinnedPackageDir(pin, workspaceRoot);
    if (found === null) return;
    if ("problem" in found) {
      problems.push({ pin: i, message: found.problem });
      return;
    }
    const { dir, source } = found;
    const read = readPackageKinds(dir, source);
    for (const p of read.problems) problems.push({ pin: i, message: p });
    for (const k of read.kinds) {
      const first = owner.get(k.name);
      if (first === source) {
        // The same package pinned twice: its kinds are kept once.
        problems.push({ pin: i, message: `kind ${k.name} is supplied by both ${first} and ${source}; a kind name has one source` });
        continue;
      }
      if (first) {
        const problem = { pin: i, message: `kind ${k.name} is supplied by both ${first} and ${source}; a kind name has one source` };
        problems.push(problem);
        shared.push(problem);
      } else {
        owner.set(k.name, source);
      }
      extra.push(k);
    }
  });
  return { registry: createKindRegistry(extra), problems, shared };
}

/**
 * Whether `file` (absolute, inside `packageDir`) is published, as far as the
 * package's `files` list says. A package with no `files` list publishes
 * everything npm doesn't ignore by default.
 */
export function kindsFileShips(packageDir: string, file: string): boolean {
  let pkg: { files?: unknown };
  try {
    pkg = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf-8")) as { files?: unknown };
  } catch {
    return false;
  }
  if (!Array.isArray(pkg.files)) return true;
  const rel = relative(packageDir, file).split("\\").join("/");
  return pkg.files.some((entry) => {
    if (typeof entry !== "string") return false;
    const e = entry.replace(/^\.\//, "").replace(/\/+$/, "");
    return rel === e || rel.startsWith(`${e}/`);
  });
}

// ── Member fields (#3151) ────────────────────────────────────────────────────

/** A value a member sets, or a kind's default: what a scalar field holds. */
export type FieldValue = string | number | boolean;

/** Why a value doesn't fit `field`, phrased to follow "the value", or undefined when it fits. */
function scalarProblem(field: ScalarKindField, value: unknown): string | undefined {
  const ok = field.type === "integer" ? typeof value === "number" && Number.isInteger(value) : typeof value === field.type;
  if (!ok) return `is ${JSON.stringify(value)}, and the field is ${field.type === "integer" ? "an integer" : `a ${field.type}`}`;
  if (field.pattern !== undefined && typeof value === "string") {
    let re: RegExp;
    try {
      re = new RegExp(field.pattern, "u");
    } catch {
      return undefined; // Reported once, against the kind, by fieldDefaultProblems.
    }
    if (!re.test(value)) return `is ${JSON.stringify(value)}, which does not match ${field.pattern}`;
  }
  return undefined;
}

/** What is wrong with a kind's own field declarations: a pattern that isn't a regular expression, or a default of the wrong type. */
function fieldDefaultProblems(fields: Record<string, KindField>): string[] {
  const out: string[] = [];
  const scalar = (name: string, f: ScalarKindField) => {
    if (f.pattern !== undefined) {
      try {
        new RegExp(f.pattern, "u");
      } catch {
        out.push(`declares field ${name} with pattern ${f.pattern}, which is not a regular expression`);
        return;
      }
    }
    if (f.default === undefined) return;
    const problem = scalarProblem(f, f.default);
    if (problem) out.push(`declares field ${name} whose default ${problem}`);
  };
  for (const [name, f] of Object.entries(fields)) {
    if (f.type === "object") for (const [inner, g] of Object.entries(f.properties)) scalar(`${name}.${inner}`, g);
    else scalar(name, f);
  }
  return out;
}

/** One problem with a member's fields: the field's path under `fields` (`scripts/start`), and why. */
export interface MemberFieldProblem {
  path: string;
  message: string;
}

export interface MemberFields {
  /** Every field the kind declares, set from the entry or its default (null when it has none); null when the kind declares no fields. */
  fields: Record<string, FieldValue | null | Record<string, FieldValue | null>> | null;
  problems: MemberFieldProblem[];
}

/**
 * A member's fields (#3151): the ones its entry sets, checked against what
 * its kind declares, with every other declared field at its default. A field
 * the kind doesn't declare, or a value of the wrong type, is a problem, and
 * the field reads as its default. A kind no registry knows has no fields to
 * check against, so it reads as null with no problem (WSP003 reports it).
 */
export function resolveMemberFields(kind: MemberKind | undefined, given: Record<string, unknown> | null): MemberFields {
  if (kind === undefined) return { fields: null, problems: [] };
  const declared = kind.fields;
  const problems: MemberFieldProblem[] = [];
  if (declared === undefined) {
    if (given !== null) problems.push({ path: "", message: `kind ${kind.name} declares no fields, and the entry sets ${Object.keys(given).join(", ") || "an empty fields block"}` });
    return { fields: null, problems };
  }
  const set = given ?? {};
  for (const name of Object.keys(set)) {
    if (!(name in declared)) problems.push({ path: name, message: `kind ${kind.name} declares no field ${name}; its fields are ${Object.keys(declared).join(", ")}` });
  }
  const scalar = (path: string, field: ScalarKindField, value: unknown): FieldValue | null => {
    if (value !== undefined) {
      const problem = scalarProblem(field, value);
      if (!problem) return value as FieldValue;
      problems.push({ path, message: `field ${path.replace("/", ".")} ${problem}` });
    }
    return field.default ?? null;
  };
  const fields: NonNullable<MemberFields["fields"]> = {};
  for (const [name, field] of Object.entries(declared)) {
    if (field.type !== "object") {
      fields[name] = scalar(name, field, set[name]);
      continue;
    }
    const raw = set[name];
    let inner: Record<string, unknown> = {};
    if (raw !== undefined) {
      if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) inner = raw as Record<string, unknown>;
      else problems.push({ path: name, message: `field ${name} is ${JSON.stringify(raw)}, and the field is an object` });
    }
    for (const key of Object.keys(inner)) {
      if (!(key in field.properties)) problems.push({ path: `${name}/${key}`, message: `kind ${kind.name} declares no field ${name}.${key}; ${name} has ${Object.keys(field.properties).join(", ")}` });
    }
    fields[name] = Object.fromEntries(Object.entries(field.properties).map(([key, f]) => [key, scalar(`${name}/${key}`, f, inner[key])]));
  }
  return { fields, problems };
}
