/**
 * The walk behind `chant workspace graph <dir> --discover`, over a
 * {@link WorkspaceTree} and with no Node import, so a page discovers a folder
 * as the CLI does (`./browser.ts`). `./discover.ts` describes the rules,
 * re-exports this and adds what reads the disk: the kinds installed beside
 * chant and where a directory sits in its repository.
 */

import * as posix from "../posix-path";
import { sha256Hex } from "../sha256";
import { DECLARATION_FILES, isInside, WorkspaceReadError } from "./declaration-core";
import { isSharedNameTie, resolveKind, type KindProbe, type KindRegistry, type MemberKind } from "./kinds-core";
import { joinPath, skippedDir, type WorkspaceTree } from "./tree-path";

/** What became of one claimed directory. */
export type DiscoveryOutcome = "member" | "tie" | "module" | "inside-member";

/** One directory a kind's probe claims: an entry of the graph document's `discovered` list. */
export interface DiscoveredEntry {
  /** Relative to `<dir>`, with `/` separators; `"."` for `<dir>` itself. */
  dir: string;
  /** The member's name when `outcome` is `member`, else null. */
  member: string | null;
  /** The kind the precedence order picks; null for a tie. */
  kind: string | null;
  /** Where that kind comes from: `builtin`, or the package that supplies it; null for a tie. */
  source: string | null;
  /** That kind's probe, as its kinds file states it; null for a tie. */
  probe: KindProbe | null;
  outcome: DiscoveryOutcome;
  /** Every kind whose probe claims the directory, highest precedence first. */
  claims: { kind: string; precedence: number; source: string }[];
  /** Why the directory is not a member, in one line; null for a member. */
  note: string | null;
}

/** A package beside the running chant that supplies member kinds. */
export interface KindPackage {
  package: string;
  version: string;
  dir: string;
}

/** The kinds a discovery reads with, and the packages they came from. */
export interface DiscoveryKinds {
  registry: KindRegistry;
  packages: KindPackage[];
  /** Why a package's kinds couldn't be used, one line each. */
  problems: string[];
}

/** Text with HCL comments removed and string contents kept, so a brace in a comment doesn't count. */
function withoutComments(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"' && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
      out += text.slice(start, i + 1);
    } else if (c === "#" || (c === "/" && text[i + 1] === "/")) {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
      out += " ";
    } else {
      out += c;
    }
  }
  return out;
}

/**
 * The local `source` of every `module` block in HCL `text`: the ones that
 * start with `./` or `../`, as written. A registry or git source is not
 * local. HCL is not parsed: a `module "<name>" {` opener is found, its body
 * runs to the matching brace, and `source = "<path>"` is read at the body's
 * own level.
 */
export function localModuleSources(text: string): string[] {
  const src = withoutComments(text);
  const out: string[] = [];
  const opener = /(^|\n)\s*module\s+"[^"\n]*"\s*\{/g;
  for (let m = opener.exec(src); m; m = opener.exec(src)) {
    let depth = 1;
    let i = m.index + m[0].length;
    let body = "";
    for (; i < src.length && depth > 0; i++) {
      const c = src[i];
      if (c === '"') {
        const start = i;
        for (i++; i < src.length && src[i] !== '"' && src[i] !== "\n"; i++) if (src[i] === "\\") i++;
        if (depth === 1) body += src.slice(start, i + 1);
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") depth--;
      if (depth === 1 && c !== "}") body += c;
    }
    const source = /(?:^|\n)\s*source\s*=\s*"([^"\n]*)"/.exec(body)?.[1];
    if (source && (source.startsWith("./") || source.startsWith("../"))) out.push(source);
    opener.lastIndex = i;
  }
  return out;
}

/** Lowercase letters, digits and hyphens, as a member name allows. */
function nameOf(dir: string): string {
  return (
    dir
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "member"
  );
}

const NAME_MAX = 40;

