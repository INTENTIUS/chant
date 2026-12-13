/**
 * Migrations into and between choudoufu estates (#4806), for chant core's
 * gated migration (`@intentius/chant/state-migration`). A root whose
 * `terraform` block holds a `live` block keeps no state file, so `state
 * pull` and `state push` have nothing to read or write. Ownership is a
 * marker on each live resource (the `tofu-estate` and `tofu-address` tags,
 * `./live-ownership.ts`), so:
 *
 *   moves     between two estates is a retag: `choudoufu live-mv
 *             -from-estate` rewrites the markers of each resource, run in
 *             the root it moves to
 *   backends  from an s3 or local state into an estate is an adoption:
 *             `choudoufu live-import` reads the old state once and stamps
 *             the markers on every resource it verifies; the old state is
 *             left where it was. When the state is the one the root's own
 *             backend block names and the binary's live-import reads that
 *             backend itself, no state is read here: live-import gets no
 *             `-state`, and the proof binds its ratification and the
 *             state's version id
 *
 * The proof is read-only.
 *
 *   moves     `live-mv -dry-run -json` of each retag, run in the root the
 *             resource joins: each one must find the live resource in the
 *             estate it leaves, and a refusal stops the migration. A root
 *             that resources join is not planned first (until the retag
 *             its resources carry another estate's markers, and choudoufu
 *             refuses to plan it). A root they only leave is planned, which
 *             names the instances that leave (its destroys), and every
 *             change it plans must be one of those destroys. The digest
 *             covers the planned changes of each planned root and the live
 *             id of each resource.
 *   backends  `live-import -json` without `-approve`, when the engine's help
 *             names `-json` for a run from a state: its ratification of
 *             every resource instance the old state holds, and the root
 *             planned as if every instance the write would stamp were in
 *             place. Each instance that does not verify (or is not outside
 *             the taggable subset), each undeclared or undetermined one, and
 *             each create, destroy or replace of that plan is a change of
 *             the proof; its in-place updates are listed in the proof's
 *             summary. Under `-approve` the engine plans again and writes
 *             nothing unless that plan has no create, destroy or replace.
 *             The root's `source` binds the old state's location and
 *             version, and the digest of the state (or of its version, read
 *             through the backend) with the dry run's report; under the lock
 *             of that state the engine reads it again and runs the dry run
 *             again. An engine before that prints a text ratification only:
 *             its root is not planned first, each instance that does not
 *             verify or is undeclared is a change of the proof, and `source`
 *             binds the state's digest (or the ratification's) alone.
 *   pairs     `live-import -ids=<file> -json` without `-approve`, for a root
 *             whose state cannot be read: each pair of the root's pairs file
 *             (`pairs v1`, an address and the id its object imports by) is
 *             checked against the configuration and the live object, and the
 *             root is planned as if every pair were marked. Each refused,
 *             missing or unwritten pair is a change of the proof, and so is
 *             each create, destroy or replace that plan shows; its in-place
 *             updates are listed in the proof's summary. The root's `source`
 *             binds the sha256 of the pairs file's bytes and the report. No
 *             state is read and no lock is taken.
 *
 * After the write every root plans and must show no change, which for an
 * adoption is the first plan its root makes. A root adopted from pairs, or
 * from a state the engine planned before the write, may show the in-place
 * updates its proof listed, and nothing else. A retag
 * takes no lock: the markers are on the live resources, which no state lock
 * covers. A write is never rolled back: a root stamped before a later root
 * failed, or whose plan after the write still differs, keeps its markers,
 * and the plan's `detail` names it for the finished line.
 *
 * The product resolves each root's estate (choudoufu's `live-check`) and
 * passes it with the root, and keeps its own report of the write: each
 * `-progress-json` line of a write goes to `progress`, and each root's plan
 * after the write to `verified`.
 *
 * Lifted from terragucci's `migrate-estate.ts` (`planEstateMigration`,
 * `planRetag`, `planAdopt`, `planAdoptFromBackend`, `readsOwnBackend`,
 * `liveImportReadsBackend`, `readSource`, `applyEstateMigration`,
 * `writeEstate`, `liveMv`, `writeRetag`, `liveImport`, `parseRatification`,
 * `stampFailures`) and `takesProgressJson` of its `migrate-progress.ts`, so
 * terragucci deletes them.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { mapLimited } from "@intentius/chant/parallelism";
import type { MigrationCheck, MigrationRootPlan, MigrationStateAt, StateMigrationEngine, StateMigrationResult } from "@intentius/chant/state-migration";
import { DEFAULT_MIGRATE_LOCK, MigrationError, resourceChanges, stateDigest, type BackendMove, type Move } from "./state-migration";
import { planStateCheck, type RootRun } from "./state-ops";
import { declaredBackend, isRefused, isStored, readableStateObject, stateLocation, type LockableState } from "./state/backend";
import { lastLines, runBinary, type BinaryExec, type BinaryIo, type StateFile } from "./state/exec";
import { StateLockedError, takeLocks, type LockOperation } from "./state/locks";
import type { StoreFetch } from "./state/object-store";
import { S3Client } from "./state/s3";
import { stateStore } from "./state/store";
import { stateVersionSource } from "./state/versions";

/** One resource instance a retag moves: its address in both roots, the estates, and the live resource the markers are on. */
export interface Retag {
  address: string;
  from: string;
  to: string;
  from_estate: string;
  to_estate: string;
  live_id: string;
  /** Instances whose identity composes from this one and follow it with no write of their own. */
  followers: string[];
}

/** One resource instance of an adopted state, as `live-import` verified it. */
export interface Stamp {
  root: string;
  estate: string;
  address: string;
  type: string;
  status: string;
  live_id?: string;
}

/**
 * How many roots of an estate migration plan at once, and how many roots
 * take their live-mv dry runs at once. Each root's dry runs go one at a
 * time in its own directory, and every result keeps its place in the order
 * the roots and addresses were given.
 */
export const ESTATE_PARALLELISM = 4;

/** The flag that makes choudoufu's `live-mv` and `live-import` write a JSON line per resource to stderr as each write lands. */
export const PROGRESS_FLAG = "-progress-json";

/** Whether the binary is choudoufu: the one that reads and writes ownership markers. */
export const isEstateBinary = (binary: string): boolean => /(^|\/)choudoufu[^/]*$/.test(binary);

/** One estate root a migration names. */
export interface EstateRootRun extends Omit<RootRun, "exec"> {
  /** The estate choudoufu resolves for the root (its `live-check`, else the live block's own), or the instance's own name. live-import always carries it as `-estate`. */
  estate: string;
  /**
   * The root is one instance of a directory that runs as several, its
   * configuration declaring no estate: `plan` and `live-mv` carry `estate` as
   * `-estate` too. Unset, they run with no `-estate`, as for a root whose
   * configuration names its estate.
   */
  instance?: boolean;
  /** Run `init` first (default), in `initEnv` when given; false for a root another tool initialised. choudoufu refuses `-reconfigure` under a live block, so none is passed. */
  init?: boolean;
  initEnv?: NodeJS.ProcessEnv;
}

export interface EstateMigrationInput {
  /** The migration's name: what its gate is called. */
  name: string;
  /** Resources retagged from one estate to another. */
  moves?: Move[];
  /** States adopted into the estate each root's live block names. */
  backends?: BackendMove[];
  /** Roots with no readable state, each adopted into its estate from a pairs file. A migration takes one of `moves`, `backends` and `pairs`. */
  pairs?: PairsSource[];
  /** Every root the moves or adoptions name. */
  roots: EstateRootRun[];
  /** Where an adoption's copy of the old state and the plans are kept. The caller removes it. */
  work: string;
  exec?: BinaryExec;
  fetch?: StoreFetch;
  /** What the lock of an adopted state says. */
  lock?: LockOperation;
  who?: string;
  log?: (line: string) => void;
  /** Each `-progress-json` line of a write, when the binary takes the flag; answers whether it took the line, which then stays out of the run's output. */
  progress?: (line: string) => boolean;
  /** Each root's plan JSON after the write: the estate as it stands. */
  verified?: (root: string, plan: unknown) => void;
}

/** One root adopted from a pairs file (`pairs v1`, choudoufu's `live-import -ids`). */
export interface PairsSource {
  root: string;
  /** The root's committed pairs file: an absolute path, or one relative to the root's directory. */
  file: string;
}

/** What the proof of a root adopted from pairs found. */
export interface PairsProof {
  root: string;
  /** The pairs file, absolute. */
  file: string;
  /** The pairs file as the request names it: relative to the root's directory. */
  location: string;
  /** `sha256:<hex>` of the pairs file's bytes. */
  file_digest: string;
  /** The digest the root's `source` binds: the file's bytes and the report. */
  digest: string;
  /** The dry run's report, as {@link parseIdsReport} read it. */
  report: IdsReport;
  /** The proof's changes: each refused, missing or unwritten pair, and each create, destroy or replace of the plan. */
  changes: string[];
  /** The plan's in-place updates, which the bar allows and the proof lists. */
  updates: string[];
}

