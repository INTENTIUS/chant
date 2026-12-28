/**
 * Start a rollout when a package the roots use has a newer release.
 *
 * The caller reads the packages its roots pin and the rule each is under, and
 * says where releases are listed. For each package, the newest release that
 * is a bump the rule follows, and old enough, becomes the `to` of an ordinary
 * rollout from the version the roots are at.
 *
 * A bot that already opened a pull request for the bump is the canary.
 * Renovate and Dependabot name their branches `renovate/` and `dependabot/`.
 * While such a pull request is open, the watch waits. Once it has merged and
 * applied, the watch starts the rollout for the other roots. One closed
 * without merging is a person's no, and nothing starts for that release.
 */
import { activeProductWords, type CiProductWords } from "../ci-product-words";
import { appliedState, type CommitCheck, type ListedPullRequest, type RolloutForge } from "./forge";
import type { RolloutInFlight, RolloutResult, RolloutSubject } from "./walk";

export const RELEASE_BUMPS = ["patch", "minor", "major"] as const;
export type ReleaseBump = (typeof RELEASE_BUMPS)[number];
/** The bumps a rule follows when it names none: a major release changes an interface, so a person starts it. */
export const RELEASE_BUMPS_DEFAULT: readonly ReleaseBump[] = ["patch", "minor"];

/** Which releases a watch picks up. */
export interface ReleaseRule {
  follow?: readonly ReleaseBump[];
  /** A younger release waits. */
  minAgeMs?: number;
}

export interface WatchSubject extends RolloutSubject {
  /** The spellings a bot's pull request may name it by. Default: its name. */
  names?: readonly string[];
  /** The roots at each exact version. */
  pins: ReadonlyMap<string, readonly string[]>;
  /** Roots that name a range, which the watch does not follow. */
  ranges?: readonly string[];
  rule: ReleaseRule;
}

export interface ReleaseSources {
  /** Every version published, or undefined for a source that lists none. */
  versions(subject: RolloutSubject): Promise<readonly string[] | undefined>;
  /** When a version was published (ISO 8601), or undefined when nothing says. */
  published(subject: RolloutSubject, version: string): Promise<string | undefined>;
}

/**
 * `started`: wave 1 opened. `would-start`: it would open (the dry run).
 * `waiting-on-bot`: a bot's pull request is the canary and has not merged and
 * applied. `in-flight`: a rollout of the package is running. `up-to-date`:
 * nothing newer. `held`: a newer release exists that the rule does not let
 * through yet. `stopped`: the bot's pull request was closed, or its apply
 * failed. `skipped`: it cannot be followed. `failed`: the run threw.
 */
export type WatchAction = "started" | "would-start" | "waiting-on-bot" | "in-flight" | "up-to-date" | "held" | "stopped" | "skipped" | "failed";

export interface WatchedPackage extends RolloutSubject {
  /** The versions the roots pin, newest first. */
  at: string[];
  /** The newest release. */
  latest?: string;
  from?: string;
  to?: string;
  action: WatchAction;
  reason?: string;
  ranges?: string[];
  /** The bot's pull request treated as the canary. */
  bot?: string;
  result?: RolloutResult;
}

export interface WatchOptions {
  subjects: readonly WatchSubject[];
  sources: ReleaseSources;
  /** The rollouts in flight, as `continueRollouts` has just read them. */
  inFlight: readonly RolloutInFlight[];
  forge: Pick<RolloutForge, "findPullRequest" | "commitChecks" | "listPullRequests">;
  /** Run the rollout, in the caller's mode. */
  start(subject: RolloutSubject, from: string, to: string): Promise<RolloutResult>;
  now?: Date;
  words?: CiProductWords;
}

// ── versions ─────────────────────────────────────────────────────────────────

type Plain = readonly [number, number, number];
const plain = (v: string): Plain | undefined => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:\+[0-9A-Za-z.-]+)?$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
};
const order = (a: Plain, b: Plain): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const text = (v: Plain): string => v.join(".");
const newestFirst = (versions: Iterable<string>): Plain[] => {
  const seen = new Map<string, Plain>();
  for (const v of versions) {
    const p = plain(v);
    if (p) seen.set(text(p), p);
  }
  return [...seen.values()].sort((a, b) => order(b, a));
};

