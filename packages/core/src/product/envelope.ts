/**
 * The one JSON object a CI product's command prints under `--json` (#5710).
 * Its status is the exit code's name in chant's table (`chantExitName`), so
 * each code from 0 to 9 has a word.
 *
 * {@link PRODUCT_ENVELOPE_NAMES} is the shape every product prints. A product
 * that printed other fields before keeps them beside it: `exit: "both"` keeps
 * `exit`, and `results: "both"` keeps the command's fields at the top.
 *
 * A command whose own fields sit at the top may have a `status` or a
 * `results` there. It keeps it, and the envelope's goes under `run`, for that
 * command alone: `{ "status": "written", "run": { "status": "ok" }, ... }`.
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
  /** `nested`: the command's result under `results`. `flat`: its fields beside the envelope's. `both`: under `results` and beside the envelope's. */
  results: "nested" | "flat" | "both";
}

/** The envelope every CI product prints: `schema`, `command`, `ok`, `exitCode`, `status` (`ok` for 0) and `results`. */
export const PRODUCT_ENVELOPE_NAMES: Readonly<EnvelopeNames> = Object.freeze({ schema: true, status: "ok", exit: "exitCode", ok: true, results: "nested" });

/** The envelope's fields a command may have for itself, which then go under `run`. */
const OWN_FIELDS = ["status", "results"] as const;

export interface EnvelopeOptions {
  names: EnvelopeNames;
  /** Why the command could not run. */
  error?: string;
  /** What the command said before it wrote, one line each: `noticesBeforeWriting` (`./defaults`). Written as `notices`, an empty list included. */
  notices?: readonly string[];
}

/** An envelope's `status`: a name from chant's exit-code table, with 0 as the product spells it. */
export type EnvelopeStatus = ChantExitName | "ok";

/** The status word for `code`, or undefined for one outside chant's table, such as a `--gated-exit`. */
export function envelopeStatus(code: number, done: "done" | "ok"): EnvelopeStatus | undefined {
  return code === CHANT_EXIT.done ? done : chantExitName(code);
}

/**
 * The envelope for `command`, which exits `code`. `results` is null when it
 * could not run, and an object under `results: "flat"` or `"both"`. A result
 * at the top keeps its own `status` and `results`, with the envelope's under
 * `run`; any other field of the envelope in it throws.
 */
export function envelope(command: string, code: number, results: unknown, options: EnvelopeOptions): Record<string, unknown> {
  const { names, error, notices } = options;
  const status = names.status === false ? undefined : envelopeStatus(code, names.status);
  const out: Record<string, unknown> = {
    ...(names.schema ? { schema: ENVELOPE_SCHEMA } : {}),
    command,
    ...(names.ok ? { ok: code === CHANT_EXIT.done } : {}),
    ...(names.exit !== "exitCode" ? { exit: code } : {}),
    ...(names.exit !== "exit" ? { exitCode: code } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(notices !== undefined ? { notices: [...notices] } : {}),
  };
  if (names.results !== "flat") out.results = results;
  if (names.results !== "nested" && results !== null && results !== undefined) {
    if (typeof results !== "object" || Array.isArray(results)) throw new Error(`${command}'s flat envelope takes an object of fields`);
    const own = OWN_FIELDS.filter((k) => k in out && k in results);
    const run = Object.fromEntries(own.map((k) => [k, out[k]]));
    for (const k of own) delete out[k];
    if (own.length > 0) out.run = run;
    const taken = Object.keys(results).filter((k) => k in out || (k === "error" && error !== undefined));
    if (taken.length > 0) throw new Error(`${command}'s result holds ${taken.join(", ")}, which the envelope sets itself`);
    Object.assign(out, results);
  }
  if (error !== undefined) out.error = error;
  return out;
}