/** A planned estate migration: each root's plan for core, the engine that writes it, and what it writes. */
export interface EstateMigrationPlan {
  change: "retag" | "adopt";
  roots: MigrationRootPlan[];
  engine: StateMigrationEngine;
  /** A retag: each resource instance that changes estate, and the live resource its markers are on. */
  retags: Retag[];
  /** An adoption: each resource instance of the old state, as the live system verified it; from pairs, each pair with its import id as `live_id`. */
  stamps: Stamp[];
  /** An adoption from pairs: each root's proof. Empty otherwise. */
  pairs: PairsProof[];
  /** An adoption from a state whose engine reports it as JSON: each such root's proof, with the plan its dry run made. Empty otherwise, and for a root whose engine prints the text report. */
  states: StateProof[];
  /** How many resources the write touches: each address once, a follower of two leaders too. */
  resources: number;
  /**
   * The finished line's facts this migration adds, for `runStateMigration`'s
   * `detail`: `stamped`, the roots whose markers the write wrote (comma
   * separated), `<root>.stamped`, how many resources it stamped there, and
   * when a stamped root still plans a change after the write, `unverified`
   * (those roots) and `<root>.plan`, the changes it plans. Nothing is rolled
   * back, so these name what a person removes by hand.
   */
  detail: (result: StateMigrationResult) => Record<string, string | number | boolean>;
}

/** What the write did: the roots it stamped, in order, and how many resources in each. */
interface Written {
  stamped: Map<string, number>;
}

const sha = (text: string): string => `sha256:${createHash("sha256").update(text).digest("hex")}`;

type Run = EstateRootRun & { env: NodeJS.ProcessEnv };

/** Run the binary in a root, in its environment, and answer what it printed. */
async function inRoot(exec: BinaryExec, r: Run, args: string[], io?: BinaryIo) {
  return exec(r.binary, args, r.dir, r.env, ...(io ? [io] : []));
}

const helpBy = new WeakMap<BinaryExec, Map<string, Promise<string>>>();

/** A subcommand's `-help`, read once per binary. */
function helpOf(exec: BinaryExec, r: Run, sub: string): Promise<string> {
  let byBinary = helpBy.get(exec);
  if (!byBinary) helpBy.set(exec, (byBinary = new Map()));
  const k = `${r.binary}\u0000${sub}`;
  let got = byBinary.get(k);
  if (!got) {
    got = inRoot(exec, r, [sub, "-help"]).then(
      (x) => x.out,
      () => "",
    );
    byBinary.set(k, got);
  }
  return got;
}

/** Whether the binary's writes take `-progress-json`, from `live-mv -help`. */
export async function takesProgressJson(exec: BinaryExec, r: Pick<Run, "binary" | "dir" | "env" | "root" | "estate">): Promise<boolean> {
  return new RegExp(`(^|\\s)${PROGRESS_FLAG}(\\s|=|$)`, "m").test(await helpOf(exec, r as Run, "live-mv"));
}

/** live-import's help line for `-state` when the command reads the backend block's state with no `-state`. */
const READS_BACKEND = /Defaults to the state the backend\s+block names/;

/** `<address>: <actions>` split back into its parts. */
const parseChange = (c: string): { address: string; actions: string } => {
  const i = c.lastIndexOf(": ");
  return { address: c.slice(0, i), actions: c.slice(i + 2) };
};

/** The instances of a resource address among a plan's changes: the address itself, or it with an instance key. */
const instancesOf = (address: string, changes: string[], actions: string): string[] =>
  changes
    .map(parseChange)
    .filter((c) => c.actions === actions && (c.address === address || c.address.startsWith(`${address}[`)))
    .map((c) => c.address)
    .sort();

// ── live-mv ──────────────────────────────────────────────────────────────

/** What `live-mv -json` prints: the parts a retag reads. */
interface MoveDoc {
  resource?: { live_id?: string };
  followers?: { address?: string }[];
  written?: boolean;
  refusal?: { code?: string; summary?: string; detail?: string } | null;
}

/** `live-mv -json -from-estate` for one instance in the root it moves to; a dry run writes nothing. */
async function liveMv(exec: BinaryExec, r: Run, fromEstate: string, address: string, dry: boolean, io?: BinaryIo): Promise<MoveDoc> {
  const ran = await inRoot(exec, r, ["live-mv", "-no-color", "-json", ...(dry ? ["-dry-run"] : []), ...(io ? [PROGRESS_FLAG] : []), ...(r.instance ? [`-estate=${r.estate}`] : []), `-from-estate=${fromEstate}`, address, address], io);
  let doc: MoveDoc | undefined;
  try {
    doc = JSON.parse(ran.stdout) as MoveDoc;
  } catch {
    doc = undefined;
  }
  const refused = doc?.refusal ? [doc.refusal.summary, doc.refusal.detail].filter(Boolean).join(": ") : undefined;
  if (ran.code !== 0 || !doc || refused) throw new MigrationError(`live-mv ${dry ? "-dry-run " : ""}refuses ${address}: ${refused ?? lastLines(ran.out)}`);
  return doc;
}

// ── live-import ──────────────────────────────────────────────────────────

/** One resource instance of `live-import`'s ratification report. */
export interface RatificationEntry {
  address: string;
  type: string;
  /** The report's group: VERIFIED, DRIFTED, MISSING, UNTAGGABLE, UNADMITTED_TYPE, or UNDECLARED. */
  status: string;
  live_id?: string;
  /** UNDECLARED only: the status the live read gave the instance (VERIFIED, DRIFTED, ...), which the engine prints on the row. */
  live_status?: string;
  /** UNDECLARED only: why the configuration does not declare the address, or why that cannot be told. Empty when the engine printed no reason. */
  reason?: string;
}

/** The group a report lists an instance under when its configuration does not declare the address (or cannot say). Nothing is written for it. */
export const UNDECLARED = "UNDECLARED";

/** The sentence the engine puts between an undeclared instance's reason and the live read it kept. */
const UNDECLARED_SPLIT = " Nothing is written for it.";

/**
 * `live-import`'s ratification report: one entry per resource instance, by
 * status. An engine that checks the configuration lists an instance whose
 * address it does not declare under `UNDECLARED (n)`, with the live status in
 * parentheses after the live id and the reason on the next line; older engines
 * print no such group and the result is the same as before.
 */
export function parseRatification(text: string): RatificationEntry[] {
  const out: RatificationEntry[] = [];
  let status: string | undefined;
  let last: RatificationEntry | undefined;
  for (const line of text.split("\n")) {
    const head = /^([A-Z_]+) \(\d+\) - /.exec(line);
    if (head) {
      status = [...["VERIFIED", "DRIFTED", "MISSING", "UNTAGGABLE", "UNADMITTED_TYPE"], UNDECLARED].includes(head[1]!) ? head[1] : undefined;
      last = undefined;
      continue;
    }
    if (!line.trim()) continue;
    if (status === UNDECLARED) {
      const u = /^ {2}(\S.*?)\s+(\S+)\s+live id: (.*?)(?: \(([A-Z_]+)\))?\s*$/.exec(line);
      if (u && !line.startsWith("   ")) {
        last = { address: u[1]!, type: u[2]!, status, ...(u[3] && u[3] !== "-" ? { live_id: u[3] } : {}), ...(u[4] ? { live_status: u[4] } : {}), reason: "" };
        out.push(last);
        continue;
      }
      const d = /^ {4}(\S.*)$/.exec(line);
      if (d && last) {
        const text = d[1]!.trim();
        const i = text.indexOf(UNDECLARED_SPLIT);
        last.reason = (i >= 0 ? text.slice(0, i) : text).trim();
        continue;
      }
    }
    const row = /^ {2}(\S+)\s+(\S+)\s+live id: (\S+)\s*$/.exec(line);
    if (status && status !== UNDECLARED && row) out.push({ address: row[1]!, type: row[2]!, status, ...(row[3] !== "-" ? { live_id: row[3]! } : {}) });
    if (/eligible for stamping/.test(line)) status = undefined;
  }
  return out;
}

/** The proof's change line for an instance the engine left out as undeclared. */
const undeclaredChange = (e: RatificationEntry): string => `${e.address}: undeclared${e.reason ? `, ${e.reason}` : ""}`;

/** Statuses a stamp makes plan with no change: verified and stamped, or outside the taggable subset and composed from a stamped parent. */
const ADOPTED = ["VERIFIED", "UNTAGGABLE"];

