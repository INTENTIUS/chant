/**
 * The refused-wave summary in jobs of its own. An apply before merge runs the
 * pull request's code, so the job that runs it holds no model key. Three jobs
 * share the work, as a split review's do (`./op/activities/review-agent.ts`):
 *
 * 1. the apply posts the diff, and with {@link REFUSED_WAVE_DIR_ENV} set
 *    writes the refusal to {@link REFUSED_WAVE_RECORD} for the next job;
 * 2. the model's job checks nothing out. {@link runHandedSummary} builds the
 *    prompt from the refusal, runs the command with the key in one step, and
 *    writes {@link REFUSED_SUMMARY_RECORD};
 * 3. the note job, at the target branch's commit, writes the note
 *    ({@link postHandedSummary}, `chant components pr-post --refused`) and
 *    the model run's record.
 *
 * Each file is read as data. The pull request, the environment, the member
 * and the summary's settings come from the generated file.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentRunRecordInput, type AgentUsage } from "./ci-agent";
import { activeProductWords, type CiProductWords } from "./ci-product-words";
import { postResponse, renderRefusedDiff, type RefusedDiff, type RefusedEntryDiff, type RefusedMemberDiff, type RespondPost } from "./ci-respond";
import {
  recordWaveSummaryRun,
  renderRefusedSummary,
  resolveWaveSummarySpec,
  summarizeRefusedWave,
  WAVE_SUMMARY_TRIGGER,
  waveSummarySettingsFromEnv,
  type WaveSummaryDeps,
  type WaveSummarySpec,
} from "./ci-respond-summary";
import { REFUSED_SUMMARY_DIR, REFUSED_WAVE_DIR, REFUSED_WAVE_RECORD } from "./ci-respond-summary-env";
import type { OpRunRecordInput } from "./op/runtime";
import type { PrForge } from "./pr-forge";
import { prOp } from "./pr-loop";

/** The file the model's job writes its answer to, in its own directory. */
export const REFUSED_SUMMARY_RECORD = "summary.json";

/** The most bytes of a handed file that are read. */
const MAX_BYTES = 4_000_000;
const MAX_TEXT = 20_000;
const MAX_LIST = 5_000;

/** Write the refusal for the model's job. Only a plan that moved has anything to summarize; false when nothing was written. */
export function writeRefusedWave(dir: string, diff: RefusedDiff): boolean {
  if (diff.reason !== "moved" || diff.members.length === 0) return false;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, REFUSED_WAVE_RECORD), `${JSON.stringify(diff)}\n`);
  return true;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown): string | undefined => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").slice(0, 1000) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, MAX_LIST) : []);

