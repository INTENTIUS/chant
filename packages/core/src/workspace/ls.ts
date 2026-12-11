/**
 * `chant workspace ls [dir] [--at <rev>] [--json]` (#2534): list a workspace's
 * members and example groups from its declaration.
 *
 * A member that can't be read is still listed, with a reason code, and the
 * command still exits 0 (#2524 D15, ws-020). Failing on it is the job of
 * `chant workspace check`. Only a declaration that can't be read exits 1.
 *
 * The `--json` output is part of the read contract, versioned like
 * `workspace records` and described by `ls.schema.json` beside this file.
 *
 * The record kinds the declaration names are listed too, the workspace's own
 * and each member's, with each kind file's own name when it loads (#2680).
 * Loading one imports it, so {@link listWorkspace} lists them unloaded and
 * {@link listWorkspaceWithKinds}, which the command runs, loads them.
 *
 * The declared diagram artifacts are listed too, flattened across the
 * workspace and its members into one `diagrams` array (#2764). Unlike record
 * kinds, nothing about a diagram is loaded: everything printed comes
 * straight from the declaration, and chant runs no renderer to list it.
 */

import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { formatError } from "../cli/format";
import type { CommandContext } from "../cli/registry";
import {
  declaredDiagrams,
  extensionsAt,
  readDeclaration,
  readerVersion,
  resolveGroups,
  WorkspaceReadError,
  type Declaration,
  type DiagramDeclaration,
  type ErrorLocation,
  type Member,
  type WorkspaceErrorCode,
} from "./declaration";
import type { ReasonCode } from "./reason-codes";
import { memberGenerated, type LsGenerated } from "./ls-generated";
import { repoIdentity } from "./repo-ref";
import { loadKindRegistry, probeKind, REPO_KIND, type KindRegistry } from "./kinds";
import type { WorkspaceTree } from "./tree";
import { handToRootChant, locateWorkspace } from "./which-chant";
import { declaredSessions } from "./write-scope";
import type { DeclaredKindReasonCode } from "./declared-kinds";

/** The version of the `ls` output this chant writes. */
export const LS_CONTRACT_VERSION = 1;

/** `$id` of the JSON Schema for the `--json` output, shipped beside this file. */
export const LS_OUTPUT_SCHEMA_ID = "https://intentius.io/chant/schemas/workspace/ls/v1/ls.schema.json";

const USAGE = "chant workspace ls [dir] [--at <rev>] [--json]";

/**
 * Why one member can't be read. Closed, like the error codes: a new code is a
 * contract change.
 */
export const MEMBER_REASON_CODES = [
  /** The member's directory does not exist. */
  "dir-missing",
  /** No built-in kind or pinned package supplies the member's kind. */
  "unknown-kind",
  /** The directory is not what its kind reads, such as a `chant` member with no chant config. */
  "kind-probe-failed",
] as const satisfies readonly ReasonCode[];
export type MemberReasonCode = (typeof MEMBER_REASON_CODES)[number];

/** Why a group lists nothing. */
export const GROUP_REASON_CODES = [
  /** No directory the globs match holds a chant project. */
  "no-matches",
] as const satisfies readonly ReasonCode[];
export type GroupReasonCode = (typeof GROUP_REASON_CODES)[number];

/** A record kind the declaration names (#2680). */
export interface LsRecordKind {
  /** The name the declaration gives it, else the kind file's own, else null when the file wasn't loaded. */
  name: string | null;
  /** The kind file from the workspace root. */
  path: string;
  /** The kind file's `recordKind.name`, or null when it wasn't loaded. */
  kind: string | null;
  /** Why the kind file can't be loaded, or null. */
  reason: { code: DeclaredKindReasonCode; message: string } | null;
  /**
   * For a work kind with acceptance criteria (#2772): each current work item
   * that lists criteria, with how many passing evidence meets. Null for any
   * other kind, and when the kind or its records can't be read.
   */
  acceptance: LsAcceptance[] | null;
}

export type { LsGenerated } from "./ls-generated";

/** A work item's acceptance criteria, counted (#2772). */
export interface LsAcceptance {
  item: string;
  state: string | null;
  met: number;
  total: number;
}

export interface LsMember {
  name: string;
  dir: string;
  kind: string;
  /** The pinned package that supplies the member's kind (#5598); null for a built-in kind, and when no supplier is picked. */
  kindPackage: string | null;
  roles: { name: string; path: string | null }[];
  upstream: string | null;
  because: string | null;
  readable: boolean;
  reason: { code: MemberReasonCode; message: string } | null;
  /** The record kinds the member declares, in file order (#2680). */
  records: LsRecordKind[];
  /** The files the member generates, and the job names inside its forge CI files (#3050). */
  generated: LsGenerated[];
  /** The agent sessions bound to the member, in declaration order (#3615); empty when none is. */
  agents: string[];
  /** For a member of kind repo, the other repository's workspace it names (#3168). Absent for every other kind. */
  repo?: { url: string; rev: string; workspace: string };
}

