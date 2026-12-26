/**
 * A rollout: one package's version moved as one pull request per wave, in
 * every project the wave reaches.
 *
 * Each run reads where the rollout stands and takes at most one step. The
 * engine reads every root on each project's default branch, and a root is at
 * the old version, at the new one, refused (it names no one version), or at
 * some other. Only roots at the old or new version are in the rollout, so the
 * waves come out the same on every run. The walk then reads each wave's pull
 * requests by their branch:
 *
 * - every pull request merged, and every moved root applied on its merge
 *   commit: the wave is done, go on;
 * - a pull request open, or a merge whose apply has not reported: wait;
 * - a pull request closed unmerged, or an apply that failed: stop, naming it;
 * - no pull request yet: once the wave before it has soaked, open one per
 *   project (`mode: "apply"`), or say it would (the dry run, the default).
 *
 * A pull request's branch is cut from the default branch and changes only its
 * roots' files. Nothing here merges, or writes a default branch.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { activeProductWords, type CiProductWords } from "../ci-product-words";
import type { GateLedgerPort } from "../op/gate";
import { soakGlobMatch, type Soak, type SoakCheckReader } from "../pipeline/soak";
import type { SoakSources } from "../pipeline/soak-checks";
import { comparePlainVersions } from "../template-request/templates";
import { appliedState, type ListedPullRequest, type RolloutForge } from "./forge";
import type { RolloutCheckout } from "./project";
import { decideRolloutSoak, rolloutSoakNote, rolloutSoakRule, type RolloutSoakStatus } from "./soak";
import { planRolloutWaves } from "./waves";

// ── the engine ───────────────────────────────────────────────────────────────

/** The package a rollout moves, in the engine's own terms. */
export interface RolloutSubject {
  /** The engine's word for it: `module`, `provider`, `package`. */
  kind: string;
  name: string;
}

/** One place a root names the package. */
export interface PinUse {
  /** The version it is pinned at, or null when a rollout cannot move it. */
  version: string | null;
  /** Why it cannot: a range, a variable, no lock file. */
  reason?: string;
}

/** A move of one root's pins. */
export interface PinMove extends RolloutSubject {
  from: string;
  to: string;
}

/** An edit's outcome: the changed files' texts by path from the repository, or why the root cannot move. */
export type PinMoveResult = { edits: ReadonlyMap<string, string> } | { refused: string };

/** How one engine pins packages. Every path is from the repository, with `/` separators. */
export interface PinEngine {
  /** Every use of the package in a root; empty when it uses none. `move` holds the versions the run is about, when they are known. */
  find(dir: string, root: string, subject: RolloutSubject, move: { from?: string; to: string }): Promise<readonly PinUse[]>;
  /** Move the root's pins from one version to another. Nothing is written. */
  edit(dir: string, root: string, move: PinMove): Promise<PinMoveResult>;
  /**
   * Bring the root's lock file in line once its edits are written to `dir`,
   * and name the files that changed. Not run on a dry run. A failure stops
   * the rollout.
   */
  relock?(dir: string, root: string, move: PinMove): Promise<readonly string[]>;
  /** What to change so that a refused root can move. */
  tip?(root: string, reason: string, to: string): { rule: string; message: string } | undefined;
}

// ── a run ────────────────────────────────────────────────────────────────────

export interface RolloutProject extends Pick<RolloutCheckout, "dir" | "base" | "head" | "push"> {
  key: string;
  forge: RolloutForge;
  /** The project's roots, by directory. */
  roots: readonly string[];
  /** The roots each one depends on. */
  dependsOn?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Globs of the roots wave 1 moves. */
  canary?: readonly string[];
  /** Why no root of this project can be rolled out, such as roots a generator writes. */
  refused?: string;
}

/** The part of a wave's pull request a caller may word itself. */
export interface RolloutTextInput {
  project: string;
  wave: number;
  waves: number;
  canary: boolean;
  from: string;
  to: string;
  /** The roots it moves, and the version each leaves. */
  moving: { root: string; from: string }[];
}