/** `live-import -approve`'s last count line: how many failed. */
export function stampFailures(text: string): number | undefined {
  const m = /(\d+) failed, \d+ skipped\./.exec(text);
  return m ? Number(m[1]) : undefined;
}

// ── live-import -ids ─────────────────────────────────────────────────────

/** The `live_import_ids` version {@link parseIdsReport} reads. */
export const LIVE_IMPORT_IDS_FORMAT = "v1";

/** The record `-approve` writes into the estate's record store for a record-carried pair. */
export interface IdsRecord {
  /** `object` (a record-backed type: the record is the whole object) or `identity` (the object's import id or identity components). */
  kind: string;
  /** The record store, as the configuration's `record_store` block names it. */
  store: string;
  key: string;
  value: string;
  /** What the store holds at `key` now: `none`, or `same` when it already holds this record. */
  existing: string;
}

/** One pair of a `live-import -ids -json` report, and what became of it. */
export interface IdsEntry {
  address: string;
  type: string;
  /** The id the pair imports the object by. */
  id: string;
  /** Where the pair came from, as the pairs file says. */
  from: string;
  /** A ratification status (VERIFIED, DRIFTED, MISSING, UNTAGGABLE, UNADMITTED_TYPE), REFUSED, or one a later engine adds. */
  status: string;
  reason: string;
  identity: string;
  /** What carries the object's ownership after the write: `tags`, `configuration`, `record`, or "" for nothing. */
  carrier: string;
  /** The tags `-approve` writes on the object. */
  tags: Record<string, string>;
  slot_note: string;
  /** The record `-approve` writes for a record-carried pair, or null: a pair with no record is not written. */
  record: IdsRecord | null;
  /** Under `-approve`: STAMPED, ALREADY_STAMPED, RECORDED, SENSITIVITY_RECORDED, ALREADY_RECORDED, FAILED, SKIPPED, or one a later engine adds. */
  outcome?: string;
  outcome_detail?: string;
  /** Under `-approve`, the tags this run wrote. */
  tags_written?: Record<string, string>;
}

/** The root's plan with every instance the write would leave marked in place: the plan of a `-ids` report and of a `-state` one. */
export interface LiveImportPlan {
  ran: boolean;
  error: string;
  creates: string[];
  updates: string[];
  deletes: string[];
  replaces: string[];
}

/** The root's plan with every pair that would be written marked. */
export type IdsPlan = LiveImportPlan;

/** A write's outcome counts, the same in a `-ids` report and a `-state` one. */
export interface StampCounts {
  stamped: number;
  already_stamped: number;
  failed: number;
  skipped: number;
  recorded: number;
  sensitivity_recorded: number;
  already_recorded: number;
}

/** `live-import -ids -json`'s document: the dry run's, or under `-approve` the write's. */
export interface IdsReport {
  estate: string;
  pairs_file: string;
  approve: boolean;
  /** Whether the plan with every written pair marked has no create, destroy or replace. */
  bar_holds: boolean;
  bar_reason: string;
  wrote: boolean;
  /** The engine's counts by name (pairs, refused, missing, would_write, ...). */
  counts: Record<string, number>;
  entries: IdsEntry[];
  plan: IdsPlan;
  /** Under `-approve` with the bar holding: the write's outcomes. */
  stamped?: StampCounts;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) if (typeof x === "string") out[k] = x;
  return out;
};

const idsRecord = (v: unknown): IdsRecord | null => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  return { kind: str(r.kind), store: str(r.store), key: str(r.key), value: str(r.value), existing: str(r.existing) };
};

/**
 * Read `live-import -ids -json`'s document out of its stdout. Fields, counts,
 * statuses and outcomes it does not know are kept or ignored, never refused;
 * a document of another `live_import_ids` version, or no document, throws
 * MigrationError.
 */