const age = (ms: number): string => {
  const h = Math.max(0, Math.floor(ms / 3_600_000));
  return h >= 48 ? `${Math.floor(h / 24)}d` : `${h}h`;
};

/**
 * The release a rule moves `current` to: the newest that is a bump it follows
 * and that is old enough, or why a newer one is passed over. A pre-release is
 * no release.
 */
export async function pickRelease(current: string, versions: readonly string[], rule: ReleaseRule, published: (version: string) => Promise<string | undefined>, now: Date): Promise<{ to?: string; held?: string }> {
  const at = plain(current);
  if (!at) return {};
  const follow = rule.follow ?? RELEASE_BUMPS_DEFAULT;
  // A release too young resolves by waiting, so it is the reason given before one the rule does not follow.
  let wrongBump: string | undefined;
  let tooYoung: string | undefined;
  for (const r of newestFirst(versions)) {
    if (order(r, at) <= 0) break;
    const version = text(r);
    const bump: ReleaseBump = r[0] !== at[0] ? "major" : r[1] !== at[1] ? "minor" : "patch";
    if (!follow.includes(bump)) {
      wrongBump ??= `${version} is a ${bump} release and the rule follows ${follow.join(", ")}`;
      continue;
    }
    if (rule.minAgeMs !== undefined) {
      const date = Date.parse((await published(version)) ?? "");
      const old = now.getTime() - date;
      if (!(old >= rule.minAgeMs)) {
        tooYoung ??= Number.isNaN(date) ? `${version} has no release date, so its age cannot be counted` : `${version} was published ${age(old)} ago, under the rule's least age`;
        continue;
      }
    }
    return { to: version, ...((tooYoung ?? wrongBump) ? { held: tooYoung ?? wrongBump } : {}) };
  }
  const held = tooYoung ?? wrongBump;
  return held ? { held } : {};
}

// ── a bot's canary ───────────────────────────────────────────────────────────

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a bot's pull request names the package and moves it to `to`. */
function namesBump(pr: ListedPullRequest, subject: WatchSubject, to: string): boolean {
  const said = `${pr.title}\n${pr.branch}\n${pr.body}`;
  const named = (subject.names ?? [subject.name]).some((n) => new RegExp(`(?<![A-Za-z0-9_-])${escaped(n.replace(/^[a-z]+:\/\//, ""))}(?![A-Za-z0-9_-])`, "i").test(said));
  return named && new RegExp(`(?<![\\d.])v?${escaped(to)}(?![\\d.])`).test(said);
}

/** Whether a merge commit's apply has finished: every per-root check when there are some, else the apply jobs. */
export function mergeApplied(checks: readonly CommitCheck[], words: Pick<CiProductWords, "product" | "stages"> = activeProductWords()): CommitCheck["state"] {
  const own = checks.filter((c) => c.name.startsWith(`${words.stages.apply}/`));
  if (own.length === 0) return appliedState(checks, "", words);
  return own.some((c) => c.state === "failure") ? "failure" : own.some((c) => c.state === "pending") ? "pending" : "success";
}

type Canary = { action?: "waiting-on-bot" | "stopped"; url: string; reason: string } | undefined;

async function canaryOf(o: WatchOptions, bots: readonly ListedPullRequest[], subject: WatchSubject, to: string, words: CiProductWords): Promise<Canary> {
  const mine = bots.filter((pr) => namesBump(pr, subject, to));
  const open = mine.find((pr) => pr.state === "open");
  if (open) return { action: "waiting-on-bot", url: open.url, reason: `${open.url} is open from ${open.branch.split("/")[0]}; it is the canary, and the rollout starts for the other roots once it has merged and applied` };
  const merged = mine.find((pr) => pr.state === "merged");
  if (merged) {
    const { mergeCommit } = (await o.forge.findPullRequest(merged.branch)) ?? {};
    const state = mergeApplied(mergeCommit ? await o.forge.commitChecks(mergeCommit) : [], words);
    if (state === "failure") return { action: "stopped", url: merged.url, reason: `${merged.url} merged and its apply failed` };
    if (state === "pending") return { action: "waiting-on-bot", url: merged.url, reason: `${merged.url} merged and its apply has not reported` };
    return { url: merged.url, reason: `${merged.url} was the canary` };
  }
  const closed = mine.find((pr) => pr.state === "closed");
  return closed && { action: "stopped", url: closed.url, reason: `${closed.url} was closed without merging, so ${subject.name} ${to} is left alone` };
}