function hashed(dir: string, base: string, length = 6): string {
  const digest = sha256Hex(dir).slice(0, length);
  return `${base.slice(0, NAME_MAX - length - 1).replace(/-+$/, "")}-${digest}`;
}

/**
 * A member name for each directory, from its path relative to `<dir>`. Every
 * run of characters a name can't hold, `/` among them, becomes one `-`, and
 * letters are lowercased: `infra/net` is `infra-net`. `.` is `root`. A name
 * longer than 40 characters, or one that two directories would share, keeps
 * its first characters and ends in `-` and six hex digits of the SHA-256 of
 * the path, so it still depends on the path alone.
 */
export function discoveredMemberNames(dirs: readonly string[]): Map<string, string> {
  const plain = new Map(dirs.map((d) => [d, d === "." ? "root" : nameOf(d)]));
  const count = new Map<string, number>();
  for (const n of plain.values()) count.set(n, (count.get(n) ?? 0) + 1);
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const d of dirs) {
    const n = plain.get(d)!;
    let name = n.length > NAME_MAX || count.get(n)! > 1 ? hashed(d, n) : n;
    // Two paths whose digests share a prefix: take more of the digest.
    for (let length = 7; taken.has(name) && length <= 16; length++) name = hashed(d, n, length);
    taken.add(name);
    out.set(d, name);
  }
  return out;
}

export interface Discovery {
  /** The declaration the read uses, as JSON text. */
  declaration: string;
  entries: DiscoveredEntry[];
}

const claimOf = (k: MemberKind) => ({ kind: k.name, precedence: k.precedence, source: k.source });

/** The parts of a probe its kinds file states, without what chant adds. */
function probeOf(k: MemberKind): KindProbe {
  return structuredClone(k.probe);
}

/**
 * Walk `tree` and work out the members a declaration for it would list, the
 * `discovered` entries, and the declaration itself. `name` is the workspace's
 * name. `runsOn` sets a discovered member's `runsOn` field by member name
 * (#5101), as `--runs-on` does. Reads the tree only.
 */