/** The JSON document a live-import run printed on stdout, after any lines before it; throws MigrationError when there is none, or it is another version of `key`. */
function liveImportDocument(text: string, key: string, format: string, what: string): Record<string, unknown> {
  let doc: Record<string, unknown> | undefined;
  const trimmed = text.trim();
  for (const candidate of [trimmed, trimmed.slice(Math.max(0, trimmed.search(/^\{/m)))]) {
    try {
      const got = JSON.parse(candidate) as unknown;
      if (got && typeof got === "object" && !Array.isArray(got)) {
        doc = got as Record<string, unknown>;
        break;
      }
    } catch {
      // try the next candidate
    }
  }
  if (!doc || !(key in doc)) throw new MigrationError(`${what} printed no report: ${lastLines(text)}`);
  if (doc[key] !== format) throw new MigrationError(`${what} printed a report of version ${String(doc[key])}; this chant reads ${format}`);
  return doc;
}

const countsOf = (v: unknown): Record<string, number> => {
  const counts: Record<string, number> = {};
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (typeof x === "number") counts[k] = x;
  return counts;
};

const planOf = (v: unknown): LiveImportPlan => {
  const p = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { ran: p.ran === true, error: str(p.error), creates: strs(p.creates), updates: strs(p.updates), deletes: strs(p.deletes), replaces: strs(p.replaces) };
};

const stampedOf = (v: unknown): StampCounts | undefined => {
  if (!v || typeof v !== "object") return undefined;
  const s = v as Record<string, unknown>;
  return { stamped: num(s.stamped), already_stamped: num(s.already_stamped), failed: num(s.failed), skipped: num(s.skipped), recorded: num(s.recorded), sensitivity_recorded: num(s.sensitivity_recorded), already_recorded: num(s.already_recorded) };
};

export function parseIdsReport(text: string): IdsReport {
  const doc = liveImportDocument(text, "live_import_ids", LIVE_IMPORT_IDS_FORMAT, "live-import -ids");
  const counts = countsOf(doc.counts);
  const entries: IdsEntry[] = (Array.isArray(doc.entries) ? doc.entries : [])
    .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
    .map((e) => ({
      address: str(e.address),
      type: str(e.type),
      id: str(e.id),
      from: str(e.from),
      status: str(e.status),
      reason: str(e.reason),
      identity: str(e.identity),
      carrier: str(e.carrier),
      tags: strMap(e.tags),
      slot_note: str(e.slot_note),
      record: idsRecord(e.record),
      ...(str(e.outcome) ? { outcome: str(e.outcome) } : {}),
      ...(str(e.outcome_detail) ? { outcome_detail: str(e.outcome_detail) } : {}),
      ...(e.tags_written && typeof e.tags_written === "object" ? { tags_written: strMap(e.tags_written) } : {}),
    }));
  const stamped = stampedOf(doc.stamped);
  return {
    estate: str(doc.estate),
    pairs_file: str(doc.pairs_file),
    approve: doc.approve === true,
    bar_holds: doc.bar_holds === true,
    bar_reason: str(doc.bar_reason),
    wrote: doc.wrote === true,
    counts,
    entries,
    plan: planOf(doc.plan),
    ...(stamped ? { stamped } : {}),
  };
}

/** The plan's part of a proof, shared by `-ids` and `-state` reports: a plan that did not run, each create, destroy and replace, and a bar that fails with none of those. */
function planProofChanges(root: string, report: { plan: LiveImportPlan; bar_holds: boolean; bar_reason: string }): string[] {
  const changes: string[] = [];
  const p = report.plan;
  if (!p.ran) changes.push(reasoned(root, "no plan was made", p.error));
  for (const a of p.creates) changes.push(`${a}: create`);
  for (const a of p.deletes) changes.push(`${a}: delete`);
  for (const a of p.replaces) changes.push(`${a}: replace`);
  if (!report.bar_holds && p.ran && p.creates.length + p.deletes.length + p.replaces.length === 0) changes.push(reasoned(root, "the bar does not hold", report.bar_reason));
  return changes;
}

/** Statuses of a pair whose object was read and checked: what a carrier may carry. Any other status, a later engine's included, is a pair not written. */
const PAIR_CHECKED = ["VERIFIED", "DRIFTED", "UNTAGGABLE"];

/** What carries a checked pair's ownership after the write. */
const PAIR_CARRIERS = ["tags", "configuration", "record"];

/** Whether the write will carry the pair: a checked pair whose carrier is tags or configuration, or `record` with a record the engine seeds. */
const pairWritten = (e: IdsEntry): boolean => PAIR_CHECKED.includes(e.status) && PAIR_CARRIERS.includes(e.carrier) && (e.carrier !== "record" || e.record !== null);

const reasoned = (address: string, what: string, reason: string): string => `${address}: ${what}${reason ? `, ${reason}` : ""}`;

/**
 * The proof's changes of a dry-run report: each refused pair
 * (`<address>: refused, <reason>`), each missing one, each one no carrier
 * takes (an unadmitted type, a status this chant does not know), a plan that
 * did not run, and each create, destroy and replace of the plan. Its
 * in-place updates are allowed, and come back as `updates`.
 */
export function idsProofChanges(root: string, report: IdsReport): { changes: string[]; updates: string[] } {
  const changes: string[] = [];
  for (const e of report.entries) {
    if (e.status === "REFUSED") changes.push(reasoned(e.address, "refused", e.reason));
    else if (e.status === "MISSING") changes.push(reasoned(e.address, "missing", e.reason));
    else if (!pairWritten(e)) changes.push(reasoned(e.address, `not written, ${e.status.toLowerCase().replace(/_/g, " ") || "no status"}`, e.reason));
  }
  changes.push(...planProofChanges(root, report));
  return { changes, updates: [...report.plan.updates] };
}

/** What the request binds of a dry-run report: everything but where the file was read from and the write's own fields. */
const boundIdsReport = (r: IdsReport) => ({
  estate: r.estate,
  bar_holds: r.bar_holds,
  bar_reason: r.bar_reason,
  counts: r.counts,
  entries: r.entries.map(({ outcome: _o, outcome_detail: _d, tags_written: _t, ...e }) => e),
  plan: r.plan,
});

/** The digest a pairs root's `source` binds: the pairs file's bytes and the dry run's report. */
const pairsDigest = (fileDigest: string, report: IdsReport): string => sha(JSON.stringify({ pairs: fileDigest, report: boundIdsReport(report) }));

/** Exit status of an engine that ran the gate, held the bar and wrote, but had a write end FAILED; the report is complete on stdout. */
const WRITE_FAILED_EXIT = 2;

/** `live-import -ids -json` in a root; `-approve` with `write`. Exits 0 whenever the file parsed and the gate ran; with `write`, 2 means some writes failed and the report is read as on 0, so the caller names them. Any other non-zero exit is fatal. */
async function liveImportIds(exec: BinaryExec, r: Run, file: string, write: boolean, io?: BinaryIo): Promise<IdsReport> {
  const ran = await inRoot(exec, r, ["live-import", "-no-color", `-ids=${file}`, `-estate=${r.estate}`, "-json", ...(write ? ["-approve"] : []), ...(io ? [PROGRESS_FLAG] : [])], io);
  if (ran.code !== 0 && !(write && ran.code === WRITE_FAILED_EXIT)) throw new MigrationError(`live-import -ids ${write ? "could not stamp" : "could not check"} the pairs of ${r.root}: ${lastLines(ran.out)}`);
  return parseIdsReport(ran.stdout);
}

/** A pairs file's bytes, hashed; null when it cannot be read. */
function fileDigest(file: string): string | null {
  try {
    return `sha256:${createHash("sha256").update(readFileSync(file)).digest("hex")}`;
  } catch {
    return null;
  }
}

const idsSummary = (report: IdsReport, updates: string[]): string => {
  const checked = report.entries.filter(pairWritten).length;
  const n = report.entries.length;
  return `live-import -ids: ${checked} of ${n} pair${n === 1 ? "" : "s"} verified${updates.length ? `; the plan updates ${updates.length} in place: ${updates.join(", ")}` : ""}`;
};

/** live-import in a root: of the state file `state`, or with none, of the state the root's backend block names. `-approve` with `write`; there exit 2 means some writes failed, and the report is returned as on 0 for `stampFailures` to read. Any other non-zero exit is fatal. */
async function liveImport(exec: BinaryExec, r: Run, state: string | undefined, write: boolean, io?: BinaryIo): Promise<string> {
  const ran = await inRoot(exec, r, ["live-import", "-no-color", ...(state ? [`-state=${resolve(state)}`] : []), `-estate=${r.estate}`, ...(write ? ["-approve"] : []), ...(io ? [PROGRESS_FLAG] : [])], io);
  if (ran.code !== 0 && !(write && ran.code === WRITE_FAILED_EXIT)) throw new MigrationError(`live-import ${write ? "could not stamp" : "could not verify"} ${state ? state.replace(/^.*\//, "") : "the state its backend block names"}: ${lastLines(ran.out)}`);
  return ran.stdout;
}

const ratificationSummary = (entries: { status: string }[]): string => {
  const verified = entries.filter((e) => ADOPTED.includes(e.status)).length;
  return `live-import: ${verified} of ${entries.length} resource instance${entries.length === 1 ? "" : "s"} verified`;
};

// ── live-import -state -json ─────────────────────────────────────────────

/** The `live_import_state` version {@link parseStateReport} reads. */
export const LIVE_IMPORT_STATE_FORMAT = "v1";

/** One state instance of a `live-import -json` report from a state, and what became of it. */
export interface StateEntry {
  address: string;
  type: string;
  /** The live read's verdict: VERIFIED, DRIFTED, MISSING, UNTAGGABLE, UNADMITTED_TYPE, or one a later engine adds. An undeclared entry keeps it. */
  status: string;
  /** "" when the engine names none. */
  live_id: string;
  detail: string;
  /** Each attribute that differs from the state, as `name (state -> live)`. */
  drifted: string[];
  /** "" for a declared address, `undeclared` when no block declares it, `undetermined` when the configuration cannot say. Nothing is written for either. */
  undeclared: string;
  /** Whether the bar's plan held the instance in place. */
  in_plan: boolean;
  /** Under `-approve` with the bar holding: STAMPED, ALREADY_STAMPED, RECORDED, SENSITIVITY_RECORDED, ALREADY_RECORDED, FAILED, SKIPPED, or one a later engine adds. */
  outcome?: string;
  outcome_detail?: string;
}

/** `live-import -json`'s document for a run from a state (`-state`, or the state the backend block names): the dry run's, or under `-approve` the write's. */
export interface StateReport {
  estate: string;
  /** The `-state` file, or the backend the state was read through. */
  state_path: string;
  approve: boolean;
  /** Whether the root's plan, with every instance the write would leave stamped or recorded in place, has no create, destroy or replace. `-approve` writes nothing unless it does. */
  bar_holds: boolean;
  bar_reason: string;
  wrote: boolean;
  /** The engine's counts by name (instances, verified, drifted, missing, untaggable, unadmitted_type, undeclared, eligible, ...). */
  counts: Record<string, number>;
  entries: StateEntry[];
  plan: LiveImportPlan;
  /** Under `-approve` with the bar holding: the write's outcomes. */
  stamped?: StampCounts;
  /** Under `-approve` with the bar holding: how many identity records were written. */
  identities_recorded?: number;
}

/**
 * Read `live-import -json`'s document for a run from a state out of its
 * stdout. Fields, counts, statuses and outcomes it does not know are kept or
 * ignored, never refused; a document of another `live_import_state` version,
 * or no document, throws MigrationError.
 */
export function parseStateReport(text: string): StateReport {
  const doc = liveImportDocument(text, "live_import_state", LIVE_IMPORT_STATE_FORMAT, "live-import");
  const entries: StateEntry[] = (Array.isArray(doc.entries) ? doc.entries : [])
    .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
    .map((e) => ({
      address: str(e.address),
      type: str(e.type),
      status: str(e.status),
      live_id: str(e.live_id),
      detail: str(e.detail),
      drifted: strs(e.drifted),
      undeclared: str(e.undeclared),
      in_plan: e.in_plan === true,
      ...(str(e.outcome) ? { outcome: str(e.outcome) } : {}),
      ...(str(e.outcome_detail) ? { outcome_detail: str(e.outcome_detail) } : {}),
    }));
  const stamped = stampedOf(doc.stamped);
  return {
    estate: str(doc.estate),
    state_path: str(doc.state_path),
    approve: doc.approve === true,
    bar_holds: doc.bar_holds === true,
    bar_reason: str(doc.bar_reason),
    wrote: doc.wrote === true,
    counts: countsOf(doc.counts),
    entries,
    plan: planOf(doc.plan),
    ...(stamped ? { stamped } : {}),
    ...(typeof doc.identities_recorded === "number" ? { identities_recorded: doc.identities_recorded } : {}),
  };
}

/** Why the engine writes nothing for an undeclared entry: its detail up to the sentence that says so. */
const undeclaredReason = (detail: string): string => {
  const i = detail.indexOf(UNDECLARED_SPLIT);
  return (i >= 0 ? detail.slice(0, i) : detail).trim();
};

/**
 * The proof's changes of a dry-run report from a state: each undeclared or
 * undetermined instance (`<address>: undeclared, <reason>`), each declared
 * one that does not verify (`<address>: missing`, as the text report's proof
 * names it), a plan that did not run, and each create, destroy and replace of
 * the plan. Its in-place updates are allowed, and come back as `updates`.
 */
export function stateProofChanges(root: string, report: StateReport): { changes: string[]; updates: string[] } {
  const changes: string[] = [];
  for (const e of report.entries) {
    if (e.undeclared) changes.push(reasoned(e.address, e.undeclared, undeclaredReason(e.detail)));
    else if (!ADOPTED.includes(e.status)) changes.push(`${e.address}: ${e.status.toLowerCase().replace("_", " ")}`);
  }
  changes.push(...planProofChanges(root, report));
  return { changes, updates: [...report.plan.updates] };
}

/** What the request binds of a dry-run report from a state: everything but where the state was read from and the write's own fields. */
const boundStateReport = (r: StateReport) => ({
  estate: r.estate,
  bar_holds: r.bar_holds,
  bar_reason: r.bar_reason,
  counts: r.counts,
  entries: r.entries.map(({ outcome: _o, outcome_detail: _d, ...e }) => e),
  plan: r.plan,
});

/** live-import's help usage line for a run from a state when it takes `-json`. An engine before it refuses `-json` without `-ids`. */
const STATE_JSON = /live-import \[-state=PATH\][^\n]*\[-json\]/;

/** What an engine that does not take `-json` with `-state` answers when given it. */
const STATE_JSON_REFUSED = /-json without -ids|flag provided but not defined: -json/;

/** `live-import -json` from a state, the file `state` or with none the state the root's backend block names; `-approve` with `write`. Exits 0 whenever the state was read and the bar was checked. */
async function liveImportState(exec: BinaryExec, r: Run, state: string | undefined, write: boolean, io?: BinaryIo): Promise<{ report: StateReport } | { refused: string }> {
  const ran = await inRoot(exec, r, ["live-import", "-no-color", ...(state ? [`-state=${resolve(state)}`] : []), `-estate=${r.estate}`, "-json", ...(write ? ["-approve"] : []), ...(io ? [PROGRESS_FLAG] : [])], io);
  if (ran.code !== 0) {
    if (STATE_JSON_REFUSED.test(ran.out)) return { refused: lastLines(ran.out) };
    throw new MigrationError(`live-import ${write ? "could not stamp" : "could not verify"} ${state ? state.replace(/^.*\//, "") : "the state its backend block names"}: ${lastLines(ran.out)}`);
  }
  return { report: parseStateReport(ran.stdout) };
}

/** {@link liveImportState} where the plan already found the engine takes `-json`: a refusal now is an error. */
async function liveImportStateJson(exec: BinaryExec, r: Run, state: string | undefined, write: boolean, io?: BinaryIo): Promise<StateReport> {
  const got = await liveImportState(exec, r, state, write, io);
  if ("refused" in got) throw new MigrationError(`live-import refused -json in ${r.root}, which it took when the migration was planned: ${got.refused}`);
  return got.report;
}

const stateSummary = (report: StateReport, updates: string[]): string => {
  const verified = report.entries.filter((e) => !e.undeclared && ADOPTED.includes(e.status)).length;
  const n = report.entries.length;
  return `live-import: ${verified} of ${n} resource instance${n === 1 ? "" : "s"} verified${updates.length ? `; the plan updates ${updates.length} in place: ${updates.join(", ")}` : ""}`;
};

/** The digest a state adoption's `source` binds on the JSON path: the state's own (or its version id, read through the backend) and the dry run's report. */
const stateReportDigest = (report: StateReport, at: { state?: string; version?: string }): string => sha(JSON.stringify({ ...(at.state ? { state: at.state } : {}), ...(at.version ? { version: at.version } : {}), report: boundStateReport(report) }));

/** The digest an adoption read from the backend binds: the ratification's entries, each with its live id, and the state's version id. */
const ratificationDigest = (entries: ReturnType<typeof parseRatification>, version?: string): string => sha(JSON.stringify({ entries, ...(version ? { version } : {}) }));

/** An adopted state's version id now, when its store keeps versions. */
async function versionOf(o: LockableState, fetchFn: StoreFetch | undefined): Promise<string | undefined> {
  if (o.backend === "local") return undefined;
  const src = stateVersionSource(o, fetchFn, { pin: false });
  if ("refused" in src) return undefined;
  return (await src.current()).versionId;
}

/** An adopted state now: its text, parsed, and its version id when the bucket keeps versions. s3 and local are read; another backend holds none here. */
async function readAdopted(o: LockableState, dir: string, fetchFn: StoreFetch | undefined): Promise<{ text: string; state: StateFile; version?: string } | undefined> {
  let text: string | undefined;
  let version: string | undefined;
  if (o.backend === "s3") {
    version = await versionOf(o, fetchFn);
    const client = new S3Client(o.target, fetchFn);
    text = version ? await client.readVersion(o.key, version) : await client.get(o.key);
  } else if (o.backend === "local") {
    try {
      text = readFileSync(resolve(dir, o.path), "utf-8");
    } catch {
      text = undefined;
    }
  }
  if (!text?.trim()) return undefined;
  let state: StateFile;
  try {
    state = JSON.parse(text) as StateFile;
  } catch {
    throw new MigrationError(`${stateLocation(o)} is not a state`);
  }
  if (!Array.isArray(state.resources)) state.resources = [];
  return { text, state, ...(version ? { version } : {}) };
}

// ── planning ─────────────────────────────────────────────────────────────

interface Adopt {
  root: string;
  /** The copy of the old state handed to live-import as `-state`; absent when live-import reads the root's backend itself. */
  state?: string;
  source: LockableState;
  /** The engine took `-json` with its state: the plan's dry run was read as a {@link StateReport}, and the source and the write read it the same way. */
  json: boolean;
}

/** What the proof of a root adopted from a state found, when the engine reports it as JSON. */
export interface StateProof {
  root: string;
  /** The dry run's report, as {@link parseStateReport} read it. */
  report: StateReport;
  /** The proof's changes: each instance not verified, each undeclared or undetermined one, and each create, destroy or replace of the plan. */
  changes: string[];
  /** The plan's in-place updates, which the bar allows and the proof lists. */
  updates: string[];
}

/**
 * Plan a migration whose roots are choudoufu estates: a retag for `moves`,
 * an adoption for `backends`. Throws MigrationError for a binary that is not
 * choudoufu, a retag a dry run refuses, and a state that cannot be adopted.
 */
export async function planEstateMigration(input: EstateMigrationInput): Promise<EstateMigrationPlan> {
  const exec = input.exec ?? runBinary;
  const log = input.log ?? (() => {});
  const kinds = [input.moves, input.backends, input.pairs].filter((k) => !!k?.length).length;
  if (kinds !== 1) throw new MigrationError(`migration ${input.name}: give it moves, backends or pairs, one of the three`);
  if (input.pairs?.length) {
    const twice = [...new Set(input.pairs.map((p) => p.root).filter((root, i, all) => all.indexOf(root) !== i))];
    if (twice.length > 0) throw new MigrationError(`migration ${input.name}: ${twice.join(", ")} ${twice.length === 1 ? "is" : "are"} named twice under pairs; a root adopts from one pairs file`);
  }
  const byName = new Map(input.roots.map((r) => [r.root, { ...r, env: r.env ?? process.env }] as const));
  const named = [...new Set(input.moves?.length ? input.moves.flatMap((x) => [x.from, x.to]) : input.backends?.length ? input.backends.map((b) => b.root) : input.pairs!.map((p) => p.root))].sort();
  const missing = named.filter((n) => !byName.has(n));
  if (missing.length > 0) throw new MigrationError(`migration ${input.name}: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not among its roots`);
  const runs = new Map(named.map((n) => [n, byName.get(n)!] as const));
  for (const r of runs.values()) {
    if (!isEstateBinary(r.binary)) throw new MigrationError(`migration ${input.name} cannot run: its roots keep their resources under live markers, which only choudoufu reads, and ${r.root} runs ${r.binary}`);
    if (r.init === false) continue;
    const init = await exec(r.binary, ["init", "-input=false", "-no-color"], r.dir, r.initEnv ?? r.env);
    if (init.code !== 0) throw new MigrationError(`init in ${r.root} failed: ${lastLines(init.out)}`);
  }
  // `estate` reaches plan as `-estate` only for an instance; a root whose configuration names its estate plans with none.
  const plan = ({ estate, instance, ...r }: Run, tag: string): Promise<{ check: MigrationCheck; json: unknown }> =>
    planStateCheck({ ...r, ...(instance ? { estate } : {}), exec, planFile: join(input.work, `${tag}.tfplan`) }).then((read) => ({ check: { changes: resourceChanges(read.json), summary: read.summary }, json: read.json }));

  if (input.backends?.length) return planAdopt(input, runs, exec, log, plan);
  if (input.pairs?.length) return planPairs(input, runs, exec, log, plan);

  // A root resources join is not planned before the retag: their live objects carry another estate's markers until then.
  const joining = new Set(input.moves!.map((x) => x.to));
  const planned = named.filter((r) => !joining.has(r));
  const got = await mapLimited(planned, ESTATE_PARALLELISM, (root) => plan(runs.get(root)!, `estate-${named.indexOf(root)}`));
  const plans = new Map(planned.map((r, i) => [r, got[i]!.check] as const));

  type Slot = { problem: string } | { mv: Move; inst: string; fromEstate: string; toEstate: string; result?: { doc: MoveDoc } | { problem: string } };
  const slots: Slot[] = [];
  for (const mv of input.moves!) {
    const fromEstate = runs.get(mv.from)!.estate;
    const toEstate = runs.get(mv.to)!.estate;
    if (fromEstate === toEstate) {
      slots.push({ problem: `${mv.from} and ${mv.to} are both estate ${fromEstate}; a move inside one estate is a moved block` });
      continue;
    }
    for (const address of mv.addresses) {
      if (/(^|\.)module\.[A-Za-z_][\w-]*$/.test(address)) {
        slots.push({ problem: `${address} is a module call; a retag names each resource in it` });
        continue;
      }
      // A root that is not planned (it takes resources too) names no instances: the address moves as the file names it.
      const source = plans.get(mv.from);
      const instances = source ? instancesOf(address, source.changes, "delete") : [address];
      if (instances.length === 0) {
        slots.push({ problem: `${address}: the plan of ${mv.from} does not destroy it, so estate ${fromEstate} holds no live resource it leaves` });
        continue;
      }
      for (const inst of instances) slots.push({ mv, inst, fromEstate, toEstate });
    }
  }
  const runsOf = slots.filter((x): x is Extract<Slot, { inst: string }> => "inst" in x);
  const byRoot = new Map<string, typeof runsOf>();
  for (const r of runsOf) byRoot.set(r.mv.to, [...(byRoot.get(r.mv.to) ?? []), r]);
  await mapLimited([...byRoot.entries()], ESTATE_PARALLELISM, async ([to, theirs]) => {
    for (const r of theirs) {
      try {
        r.result = { doc: await liveMv(exec, runs.get(to)!, r.fromEstate, r.inst, true) };
      } catch (e) {
        r.result = { problem: (e as Error).message };
      }
    }
  });
  const problems: string[] = [];
  const retags: Retag[] = [];
  for (const x of slots) {
    if ("problem" in x) {
      problems.push(x.problem);
      continue;
    }
    const result = x.result!;
    if ("problem" in result) {
      problems.push(result.problem);
      continue;
    }
    if (!result.doc.resource?.live_id) {
      problems.push(`live-mv -dry-run names no live resource for ${x.inst}`);
      continue;
    }
    const followers = (result.doc.followers ?? []).map((f) => f.address).filter((a): a is string => typeof a === "string").sort();
    retags.push({ address: x.inst, from: x.mv.from, to: x.mv.to, from_estate: x.fromEstate, to_estate: x.toEstate, live_id: result.doc.resource.live_id, followers });
    log(`${x.inst}: ${result.doc.resource.live_id} moves from estate ${x.fromEstate} to estate ${x.toEstate}${followers.length ? `, with ${followers.join(", ")}` : ""}`);
  }
  if (problems.length > 0) throw new MigrationError(`migration ${input.name}:\n  ${problems.join("\n  ")}`);
  const roots: MigrationRootPlan[] = [];
  for (const root of named) {
    const estate = runs.get(root)!.estate;
    const leaving = retags.filter((t) => t.from === root);
    const joins = retags.filter((t) => t.to === root);
    const accounted = new Set(leaving.flatMap((t) => [t.address, ...t.followers].map((a) => `${a}: delete`)));
    const p = plans.get(root);
    const ids = (ts: Retag[]) => ts.map((t) => ({ address: t.address, live_id: t.live_id, followers: t.followers }));
    roots.push({
      root,
      location: `estate ${estate}`,
      before: { digest: sha(JSON.stringify({ estate, ...(p ? { changes: [...p.changes].sort() } : {}), leaving: ids(leaving), joining: ids(joins) })) },
      after: { digest: sha(JSON.stringify({ estate, changes: [] })) },
      // A joining root has no plan before the retag: its dry runs are its proof, and each one that refused stopped the migration above.
      proof: p ? { changes: p.changes.filter((c) => !accounted.has(c)), summary: p.summary } : { changes: [], summary: `live-mv -dry-run: ${joins.length === 1 ? "1 resource found in the estate it leaves" : `${joins.length} resources found in the estates they leave`}` },
    });
  }
  const resources = new Set(retags.flatMap((t) => [t.address, ...t.followers])).size;
  return withWrite("retag", roots, retags, [], [], [], resources, input, runs, exec, plan, [], []);
}

/** The plan with its engine and its `detail`, which share what the write did. */
function withWrite(
  change: EstateMigrationPlan["change"],
  roots: MigrationRootPlan[],
  retags: Retag[],
  stamps: Stamp[],
  pairs: PairsProof[],
  states: StateProof[],
  resources: number,
  input: EstateMigrationInput,
  runs: Map<string, Run>,
  exec: BinaryExec,
  plan: (r: Run, tag: string) => Promise<{ check: MigrationCheck; json: unknown }>,
  adopts: Adopt[],
  ids: PairsProof[],
): EstateMigrationPlan {
  const written: Written = { stamped: new Map() };
  return {
    change,
    roots,
    retags,
    stamps,
    pairs,
    states,
    resources,
    engine: estateEngine(input, runs, exec, plan, roots, { retags, adopts, ids, states }, written),
    detail: (result) => writtenFacts(written, result),
  };
}

/** The finished line's facts of what the write stamped, and of each stamped root that still plans a change. */
function writtenFacts(written: Written, result: StateMigrationResult): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (written.stamped.size === 0) return out;
  out.stamped = [...written.stamped.keys()].join(",");
  for (const [root, n] of written.stamped) out[`${root}.stamped`] = n;
  const unverified = result.roots.filter((r) => written.stamped.has(r.root) && (r.verify?.changes.length ?? 0) > 0);
  if (unverified.length > 0) {
    out.unverified = unverified.map((r) => r.root).join(",");
    for (const r of unverified) out[`${r.root}.plan`] = r.verify!.changes.join("; ").slice(0, 400);
  }
  return out;
}