/**
 * A diagram artifact the declaration names (#2764), flattened across the
 * workspace and its members: hud reads one list, the way it already reads
 * `records --json`'s flat `assets[]`. `sourceHash`, the declaration's own
 * bookkeeping for `chant workspace check`'s drift finding, is not printed
 * here; a reader that draws diagrams has no use for it.
 */
export interface LsDiagram {
  name: string;
  title: string;
  /** From the workspace root, with / separators. Null for an SVG with no source. */
  source: string | null;
  /** From the workspace root, with / separators. Null for a mermaid or excalidraw diagram with no committed render: a reader draws it from its source. */
  render: string | null;
  renderer: DiagramDeclaration["renderer"];
  /** The member that declares it, or null for the workspace's own. */
  member: string | null;
}

/** The declaration's `ci.green` (#3573, ws-103), with its defaults filled in. */
export interface LsCiGreen {
  branch: string;
  window: string;
  /** `build` is present only when the declaration sets it (#4169). */
  phases: { name: string; runs: string[]; skipped: "pass" | "fail"; build?: "every" | "newest" }[];
  require: string[];
  /** The first commit whose ci tags need a signed statement (#4031). Present only when the declaration sets it. */
  signedSince?: string;
  /** Where the tick reads phase results (#4044). Present only when it is `runs`; absent means the forge's check runs. */
  source?: "runs";
}

export interface LsGroup {
  name: string;
  kind: "examples";
  glob: string[];
  matches: string[];
  skipped: string[];
  reason: { code: GroupReasonCode; message: string } | null;
}

export type LsDocument =
  | {
      $schema: string;
      contract: number;
      chant: string;
      at: string | null;
      workspace: {
        name: string;
        /** The repository the document came from (#3168): its origin URL, redacted, or null. */
        repo: string | null;
        /** The workspace root relative to the git root, `"."` for the git root itself. Absolute outside git. */
        root: string;
        file: string;
        schema: number;
        minReader: string | null;
        pins: Declaration["pins"];
        /** The workspace's own record kinds, from the top-level `records` (#2680). */
        records: LsRecordKind[];
        /**
         * Where the members' `agents` were read (#3615): the declaration at
         * base, else the working tree's, as `chant workspace agent` reads
         * them; under `--at`, the declaration at that revision.
         */
        agentsFrom: "base" | "working-tree" | "at";
      };
      members: LsMember[];
      groups: LsGroup[];
      /** Every declared diagram, the workspace's own first, then each member's, in file order (#2764). */
      diagrams: LsDiagram[];
      /**
       * What the workspace's CI decides about its commits (#3573), or null
       * with no `ci` block. `reportUrl` (#4160) is the declared report URL,
       * where the run index is kept, present only when it is set.
       */
      ci: { green: LsCiGreen | null; reportUrl?: string } | null;
      summary: { members: number; unreadable: number; groups: number; matches: number };
    }
  | {
      $schema: string;
      contract: number;
      chant: string;
      error: { code: WorkspaceErrorCode; message: string; location: ErrorLocation | null };
    };

export interface LsQuery {
  /** Where the walk up to the declaration starts. */
  cwd: string;
  at?: string;
  kinds?: KindRegistry;
}

