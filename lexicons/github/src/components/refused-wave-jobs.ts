/**
 * The refused wave's summary beside an apply before merge, on GitHub and
 * Forgejo (`@intentius/chant/components/refused-wave-jobs`). The apply's gate
 * and record jobs run at the target branch's commit with a forge token that
 * writes, and hand the refusal on as their outputs. `apply-model` checks nothing out and holds the model's key in one step.
 * `apply-summary`, at the target branch's commit, writes the note.
 */
import { refusedLedgerLines, refusedWaveJobs, REFUSED_LEDGER_DIR_ENV, REFUSED_MODEL_ENV, REFUSED_MODEL_JOB, REFUSED_SUMMARY_JOB, type RefusedWaveOptions } from "@intentius/chant/components/refused-wave-jobs";
import { REFUSED_SUMMARY_DIR, REFUSED_WAVE_DIR, REFUSED_WAVE_RECORD } from "@intentius/chant/ci-respond-summary-env";
import { GITHUB_JOB_TOKEN, GITHUB_RUNNER } from "@intentius/chant/ci-jobs";
import { dropJobTokens, handoverOutputs, handoverTrap, takeOverScript } from "@intentius/chant/ci-handover";
import { PR_APPLY_PHASE_JOBS } from "@intentius/chant/components/pr-pipeline";
import type { ComponentPipelineOptions as GenerateGithubOptions } from "@intentius/chant/lexicon";
import { CHECKOUT, runSteps } from "./ci-jobs";
import { chantVersion, installLines } from "./review-jobs";

/** The step that hands the refusal on, its outputs' name, and the model's step that hands its answer on. */
const REFUSED_STEP_ID = "refused-wave";
const REFUSED_NAME = "refused";
const MODEL_STEP_ID = "refused-wave-model";
const TEMP = "${RUNNER_TEMP:-/tmp}";
const HANDOVER = { noteFiles: [REFUSED_WAVE_RECORD], label: "chant" };

/** The jobs that can refuse a plan: the gate, and the record of an apply that found it moved. */
const REFUSING = [PR_APPLY_PHASE_JOBS.gate, PR_APPLY_PHASE_JOBS.record];

/**
 * What a job that can refuse a plan adds to hand its refusal on: its outputs,
 * beside the ones it has, and the step that fills them when a wave was
 * refused. Undefined when the options ask for no summary.
 */
export function refusedHandover(forge: "github" | "forgejo", loop: RefusedWaveOptions): { outputs: Record<string, string>; step: Record<string, unknown>; script: string } | undefined {
  if (loop.respond?.["wave-refused"] !== "summary") return undefined;
  return {
    outputs: handoverOutputs(REFUSED_STEP_ID, forge, REFUSED_NAME),
    step: { name: "Hand a refused plan to the summary's job", id: REFUSED_STEP_ID, if: "always()" },
    script: [`if [ -f ${REFUSED_WAVE_DIR}/${REFUSED_WAVE_RECORD} ]; then`, ...handoverTrap(REFUSED_WAVE_DIR, forge, HANDOVER), "fi"].join("\n"),
  };
}

/** The two jobs after the apply before merge, or none when the options ask for no summary. */
export function refusedWaveGithubJobs(
  forge: "github" | "forgejo",
  o: { env: string; image: string; beforeScript: string[]; loop: RefusedWaveOptions; member?: GenerateGithubOptions["member"] },
): Array<[string, Record<string, unknown>]> {
  const made = refusedWaveJobs(forge, o.env, o.loop, o.member);
  if (!made) return [];
  const refused = `always() && (${REFUSING.map((job) => `needs.${job}.outputs.${REFUSED_NAME}_report_0 != ''`).join(" || ")})`;
  // One of the two refused: the other handed on nothing.
  const take = (dir: string, more: Record<string, unknown> = {}): Array<Record<string, unknown>> => REFUSING.map((job) => ({ name: `Take the refusal from the ${job} job`, ...more, run: takeOverScript(job, dir, forge, REFUSED_NAME) }));
  // Nothing is checked out in the model's job, so a member's directory is not there to start in.
  const at = !o.member || o.member.dir === "." || o.member.dir === "" ? {} : { "working-directory": "." };
  const model = {
    needs: REFUSING,
    if: refused,
    "runs-on": GITHUB_RUNNER,
    container: o.image,
    "timeout-minutes": made.timeout + 10,
    permissions: made.limited ? { contents: "read" } : {},
    outputs: handoverOutputs(MODEL_STEP_ID, forge),
    steps: [
      ...take(`"${TEMP}/chant-refused"`, at),
      ...(made.limited
        ? [
            {
              name: "Read the ledger the summary's limits are counted from",
              ...at,
              // The read token is in this step alone.
              env: { GITHUB_TOKEN: GITHUB_JOB_TOKEN },
              run: [`${REFUSED_LEDGER_DIR_ENV}="${TEMP}/chant-refused-ledger"`, ...refusedLedgerLines("$GITHUB_SERVER_URL/$GITHUB_REPOSITORY", "x-access-token:$GITHUB_TOKEN")].join("\n"),
            },
          ]
        : []),
      { name: "Install chant", ...at, run: [dropJobTokens("sh"), ...installLines(chantVersion(), "chant-refused-run")].join("\n") },
      {
        id: MODEL_STEP_ID,
        name: "Summarize the refused plan",
        ...at,
        // The model's key is in this step alone.
        env: { [made.keyEnv]: made.secret },
        run: [
          dropJobTokens("sh"),
          `cd "${TEMP}"`,
          ...handoverTrap("chant-refused-summary", forge, { noteFiles: ["summary.json"], label: "chant" }),
          `export ${REFUSED_MODEL_ENV.dir}="$PWD/chant-refused" ${REFUSED_MODEL_ENV.out}="$chant_report" ${REFUSED_LEDGER_DIR_ENV}="$PWD/chant-refused-ledger"`,
          "cd chant-refused-run",
          "cat > model.mjs <<'MODEL'",
          made.module,
          "MODEL",
          "node --import tsx model.mjs",
        ].join("\n"),
      },
    ],
  };
  const summary = {
    needs: [...REFUSING, REFUSED_MODEL_JOB],
    if: refused,
    "runs-on": GITHUB_RUNNER,
    container: o.image,
    permissions: { contents: "write", "pull-requests": "write" },
    steps: [
      // An issue_comment run checks out the target branch's commit: none of the pull request's code is here.
      { name: "Check out the target branch's commit", uses: CHECKOUT, with: { "fetch-depth": 0 } },
      ...runSteps(o.beforeScript),
      ...take(REFUSED_WAVE_DIR),
      { name: "Take the summary from the model's job", run: takeOverScript(REFUSED_MODEL_JOB, REFUSED_SUMMARY_DIR, forge) },
      { name: "Write the refused plan's note with its summary", env: { GITHUB_TOKEN: GITHUB_JOB_TOKEN, PR_NUMBER: "${{ github.event.issue.number }}", ...made.note.env }, run: made.note.command },
    ],
  };
  return [
    [REFUSED_MODEL_JOB, model],
    [REFUSED_SUMMARY_JOB, summary],
  ];
}