async function planAdopt(input: EstateMigrationInput, runs: Map<string, Run>, exec: BinaryExec, log: (line: string) => void, plan: (r: Run, tag: string) => Promise<{ check: MigrationCheck; json: unknown }>): Promise<EstateMigrationPlan> {
  const roots: MigrationRootPlan[] = [];
  const stamps: Stamp[] = [];
  const adopts: Adopt[] = [];
  const states: StateProof[] = [];
  for (const [i, b] of input.backends!.entries()) {
    const r = runs.get(b.root)!;
    const o = readableStateObject(r.dir, r.env, { type: b.from.backend, config: b.from.config });
    if (isRefused(o)) throw new MigrationError(`migration ${input.name} cannot run: the backend ${b.root} adopts from: ${o.reason}`);
    if (o.backend === "s3" && !o.lockfile) throw new MigrationError(`migration ${input.name} cannot run: the backend ${b.root} adopts from: its s3 backend takes no lock file (use_lockfile = true), so a migration could not hold its lock`);
    if (o.backend !== "s3" && o.backend !== "local") throw new MigrationError(`migration ${input.name} cannot run: the backend ${b.root} adopts from is ${o.backend}; an adoption reads s3 and local states`);
    const location = stateLocation(o)!;
    const ownBackend = await readsOwnBackend(o, r, exec);
    const version = ownBackend ? await versionOf(o, input.fetch).catch(() => undefined) : undefined;
    const read = ownBackend ? undefined : await readAdopted(o, r.dir, input.fetch);
    if (!ownBackend && !read) throw new MigrationError(`migration ${input.name}: ${location} holds no state of ${b.root} to adopt`);
    const path = read ? join(input.work, `adopt-${i}.tfstate`) : undefined;
    if (read) writeFileSync(path!, read.text);
    if (ownBackend) log(`${b.root}: live-import read ${location} through the root's backend block`);

    // An engine whose help names -json for a run from a state plans the root before the write; one that refuses -json there takes the text report.
    const json = STATE_JSON.test(await helpOf(exec, r, "live-import")) ? await liveImportState(exec, r, path, false) : undefined;
    if (json && "report" in json) {
      const report = json.report;
      const { changes, updates } = stateProofChanges(b.root, report);
      states.push({ root: b.root, report, changes, updates });
      adopts.push({ root: b.root, ...(path ? { state: path } : {}), source: o, json: true });
      const at = read ? { state: stateDigest(read.state) } : { ...(version ? { version } : {}) };
      const sourceVersion = read ? read.version : version;
      // An undeclared or undetermined instance is shown in the proof and never stamped.
      for (const e of report.entries.filter((x) => !x.undeclared)) stamps.push({ root: b.root, estate: r.estate, address: e.address, type: e.type, status: e.status, ...(e.live_id ? { live_id: e.live_id } : {}) });
      const summary = stateSummary(report, updates);
      roots.push({
        root: b.root,
        location: `estate ${r.estate}`,
        before: { digest: sha(JSON.stringify({ estate: r.estate, report: boundStateReport(report) })) },
        after: { digest: sha(JSON.stringify({ estate: r.estate, changes: [] })) },
        source: { location, ...(sourceVersion ? { version_id: sourceVersion } : {}), digest: stateReportDigest(report, at) },
        proof: { changes, summary },
      });
      log(`${b.root}: ${summary}${changes.length ? `; the proof shows ${changes.length} change${changes.length === 1 ? "" : "s"}: ${changes.join("; ")}` : ", so the stamp adopts each one"}`);
      continue;
    }
    if (json && "refused" in json) log(`${b.root}: live-import takes no -json from a state here, so its text report is read and the root is not planned before the write`);

    let entries: ReturnType<typeof parseRatification>;
    let source: { version_id?: string; digest: string };
    if (ownBackend) {
      entries = parseRatification(await liveImport(exec, r, undefined, false));
      source = { ...(version ? { version_id: version } : {}), digest: ratificationDigest(entries, version) };
      adopts.push({ root: b.root, source: o, json: false });
    } else {
      const report = await liveImport(exec, r, path, false);
      entries = parseRatification(report);
      if (entries.length === 0 && read!.state.resources.some((x) => x.mode === "managed")) throw new MigrationError(`migration ${input.name}: live-import printed no ratification for ${b.root}: ${lastLines(report)}`);
      source = { ...(read!.version ? { version_id: read!.version } : {}), digest: stateDigest(read!.state) };
      adopts.push({ root: b.root, state: path, source: o, json: false });
    }
    const unverified = entries.filter((e) => !ADOPTED.includes(e.status)).map((e) => (e.status === UNDECLARED ? undeclaredChange(e) : `${e.address}: ${e.status.toLowerCase().replace("_", " ")}`));
    // An undeclared instance is shown in the proof and never stamped: the engine reports it SKIPPED, which stampFailures does not count.
    for (const e of entries.filter((x) => x.status !== UNDECLARED)) stamps.push({ root: b.root, estate: r.estate, ...e });
    roots.push({
      root: b.root,
      location: `estate ${r.estate}`,
      before: { digest: sha(JSON.stringify({ estate: r.estate, entries })) },
      after: { digest: sha(JSON.stringify({ estate: r.estate, changes: [] })) },
      source: { location, ...source },
      proof: { changes: unverified, summary: ratificationSummary(entries) },
    });
    log(`${b.root}: ${entries.length - unverified.length} of ${entries.length} resource instances in ${location} verify against the live system${unverified.length ? `; ${unverified.length} do${unverified.length === 1 ? "es" : ""} not: ${unverified.join(", ")}` : ", so the stamp adopts each one"}`);
  }
  return withWrite("adopt", roots, [], stamps, [], states, stamps.length, input, runs, exec, plan, adopts, []);
}