/** A member's reason code, or null when its kind can read it. */
export function memberReason(member: Member, tree: WorkspaceTree, kinds: KindRegistry): LsMember["reason"] {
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

/**
 * Find the workspace, read it and build the document `--json` prints, with
 * the declared record kinds unloaded: `kind` null and no reason. Never throws
 * a {@link WorkspaceReadError}.
 */
export function listWorkspace(query: LsQuery): LsDocument {
  return readListing(query).doc;
}

/** {@link listWorkspace}, with each declared record kind loaded for its name, or the reason it can't be (#2680). */
export async function listWorkspaceWithKinds(query: LsQuery): Promise<LsDocument> {
  const { doc, declaration, tree, rootOnDisk } = readListing(query);
  if (!declaration || "error" in doc) return doc;
  const { loadDeclaredKinds } = await import("./declared-kinds");
  const loaded = await loadDeclaredKinds(declaration, tree!, rootOnDisk!, { acceptance: true, ...(doc.at !== null ? { at: doc.at } : {}) });
  const byPath = new Map(loaded.map((k) => [k.declared.path, k]));
  const fill = (r: LsRecordKind): LsRecordKind => {
    const k = byPath.get(r.path)!;
    const acceptance = k.acceptance ? k.acceptance.map((a) => ({ item: a.item, state: a.state, met: a.met, total: a.total })) : null;
    return { ...r, name: r.name ?? k.kind, kind: k.kind, reason: k.reason, acceptance };
  };
  return {
    ...doc,
    workspace: { ...doc.workspace, records: doc.workspace.records.map(fill) },
    members: doc.members.map((m) => ({ ...m, records: m.records.map(fill) })),
  };
}

const unloaded = (records: Declaration["records"]): LsRecordKind[] => records.map((r) => ({ name: r.name, path: r.path, kind: null, reason: null, acceptance: null }));

function readListing(query: LsQuery): { doc: LsDocument; declaration?: Declaration; tree?: WorkspaceTree; rootOnDisk?: string } {
  const chant = readerVersion();
  const head = { $schema: LS_OUTPUT_SCHEMA_ID, contract: LS_CONTRACT_VERSION, chant };
  try {
    const located = locateWorkspace(query.cwd, query.at);
    const { tree, rootOnDisk, at } = located;
    const declaration = readDeclaration(tree, "", { rootChant: true });
    // Kinds come from the pinned packages installed in the working tree, also
    // for --at: they are read as data, never run (#2535).
    const kinds = query.kinds ?? loadKindRegistry(declaration.pins, rootOnDisk).registry;
    const groups = resolveGroups(declaration, tree);
    const repoPrefix = isAbsolute(located.root) ? "." : located.root;
    // Sessions are read where the write paths read them, at base (#3615); a
    // listing at a revision reads them there, so it describes one commit.
    const sessions = at !== null ? { agents: declaration.agents, from: "at" as const } : (declaredSessions(query.cwd) ?? { agents: declaration.agents, from: "working-tree" as const });
    const members: LsMember[] = declaration.members.map((m) => {
      const reason = memberReason(m, tree, kinds);
      const source = kinds.forMember(m)?.source;
      return {
        name: m.name,
        dir: m.dir,
        kind: m.kind,
        kindPackage: source === undefined || source === "builtin" ? null : source,
        roles: m.roles,
        upstream: m.upstream,
        because: m.because,
        readable: reason === null,
        reason,
        records: unloaded(m.records),
        generated: memberGenerated(m, tree, repoPrefix),
        agents: sessions.agents.filter((a) => a.members.includes(m.name)).map((a) => a.name),
        ...(m.repo ? { repo: { ...m.repo } } : {}),
        // The member's x- keys, as declared (#3595).
        ...extensionsAt(declaration, m.pointer),
      };
    });
    const lsGroups: LsGroup[] = groups.map((g) => ({
      name: g.group.name,
      kind: "examples",
      glob: g.group.globs,
      matches: g.matches,
      skipped: g.skipped,
      reason:
        g.matches.length === 0
          ? { code: "no-matches", message: `no directory ${g.group.globs.join(" or ")} matches${tree.label} holds a chant project` }
          : null,
    }));
    const diagrams: LsDiagram[] = declaredDiagrams(declaration).map((d) => ({
      name: d.name,
      title: d.title,
      source: d.source,
      render: d.render,
      renderer: d.renderer,
      member: d.member,
    }));
    const doc: LsDocument = {
      ...head,
      at,
      workspace: {
        name: declaration.name,
        repo: repoIdentity(rootOnDisk),
        root: located.root,
        file: declaration.file,
        schema: declaration.schema,
        minReader: declaration.minReader,
        pins: declaration.pins,
        records: unloaded(declaration.records),
        agentsFrom: sessions.from,
        ...extensionsAt(declaration, ""),
      },
      members,
      groups: lsGroups,
      diagrams,
      ci: declaration.ci
        ? {
            green: declaration.ci.green
              ? {
                  branch: declaration.ci.green.branch,
                  window: declaration.ci.green.window,
                  phases: declaration.ci.green.phases.map((p) => ({ name: p.name, runs: p.runs, skipped: p.skipped, ...(p.build ? { build: p.build } : {}) })),
                  require: declaration.ci.green.require,
                  ...(declaration.ci.green.signedSince !== null ? { signedSince: declaration.ci.green.signedSince } : {}),
                  ...(declaration.ci.green.source === "runs" ? { source: "runs" as const } : {}),
                }
              : null,
            ...(declaration.ci.reportUrl !== null ? { reportUrl: declaration.ci.reportUrl } : {}),
          }
        : null,
      summary: {
        members: members.length,
        unreadable: members.filter((m) => !m.readable).length,
        groups: lsGroups.length,
        matches: lsGroups.reduce((n, g) => n + g.matches.length, 0),
      },
    };
    return { doc, declaration, tree, rootOnDisk };
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    return { doc: { ...head, error: { code: err.code, message: err.message, location: err.location ?? null } } };
  }
}

export async function runWorkspaceLs(ctx: CommandContext): Promise<number> {
  const { args } = ctx;
  const cwd = resolve(args.extraPositional ?? ".");
  if (!existsSync(cwd)) {
    console.error(formatError({ message: `${cwd} does not exist`, hint: USAGE }));
    return 1;
  }
  // The root's chant reads the declaration (ws-021).
  const handed = await handToRootChant(cwd, args.at);
  if (handed !== undefined) return handed;
  const doc = await listWorkspaceWithKinds({ cwd, at: args.at });
  if (args.json) {
    console.log(JSON.stringify(doc, null, 2));
  } else if ("error" in doc) {
    const l = doc.error.location;
    const where = l ? `${l.file}:${l.line}:${l.column}: ` : "";
    console.error(formatError({ message: `${doc.error.code}: ${where}${doc.error.message}`, hint: USAGE }));
  } else {
    console.log(formatLs(doc));
  }
  return "error" in doc ? 1 : 0;
}

function table(rows: string[][]): string[] {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => r[c].length)));
  return rows.map((r) => r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c]))).join("  ").trimEnd());
}

