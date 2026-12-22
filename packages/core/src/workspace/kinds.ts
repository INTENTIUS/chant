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
import { checkPinIntegrity } from "./pin-integrity";
import { CHANT_INSTALL, dataExportTarget, findInstalledPackage } from "./class-data";
import { loadAjv2020 } from "./ajv2020";
import {
  KINDS_SUBPATH, createKindRegistry, lexiconPackageName, parseKindDataWith, type KindData, type KindDataValidate,
  type KindMemberFile, type KindRegistry, type MemberFileValidate, type MemberKind,
} from "./kinds-core";

export {
  KINDS_SCHEMA_ID, KINDS_SUBPATH, type FileProbe, type ScalarKindField, type ObjectKindField, type KindField,
  type KindProbe, type KindOutputs, type KindGraph, type KindDrift, type MemberKind, type KindMemberFile,
  type MemberFileValidate, KIND_LINK_READERS, type KindLinkReaderName, type KindRef, type KindRegistry,
  memberKindProblem, EXAMPLES_KIND, REPO_KIND, DESIGN_KIND, BUILTIN_KINDS, BUILTIN_KIND_NAMES, createKindRegistry,
  builtinKindRegistry, probeKind, type KindResolution, isSharedNameTie, resolveKind, holdsChantProject,
  type KindData, type KindDataValidate, parseKindDataWith, type MemberFileProblem, checkMemberFile,
  lexiconPackageName, type GraphPlaceholders, substituteGraphConfig, type FieldValue, type MemberFieldProblem,
  type MemberFields, resolveMemberFields,
} from "./kinds-core";

let compiled: KindDataValidate | undefined;
function validator(): KindDataValidate {
  if (compiled) return compiled;
  const Ajv = loadAjv2020() as new (opts: object) => { compile(s: object): KindDataValidate };
  compiled = new Ajv({ allErrors: true, strict: true }).compile(schema);
  return compiled;
}

/** {@link parseKindDataWith} over this chant's compiled schema. */
export function parseKindData(text: string, source: string): KindData {
  return parseKindDataWith(validator(), text, source);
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
