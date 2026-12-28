/**
 * Reading what a hosted run says (#5716): the lines chant prints under
 * `--json --progress-json`, the ledger's records, and the runtime status they
 * add up to.
 */

import { recordFoundDrift, RUN_CANCELLED, runStateOf, type OpRunRecord, type OpRunStatus } from "../runtime";
import type { StepRecord } from "../local-executor";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A ledger line, or a run's final `--json` line, as an {@link OpRunRecord}; anything else `undefined`. */
export function asRunRecord(v: unknown): OpRunRecord | undefined {
  if (!isRecord(v)) return undefined;
  if (v.version !== 1 || typeof v.id !== "string" || typeof v.op !== "string" || typeof v.status !== "string") return undefined;
  return v as unknown as OpRunRecord;
}

/** A `--progress-json` line as a {@link StepRecord}; anything else `undefined`. */
export function asStepRecord(v: unknown): StepRecord | undefined {
  if (!isRecord(v)) return undefined;
  if (typeof v.phase !== "string" || typeof v.fn !== "string" || typeof v.status !== "string") return undefined;
  return v as unknown as StepRecord;
}

/** One line of a run's output: a settled step, the run's record, or neither. */
export function parseRunLine(text: string): { step?: StepRecord; record?: OpRunRecord } {
  if (!text.trim().startsWith("{")) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  const step = asStepRecord(parsed);
  if (step) return { step };
  const record = asRunRecord(parsed);
  return record ? { record } : {};
}

/** Every record in `text`, one JSON object per line, newest first. */
export function parseLedger(text: string): OpRunRecord[] {
  const records: OpRunRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const record = asRunRecord(JSON.parse(line));
      if (record) records.push(record);
    } catch {
      // A malformed line is skipped, as the local ledger reader skips it.
    }
  }
  return records.sort((a, b) => b.started.localeCompare(a.started));
}

/**
 * Splits a byte stream into lines, handing each whole line to `line`. `flush`
 * hands over what is left.
 */
export function lineSplitter(line: (text: string) => void): { push(chunk: string): void; flush(): void } {
  let buffer = "";
  return {
    push(chunk) {
      buffer += chunk;
      let at: number;
      while ((at = buffer.indexOf("\n")) >= 0) {
        line(buffer.slice(0, at));
        buffer = buffer.slice(at + 1);
      }
    },
    flush() {
      if (buffer) line(buffer);
      buffer = "";
    },
  };
}

function failureOf(record: OpRunRecord): string | undefined {
  for (const phase of record.phases) {
    for (const step of phase.steps) if (step.status === "fail" && step.error) return `${phase.name}: ${step.error}`;
  }
  return record.failure?.reason;
}

/** A settled run's record as the status a runtime reports. */
export function statusFromRecord(record: OpRunRecord): OpRunStatus {
  if (record.status === "fail" && record.failure?.code === RUN_CANCELLED) {
    return { op: record.op, runId: record.id, state: "cancelled", startedAt: record.started, endedAt: record.ended };
  }
  return {
    op: record.op,
    runId: record.id,
    state: runStateOf(record.status),
    startedAt: record.started,
    endedAt: record.ended,
    ...(record.gate ? { gate: record.gate } : {}),
    ...(record.point ? { point: record.point } : {}),
    ...(recordFoundDrift(record) ? { drift: true as const } : {}),
    ...(record.status === "fail" ? { error: failureOf(record) } : {}),
    ...(record.failure ? { failure: record.failure } : {}),
  };
}

/** The last few lines of a failed command's output, for an error message. */
export function outputTail(output: { stdout: string; stderr: string }, lines = 15): string {
  const text = `${output.stderr}\n${output.stdout}`.trim().split("\n");
  return text.slice(-lines).join("\n");
}