function formatLs(doc: Extract<LsDocument, { members: unknown }>): string {
  const lines: string[] = [];
  const w = doc.workspace;
  lines.push(`${w.name}  (${w.root === "." ? w.file : `${w.root}/${w.file}`}${doc.at ? ` at ${doc.at.slice(0, 8)}` : ""})`);
  if (doc.members.length > 0) {
    lines.push("");
    const rows = [["MEMBER", "KIND", "DIR", "ROLES"]];
    for (const m of doc.members) {
      rows.push([m.name, m.kind, m.dir, m.roles.map((r) => (r.path ? `${r.name}:${r.path}` : r.name)).join(",")]);
    }
    const rendered = table(rows);
    lines.push(rendered[0]);
    doc.members.forEach((m, i) => {
      lines.push(rendered[i + 1]);
      if (m.reason) lines.push(`  ${m.reason.code}: ${m.reason.message}`);
    });
  }
  const kinds = [...w.records.map((r) => ({ owner: "(workspace)", r })), ...doc.members.flatMap((m) => m.records.map((r) => ({ owner: m.name, r })))];
  if (kinds.length > 0) {
    lines.push("");
    const rows = [["RECORDS", "KIND", "MEMBER", "FILE"]];
    for (const { owner, r } of kinds) rows.push([r.name ?? "-", r.kind ?? "-", owner, r.path]);
    const rendered = table(rows);
    lines.push(rendered[0]);
    kinds.forEach(({ r }, i) => {
      lines.push(rendered[i + 1]);
      if (r.reason) lines.push(`  ${r.reason.code}: ${r.reason.message}`);
      for (const a of r.acceptance ?? []) lines.push(`  ${a.item} ${a.state ?? "-"}: ${a.met}/${a.total} criteria met`);
    });
  }
  if (doc.diagrams.length > 0) {
    lines.push("");
    const rows = [["DIAGRAM", "MEMBER", "SOURCE", "RENDER", "RENDERER"]];
    for (const d of doc.diagrams) rows.push([d.name, d.member ?? "(workspace)", d.source ?? "-", d.render ?? "-", `${d.renderer.tool} ${d.renderer.version}`]);
    lines.push(...table(rows));
  }
  if (doc.groups.length > 0) {
    lines.push("");
    const rows = [["GROUP", "KIND", "GLOB", "PROJECTS"]];
    for (const g of doc.groups) rows.push([g.name, g.kind, g.glob.join(" "), String(g.matches.length)]);
    const rendered = table(rows);
    lines.push(rendered[0]);
    doc.groups.forEach((g, i) => {
      lines.push(rendered[i + 1]);
      if (g.reason) lines.push(`  ${g.reason.code}: ${g.reason.message}`);
    });
  }
  const s = doc.summary;
  lines.push("");
  lines.push(
    `${s.members} member${s.members === 1 ? "" : "s"}, ${s.unreadable} unreadable; ` +
      `${s.groups} example group${s.groups === 1 ? "" : "s"} with ${s.matches} project${s.matches === 1 ? "" : "s"}`,
  );
  return lines.join("\n");
}
