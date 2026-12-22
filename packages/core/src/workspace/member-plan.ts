/**
 * Which members a workspace command runs, which it leaves out and why, with
 * no Node import: `./member-commands.ts` finds each one's toolchain and runs
 * it, and a page hands each to a reader (`./browser.ts`).
 */

import type { ComposedMember, MemberReason } from "./compose-graph";
import { resolveGroups, rootExclusions, WorkspaceReadError, type Declaration, type Member } from "./declaration-core";
import { builtinKindRegistry, probeKind, REPO_KIND, type KindGraph, type KindRegistry } from "./kinds-core";
import type { WorkspaceTree } from "./tree-path";

export type WorkspaceVerb = "build" | "lint" | "audit" | "graph";

/** One project a workspace command runs: a member, or one match of an example group. */
export interface RunUnit {
  /** The member's name, or `<group>:<dir>` for a group match. */
  id: string;
  /** The member or group name. */
  member: string;
  kind: string;
  group: boolean;
  /** Relative to the workspace root, `"."` for the root member. */
  dir: string;
  abs: string;
  /** Directories (relative to `dir`) left out of discovery; set for member `.`. */
  exclude: string[];
  /**
   * Set for a member read through its kind's `graph` block (#2874). `abs` is
   * the member's directory until `kind-readers.ts` writes the reader project
   * and points `abs` at it.
   */
  reader?: KindGraph & { packageDir: string };
}

export interface SkippedEntry {
  name: string;
  dir: string | null;
  kind: string;
  reason: MemberReason;
}

export function memberStatus(name: string, dir: string, kind: string, status: ComposedMember["status"], reason: MemberReason | null, chant: string | null): ComposedMember {
  return { name, dir, kind, status, reason, chant, irVersion: null, live: false };
}

/** A member's reason code, or null when its kind can read it. */
export function memberReason(member: Member, tree: WorkspaceTree, kinds: KindRegistry): { code: "dir-missing" | "unknown-kind" | "kind-probe-failed"; message: string } | null {
  // A repo member has no directory here (#3168); it is read from its own repository.
  if (member.kind === REPO_KIND) return null;
  if (tree.stat(member.dir === "." ? "" : member.dir) !== "dir") {
    return { code: "dir-missing", message: `${member.dir} is not a directory${tree.label}` };
  }
  const kind = kinds.forMember(member);
  if (!kind) {
    // Two pinned packages supply the name and the entry picks neither, or kindPackage names one that doesn't supply it (#5598).
    const suppliers = kinds.suppliers(member.kind).map((k) => k.source);
    if (member.kindPackage !== undefined && suppliers.length > 0) {
      return { code: "unknown-kind", message: `kindPackage ${member.kindPackage} does not supply kind ${member.kind}; ${suppliers.join(" and ")} ${suppliers.length === 1 ? "supplies" : "supply"} it` };
    }
    if (suppliers.length > 1) {
      return { code: "unknown-kind", message: `kind ${member.kind} is supplied by ${suppliers.join(" and ")}; set kindPackage to the one that reads it` };
    }
    return { code: "unknown-kind", message: `no built-in kind or pinned package supplies kind ${member.kind}; known kinds: ${kinds.names().join(", ")}` };
  }
  if (!probeKind(kind, tree, member.dir === "." ? "" : member.dir)) {
    return { code: "kind-probe-failed", message: `${member.dir} is not ${kind.description}` };
  }
  return null;
}

export interface PlanEntriesOptions {
  /** Only these member or group names. */
  only?: string[];
  kinds?: KindRegistry;
  /** Why a pinned package's kinds couldn't be loaded, for a member whose kind is unknown (#4380). */
  kindProblems?: readonly string[];
  /** The absolute path of a directory relative to the workspace root, `"."` for the root itself. */
  abs: (dir: string) => string;
}

/**
 * The projects `verb` runs in `declaration`'s workspace, and the entries it
 * leaves out with the reason. Throws a {@link WorkspaceReadError} for an
 * `only` name the declaration doesn't have, and for a group match in the wrong
 * place.
 */