function jsonOf(text: string): unknown {
  if (Buffer.byteLength(text) > MAX_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A refusal read back as untrusted data: each field checked, anything else dropped. Undefined when it is none, or names no member. */
export function readRefusedWave(text: string): RefusedDiff | undefined {
  const v = jsonOf(text);
  if (!isObject(v) || v.reason !== "moved") return undefined;
  const label = line(v.label);
  if (!label) return undefined;
  const members: RefusedMemberDiff[] = list(v.members).flatMap((m) => {
    if (!isObject(m)) return [];
    const member = line(m.member);
    if (!member) return [];
    const changes: RefusedEntryDiff[] = list(m.changes).flatMap((c) => {
      if (!isObject(c)) return [];
      const address = line(c.address);
      if (!address) return [];
      const was = line(c.was);
      const now = line(c.now);
      return [{ address, ...(was ? { was } : {}), ...(now ? { now } : {}), attributes: list(c.attributes).flatMap((a) => line(a) ?? []) }];
    });
    return [{ member, approved: line(m.approved) ?? null, current: line(m.current) ?? null, changes }];
  });
  if (members.length === 0) return undefined;
  return { label, reason: "moved", approved: line(v.approved) ?? null, current: line(v.current) ?? null, members };
}

/** What the model's job hands to the note job. */
export interface HandedSummary {
  status: "summarized" | "skipped";
  summary?: string;
  reason: string;
  /** The command's run, when it ran: what its ledger record is built from. */
  ran?: { started: string; ended: string; promptDigest: string; usage: AgentUsage };
}

const amount = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const instant = (v: unknown): string | undefined => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : undefined);

/** The model job's answer read back as data. */
export function readHandedSummary(text: string): HandedSummary | undefined {
  const v = jsonOf(text);
  if (!isObject(v) || (v.status !== "summarized" && v.status !== "skipped")) return undefined;
  const summary = typeof v.summary === "string" ? v.summary.slice(0, MAX_TEXT) : undefined;
  if (v.status === "summarized" && !summary?.trim()) return undefined;
  let ran: HandedSummary["ran"];
  if (isObject(v.ran)) {
    const started = instant(v.ran.started);
    const ended = instant(v.ran.ended);
    const promptDigest = typeof v.ran.promptDigest === "string" && /^sha256:[0-9a-f]{64}$/.test(v.ran.promptDigest) ? v.ran.promptDigest : undefined;
    const u = isObject(v.ran.usage) ? v.ran.usage : {};
    const model = line(u.model)?.slice(0, 200);
    const usd = amount(u.usd);
    const inputTokens = amount(u.inputTokens);
    const outputTokens = amount(u.outputTokens);
    if (started && ended && promptDigest) {
      ran = {
        started,
        ended,
        promptDigest,
        usage: { ...(model ? { model } : {}), ...(usd !== undefined ? { usd } : {}), ...(inputTokens !== undefined ? { inputTokens } : {}), ...(outputTokens !== undefined ? { outputTokens } : {}) },
      };
    }
  }
  return { status: v.status, ...(summary !== undefined ? { summary } : {}), reason: line(v.reason) ?? "the model's job gave no reason", ...(ran ? { ran } : {}) };
}

export interface RunHandedSummaryArgs {
  /** The directory holding {@link REFUSED_WAVE_RECORD}. */
  dir: string;
  /** The directory {@link REFUSED_SUMMARY_RECORD} is written to. */
  out: string;
  /** The summary's settings, from the generated file. */
  settings: WaveSummarySpec;
  /** The product's words, for the prompt. */
  words?: CiProductWords;
  /** A git directory holding `chant/lifecycle`, which the day's limits are counted from. Needed with a limit. */
  ledger?: string;
  /** The member's prefix on that branch, `""` for the flat layout, since no checkout is there to read it from. */
  ledgerPrefix?: string;
}

/**
 * The model's job: summarize the refusal another job handed on. The command
 * gets the model's key alone (`reviewCommandEnv`). It writes no ledger: the
 * run's facts go on to the note job, which records them. Never throws for a
 * model that fails; the answer says why there is no summary.
 */
export async function runHandedSummary(args: RunHandedSummaryArgs, deps: Pick<WaveSummaryDeps, "env" | "run" | "readRuns" | "now" | "workDir" | "log"> = {}): Promise<HandedSummary> {
  const words = args.words ?? activeProductWords();
  let text = "";
  try {
    text = readFileSync(join(args.dir, REFUSED_WAVE_RECORD), "utf8");
  } catch {
    /* said below */
  }
  const diff = readRefusedWave(text);
  let answer: HandedSummary;
  if (!diff) {
    answer = { status: "skipped", reason: "the apply handed on no refusal that reads as one" };
  } else {
    let started: OpRunRecordInput | undefined;
    const outcome = await summarizeRefusedWave(diff, words, {
      ...deps,
      settings: args.settings,
      readRuns:
        deps.readRuns ??
        (async (s) => {
          if (args.ledger === undefined) throw new Error("this job was given no ledger");
          const { readRunLedger } = await import("./lifecycle/run-ledger");
          return (await readRunLedger(s.env, s.name, { cwd: args.ledger, ledgerPrefix: args.ledgerPrefix ?? "" })).records;
        }),
      record: async (input) => void (started = input),
    });
    answer = {
      status: outcome.status,
      ...(outcome.summary !== undefined ? { summary: outcome.summary.slice(0, MAX_TEXT) } : {}),
      reason: outcome.reason,
      ...(started && outcome.promptDigest ? { ran: { started: started.started, ended: started.ended, promptDigest: outcome.promptDigest, usage: outcome.usage ?? {} } } : {}),
    };
  }
  mkdirSync(args.out, { recursive: true });
  writeFileSync(join(args.out, REFUSED_SUMMARY_RECORD), `${JSON.stringify(answer)}\n`);
  return answer;
}

export interface PostHandedSummaryArgs {
  pr: number;
  env: string;
  member?: string;
  /** Where the apply's refusal was taken to. Default {@link REFUSED_WAVE_DIR}. */
  dir?: string;
  /** Where the model job's answer was taken to. Default {@link REFUSED_SUMMARY_DIR}. */
  out?: string;
}

/**
 * The note job: write the refused wave's note, the summary above the diff, in
 * place of the diff the apply posted, and keep the model run's record. With
 * no refusal to read it posts nothing. With no answer from the model's job
 * the note is the diff and says so.
 */
export async function postHandedSummary(
  forge: Pick<PrForge, "upsertComment" | "trackIssue">,
  args: PostHandedSummaryArgs,
  opts: { words?: CiProductWords; vars?: Record<string, string | undefined>; record?: (input: OpRunRecordInput) => Promise<void> } = {},
): Promise<RespondPost & { recorded: boolean; reason: string }> {
  const words = opts.words ?? activeProductWords();
  const read = (dir: string, file: string): string => {
    try {
      return readFileSync(join(dir, file), "utf8");
    } catch {
      return "";
    }
  };
  const diff = readRefusedWave(read(args.dir ?? REFUSED_WAVE_DIR, REFUSED_WAVE_RECORD));
  if (!diff) return { posted: false, recorded: false, reason: "the apply handed on no refusal, so there is nothing to summarize" };
  const answer: HandedSummary = readHandedSummary(read(args.out ?? REFUSED_SUMMARY_DIR, REFUSED_SUMMARY_RECORD)) ?? { status: "skipped", reason: "the model's job handed on no answer" };
  const place = `${prOp(args.pr, args.member)}:${args.env}${args.member ? `:${args.member}` : ""}`;
  const post = await postResponse(forge, "wave-refused", place, { pr: args.pr }, renderRefusedSummary(renderRefusedDiff(diff, words), answer));
  let recorded = false;
  let recordWarning: string | undefined;
  if (answer.ran) {
    const settings = waveSummarySettingsFromEnv(opts.vars ?? process.env, words.product);
    const { name, env } = "error" in settings ? (resolveWaveSummarySpec({}, words.product) as { name: string; env: string }) : settings;
    try {
      await (opts.record ?? recordWaveSummaryRun)(
        agentRunRecordInput({
          settings: { name, env, on: WAVE_SUMMARY_TRIGGER },
          started: answer.ran.started,
          ended: answer.ran.ended,
          result: answer.status === "summarized" ? "summarized" : "failed",
          reason: answer.status === "summarized" ? `summarized ${diff.label}` : answer.reason,
          promptDigest: answer.ran.promptDigest,
          usage: answer.ran.usage,
        }),
      );
      recorded = true;
    } catch (e) {
      recordWarning = `could not record the summary's run on the ledger: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  const warning = post.warning ?? recordWarning;
  return { ...post, ...(warning ? { warning } : {}), recorded, reason: answer.reason };
}
