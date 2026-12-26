/**
 * The one JSON object a CI product's command prints under `--json` (#5710).
 * Its status is the exit code's name in chant's table (`chantExitName`), so
 * each code from 0 to 9 has a word.
 *
 * The products spell the object differently today, so every spelling is in
 * {@link EnvelopeNames} and none has a default.
 */

import { CHANT_EXIT, chantExitName, type ChantExitName } from "../exit-codes";

/** Changes only when a field is removed or changes meaning. */
export const ENVELOPE_SCHEMA = 1;

/** How a product spells the envelope. */
export interface EnvelopeNames {
  /** Write `schema`. */
  schema: boolean;
  /** Write `status`, with this word for 0; `false` writes none. */
  status: "done" | "ok" | false;
  /** The exit code's field; both, while a product moves from one to the other. */
  exit: "exit" | "exitCode" | "both";
  /** Write `ok`, true for exit 0. */
  ok: boolean;
  /** `nested`: the command's result under `results`. `flat`: its fields beside the envelope's. */
  results: "nested" | "flat";
}

export interface EnvelopeOptions {
  names: EnvelopeNames;
  /** Why the command could not run. */
  error?: string;
}

/** An envelope's `status`: a name from chant's exit-code table, with 0 as the product spells it. */
export type EnvelopeStatus = ChantExitName | "ok";

/** The status word for `code`, or undefined for one outside chant's table, such as a `--gated-exit`. */
export function envelopeStatus(code: number, done: "done" | "ok"): EnvelopeStatus | undefined {
  return code === CHANT_EXIT.done ? done : chantExitName(code);
}

/**
 * The envelope for `command`, which exits `code`. `results` is null when it
 * could not run, and an object under `results: "flat"`. Throws when a flat
 * result holds one of the envelope's own fields, which would replace it.
 */
export function envelope(command: string, code: number, results: unknown, options: EnvelopeOptions): Record<string, unknown> {
  const { names, error } = options;
  const status = names.status === false ? undefined : envelopeStatus(code, names.status);
  const out: Record<string, unknown> = {
    ...(names.schema ? { schema: ENVELOPE_SCHEMA } : {}),
    command,
    ...(names.ok ? { ok: code === CHANT_EXIT.done } : {}),
    ...(names.exit !== "exitCode" ? { exit: code } : {}),
    ...(names.exit !== "exit" ? { exitCode: code } : {}),
    ...(status !== undefined ? { status } : {}),
  };
  if (names.results === "nested") out.results = results;
  else if (results !== null && results !== undefined) {
    if (typeof results !== "object" || Array.isArray(results)) throw new Error(`${command}'s flat envelope takes an object of fields`);
    const taken = Object.keys(results).filter((k) => k in out || (k === "error" && error !== undefined));
    if (taken.length > 0) throw new Error(`${command}'s result holds ${taken.join(", ")}, which the envelope sets itself`);
    Object.assign(out, results);
  }
  if (error !== undefined) out.error = error;
  return out;
}
