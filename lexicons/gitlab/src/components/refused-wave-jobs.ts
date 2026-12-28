/**
 * The refused wave's summary beside an apply before merge, on GitLab CI
 * (`@intentius/chant/components/refused-wave-jobs`). The apply's gate and
 * record jobs hold a forge token that writes, so each drops the model keys
 * and hands the refusal on as an artifact. `apply-model` checks nothing out and gives the key to
 * one line. `apply-summary`, at the target branch's commit, writes the note.
 * Both start whatever the apply came to and end at once when it refused
 * nothing.
 */
import { GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { gitlabDropModelKeys, pipelineModelKeys } from "@intentius/chant/ci-model-keys";
import { REFUSED_SUMMARY_DIR, REFUSED_WAVE_DIR, REFUSED_WAVE_RECORD } from "@intentius/chant/ci-respond-summary-env";
import { GITLAB_APPLY_PR_VAR, PR_APPLY_PHASE_JOBS } from "@intentius/chant/components/pr-pipeline";
import { refusedLedgerLines, refusedWaveJobs, REFUSED_LEDGER_DIR_ENV, REFUSED_MODEL_ENV, REFUSED_MODEL_JOB, REFUSED_SUMMARY_JOB } from "@intentius/chant/components/refused-wave-jobs";
import { memberRepoPath, type ComponentPipelineOptions as GenerateGitlabOptions } from "@intentius/chant/lexicon";
import { gitlabAccess, gitlabModelEnvironment } from "@intentius/chant/ci-gitlab-secrets";
import { pipelineProduct } from "@intentius/chant/ci-product-words";
import { chantVersion, installLines } from "./review-jobs";

type PrLoop = NonNullable<GenerateGitlabOptions["prLoop"]>;

/** The two jobs after the apply before merge, or none when the options ask for no summary. They run in the apply's stage, after it by `needs:`. */
export function refusedWaveGitlabJobs(o: {
  env: string;
  image: string;
  stage: string;
  /** The rule the apply before merge runs under. */
  rule: string;
  loop: PrLoop;
  member?: GenerateGitlabOptions["member"];
  named: (job: string) => string;
  /** The lines that enter a member's directory and set the job up. */
  enter: string[];
  beforeScript: string[];
}): Array<{ name: string; bare: string; needs: string[]; job: Record<string, unknown> }> {
  const made = refusedWaveJobs("gitlab", o.env, o.loop, o.member);
  if (!made) return [];
  const inRepo = (path: string): string => (o.member ? memberRepoPath(o.member, path) : path);
  const refused = `$CI_PROJECT_DIR/${inRepo(REFUSED_WAVE_DIR)}/${REFUSED_WAVE_RECORD}`;
  const none = `if [ ! -f "${refused}" ]; then echo "the apply handed on no refused plan"; exit 0; fi`;
  const rules = [{ if: o.rule, when: "always" }];
  const others = pipelineModelKeys(o.loop).filter((k) => k !== made.keyEnv);
  // One of the two refused: the gate, or the record of an apply that found its plan moved.
  const refusing = [PR_APPLY_PHASE_JOBS.gate, PR_APPLY_PHASE_JOBS.record].map(o.named);
  const takes = refusing.map((job) => ({ job, artifacts: true }));
  const model = o.named(REFUSED_MODEL_JOB);
  return [
    {
      name: model,
      bare: REFUSED_MODEL_JOB,
      needs: refusing,
      job: {
        stage: o.stage,
        image: o.image,
        needs: takes,
        rules,
        timeout: `${made.timeout + 10} minutes`,
        ...gitlabAccess(gitlabModelEnvironment(pipelineProduct({ words: o.loop.words }))),
        variables: { GIT_STRATEGY: "none" },
        script: [
          `chant_model_key="$${made.keyEnv}"; unset ${made.keyEnv}`,
          ...gitlabDropModelKeys(others),
          none,
          // The job's read token reaches the ledger's fetch alone.
          ...(made.limited ? [`export ${REFUSED_LEDGER_DIR_ENV}="\${TMPDIR:-/tmp}/chant-refused-ledger"`, ...refusedLedgerLines("$CI_SERVER_URL/$CI_PROJECT_PATH.git", "gitlab-ci-token:$CI_JOB_TOKEN")] : []),
          GITLAB_DROP_JOB_TOKENS,
          ...installLines(chantVersion(), "chant-refused-run"),
          ["cat > model.mjs <<'MODEL'", made.module, "MODEL"].join("\n"),
          `export ${REFUSED_MODEL_ENV.dir}="$CI_PROJECT_DIR/${inRepo(REFUSED_WAVE_DIR)}" ${REFUSED_MODEL_ENV.out}="$CI_PROJECT_DIR/${inRepo(REFUSED_SUMMARY_DIR)}"`,
          `${made.keyEnv}="$chant_model_key" node --import tsx model.mjs`,
        ],
        artifacts: { when: "always", paths: [inRepo(REFUSED_SUMMARY_DIR)] },
      },
    },
    {
      name: o.named(REFUSED_SUMMARY_JOB),
      bare: REFUSED_SUMMARY_JOB,
      needs: [...refusing, model],
      job: {
        stage: o.stage,
        image: o.image,
        needs: [...takes, { job: model, artifacts: true }],
        rules,
        variables: { PR_NUMBER: `$${GITLAB_APPLY_PR_VAR}`, ...made.note.env },
        // The target branch's commit: the job's own clone, where none of the merge request's code runs.
        script: [none, ...gitlabDropModelKeys([made.keyEnv, ...others]), ...o.enter, ...o.beforeScript, made.note.command],
      },
    },
  ];
}