export interface RolloutOptions extends RolloutSubject {
  engine: PinEngine;
  projects: readonly RolloutProject[];
  to: string;
  /** The version being replaced. Read from the roots when they agree on one. */
  from?: string;
  /** `dry-run` (the default) opens nothing. */
  mode?: "dry-run" | "apply";
  /** Other spellings of the package's name, which a soak override's glob may match. */
  aliases?: readonly string[];
  /** Only these roots are in the rollout; every other reads as using nothing. */
  only?: readonly string[];
  /** Versions withdrawn, with why. A root pinned to one below `to` joins the rollout from it, right after the canaries. */
  yanked?: ReadonlyMap<string, string | null>;
  soak?: Soak;
  /** What the soak's checks read. Default: each project's forge, and `denials`. */
  soakRead?: SoakCheckReader;
  denials?: SoakSources["denials"];
  /** Where a skipped soak is recorded. Absent, or on a dry run: it is not. */
  gates?: GateLedgerPort;
  now?: () => number;
  words?: CiProductWords;
  /** The title and the first lines of a wave's pull request. A missing one takes the walk's own. */
  text?: (wave: RolloutTextInput) => { title?: string; lines?: string[] };
  /** What a later run needs to continue this rollout, kept in each pull request's marker and handed back by {@link continueRollouts}. */
  carry?: Record<string, unknown>;
  /** Written after the version in the branch's name, to keep apart two rollouts of one package to one version. */
  branchSuffix?: string;
}

export interface RolloutRootStatus {
  project: string;
  root: string;
  state: "from" | "to" | "refused" | "elsewhere";
  /** At `from` or elsewhere: the version found. */
  version?: string;
  reason?: string;
  yanked?: true;
}

export type RolloutPartState = "applied" | "soaking" | "nothing-to-move" | "opened" | "would-open" | "open" | "waiting-apply" | "failed" | "closed" | "not-reached";

export interface RolloutPartStatus {
  project: string;
  roots: string[];
  branch: string;
  state: RolloutPartState;
  pullRequest?: string;
  /** Once merged: when (ISO 8601), and the roots whose apply is pending or failed. */
  mergedAt?: string;
  pending?: string[];
  failed?: string[];
  /** The files its pull request changes. On a dry run, without the lock files. */
  files?: string[];
  reason?: string;
}

export interface RolloutWaveStatus {
  wave: number;
  canary: boolean;
  parts: RolloutPartStatus[];
  /** On the wave that soaks: how its soak stands. */
  soak?: RolloutSoakStatus;
}

export interface RolloutResult extends RolloutSubject {
  from?: string;
  to: string;
  mode: "dry-run" | "apply";
  /**
   * `complete`: every wave applied. `opened`/`would-open`: the next wave's
   * pull requests were opened, or would be. `waiting`: one is open, or an
   * apply has not reported. `soaking`: a wave applied and the next waits out
   * its soak. `stopped`: a pull request closed unmerged, or an apply failed.
   */
  status: "complete" | "opened" | "would-open" | "waiting" | "soaking" | "stopped";
  stop?: string;
  waves: RolloutWaveStatus[];
  roots: RolloutRootStatus[];
  tips: { rule: string; project: string; root: string; message: string }[];
}

/** A rollout that cannot start: the message says what to give or fix. */
export class RolloutError extends Error {
  override readonly name = "RolloutError";
}

/** 0 complete or a step taken, 1 stopped, 3 waiting on a merge, an apply or a soak. */
export function rolloutExit(result: Pick<RolloutResult, "status">): 0 | 1 | 3 {
  return result.status === "stopped" ? 1 : result.status === "waiting" || result.status === "soaking" ? 3 : 0;
}

// ── branches and markers ─────────────────────────────────────────────────────

