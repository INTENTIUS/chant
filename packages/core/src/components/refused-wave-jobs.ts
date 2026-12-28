/**
 * The two jobs after an apply before merge that write the refused wave's
 * summary (`respond: { "wave-refused": "summary" }`). No job of the apply
 * holds a model key: the gate and the record, which hold a forge token that
 * writes, hand a refusal on as data.
 *
 * - `apply-model` checks nothing out, installs the pinned chant and runs the
 *   model with its key in one step (`runHandedSummary`,
 *   `../ci-respond-handed.ts`). With a daily limit set, an earlier step reads
 *   the `chant/lifecycle` branch, which the limit is counted from, with the
 *   job's read token in that step alone.
 * - `apply-summary`, at the target branch's commit, puts the summary in the
 *   refusal's note and keeps the run's record (`chant components pr-post
 *   --refused`).
 *
 * The forges' generators render them: `refusedWaveGithubJobs` and
 * `refusedWaveGitlabJobs`.
 */

import { githubSecret } from "../ci-jobs";
import type { CiResponses } from "../ci-respond";
import { REFUSED_SUMMARY_DIR, REFUSED_WAVE_DIR, WAVE_SUMMARY_KEY_ENV, WAVE_SUMMARY_TIMEOUT_MINUTES, waveSummaryEnv, waveSummarySpecProblem, type WaveSummarySpec } from "../ci-respond-summary-env";
import { resolveProductWords, type CiProductWords, type CiProductWordsInput } from "../ci-product-words";
import { memberLedgerPrefix } from "../lifecycle/member-ledger";
import { withProductBin } from "./pr-pipeline";

/** The job that runs the refused wave's summary. */
export const REFUSED_MODEL_JOB = "apply-model";
/** The job that writes the refused wave's note with the summary. */
export const REFUSED_SUMMARY_JOB = "apply-summary";
/** The runner's or the project's directory the ledger is fetched into. */
export const REFUSED_LEDGER_DIR_ENV = "CHANT_REFUSED_LEDGER";

export interface RefusedWaveOptions {
  applyBeforeMerge?: boolean;
  respond?: CiResponses;
  waveSummary?: WaveSummarySpec;
  words?: CiProductWordsInput | CiProductWords;
}

export interface RefusedWaveJobs {
  keyEnv: string;
  /** `${{ secrets.<key> }}` for GitHub and Forgejo. */
  secret: string;
  /** Minutes the model command may run. */
  timeout: number;
  /** A daily limit is set, so the model's job reads the ledger first. */
  limited: boolean;
  /** The JavaScript the model's job runs, given the shell expressions of its three directories as environment variables. */
  module: string;
  note: { command: string; env: Record<string, string> };
}

/** The variables {@link RefusedWaveJobs.module} reads its directories from. */
export const REFUSED_MODEL_ENV = { dir: "CHANT_REFUSED_IN", out: "CHANT_REFUSED_OUT" } as const;

/** The summary's jobs, or undefined when the options ask for none. Throws on settings that are not settings. */
export function refusedWaveJobs(forge: "github" | "gitlab" | "forgejo", env: string, options: RefusedWaveOptions, member?: { name: string; dir: string }): RefusedWaveJobs | undefined {
  if (!options.applyBeforeMerge || options.respond?.["wave-refused"] !== "summary") return undefined;
  const spec = options.waveSummary ?? {};
  const problem = waveSummarySpecProblem(spec);
  if (problem) throw new Error(`waveSummary: ${problem}`);
  const keyEnv = spec.keyEnv ?? WAVE_SUMMARY_KEY_ENV;
  const words = resolveProductWords(options.words ?? {});
  const limited = spec.maxRuns !== undefined || spec.maxCostUsd !== undefined;
  const flat = !member || member.dir === "." || member.dir === "";
  const args = [
    `dir: process.env.${REFUSED_MODEL_ENV.dir}`,
    `out: process.env.${REFUSED_MODEL_ENV.out}`,
    `settings: ${JSON.stringify({ ...spec, keyEnv })}`,
    `words: ${JSON.stringify(words)}`,
    ...(limited ? [`ledger: process.env.${REFUSED_LEDGER_DIR_ENV}`, `ledgerPrefix: ${JSON.stringify(flat ? "" : memberLedgerPrefix([member.name]))}`] : []),
  ];
  return {
    keyEnv,
    secret: githubSecret(keyEnv),
    timeout: spec.timeout ?? WAVE_SUMMARY_TIMEOUT_MINUTES,
    limited,
    module: [
      'import { runHandedSummary } from "@intentius/chant/ci-respond-handed";',
      `const answer = await runHandedSummary({ ${args.join(", ")} });`,
      "console.log(`the refused wave's summary: ${answer.reason}`);",
    ].join("\n"),
    note: {
      command: withProductBin(`chant components pr-post --refused --pr "$PR_NUMBER" --env ${env} --forge ${forge}${member ? ` --member ${member.name}` : ""}`, options.words?.bin),
      // The settings name the ledger op the run is recorded under. The key itself stays in the model's job.
      env: waveSummaryEnv({ ...spec, keyEnv }),
    },
  };
}

/**
 * The lines that fetch `chant/lifecycle` alone into an empty repository at
 * `$CHANT_REFUSED_LEDGER`, with no file checked out. `remote` and `auth` are
 * shell words: the repository's URL and `<user>:<token>`, which reaches the
 * fetch through the environment. A remote that cannot be read fails the job,
 * so a limit that cannot be counted runs no model.
 */
export function refusedLedgerLines(remote: string, auth: string): string[] {
  return [
    `mkdir -p "$${REFUSED_LEDGER_DIR_ENV}"`,
    `git init -q "$${REFUSED_LEDGER_DIR_ENV}"`,
    `chant_auth="$(printf '%s' "${auth}" | base64 | tr -d '\\n')"`,
    'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraheader GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $chant_auth"',
    `chant_ledger="$(git ls-remote "${remote}" refs/heads/chant/lifecycle)" || { echo "chant/lifecycle could not be read, so the summary's limits cannot be counted" >&2; exit 1; }`,
    `if [ -n "$chant_ledger" ]; then git -C "$${REFUSED_LEDGER_DIR_ENV}" fetch -q --no-tags "${remote}" refs/heads/chant/lifecycle:refs/heads/chant/lifecycle; fi`,
    "unset chant_auth GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0",
  ];
}

export { REFUSED_SUMMARY_DIR, REFUSED_WAVE_DIR };