export function discover(tree: WorkspaceTree, kinds: DiscoveryKinds, name: string, runsOn: Readonly<Record<string, string>> = {}): Discovery {
  const claimed: { dir: string; claims: MemberKind[]; winner: MemberKind | undefined; tie: MemberKind[] }[] = [];
  const modules = new Map<string, Set<string>>();
  const walk = (dir: string) => {
    const entries = tree.list(dir) ?? [];
    // The root's own declaration would make it a nested workspace of itself; a declared root never gets here, but --at may hold one below.
    const r = resolveKind(kinds.registry, tree, dir, dir === "" ? ["workspace"] : []);
    if (r.claims.length > 0) claimed.push({ dir, claims: r.claims, winner: r.winner, tie: r.tie });
    for (const e of entries) {
      if (e.type !== "file" || !e.name.endsWith(".tf")) continue;
      let text: string;
      try {
        text = tree.read(joinPath(dir, e.name));
      } catch {
        continue;
      }
      for (const source of localModuleSources(text)) {
        const target = posix.normalize(posix.join(dir || ".", source)).replace(/\/+$/, "");
        if (target === ".." || target.startsWith("../")) continue;
        const key = target === "." ? "" : target;
        if (key === dir) continue;
        const callers = modules.get(key) ?? new Set<string>();
        callers.add(dir || ".");
        modules.set(key, callers);
      }
    }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.type === "dir" && !skippedDir(e.name)) walk(joinPath(dir, e.name));
    }
  };
  walk("");
  claimed.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));

  const shown = (d: string) => d || ".";
  const entries: DiscoveredEntry[] = [];
  const memberDirs: string[] = [];
  for (const c of claimed) {
    const base = {
      dir: shown(c.dir),
      member: null,
      kind: c.winner?.name ?? null,
      source: c.winner?.source ?? null,
      probe: c.winner ? probeOf(c.winner) : null,
      claims: c.claims.map(claimOf),
    };
    const callers = modules.get(c.dir);
    if (callers) {
      entries.push({ ...base, outcome: "module", note: `called as a module through a local source by ${[...callers].sort().join(", ")}` });
      continue;
    }
    if (!c.winner) {
      if (isSharedNameTie(c.tie)) {
        entries.push({ ...base, outcome: "tie", note: `kind ${c.tie[0].name} from ${c.tie.map((k) => k.source).join(" and ")} claims it; name its kind and kindPackage in a declaration to read it` });
        continue;
      }
      const tied = c.claims.filter((k) => k.precedence === c.claims[0].precedence);
      entries.push({ ...base, outcome: "tie", note: `kinds ${tied.map((k) => k.name).join(" and ")} claim it at precedence ${tied[0].precedence}; name its kind in a declaration to read it` });
      continue;
    }
    const outer = memberDirs.find((m) => m !== "" && isInside(c.dir, m));
    if (outer !== undefined) {
      entries.push({ ...base, outcome: "inside-member", note: `inside member directory ${outer}; members don't nest, except inside the root member .` });
      continue;
    }
    memberDirs.push(c.dir);
    entries.push({ ...base, outcome: "member", note: null });
  }

  const names = discoveredMemberNames(memberDirs.map(shown));
  for (const e of entries) if (e.outcome === "member") e.member = names.get(e.dir)!;
  const known = [...names.values()].sort();
  const unknown = Object.keys(runsOn).filter((m) => !known.includes(m));
  if (unknown.length > 0) {
    throw new WorkspaceReadError("declaration-invalid", `--runs-on names ${unknown.map((m) => JSON.stringify(m)).join(", ")}, which is not a discovered member${known.length > 0 ? ` (the members are ${known.join(", ")})` : ""}`);
  }
  // A kind name two packages supply needs the one that reads it (#5598).
  const shared = (kind: string) => kinds.registry.suppliers(kind).length > 1;
  const members = entries
    .filter((e) => e.outcome === "member")
    .map((e) => ({ name: e.member!, dir: e.dir, kind: e.kind!, ...(shared(e.kind!) ? { kindPackage: e.source! } : {}), ...(runsOn[e.member!] !== undefined ? { runsOn: runsOn[e.member!] } : {}) }));
  const used = new Set(entries.filter((e) => e.outcome === "member").map((e) => e.source));
  const pins = kinds.packages.filter((p) => used.has(p.package)).map((p) => ({ package: p.package, version: p.version }));
  const declaration = { name, schema: 1, ...(pins.length > 0 ? { pins } : {}), members };
  return { declaration: `${JSON.stringify(declaration, null, 2)}\n`, entries };
}

/** The file the in-memory declaration is shown as. */
export const DISCOVERED_DECLARATION = DECLARATION_FILES[0];

/**
 * `base` with the in-memory declaration shown as `chant.workspace.json` at
 * its root. Every other path reads through to `base`. Nothing is written.
 */
export function discoveredTree(base: WorkspaceTree, declaration: string): WorkspaceTree {
  const file = DISCOVERED_DECLARATION;
  return {
    label: base.label,
    stat: (path) => (path === file ? "file" : base.stat(path)),
    list: (path) => {
      const entries = base.list(path);
      if (path !== "" || !entries) return entries;
      return [...entries.filter((e) => e.name !== file), { name: file, type: "file" }];
    },
    read: (path) => (path === file ? declaration : base.read(path)),
    bytes: (path) => (path === file ? new TextEncoder().encode(declaration) : base.bytes ? base.bytes(path) : new TextEncoder().encode(base.read(path))),
  };
}

/** Whether `tree` holds a declaration at its root. */
export function declares(tree: WorkspaceTree): boolean {
  return DECLARATION_FILES.some((f) => tree.stat(f) === "file");
}

/** The workspace name a discovered read gives a directory whose base name is `base`, made a valid name. */
export function workspaceNameOf(base: string): string {
  return nameOf(base).slice(0, NAME_MAX).replace(/-+$/, "") || "workspace";
}