const slug = (v: string): string => v.replace(/^[a-z]+:\/\//, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").replace(/\.{2,}/g, ".").slice(0, 60);

/** The branches every rollout of a product is on. */
export const rolloutBranchPrefix = (words: Pick<CiProductWords, "product"> = activeProductWords()): string => `${words.product}/rollout/`;

/** The branch of one wave. `suffix` keeps apart two rollouts of one package to one version. */
export function rolloutWaveBranch(name: string, to: string, wave: number, words: Pick<CiProductWords, "product"> = activeProductWords(), suffix = ""): string {
  return `${rolloutBranchPrefix(words)}${slug(name)}-${slug(to)}${suffix}/wave-${wave}`;
}

/** What a wave's pull request body records about its rollout. */
export interface RolloutMarker {
  kind: string;
  name: string;
  from?: string;
  to: string;
  wave: number;
  waves?: number;
  roots?: string[];
  /** The rollout's `only`. */
  scope?: string[];
  /** The rollout's `carry`. */
  carry?: Record<string, unknown>;
  [key: string]: unknown;
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** A marker as an HTML comment. `>` is escaped, so nothing in a value ends the comment. */
const writeMarker = (m: RolloutMarker, words: CiProductWords): string => `<!-- ${words.product}-rollout ${JSON.stringify(m).replace(/>/g, "\\u003e")} -->`;

/** The marker in a pull request body, or undefined when it holds none that names a rollout. */
export function readRolloutMarker(body: string, words: Pick<CiProductWords, "product"> = activeProductWords()): RolloutMarker | undefined {
  const m = new RegExp(`<!-- ${escaped(words.product)}-rollout (\\{.*?\\}) -->`).exec(body);
  let doc: unknown;
  try {
    doc = m ? JSON.parse(m[1]!) : undefined;
  } catch {
    return undefined;
  }
  if (typeof doc !== "object" || doc === null) return undefined;
  const x = doc as Record<string, unknown>;
  if (typeof x.kind !== "string" || typeof x.name !== "string" || !x.name || typeof x.to !== "string" || !x.to || !Number.isInteger(x.wave)) return undefined;
  if ((x.from !== undefined && typeof x.from !== "string") || (x.scope !== undefined && !strings(x.scope)) || (x.roots !== undefined && !strings(x.roots))) return undefined;
  return x as RolloutMarker;
}

// ── the walk ─────────────────────────────────────────────────────────────────

const what = (s: RolloutSubject): string => `${s.kind} ${s.name}`;
const list = (s: Iterable<string>): string => [...s].sort().join(", ");

/** Whether `version` is withdrawn and below `to`. */
function yankedBelow(o: Pick<RolloutOptions, "yanked" | "to">, version: string): boolean {
  return (o.yanked?.has(version) ?? false) && (comparePlainVersions(version, o.to) ?? 0) < 0;
}

/** The version that moves, when the caller names none: the one every root not at `to` is at. A withdrawn version decides it only when no other is there. */
function readFrom(o: RolloutOptions, uses: Iterable<readonly PinUse[]>): string | undefined {
  const seen = new Set<string>();
  for (const u of uses) for (const { version } of u) if (version !== null && version !== o.to) seen.add(version);
  const kept = [...seen].filter((v) => !yankedBelow(o, v));
  if (kept.length > 1) throw new RolloutError(`${o.name} is at ${list(seen)} across the roots; name the version that moves`);
  if (kept.length === 1) return kept[0];
  return [...seen].sort((a, b) => comparePlainVersions(b, a) ?? 0)[0];
}

function statusOf(o: RolloutOptions, from: string | undefined, uses: readonly PinUse[]): Omit<RolloutRootStatus, "project" | "root"> | undefined {
  if (uses.length === 0) return undefined;
  const loose = uses.filter((u) => u.version === null);
  if (loose.length > 0) return { state: "refused", reason: [...new Set(loose.map((u) => u.reason ?? "it names no one version"))].join("; ") };
  const others = [...new Set(uses.map((u) => u.version!).filter((v) => v !== o.to))];
  if (others.length === 0) return { state: "to", version: o.to };
  if (others.length > 1) return { state: "refused", reason: `it is pinned at more than one version (${list(others)})` };
  const at = others[0]!;
  const yanked = yankedBelow(o, at);
  if (at === from || yanked) return { state: "from", version: at, ...(yanked ? { yanked: true as const } : {}) };
  return { state: "elsewhere", version: at, reason: `it is pinned at ${at}` };
}

/** Run a rollout one step. */
export async function runRollout(input: RolloutOptions): Promise<RolloutResult> {
  const o = { ...input, mode: input.mode ?? "dry-run", words: input.words ?? activeProductWords() };
  const subject: RolloutSubject = { kind: o.kind, name: o.name };
  if (!o.name || !o.to) throw new RolloutError("a rollout needs a package and the version to move to");
  if (o.from === o.to) throw new RolloutError(`${what(o)} is asked to move from ${o.to} to itself`);

  // 1. Every root's pins.
  const uses = new Map<RolloutProject, Map<string, readonly PinUse[]>>();
  for (const p of o.projects) {
    const found = new Map<string, readonly PinUse[]>();
    const roots = p.refused !== undefined ? [] : p.roots.filter((r) => o.only === undefined || o.only.includes(r));
    for (const r of roots) found.set(r, await o.engine.find(p.dir, r, subject, { ...(o.from !== undefined ? { from: o.from } : {}), to: o.to }));
    uses.set(p, found);
  }
  const from = o.from ?? readFrom(o, [...uses.values()].flatMap((m) => [...m.values()]));

  // 2. Where each root stands, and the waves.
  const roots: RolloutRootStatus[] = [];
  const planned: Parameters<typeof planRolloutWaves>[0][number][] = [];
  for (const [p, found] of uses) {
    if (p.refused !== undefined) roots.push({ project: p.key, root: ".", state: "refused", reason: p.refused });
    const mine: RolloutRootStatus[] = [];
    for (const [root, u] of found) {
      const s = statusOf(o, from, u);
      if (s) mine.push({ project: p.key, root, ...s });
    }
    roots.push(...mine);
    const moving = mine.filter((s) => s.state === "from" || s.state === "to").map((s) => s.root);
    if (moving.length === 0) continue;
    planned.push({
      key: p.key,
      roots: moving,
      dependsOn: p.dependsOn ?? new Map(),
      canary: moving.filter((r) => (p.canary ?? []).some((g) => soakGlobMatch(g, r))),
      first: mine.filter((s) => s.yanked).map((s) => s.root),
    });
  }
  // A project refused whole has no root to pin, though its row reads "."; a repository whose root is "." does.
  const refusedWhole = new Set([...uses.keys()].filter((p) => p.refused !== undefined).map((p) => p.key));
  const branch = (wave: number): string => rolloutWaveBranch(o.name, o.to, wave, o.words, o.branchSuffix);
  const result: RolloutResult = {
    ...subject,
    ...(from !== undefined ? { from } : {}),
    to: o.to,
    mode: o.mode,
    status: "complete",
    waves: planRolloutWaves(planned).map((w) => ({ wave: w.wave, canary: w.canary, parts: w.parts.map((p) => ({ ...p, branch: branch(w.wave), state: "not-reached" as const })) })),
    roots,
    tips: roots.flatMap((r) => {
      const tip = r.state === "refused" && !refusedWhole.has(r.project) && r.reason ? o.engine.tip?.(r.root, r.reason, o.to) : undefined;
      return tip ? [{ project: r.project, root: r.root, ...tip }] : [];
    }),
  };

  // 3. Walk them.
  const byKey = new Map(o.projects.map((p) => [p.key, p]));
  const rootAt = (project: string, root: string) => roots.find((s) => s.project === project && s.root === root);
  for (const [index, wave] of result.waves.entries()) {
    const due: RolloutPartStatus[] = [];
    let waiting = false;
    for (const part of wave.parts) {
      const { forge } = byKey.get(part.project)!;
      const pr = await forge.findPullRequest(part.branch);
      if (pr) part.pullRequest = pr.url;
      if (pr?.state === "open") {
        part.state = "open";
        waiting = true;
      } else if (pr?.state === "closed") {
        part.state = "closed";
        result.stop ??= `wave ${wave.wave}: ${pr.url} was closed without merging`;
      } else if (pr?.state === "merged") {
        const moved = readRolloutMarker(pr.body, o.words)?.roots ?? part.roots;
        const checks = pr.mergeCommit ? await forge.commitChecks(pr.mergeCommit) : [];
        if (pr.mergedAt) part.mergedAt = pr.mergedAt;
        part.failed = moved.filter((r) => appliedState(checks, r, o.words) === "failure");
        part.pending = moved.filter((r) => appliedState(checks, r, o.words) === "pending");
        if (part.failed.length > 0) {
          part.state = "failed";
          result.stop ??= `wave ${wave.wave}: ${part.failed.join(", ")} in ${part.project} failed to ${o.words.stages.apply} after ${pr.url} merged`;
        } else if (part.pending.length > 0) {
          part.state = "waiting-apply";
          waiting = true;
        } else part.state = "applied";
      } else if (part.roots.some((r) => rootAt(part.project, r)?.state === "from")) due.push(part);
      else part.state = "nothing-to-move";
    }
    if (result.stop) {
      result.status = "stopped";
      break;
    }
    if (due.length > 0) {
      const held = o.soak ? await soakBefore(result.waves.slice(0, index), o.soak, o, byKey) : undefined;
      if (held?.state === "soaking") {
        for (const part of due) part.state = "soaking";
        result.status = "soaking";
        break;
      }
      for (const part of due) if (!result.stop) await openPart(byKey.get(part.project)!, part, wave, result, o);
      result.status = result.stop ? "stopped" : o.mode === "apply" ? "opened" : "would-open";
      break;
    }
    if (waiting) {
      result.status = "waiting";
      break;
    }
  }
  return result;
}

const soakNames = (o: Pick<RolloutOptions, "name" | "aliases">): string[] => [...new Set([o.name, ...(o.aliases ?? [])])];

/** The soak of the nearest earlier wave that merged a pull request, recorded on that wave. Undefined when none did. */
async function soakBefore(earlier: RolloutWaveStatus[], soak: Soak, o: RolloutOptions & { mode: string; words: CiProductWords }, byKey: ReadonlyMap<string, RolloutProject>): Promise<RolloutSoakStatus | undefined> {
  const soaked = [...earlier].reverse().find((w) => w.parts.some((p) => p.pullRequest && p.state === "applied"));
  if (!soaked) return undefined;
  const merged = soaked.parts.filter((p) => p.state === "applied" && p.pullRequest).map((p) => ({ project: p.project, roots: p.roots, branch: p.branch, ...(p.mergedAt ? { at: p.mergedAt } : {}) }));
  soaked.soak = await decideRolloutSoak(soak, { wave: soaked.wave, merged }, {
    words: o.words,
    kind: o.kind,
    name: o.name,
    names: soakNames(o),
    now: (o.now ?? Date.now)(),
    projects: byKey,
    ...(o.soakRead ? { read: o.soakRead } : {}),
    ...(o.denials ? { denials: o.denials } : {}),
    ...(o.gates && o.mode === "apply" ? { gates: o.gates } : {}),
  });
  return soaked.soak;
}

async function openPart(project: RolloutProject, part: RolloutPartStatus, wave: RolloutWaveStatus, result: RolloutResult, o: RolloutOptions & { mode: string; words: CiProductWords }): Promise<void> {
  const mine = result.roots.filter((s) => s.project === part.project);
  const moving = part.roots.flatMap((root) => {
    const s = mine.find((x) => x.root === root);
    return s?.state === "from" ? [{ root, from: s.version! }] : [];
  });
  const move = (m: { from: string }): PinMove => ({ kind: o.kind, name: o.name, from: m.from, to: result.to });
  const stop = (root: string, reason: string): void => {
    part.state = "failed";
    part.reason = reason;
    result.stop ??= `wave ${wave.wave}: ${root} in ${part.project} cannot move: ${reason}`;
  };

  const edits = new Map<string, string>();
  for (const m of moving) {
    const moved = await o.engine.edit(project.dir, m.root, move(m));
    if ("refused" in moved) return stop(m.root, moved.refused);
    for (const [file, text] of moved.edits) edits.set(file, text);
  }
  const files = new Set(edits.keys());
  part.files = [...files].sort();
  if (o.mode === "dry-run") {
    part.state = "would-open";
    return;
  }
  for (const [file, text] of edits) writeFileSync(join(project.dir, file), text);
  for (const m of moving) {
    try {
      for (const file of (await o.engine.relock?.(project.dir, m.root, move(m))) ?? []) files.add(file);
    } catch (e) {
      return stop(m.root, (e as Error).message);
    }
  }
  part.files = [...files].sort();

  const total = result.waves.length;
  const from = result.from ?? moving[0]!.from;
  const own = o.text?.({ project: part.project, wave: wave.wave, waves: total, canary: wave.canary, from, to: result.to, moving });
  const title = own?.title ?? `${o.words.product} rollout: ${o.name} ${from} -> ${result.to}, wave ${wave.wave} of ${total}`;
  const others = mine.filter((r) => r.state === "refused" || r.state === "elsewhere");
  const last = wave.wave >= total;
  const soak = !last && o.soak ? rolloutSoakNote(rolloutSoakRule(o.soak, { names: soakNames(o) }), wave.wave + 1, o.words) : "";
  const marker: RolloutMarker = { kind: o.kind, name: o.name, from, to: result.to, wave: wave.wave, waves: total, roots: moving.map((m) => m.root), ...(o.only ? { scope: [...o.only] } : {}), ...(o.carry ? { carry: o.carry } : {}) };
  const body = [
    writeMarker(marker, o.words),
    ...(own?.lines ?? [
      `Wave ${wave.wave} of ${total}${wave.canary ? " (canaries)" : ""}: ${what(o)} ${from} -> ${result.to}.`,
      "",
      "This pull request moves the pin for these roots, and the lock file that goes with it. It changes no other file:",
      "",
      ...moving.map((m) => `- \`${m.root}\`${m.from !== from ? ` (from ${m.from}${o.yanked?.has(m.from) ? ", which is yanked" : ""})` : ""}`),
    ]),
    ...(others.length > 0 ? ["", "Not moved by this rollout:", "", ...others.map((r) => `- \`${r.root}\`: ${r.reason}`)] : []),
    "",
    last ? "This is the last wave." : `Wave ${wave.wave + 1} opens on a later run, once every pull request of this wave has merged and its roots have applied.${soak ? ` ${soak}` : ""}`,
  ].join("\n");
  project.push(part.branch, part.files, `${title}\n\nRoots: ${moving.map((m) => m.root).join(", ")}\n`);
  part.pullRequest = await project.forge.createPullRequest({ base: project.base, head: part.branch, title, body });
  part.state = "opened";
}

// ── continuing every rollout in flight ───────────────────────────────────────

export interface RolloutInFlight extends RolloutSubject {
  from?: string;
  to: string;
  /** The newest wave with a pull request, and how many the rollout had when it opened. */
  wave: number;
  waves?: number;
  /**
   * `ran`: the newest wave merged, so the rollout ran, and `result` says what
   * it did. `waiting`: a pull request of the newest wave is open. `stopped`:
   * one closed without merging. `done`: the last wave merged. `failed`: the
   * run threw, and `reason` says why.
   */
  action: "ran" | "waiting" | "stopped" | "done" | "failed";
  reason?: string;
  pullRequests: string[];
  result?: RolloutResult;
}

/** 1 when a rollout's run failed, else 0: one that waits or stopped is nothing to do. */
export const continueExit = (rollouts: readonly RolloutInFlight[]): 0 | 1 => (rollouts.some((r) => r.action === "failed") ? 1 : 0);

/**
 * Every rollout in flight, found from its pull requests' branches and the
 * marker each body carries, taken one step further. One whose newest wave
 * merged runs again through `run`, which opens the next wave once that wave
 * applied. One with a wave open or closed, or with its last wave merged, does
 * not run.
 */
export async function continueRollouts(forges: readonly Pick<RolloutForge, "listPullRequests">[], run: (marker: RolloutMarker) => Promise<RolloutResult>, words: CiProductWords = activeProductWords()): Promise<RolloutInFlight[]> {
  type Seen = { marker: RolloutMarker; state: ListedPullRequest["state"]; url: string };
  const groups = new Map<string, Seen[]>();
  for (const forge of forges) {
    const branches = new Set<string>();
    for (const pr of await forge.listPullRequests(rolloutBranchPrefix(words))) {
      // Newest update first: the first pull request from a branch is the one a rollout reads.
      if (branches.has(pr.branch)) continue;
      branches.add(pr.branch);
      const m = readRolloutMarker(pr.body, words);
      if (!m) continue;
      const of = /(?:, wave \d+ of (\d+)|\(wave \d+ of (\d+)\))$/.exec(pr.title);
      const marker: RolloutMarker = m.waves === undefined && of ? { ...m, waves: Number(of[1] ?? of[2]) } : m;
      const id = JSON.stringify([m.kind, m.name, m.to, m.from ?? null]);
      groups.set(id, [...(groups.get(id) ?? []), { marker, state: pr.state, url: pr.url }]);
    }
  }
  const out: RolloutInFlight[] = [];
  for (const seen of groups.values()) {
    const wave = Math.max(...seen.map((s) => s.marker.wave));
    const newest = seen.filter((s) => s.marker.wave === wave);
    const m = newest[0]!.marker;
    const waves = newest.map((s) => s.marker.waves).find((n) => n !== undefined);
    const urls = (state: ListedPullRequest["state"]) => newest.filter((s) => s.state === state).map((s) => s.url);
    const base = { kind: m.kind, name: m.name, ...(m.from !== undefined ? { from: m.from } : {}), to: m.to, wave, ...(waves !== undefined ? { waves } : {}), pullRequests: newest.map((s) => s.url) };
    if (urls("open").length > 0) out.push({ ...base, action: "waiting", reason: `wave ${wave} is open: ${urls("open").join(", ")}` });
    else if (urls("closed").length > 0) out.push({ ...base, action: "stopped", reason: `wave ${wave} was closed without merging: ${urls("closed").join(", ")}` });
    else if (waves !== undefined && wave >= waves) out.push({ ...base, action: "done", reason: `wave ${wave} of ${waves}, the last, merged` });
    else {
      try {
        out.push({ ...base, action: "ran", result: await run(m) });
      } catch (e) {
        out.push({ ...base, action: "failed", reason: (e as Error).message });
      }
    }
  }
  return out;
}

// ── output ───────────────────────────────────────────────────────────────────

const PART_TEXT: Record<RolloutPartState, string> = {
  applied: "merged and applied",
  soaking: "next; held until the soak before it is up",
  "nothing-to-move": "nothing to move",
  opened: "pull request opened",
  "would-open": "next; would open its pull request",
  open: "pull request open, waiting for merge",
  "waiting-apply": "merged, waiting for apply",
  failed: "failed",
  closed: "pull request closed without merging",
  "not-reached": "not opened",
};

function soakLines(s: RolloutSoakStatus): string[] {
  const head =
    s.state === "skipped"
      ? `soak skipped by ${s.skippedBy!.by}${s.skippedBy!.url ? ` (${s.skippedBy!.url})` : ""}`
      : s.state === "passed"
        ? `soaked ${s.duration} since ${s.since}`
        : `soaking, ${s.duration} after ${s.since ?? "its merge"}${s.due ? `; the next wave is due ${s.due}` : ""}`;
  return [`    ${head}`, ...s.waitingFor.map((w) => `      waiting for: ${w}`)];
}

export function describeRollout(result: RolloutResult): string {
  const lines = [`${what(result)} ${result.from ?? "?"} -> ${result.to}: ${result.status}${result.stop ? ` (${result.stop})` : ""}`];
  const multi = new Set(result.waves.flatMap((w) => w.parts.map((p) => p.project))).size > 1;
  for (const w of result.waves) {
    lines.push(`  wave ${w.wave}${w.canary ? " (canaries)" : ""}`);
    for (const p of w.parts) {
      lines.push(`    ${multi ? `${p.project}: ` : ""}${PART_TEXT[p.state]}${p.pullRequest ? ` ${p.pullRequest}` : ""}${p.reason ? ` (${p.reason})` : ""}`);
      lines.push(`      roots: ${p.roots.join(", ")}`);
      if (p.pending?.length) lines.push(`      apply pending: ${p.pending.join(", ")}`);
      if (p.failed?.length) lines.push(`      apply failed: ${p.failed.join(", ")}`);
      if (p.files?.length) lines.push(`      files: ${p.files.join(", ")}`);
    }
    if (w.soak) lines.push(...soakLines(w.soak));
  }
  for (const r of result.roots.filter((r) => r.state === "refused" || r.state === "elsewhere")) lines.push(`  not in the rollout: ${multi ? `${r.project} ` : ""}${r.root}: ${r.reason}`);
  for (const t of result.tips) lines.push(`  tip (${t.rule}): ${t.message}`);
  if (result.mode === "dry-run") lines.push("dry run: nothing was opened");
  return lines.join("\n");
}

export function describeContinue(rollouts: readonly RolloutInFlight[]): string {
  if (rollouts.length === 0) return "no rollout in flight";
  return rollouts.map((r) => (r.result ? describeRollout(r.result) : `${what(r)} ${r.from ?? "?"} -> ${r.to}: ${r.action} (${r.reason})`)).join("\n");
}
