/**
 * The refused wave's summary beside an apply before merge, on GitHub and
 * Forgejo (`@intentius/chant/components/refused-wave-jobs`). The apply runs
 * the pull request's code and hands the refusal on as its job's outputs.
 * `apply-model` checks nothing out and holds the model's key in one step.
 * `apply-summary`, at the target branch's commit, writes the note.
 */
import { refusedLedgerLines, refusedWaveJobs, REFUSED_LEDGER_DIR_ENV, REFUSED_MODEL_ENV, REFUSED_MODEL_JOB, REFUSED_SUMMARY_JOB, type RefusedWaveOptions } from "@intentius/chant/components/refused-wave-jobs";
import { REFUSED_SUMMARY_DIR, REFUSED_WAVE_DIR, REFUSED_WAVE_RECORD } from "@intentius/chant/ci-respond-summary-env";
import { GITHUB_JOB_TOKEN, GITHUB_RUNNER } from "@intentius/chant/ci-jobs";
import { dropJobTokens, handoverOutputs, handoverTrap, takeOverScript } from "@intentius/chant/ci-handover";
import type { ComponentPipelineOptions as GenerateGithubOptions } from "@intentius/chant/lexicon";
import { CHECKOUT, runSteps } from "./ci-jobs";
import { chantVersion, installLines } from "./review-jobs";

/** The apply's step that hands the refusal on, and the model's step that hands its answer on. */
const REFUSED_STEP_ID = "refused-wave";
const MODEL_STEP_ID = "refused-wave-model";
const TEMP = "${RUNNER_TEMP:-/tmp}";
const HANDOVER = { noteFiles: [REFUSED_WAVE_RECORD], label: "chant" };

/** What the apply job adds to hand its refusal on: its outputs, and the step that fills them when a wave was refused. */
export function refusedHandover(forge: "github" | "forgejo"): { outputs: Record<string, string>; step: Record<string, unknown> } {
  return {
    outputs: handoverOutputs(REFUSED_STEP_ID, forge),
    step: {
      name: "Hand a refused plan to the summary's job",
      id: REFUSED_STEP_ID,
      if: "always()",
      run: [`if [ -f ${REFUSED_WAVE_DIR}/${REFUSED_WAVE_RECORD} ]; then`, ...handoverTrap(REFUSED_WAVE_DIR, forge, HANDOVER), "fi"].join("\n"),
    },
  };
}

/** The two jobs after the apply before merge, or none when the options ask for no summary. */
export function refusedWaveGithubJobs(
  forge: "github" | "forgejo",
  o: { env: string; image: string; beforeScript: string[]; loop: RefusedWaveOptions; member?: GenerateGithubOptions["member"] },
): Array<[string, Record<string, unknown>]> {
  const made = refusedWaveJobs(forge, o.env, o.loop, o.member);
  if (!made) return [];
  const refused = "always() && needs.apply.outputs.report_0 != ''";
  // Nothing is checked out in the model's job, so a member's directory is not there to start in.
  const at = !o.member || o.member.dir === "." || o.member.dir === "" ? {} : { "working-directory": "." };
  const model = {
    needs: ["apply"],
    if: refused,
    "runs-on": GITHUB_RUNNER,
    container: o.image,
    "timeout-minutes": made.timeout + 10,
    permissions: made.limited ? { contents: "read" } : {},
    outputs: handoverOutputs(MODEL_STEP_ID, forge),
    steps: [
      { name: "Take the refusal from the apply job", ...at, run: takeOverScript("apply", `"${TEMP}/chant-refused"`, forge) },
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
    needs: ["apply", REFUSED_MODEL_JOB],
    if: refused,
    "runs-on": GITHUB_RUNNER,
    container: o.image,
    permissions: { contents: "write", "pull-requests": "write" },
    steps: [
      // An issue_comment run checks out the target branch's commit: none of the pull request's code is here.
      { name: "Check out the target branch's commit", uses: CHECKOUT, with: { "fetch-depth": 0 } },
      ...runSteps(o.beforeScript),
      { name: "Take the refusal from the apply job", run: takeOverScript("apply", REFUSED_WAVE_DIR, forge) },
      { name: "Take the summary from the model's job", run: takeOverScript(REFUSED_MODEL_JOB, REFUSED_SUMMARY_DIR, forge) },
      { name: "Write the refused plan's note with its summary", env: { GITHUB_TOKEN: GITHUB_JOB_TOKEN, PR_NUMBER: "${{ github.event.issue.number }}", ...made.note.env }, run: made.note.command },
    ],
  };
  return [
    [REFUSED_MODEL_JOB, model],
    [REFUSED_SUMMARY_JOB, summary],
  ];
}