export function planEntries(verb: WorkspaceVerb, declaration: Declaration, tree: WorkspaceTree, options: PlanEntriesOptions): { units: RunUnit[]; skipped: SkippedEntry[]; unreadable: SkippedEntry[] } {
  const { abs } = options;
  const resolvedGroups = resolveGroups(declaration, tree);
  const kinds = options.kinds ?? builtinKindRegistry();

  const only = options.only?.length ? new Set(options.only) : undefined;
  if (only) {
    const known = new Set(declaration.entries.map((e) => e.name));
    const unknown = [...only].filter((n) => !known.has(n));
    if (unknown.length > 0) {
      throw new WorkspaceReadError(
        "declaration-invalid",
        `--member names ${unknown.join(", ")}, which the declaration does not declare; it declares ${[...known].join(", ")}`,
      );
    }
  }

  const units: RunUnit[] = [];
  const skipped: SkippedEntry[] = [];
  const unreadable: SkippedEntry[] = [];
  const groupsRun = verb === "build" || verb === "lint";

  for (const entry of declaration.entries) {
    if (only && !only.has(entry.name)) continue;
    if (entry.type === "group") {
      const g = resolvedGroups.find((r) => r.group === entry)!;
      if (!groupsRun) {
        skipped.push({
          name: entry.name,
          dir: null,
          kind: entry.kind,
          reason: { code: "kind-not-run", message: `example groups are built and linted only; chant workspace ${verb} leaves them out` },
        });
        continue;
      }
      for (const dir of g.matches) {
        units.push({ id: `${entry.name}:${dir}`, member: entry.name, kind: entry.kind, group: true, dir, abs: abs(dir), exclude: [] });
      }
      continue;
    }
    const byKind = verb === "graph" && entry.kind !== "chant" ? kinds.forMember(entry) : undefined;
    if (byKind?.graph && byKind.packageDir) {
      const reason = memberReason(entry, tree, kinds);
      if (reason) {
        unreadable.push({ name: entry.name, dir: entry.dir, kind: entry.kind, reason });
        continue;
      }
      units.push({
        id: entry.name,
        member: entry.name,
        kind: entry.kind,
        group: false,
        dir: entry.dir,
        abs: abs(entry.dir),
        exclude: [],
        reader: { ...byKind.graph, packageDir: byKind.packageDir },
      });
      continue;
    }
    // A kind no built-in or pinned package supplies is unknown, not a kind
    // the read leaves out (#4380): a terraform member whose pinned lexicon is
    // missing or at another version said kind-not-run before, as if the graph
    // never read its kind. Say why, the pin's problem included.
    if (verb === "graph" && !kinds.forMember(entry)) {
      const reason = memberReason(entry, tree, kinds) ?? { code: "unknown-kind", message: `no built-in kind or pinned package supplies kind ${entry.kind}` };
      const problems = reason.code === "unknown-kind" ? (options.kindProblems ?? []) : [];
      unreadable.push({ name: entry.name, dir: entry.dir, kind: entry.kind, reason: problems.length ? { ...reason, message: `${reason.message}; ${problems.join("; ")}` } : reason });
      continue;
    }
    if (entry.kind !== "chant") {
      const why =
        entry.kind === "workspace"
          ? "a nested workspace runs its own chant workspace commands"
          : entry.kind === "repo"
            ? "a repo member is another repository's workspace, which runs its own chant workspace commands; chant workspace graph reads it at its pinned revision"
          : entry.kind === "design"
            ? "a design member is data: chant reads its files for record pins and builds nothing"
            : `chant workspace ${verb} runs members of kind chant, and this one is kind ${entry.kind}`;
      skipped.push({ name: entry.name, dir: entry.dir, kind: entry.kind, reason: { code: "kind-not-run", message: why } });
      continue;
    }
    const reason = memberReason(entry, tree, kinds);
    if (reason) {
      unreadable.push({ name: entry.name, dir: entry.dir, kind: entry.kind, reason });
      continue;
    }
    units.push({
      id: entry.name,
      member: entry.name,
      kind: entry.kind,
      group: false,
      dir: entry.dir,
      abs: abs(entry.dir),
      exclude: entry.dir === "." ? rootExclusions(declaration, resolvedGroups).map((e) => e.dir) : [],
    });
  }
  return { units, skipped, unreadable };
}