/**
 * An adoption from pairs files: each root's `live-import -ids -json` dry run
 * is its proof. No state is read and no lock is taken; the root's `source`
 * binds the pairs file's bytes and the report, and is read again under the
 * write.
 */
async function planPairs(input: EstateMigrationInput, runs: Map<string, Run>, exec: BinaryExec, log: (line: string) => void, plan: (r: Run, tag: string) => Promise<{ check: MigrationCheck; json: unknown }>): Promise<EstateMigrationPlan> {
  const roots: MigrationRootPlan[] = [];
  const stamps: Stamp[] = [];
  const proofs: PairsProof[] = [];
  for (const p of input.pairs!) {
    const r = runs.get(p.root)!;
    const file = isAbsolute(p.file) ? p.file : resolve(r.dir, p.file);
    const location = relative(r.dir, file).split(sep).join("/") || file;
    const bytes = fileDigest(file);
    if (bytes === null) throw new MigrationError(`migration ${input.name} cannot run: the pairs file of ${p.root}, ${location}, cannot be read`);
    const report = await liveImportIds(exec, r, file, false);
    const { changes, updates } = idsProofChanges(p.root, report);
    const digest = pairsDigest(bytes, report);
    proofs.push({ root: p.root, file, location, file_digest: bytes, digest, report, changes, updates });
    for (const e of report.entries) stamps.push({ root: p.root, estate: r.estate, address: e.address, type: e.type, status: e.status, ...(e.id ? { live_id: e.id } : {}) });
    roots.push({
      root: p.root,
      location: `estate ${r.estate}`,
      before: { digest: sha(JSON.stringify({ estate: r.estate, pairs: bytes, report: boundIdsReport(report) })) },
      after: { digest: sha(JSON.stringify({ estate: r.estate, changes: [] })) },
      source: { location, digest },
      proof: { changes, summary: idsSummary(report, updates) },
    });
    log(`${p.root}: ${idsSummary(report, updates)}${changes.length ? `; the proof shows ${changes.length} change${changes.length === 1 ? "" : "s"}: ${changes.join("; ")}` : ""}`);
  }
  const tagged = proofs.reduce((n, x) => n + x.report.entries.filter((e) => (e.carrier === "tags" || e.carrier === "record") && pairWritten(e)).length, 0);
  return withWrite("adopt", roots, [], stamps, proofs, [], tagged, input, runs, exec, plan, [], proofs);
}