// ── the watch ────────────────────────────────────────────────────────────────

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Read every package's releases and start what is due. */
export async function watchReleases(o: WatchOptions): Promise<WatchedPackage[]> {
  const words = o.words ?? activeProductWords();
  const bots = o.subjects.length > 0 ? [...(await o.forge.listPullRequests("renovate/")), ...(await o.forge.listPullRequests("dependabot/"))] : [];
  const out: WatchedPackage[] = [];
  for (const s of o.subjects) {
    const w: WatchedPackage = { kind: s.kind, name: s.name, at: newestFirst(s.pins.keys()).map(text), action: "up-to-date", ...(s.ranges?.length ? { ranges: [...s.ranges] } : {}) };
    try {
      Object.assign(w, await decide(o, s, w.at, bots, words));
    } catch (e) {
      Object.assign(w, { action: "failed", reason: (e as Error).message });
    }
    out.push(w);
  }
  return out;
}

async function decide(o: WatchOptions, s: WatchSubject, at: readonly string[], bots: readonly ListedPullRequest[], words: CiProductWords): Promise<Partial<WatchedPackage> & { action: WatchAction }> {
  const subject: RolloutSubject = { kind: s.kind, name: s.name };
  const versions = await o.sources.versions(subject);
  if (versions === undefined) return { action: "skipped", reason: "its releases are not listed for this kind of source" };
  const newest = newestFirst(versions)[0];
  const base: Partial<WatchedPackage> = newest ? { latest: text(newest) } : {};

  // The newest pin that has a release to move to is the version this rollout moves from.
  let from: string | undefined;
  let to: string | undefined;
  let held: string | undefined;
  for (const v of at) {
    const pick = await pickRelease(v, versions, s.rule, (x) => o.sources.published(subject, x), o.now ?? new Date());
    held ??= pick.held;
    if (!pick.to) continue;
    from = v;
    to = pick.to;
    break;
  }
  if (from === undefined || to === undefined) return { ...base, action: held ? "held" : "up-to-date", reason: held ?? "no newer release" };
  Object.assign(base, { from, to });

  const mine = o.inFlight.filter((r) => r.kind === s.kind && r.name === s.name);
  const running = mine.find((r) => r.action !== "done");
  if (running) return { ...base, action: "in-flight", reason: `a rollout to ${running.to} is ${running.action}${running.reason ? `: ${running.reason}` : ""}` };
  if (mine.some((r) => r.to === to)) return { ...base, action: "skipped", reason: `a rollout to ${to} already ran with ${count(s.pins.get(from)?.length ?? 0, "root")} left at ${from}; a person starts another` };

  const canary = await canaryOf(o, bots, s, to, words);
  if (canary?.action) return { ...base, action: canary.action, bot: canary.url, reason: canary.reason };
  if (canary) base.bot = canary.url;

  const result = await o.start(subject, from, to);
  base.result = result;
  if (result.waves.length === 0) return { ...base, action: "skipped", reason: `no root is at ${from} on the default branch` };
  if (result.status === "stopped") return { ...base, action: "stopped", ...(result.stop ? { reason: result.stop } : {}) };
  return { ...base, action: result.mode === "apply" ? "started" : "would-start", reason: `${canary ? `${canary.reason}. ` : ""}${count(result.waves.length, "wave")}` };
}

/** 1 when a package's run threw. */
export const watchExit = (watched: readonly WatchedPackage[]): 0 | 1 => (watched.some((w) => w.action === "failed") ? 1 : 0);

export function describeWatch(watched: readonly WatchedPackage[]): string {
  if (watched.length === 0) return "no package the roots use is watched";
  return watched
    .map((w) => {
      const move = w.to ? `${w.from} -> ${w.to}` : `at ${w.at.join(", ") || "no exact pin"}${w.latest ? `, newest ${w.latest}` : ""}`;
      const ranges = w.ranges?.length ? `; ${count(w.ranges.length, "root")} on a range ${w.ranges.length === 1 ? "is" : "are"} not followed` : "";
      return `${w.kind} ${w.name} ${move}: ${w.action}${w.reason ? ` (${w.reason})` : ""}${ranges}`;
    })
    .join("\n");
}