/**
 * Whether live-import reads the adopted state itself: the migration adopts
 * from the backend the root's own backend block names (ignored under the
 * live block), and the binary's live-import reads that backend.
 */
async function readsOwnBackend(source: LockableState, r: Run, exec: BinaryExec): Promise<boolean> {
  const own = declaredBackend(r.dir, { env: r.env, binary: r.binary });
  if (!own || own.type === "cloud") return false;
  const at = readableStateObject(r.dir, r.env, own);
  if (isRefused(at) || stateLocation(at) !== stateLocation(source)) return false;
  return READS_BACKEND.test(await helpOf(exec, r, "live-import"));
}

// ── the write ────────────────────────────────────────────────────────────

function estateEngine(
  input: EstateMigrationInput,
  runs: Map<string, Run>,
  exec: BinaryExec,
  plan: (r: Run, tag: string) => Promise<{ check: MigrationCheck; json: unknown }>,
  roots: MigrationRootPlan[],
  e: { retags: Retag[]; adopts: Adopt[]; ids: PairsProof[]; states: StateProof[] },
  written: Written,
): StateMigrationEngine {
  const log = input.log ?? (() => {});
  const idsOf = new Map(e.ids.map((p) => [p.root, p] as const));
  /** The in-place updates each root's proof listed: a pairs root's, and a state root's whose engine planned it before the write. */
  const listedUpdates = new Map<string, string[]>([...e.ids.map((p) => [p.root, p.updates] as const), ...e.states.map((x) => [x.root, x.updates] as const)]);
  const planned = new Map(roots.map((r) => [r.root, r] as const));
  let afterPlans: Promise<Map<string, MigrationCheck>> | undefined;
  /** Every root's plan after the write, ESTATE_PARALLELISM at once; `verified` sees them in the roots' order. */
  const planAll = (): Promise<Map<string, MigrationCheck>> =>
    (afterPlans ??= mapLimited(roots, ESTATE_PARALLELISM, (r, i) => plan(runs.get(r.root)!, `estate-${i}-verify`)).then((got) => {
      const out = new Map<string, MigrationCheck>();
      for (const [i, r] of roots.entries()) {
        input.verified?.(r.root, got[i]!.json);
        out.set(r.root, got[i]!.check);
      }
      return out;
    }));
  const io = async (r: Run): Promise<BinaryIo | undefined> => (input.progress && (await takesProgressJson(exec, r)) ? { stderr: input.progress } : undefined);
  return {
    async lock() {
      // An adoption holds the old state's lock while it stamps; the markers of a retag are on live resources, which no state lock covers.
      const stores = e.adopts.filter((a) => isStored(a.source)).map((a) => ({ root: a.root, store: stateStore(a.source, runs.get(a.root)!.dir, input.fetch) }));
      let held: Awaited<ReturnType<typeof takeLocks>>;
      try {
        held = await takeLocks(stores, new Date().toISOString(), input.lock ?? DEFAULT_MIGRATE_LOCK, undefined, input.who ?? `chant@${hostname()}`);
      } catch (err) {
        if (err instanceof StateLockedError) throw new MigrationError(`${err.root}: the state it adopts is locked (${err.lockLocation}${err.holder?.who ? `: by ${err.holder.who}` : ""}), so nothing was written`);
        throw err;
      }
      return async () => {
        for (const l of held.reverse()) await l.release().catch((x: unknown) => log(`${l.root}: the lock could not be released: ${(x as Error).message}`));
      };
    },
    // An estate keeps no state: what the plan bound is its proof, which `source` reads again for an adoption.
    async current(root): Promise<MigrationStateAt> {
      return planned.get(root)!.before;
    },
    async source(root): Promise<MigrationStateAt> {
      const proved = idsOf.get(root);
      if (proved) {
        // The pairs file read again, and the gate run again on it: a byte changed, or a live object or the configuration that moved, is a source that moved.
        const bytes = fileDigest(proved.file);
        if (bytes === null) return { digest: null };
        // A changed file has moved whatever the gate would answer on it, and the gate may not parse it: it is not run.
        if (bytes !== proved.file_digest) return { digest: sha(JSON.stringify({ pairs: bytes })) };
        return { digest: pairsDigest(bytes, await liveImportIds(exec, runs.get(root)!, proved.file, false)) };
      }
      const a = e.adopts.find((x) => x.root === root);
      if (!a) return { digest: null };
      const r = runs.get(root)!;
      if (a.json) {
        // The state read again, and the dry run made again on it: a state, a live object or the configuration that moved is a source that moved.
        if (a.state === undefined) {
          const version = await versionOf(a.source, input.fetch).catch(() => undefined);
          const again = await liveImportStateJson(exec, r, undefined, false);
          return { ...(version ? { version_id: version } : {}), digest: stateReportDigest(again, { ...(version ? { version } : {}) }) };
        }
        const now = await readAdopted(a.source, r.dir, input.fetch);
        if (!now) return { digest: null };
        const again = await liveImportStateJson(exec, r, a.state, false);
        return { ...(now.version ? { version_id: now.version } : {}), digest: stateReportDigest(again, { state: stateDigest(now.state) }) };
      }
      if (a.state === undefined) {
        const version = await versionOf(a.source, input.fetch).catch(() => undefined);
        const again = parseRatification(await liveImport(exec, r, undefined, false));
        return { ...(version ? { version_id: version } : {}), digest: ratificationDigest(again, version) };
      }
      const now = await readAdopted(a.source, r.dir, input.fetch);
      return now ? { ...(now.version ? { version_id: now.version } : {}), digest: stateDigest(now.state) } : { digest: null };
    },
    async write() {
      const done: string[] = [];
      for (const t of e.retags) {
        const r = runs.get(t.to)!;
        try {
          const doc = await liveMv(exec, r, t.from_estate, t.address, false, await io(r));
          if (doc.written !== true) throw new MigrationError(`live-mv wrote nothing on ${t.address}`);
          if (doc.resource?.live_id !== t.live_id) throw new MigrationError(`live-mv rewrote ${doc.resource?.live_id ?? "an unnamed resource"} for ${t.address}, not ${t.live_id}`);
        } catch (err) {
          throw new MigrationError(`${(err as Error).message}${done.length ? `; already retagged: ${done.join(", ")}` : "; nothing was retagged"}`);
        }
        done.push(t.address);
        log(`${t.address}: retagged from estate ${t.from_estate} to estate ${t.to_estate}`);
      }
      const before = (): string => (written.stamped.size ? `; already stamped, and left so: ${[...written.stamped.keys()].join(", ")}` : "; nothing was stamped");
      for (const a of e.adopts) {
        const r = runs.get(a.root)!;
        if (a.json) {
          let got: StateReport;
          try {
            got = await liveImportStateJson(exec, r, a.state, true, await io(r));
          } catch (err) {
            throw new MigrationError(`${(err as Error).message}${before()}`);
          }
          // The engine plans the root again under -approve and writes nothing unless the bar holds: its reason ends the migration.
          if (!got.wrote || !got.bar_holds) throw new MigrationError(`live-import wrote nothing in ${a.root}: ${got.bar_reason || "the bar did not hold"}${before()}`);
          if (!got.stamped) throw new MigrationError(`live-import printed no stamp counts in ${a.root}${before()}`);
          const s = got.stamped;
          for (const x of got.entries) if (x.outcome && x.outcome !== "STAMPED") log(`${a.root}: ${x.address}: ${x.outcome.toLowerCase().replace(/_/g, " ")}${x.outcome_detail ? `, ${x.outcome_detail}` : ""}`);
          const recorded = s.recorded + s.sensitivity_recorded;
          if (s.stamped + s.already_stamped + s.failed + recorded + s.already_recorded > 0) written.stamped.set(a.root, s.stamped + recorded);
          if (s.failed > 0) throw new MigrationError(`live-import failed to stamp ${s.failed} resource${s.failed === 1 ? "" : "s"} in ${a.root}${before()}`);
          log(`${a.root}: ${s.stamped} stamped into estate ${r.estate}, ${s.already_stamped} already stamped, ${recorded} recorded, ${s.already_recorded} already recorded, ${s.skipped} skipped; ${stateLocation(a.source)} is left where it was`);
          continue;
        }
        const out = await liveImport(exec, r, a.state, true, await io(r));
        const failed = stampFailures(out);
        if (failed === undefined || failed > 0) throw new MigrationError(`live-import ${failed === undefined ? "printed no stamp report" : `failed to stamp ${failed} resource${failed === 1 ? "" : "s"}`} in ${a.root}: ${lastLines(out)}`);
        log(`${a.root}: stamped estate ${r.estate} on the resources of ${stateLocation(a.source)}, which is left where it was`);
      }
      for (const p of e.ids) {
        const r = runs.get(p.root)!;
        let got: IdsReport;
        try {
          got = await liveImportIds(exec, r, p.file, true, await io(r));
        } catch (err) {
          throw new MigrationError(`${(err as Error).message}${before()}`);
        }
        if (!got.wrote || !got.bar_holds) throw new MigrationError(`live-import -ids wrote nothing in ${p.root}: ${got.bar_reason || "the bar did not hold"}${before()}`);
        if (!got.stamped) throw new MigrationError(`live-import -ids printed no stamp counts in ${p.root}${before()}`);
        const s = got.stamped;
        // The tags each resource now carries, so a person can remove them: nothing is rolled back on its own.
        for (const x of got.entries) {
          if (x.record && (x.outcome === "RECORDED" || x.outcome === "SENSITIVITY_RECORDED")) {
            log(`${p.root}: ${x.address} (${x.id}) now has a record in ${x.record.store} at ${x.record.key}`);
          } else if (x.tags_written && Object.keys(x.tags_written).length > 0) {
            log(`${p.root}: ${x.address} (${x.id}) now carries ${Object.entries(x.tags_written).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join(", ")}`);
          } else if (x.outcome && x.outcome !== "STAMPED") {
            log(`${p.root}: ${x.address}: ${x.outcome.toLowerCase().replace(/_/g, " ")}${x.record ? ` in ${x.record.store} at ${x.record.key}` : ""}${x.outcome_detail ? `, ${x.outcome_detail}` : ""}`);
          }
        }
        // A record seeded in the estate's record store is a write, as a tag is.
        const recorded = s.recorded + s.sensitivity_recorded;
        if (s.stamped + s.already_stamped + s.failed + recorded + s.already_recorded > 0) written.stamped.set(p.root, s.stamped + recorded);
        if (s.failed > 0) throw new MigrationError(`live-import -ids failed to stamp ${s.failed} resource${s.failed === 1 ? "" : "s"} in ${p.root}${before()}`);
        const records = recorded + s.already_recorded > 0 ? `, ${recorded} recorded, ${s.already_recorded} already recorded` : "";
        log(`${p.root}: ${s.stamped} stamped into estate ${r.estate}, ${s.already_stamped} already stamped${records}, ${s.skipped} skipped${s.stamped + recorded === 0 ? "; nothing was written" : ""}`);
      }
    },
    async verify(root) {
      const check = (await planAll()).get(root)!;
      const updates = listedUpdates.get(root);
      if (!updates) return check;
      // A root adopted from pairs, or from a state the engine planned before the write, may plan the in-place updates its proof listed, and nothing else.
      const listed = new Set(updates);
      const allowed = check.changes.filter((c) => {
        const { address, actions } = parseChange(c);
        return actions === "update" && listed.has(address);
      });
      return { changes: check.changes.filter((c) => !allowed.includes(c)), summary: `${check.summary}${allowed.length ? `; in place, as the proof listed: ${allowed.map((c) => parseChange(c).address).join(", ")}` : ""}` };
    },
  };
}
