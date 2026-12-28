/**
 * The product plan workflow on GitHub Actions (#4799): the pull request plan
 * jobs of a product whose plan step runs its own plan verb, written from
 * `ProductPipelineOptions` with no component graph. A product calls it in
 * process and writes the YAML, or adds its own jobs to the document first.
 *
 * Each plan job (`plan`, or `plan-<target>`) holds no forge token while the
 * change's code runs (#4295): the checkout script alone sees the job's
 * token, every later step starts without the token variables, and the plan
 * verb is the job's last step, handing `.chant/pr` on as the job's outputs.
 * A target's variables and secrets are on its write probe and its plan step
 * only. The note job (`plan-note`, or `plan-note-<target>`) checks out the
 * target branch's commit, takes the directory back, keeps it as the run's
 * artifact, and posts the note and the plan status with `pr-post`, which
 * renders a `PrReport` or a product's plan note hand-off.
 *
 * With `forks: "skip"` neither job runs for a pull request from a fork. A
 * comment never plans a fork's pull request again, with it or without.
 *
 * No job that runs the change's code asks for a scope that writes. With
 * `pending` the `<plan job>-start` job posts the pending status, and the
 * `<re-plan job>-start` job decides what a comment plans, replies, and names
 * the head commit the re-plan job checks out.
 *
 * With `evidence` (#4870) the note job signs the plan job's `plan` and
 * `policy` checks from the report it took back, before it posts, so the
 * note says which were signed; the job then pushes `refs/notes/chant/evidence`, so it
 * asks for `contents: write`.
 *
 * With `productPlan.record` (#4899) the plan step writes the plan job's
 * run record into `.chant/pr`, and the note job keeps it on
 * `chant/lifecycle` with `pr-post --record-run`, so it asks for `contents:
 * write`. With `checkJob` and `refGateStatus` (#4935) the check, check
 * evidence and ref gate jobs come after the note jobs (`./pr-check-jobs.ts`).
 *
 * With `productPlan.trade` (#4963) the plan and re-plan jobs trade the
 * job's OIDC token before the checkout, and later steps drop the token
 * request variables; `previousMarker` reads the previous note's product
 * marker before the checkout; `replan: { dispatch, reply, notAffected }`
 * re-plans from `workflow_dispatch`, replies to the `/<product>` comments
 * no other job takes, and answers "not affected" for a narrowed re-plan.
 * With a `login` or `idTokens` (#5021) the login's steps alone keep those
 * variables: the setup, the probe and the plan step start without them, so
 * the change's code cannot request another token (on Forgejo, cannot hold
 * the run's own token). A product's own `idTokens`, which its plan verb
 * requests, leave them in the plan step.
 *
 * With `commentJob` (#4946) the `comment` job (#5027: or the product's
 * `commentJob.jobName`, such as `apply-comment`) answers every `/<product>`
 * comment no other job takes, and with `locks: "plan"` the lock jobs take
 * what each plan selected, release it on close, and answer the lock and
 * unlock comments (`commentJobsDoc` below).
 *
 * With `productPlan.reach` (#4979) one `lock` job, beside the plans and
 * at the target branch's commit, locks what the change reaches by the
 * product's reach line (`chant lock --reach`), in place of the lock jobs
 * that read a `PrReport`. With waves on merge the comment job writes a
 * `wave-<n>` stop on `chant/lifecycle` before it runs the apply again, so it
 * asks for `contents: write`.
 *
 * Forgejo renders the same document through its dialect
 * (`generateForgejoProductPlanPipeline` in the forgejo lexicon).
 */

import { CI_IMAGE, GITHUB_JOB_TOKEN, githubRunsOn } from "@intentius/chant/ci-jobs";
import { COMMENT_ALLOW_ENV, COMMENT_ALLOW_FORGE_ENV, COMMENT_ALLOW_TOKEN_ENV } from "@intentius/chant/ci-comment-allow";
import { CHECKOUT_TOKEN_ENV, checkoutScript, dropForgeTokens, dropJobTokens, handoverOutputs, handoverTrap, takeOverScript } from "@intentius/chant/ci-handover";
import { PR_LOCK_JOB, PR_UNLOCK_JOB, PR_ENV_SWEEP_CRON, PR_STALE_JOB, PREVIEW_COMMENT_ENV, prLockCommand, prLoopJobStage, prLoopRunner, prLoopSetup, prUnlockCommand } from "@intentius/chant/components/pr-pipeline";
import { productPipelineJobs, type ProductPipelineJobs, type ProductPipelineOptions } from "@intentius/chant/components/product-pipeline";
import {
  PENDING_JS,
  PLAN_ARGUMENT_ENV,
  PLAN_NOTE_NOTICES_ENV,
  planVerbLines,
  PREVIOUS_MARKER_JS,
  productPlanContext,
  productPlanReportDir,
  productPlanStartJobName,
  productPlanWorkflowFile,
  productPlanWorkflowName,
  REPLAN_DECIDE_JS,
  replanDecideJs,
  SAME_REPOSITORY_IF,
  type ProductPlanJob,
  type ProductPlanOptions,
} from "@intentius/chant/components/product-plan";
import { gitlabTradeIdTokens, TRADE_SPEC_ENV, tradeLine } from "@intentius/chant/ci-identity";
import { PLAN_IDENTITY_KEY, type PlanIdentityMark } from "@intentius/chant/ci-identity-handover";
import { CHECKOUT, emitWorkflowYAML, runSteps, UPLOAD_ARTIFACT, type GithubWorkflowDoc } from "./ci-jobs";
import { githubCheckJobs } from "./pr-check-jobs";
import { actionDispatchInputs, githubActionJob, githubApplySide, githubStaleJob, prEnvGithubJobs, prEnvTrigger } from "./pr-side-jobs";

/** What {@link generateProductPlanPipeline} takes: the product pipeline's options with `productPlan`, and how the jobs are set up. */
export interface ProductPlanPipelineOptions extends ProductPipelineOptions {
  productPlan: ProductPlanOptions;
  /** The image every job runs in. Default chant's CI image, which gets the engine setup lines. */
  image?: string;
  /** Lines after the setup in every job, such as the product's install. In the plan job they run without the forge tokens. */
  beforeScript?: string[];
  /** Lines after the plan verb, in the plan step. */
  extraScript?: string[];
  /** Comment lines above the document, `#` included. */
  header?: string[];
}

/** The product plan workflow: its YAML, the document it was emitted from, the product pipeline's jobs, and the file it goes in. */
export interface ProductPlanPipeline {
  yaml: string;
  doc: GithubWorkflowDoc;
  jobs: ProductPipelineJobs;
  /** The file to write the YAML to, from the repository root (#5003): `productPlan.workflowFile`, or `<workflow directory>/<workflow>.yml`. */
  path: string;
}

/** The plan step's id, whose outputs carry the hand-off directory to the note job. */
const PLAN_STEP_ID = "plan";

/** A job's `env` with only the variables `names` lists, or none. */
const startEnv = (env: Record<string, string> | undefined, names: string[]): { env?: Record<string, string> } => {
  const kept = Object.entries(env ?? {}).filter(([name]) => names.includes(name));
  return kept.length > 0 ? { env: Object.fromEntries(kept) } : {};
};

/** The product plan workflow's document for GitHub or Forgejo (#4799). */
export function buildProductPlanGithubDoc(forge: "github" | "forgejo", env: string, options: ProductPlanPipelineOptions): { doc: GithubWorkflowDoc; jobs: ProductPipelineJobs; path: string } {
  const { image: given, beforeScript = [], extraScript = [], header, ...pipeline } = options;
  const image = given ?? CI_IMAGE;
  const jobs = productPipelineJobs(forge, env, pipeline);
  const plans = jobs.productPlan!;
  const plan = options.productPlan;
  const branch = options.branch ?? "main";
  const fork = plan.forks === "skip" ? ` && ${SAME_REPOSITORY_IF}` : "";
  // #5715: every step after the checkout starts without the forge tokens and the variables an OIDC token is requested with.
  // #5021: the login's own steps keep the request variables, and so does the plan step with a product's own idTokens, which
  // its plan verb asks the forge for.
  const dropOf = (keep = false): string => (keep ? dropForgeTokens("sh") : dropJobTokens("sh"));
  // #4946: with `locks: "plan"` a closed pull request starts the unlock job alone.
  const locks = (jobs.locks?.length ?? 0) > 0;
  const prEnv = options.prEnvironment === true;
  const closes = locks;
  const notClosed = closes ? " && github.event.action != 'closed'" : "";
  const setup = [...prLoopSetup(image, options.engineSetup), ...beforeScript];
  const targets = plans.flatMap((p) => (p.target ? [p.target] : []));
  // The steps between the checkout and the plan step (#4899, #4931): the control read, the product's steps, the setup lines, the login and the probe.
  const middle = (p: ProductPlanJob, env: Record<string, string>): Record<string, unknown>[] => {
    const drop = dropOf();
    return [
      ...(p.control ? [{ name: p.control.stepName, env: p.control.env, run: p.control.script }] : []),
      ...(p.setup ?? []).map((s) =>
        s.uses !== undefined
          ? { ...(s.name ? { name: s.name } : {}), uses: s.uses, ...(s.with ? { with: s.with } : {}), ...(s.env ? { env: s.env } : {}) }
          : { ...(s.name ? { name: s.name } : {}), ...(s.env ? { env: s.env } : {}), run: `${drop}\n${s.run}` },
      ),
      ...setup.map((line) => ({ run: `${drop}\n${line}` })),
      // The login alone asks the forge for the token.
      ...(p.login ?? []).map((st) => ({ name: st.name, run: `${dropOf(true)}\n${st.run.join("\n")}` })),
      ...(p.writeProbe ? [{ name: "This job cannot write", env, run: `${drop}\n${p.writeProbe}` }] : []),
    ];
  };
  // #5003: each job's report directory and status context, the product's or chant's.
  const dirOf = productPlanReportDir;
  const contextOf = (p: ProductPlanJob): string => productPlanContext(p, jobs.words);
  const planRun = (p: ProductPlanJob, before: string[] = []): string => [dropOf(p.ownIdTokens === true), ...handoverTrap(dirOf(p), forge), ...before, ...planVerbLines(p), ...extraScript].join("\n");
  // #4963: the trade, before the checkout, for the plan identities' own credentials; the later steps hold no OIDC token.
  const tradeStep = (p: ProductPlanJob): Record<string, unknown>[] =>
    p.trade ? [{ name: "Trade the job's OIDC token for the plan identities", env: { [TRADE_SPEC_ENV]: JSON.stringify(p.trade) }, run: tradeLine("$GITHUB_ENV", "github-env") }] : [];
  // #4963: the previous note's product marker for the plan verb, read with the token before the checkout.
  const previousStep = (p: ProductPlanJob, pr: string): Record<string, unknown>[] =>
    p.previous
      ? [{
          name: "Read the previous note's marker",
          env: { CHANT_PREVIOUS_TOKEN: GITHUB_JOB_TOKEN, CHANT_PREVIOUS_PR: pr, CHANT_PREVIOUS_NOTE: p.previous.marker, CHANT_PREVIOUS_NAME: p.previous.name },
          run: `(cd / && node -e '${PREVIOUS_MARKER_JS}')`,
        }]
      : [];
  // The plan job runs the change's code, so it asks for no scope that writes: the start job posts the pending status.
  const permissions = (p: ProductPlanJob): Record<string, string> => ({ contents: "read", ...(p.previous ? { "pull-requests": "read" } : {}), ...(p.idTokens ? { "id-token": "write" } : {}) });
  /** The tokens the login or the plan verb reads itself; the trade's credentials stand in for its own. */
  const handedTokens = (p: ProductPlanJob): Record<string, string> => {
    const traded = p.trade ? gitlabTradeIdTokens(p.trade) : {};
    return Object.fromEntries(Object.entries(p.idTokens ?? {}).filter(([v]) => !(v in traded)));
  };
  const pendingStep = (p: ProductPlanJob, sha: string, cond?: string): Record<string, unknown>[] =>
    p.pending
      ? [{
          ...(cond ? { if: cond } : {}),
          name: "Say on the head that the plan started",
          env: { CHANT_PENDING_TOKEN: GITHUB_JOB_TOKEN, CHANT_PENDING_SHA: sha, CHANT_PENDING_CONTEXT: p.pending.context, CHANT_PENDING_DESCRIPTION: p.pending.description },
          run: `(cd / && node -e '${PENDING_JS}')`,
        }]
      : [];
  // #4931: the note job's own lines, before pr-post (writing notices to a file outside the report) and after it.
  // The file is named in the step's shell: RUNNER_TEMP is the container's, which `runner.temp` is not in a container job.
  const notices = `export ${PLAN_NOTE_NOTICES_ENV}="\${RUNNER_TEMP:-/tmp}/chant-plan-note-notices"`;
  // #4963: with pullRequest the lines read the note's pull request and head, the post step's.
  const noteEnv = (p: ProductPlanJob, post: Record<string, string>): Record<string, string> =>
    p.noteSteps?.pullRequest ? { GITHUB_TOKEN: GITHUB_JOB_TOKEN, PR_NUMBER: post.PR_NUMBER!, HEAD_SHA: post.HEAD_SHA! } : { GITHUB_TOKEN: GITHUB_JOB_TOKEN };
  const noteBefore = (p: ProductPlanJob, post: Record<string, string>): Record<string, unknown>[] => (p.noteSteps?.before.length ? [{ name: "The product's lines before the note", if: "always()", env: noteEnv(p, post), run: [notices, ...p.noteSteps.before].join("\n") }] : []);
  const noteAfter = (p: ProductPlanJob, post: Record<string, string>): Record<string, unknown>[] => (p.noteSteps?.after.length ? [{ name: "The product's lines after the note", if: "always()", env: noteEnv(p, post), run: p.noteSteps.after.join("\n") }] : []);
  const postRun = (p: ProductPlanJob, command: string): string => (p.noteSteps?.before.length ? `${notices}\n${command}` : command);
  // #5709: the control repo's ledger for the note's cross-stack edges, in the note job, which runs none of the change's code.
  const noteControl = (p: ProductPlanJob): Record<string, unknown>[] => (p.noteControl ? [{ name: p.noteControl.stepName, if: "always()", env: p.noteControl.env, run: p.noteControl.script }] : []);
  const jobsDoc: Record<string, unknown> = {};
  /** Adds a start job, whose name no other job of the workflow may have. */
  const startJob = (of: string, job: Record<string, unknown>): string => {
    const name = productPlanStartJobName(of);
    if (plans.some((q) => [q.jobName, q.noteJobName, q.replan?.jobName, q.replan?.noteJobName].includes(name))) throw new Error(`the product plan's job ${name} has the name of the job that starts ${of}; rename it`);
    jobsDoc[name] = job;
    return name;
  };
  for (const p of plans) {
    // The one job with the token that writes the status. It checks nothing out.
    const started = p.pending
      ? startJob(p.jobName, {
          if: `github.event_name == 'pull_request'${notClosed}${fork}`,
          "runs-on": githubRunsOn(p.noteRunner),
          container: image,
          permissions: { statuses: "write" },
          // #5020: on the pull request's head, where the forge shows and requires it; GitHub's github.sha is the merge preview.
          steps: pendingStep(p, "${{ github.event.pull_request.head.sha }}"),
        })
      : undefined;
    jobsDoc[p.jobName] = {
      if: `github.event_name == 'pull_request'${notClosed}${fork}`,
      "runs-on": githubRunsOn(p.runner),
      container: image,
      permissions: permissions(p),
      ...(p.jobEnv ? { env: p.jobEnv } : {}),
      outputs: handoverOutputs(PLAN_STEP_ID, forge),
      steps: [
        // #4963: the previous note's marker and the trade, before any of the change's code is here.
        ...previousStep(p, "${{ github.event.pull_request.number }}"),
        ...tradeStep(p),
        // A script, not actions/checkout, whose post step runs at the job's end with the token as its input.
        { name: "Check out the change", env: { [CHECKOUT_TOKEN_ENV]: GITHUB_JOB_TOKEN }, run: checkoutScript(true, true) },
        ...middle(p, p.env),
        // The job's last step: a step after it would start beside whatever the change's code left running.
        {
          name: p.target ? `Plan ${p.target}` : "Plan the change",
          id: PLAN_STEP_ID,
          // #4899: with record, the record line reads its op, environment and labels.
          env: p.record ? { ...p.env, ...p.record.env } : p.env,
          run: planRun(p),
        },
      ],
    };
    jobsDoc[p.noteJobName] = {
      // After the start job too, so its pending status never lands on top of the plan's result.
      needs: [p.jobName, ...(started ? [started] : [])],
      if: `always() && github.event_name == 'pull_request'${fork} && (needs.${p.jobName}.result == 'success' || needs.${p.jobName}.result == 'failure')`,
      "runs-on": githubRunsOn(p.noteRunner),
      container: image,
      // #4289: `actions: read` lets pr-post ask when each scheduled watch last ran.
      // #4870: with evidence, `contents: write` pushes the signed checks to refs/notes/chant/evidence, where the ref gate (#4867) reads them.
      // #4869: signing keyless, the job asks for its OIDC token; Forgejo's dialect turns it into enable-openid-connect.
      // #4899: with record, `contents: write` pushes chant/lifecycle with the plan job's run record.
      permissions: { actions: "read", contents: p.evidence || p.record ? "write" : "read", "pull-requests": "write", statuses: "write", ...(p.evidence?.idToken ? { "id-token": "write" } : {}) },
      steps: [
        // The target branch's commit: the bin this job runs is the target branch's, and none of the change's code is here.
        { name: "Check out the target branch's commit", uses: CHECKOUT, with: { ref: "${{ github.event.pull_request.base.sha }}" } },
        ...runSteps(beforeScript),
        { name: "Take the plan report from the plan job", run: takeOverScript(p.jobName, dirOf(p), forge) },
        // #4870: the runner key (or #4869 the keyless signing) is in this step alone, in a job that runs none of the change's code.
        ...(p.evidence ? [{ name: "Sign the plan and policy evidence", if: "always()", env: p.evidence.env, run: p.evidence.lines.join("\n") }] : []),
        { name: "Keep the plan report", if: "always()", uses: UPLOAD_ARTIFACT, with: { name: p.artifact, path: dirOf(p), "if-no-files-found": "ignore", "include-hidden-files": true } },
        ...noteBefore(p, p.post.env),
        ...noteControl(p),
        { name: `Post the plan note and ${contextOf(p)}`, if: "always()", env: p.post.env, run: postRun(p, p.post.command) },
        ...noteAfter(p, p.post.env),
      ],
    };
  }
  // #4899: `/<product> <plan word> [<target>]` plans an open pull request again, in jobs of its own.
  const replans = plans.filter((p) => p.replan);
  for (const p of replans) {
    const r = p.replan!;
    const go = "steps.decide.outputs.go == '1'";
    const decided = (key: string): string => `\${{ needs.${productPlanStartJobName(r.jobName)}.outputs.${key} }}`;
    const says = r.comments.map((c) => `startsWith(github.event.comment.body, '${c}')`);
    const gated = r.gated.map((g) => `startsWith(github.event.comment.body, '${g.comment}')`);
    const github = forge === "github";
    // #4963: the reply job also answers every /<product> comment no other job takes.
    const replyIf = r.reply ? [`(${[`startsWith(github.event.comment.body, '${r.reply.prefix}')`, ...r.reply.others.map((o) => `!startsWith(github.event.comment.body, '${o}')`)].join(" && ")})`] : [];
    const commentIf = [
      "github.event_name == 'issue_comment'",
      github ? "github.event.issue.pull_request" : "(github.event.issue.pull_request || github.event.is_pull)",
      `(${[...says, ...gated, ...replyIf].join(" || ")})`,
      ...(github ? ["contains(fromJSON('[\"OWNER\",\"MEMBER\",\"COLLABORATOR\"]'), github.event.comment.author_association)"] : []),
    ].join(" && ");
    // The plan step reads the pull request, its base and the comment's argument from the decision, never the event.
    const replanEnv = { ...p.env, ...(p.record?.env ?? {}), BASE_SHA: decided("base"), PR_NUMBER: decided("pr"), [PLAN_ARGUMENT_ENV]: decided("argument"), ...(r.flags ? { [PREVIEW_COMMENT_ENV]: "${{ github.event.comment.body }}" } : {}) };
    // The job that decides, replies and says the plan started holds the scopes that write, and checks nothing out.
    const start = startJob(r.jobName, {
      // #4963: a dispatch that names a pull request re-plans it as the comment does.
      if: r.dispatch ? `(${commentIf}) || ${REPLAN_DISPATCH_IF}` : commentIf,
      "runs-on": githubRunsOn(p.noteRunner),
      container: image,
      permissions: { contents: "read", "pull-requests": r.reply ? "write" : "read", ...(p.pending ? { statuses: "write" } : {}) },
      // Of the plan job's variables only those a gated alias (`when`) reads: the rest, `pass`'s secrets among them, are the plan's.
      ...startEnv(p.jobEnv, r.gated.map((g) => g.when)),
      outputs: Object.fromEntries(["go", "pr", "head", "base", "argument"].map((k) => [k, `\${{ steps.decide.outputs.${k} }}`])),
      steps: [
        // The comment from the event file, the pull request and the commenter from the forge.
        {
          name: "Read the comment and decide whether it plans again",
          id: "decide",
          env: {
            CHANT_REPLAN_TOKEN: GITHUB_JOB_TOKEN,
            CHANT_REPLAN_COMMANDS: JSON.stringify(r.comments),
            ...(r.gated.length > 0 ? { CHANT_REPLAN_GATED: JSON.stringify(r.gated) } : {}),
            ...(p.target ? { CHANT_REPLAN_TARGET: p.target, CHANT_REPLAN_TARGETS: JSON.stringify(targets) } : {}),
            ...(github ? {} : { CHANT_REPLAN_PERMISSION: "1" }),
            ...(r.dispatch ? { CHANT_REPLAN_DISPATCH_ARGUMENT: r.dispatch.argument } : {}),
            ...(r.reply ? { CHANT_REPLAN_PRODUCT: r.reply.prefix, ...(r.reply.others.length > 0 ? { CHANT_REPLAN_OTHERS: JSON.stringify(r.reply.others) } : {}) } : {}),
            // INTENTIUS/terragucci#1461: the pipeline's list for the plan comment, read from this workflow on the default branch.
            ...(r.allow ? { [COMMENT_ALLOW_ENV]: JSON.stringify(r.allow.list), [COMMENT_ALLOW_FORGE_ENV]: forge, ...(r.allow.tokenSecret ? { [COMMENT_ALLOW_TOKEN_ENV]: `\${{ secrets.${r.allow.tokenSecret} }}` } : {}) } : {}),
          },
          run: `(cd / && node -e '${r.dispatch || r.reply || r.allow || r.flags ? replanDecideJs({ dispatch: Boolean(r.dispatch), reply: Boolean(r.reply), allow: Boolean(r.allow), flags: Boolean(r.flags) }) : REPLAN_DECIDE_JS}')`,
        },
        ...pendingStep(p, "${{ steps.decide.outputs.head }}", go),
      ],
    });
    jobsDoc[r.jobName] = {
      needs: [start],
      if: `needs.${start}.outputs.go == '1'`,
      "runs-on": githubRunsOn(p.runner),
      container: image,
      permissions: permissions(p),
      // A comment's run has the target branch's subject, so on Forgejo another job trades for this one.
      ...(forge === "forgejo" && p.idTokens ? { [PLAN_IDENTITY_KEY]: { idTokens: handedTokens(p) } satisfies PlanIdentityMark } : {}),
      ...(p.jobEnv ? { env: p.jobEnv } : {}),
      outputs: {
        go: decided("go"),
        pr: decided("pr"),
        head: decided("head"),
        ...(r.notAffected ? { argument: decided("argument") } : {}),
        ...handoverOutputs(PLAN_STEP_ID, forge),
      },
      steps: [
        // #4963: the previous note's marker and the trade, before the head is checked out.
        ...previousStep(p, decided("pr")),
        ...tradeStep(p),
        {
          // The commit the start job read, so a push after the comment is not planned under it.
          name: "Check out the pull request's head",
          env: { [CHECKOUT_TOKEN_ENV]: GITHUB_JOB_TOKEN, [REPLAN_REF_ENV]: decided("head") },
          run: checkoutScript(true, true, { refEnv: REPLAN_REF_ENV }),
        },
        ...middle(p, replanEnv),
        { name: p.target ? `Plan ${p.target} again` : "Plan the pull request again", id: PLAN_STEP_ID, env: replanEnv, run: planRun(r.command !== undefined ? { ...p, command: r.command } : p) },
      ],
    };
    jobsDoc[r.noteJobName] = {
      needs: [r.jobName],
      if: `always() && ${r.dispatch ? "(github.event_name == 'issue_comment' || github.event_name == 'workflow_dispatch')" : "github.event_name == 'issue_comment'"} && needs.${r.jobName}.outputs.go == '1' && (needs.${r.jobName}.result == 'success' || needs.${r.jobName}.result == 'failure')`,
      "runs-on": githubRunsOn(p.noteRunner),
      container: image,
      permissions: { actions: "read", contents: p.record ? "write" : "read", "pull-requests": "write", statuses: "write" },
      steps: [
        // The target branch's commit, which an issue_comment run checks out: none of the change's code is here.
        { name: "Check out the target branch's commit", uses: CHECKOUT },
        ...runSteps(beforeScript),
        { name: "Take the plan report from the re-plan job", run: takeOverScript(r.jobName, dirOf(p), forge) },
        { name: "Keep the plan report", if: "always()", uses: UPLOAD_ARTIFACT, with: { name: r.artifact, path: dirOf(p), "if-no-files-found": "ignore", "include-hidden-files": true } },
        ...noteBefore(p, r.post.env),
        ...noteControl(p),
        { name: `Post the plan note and ${contextOf(p)}`, if: "always()", env: r.post.env, run: postRun(p, r.post.command) },
        ...noteAfter(p, r.post.env),
      ],
    };
  }
  // #4946: the comment job, the lock jobs and the comment lock jobs, each at the target branch's commit.
  const commentDoc = commentJobsDoc(forge, jobs, plans, image, beforeScript);
  // #5027: the comment job may take the product's name, which no other job of the workflow may have.
  if (jobs.comment && jobsDoc[jobs.comment.jobName] !== undefined) throw new Error(`commentJob.jobName ${JSON.stringify(jobs.comment.jobName)} is the name of another job of the workflow`);
  Object.assign(jobsDoc, commentDoc);
  // #4935: the check job, its evidence job and the ref gate's status job, after the plan note jobs.
  const checkDoc: Record<string, unknown> = githubCheckJobs({
    forge,
    image,
    setup,
    beforeScript,
    // The check job holds no credentials, so a fork's pull request runs it too.
    when: `github.event_name == 'pull_request'${notClosed}`,
    trustedWhen: `github.event_name == 'pull_request'${notClosed}${fork}`,
    ...(jobs.check ? { check: jobs.check } : {}),
    ...(jobs.refGate ? { refGate: jobs.refGate } : {}),
    refGateNeeds: plans.map((p) => p.noteJobName),
  });
  if (jobs.comment && checkDoc[jobs.comment.jobName] !== undefined) throw new Error(`commentJob.jobName ${JSON.stringify(jobs.comment.jobName)} is the name of another job of the workflow`);
  Object.assign(jobsDoc, checkDoc);
  // #5709: the jobs the pull request loop has beside its plan, rendered as it renders them.
  const side = sideJobsDoc(forge, env, options, jobs, image, beforeScript, extraScript);
  for (const [key, job] of Object.entries(side)) {
    if (jobsDoc[key] !== undefined) throw new Error(`the ${key} job's name is another job's of the workflow`);
    jobsDoc[key] = job;
  }
  const pushes = side.record !== undefined || side[PR_STALE_JOB] !== undefined;
  const action = jobs.action;
  const name = plan.workflow ?? productPlanWorkflowName(env, options.member);
  // #4963: a dispatch re-plans the pull request its pr input names, the argument from the input the re-plan names.
  const dispatch = replans.find((p) => p.replan!.dispatch)?.replan!.dispatch;
  // #4946: the comment job and the comment lock jobs start on a comment too.
  const comments = replans.length > 0 || jobs.comment !== undefined || locks || action !== undefined || jobs.applyBeforeMerge !== undefined;
  // #4899: one run per pull request; a comment's run is in a group of its own comment, so it never cancels a plan.
  // #4963: a dispatch's run is in a group of its own run.
  // #5709: a run that is no pull request's, a push's or a schedule's too, is in a group of its own.
  // A pull request starts a second run for its environment (`pull_request_target`), whose jobs hold a group each.
  const other = pushes || prEnv || action !== undefined;
  const onPull = prEnv ?"github.event_name == 'pull_request' && github.event.pull_request.number" : "github.event.pull_request.number";
  const groupKey = other
    ? `${onPull} || github.event.comment.id && format('comment-{0}', github.event.comment.id) || format('run-{0}', github.run_id)`
    : !comments
      ? "github.event.pull_request.number"
      : dispatch
        ? "github.event.pull_request.number || github.event.comment.id && format('comment-{0}', github.event.comment.id) || format('dispatch-{0}', github.run_id)"
        : "github.event.pull_request.number || format('comment-{0}', github.event.comment.id)";
  const concurrency = plan.concurrency
    ? {
        group: `${plan.concurrency.group ?? name}-\${{ ${groupKey} }}`,
        "cancel-in-progress": plan.concurrency.cancelInProgress === true,
      }
    : undefined;
  const doc: GithubWorkflowDoc = {
    ...(header && header.length > 0 ? { header } : {}),
    name,
    on: {
      // #4946: with locks the pull_request trigger fires on close too, for the unlock job, and the plan skips that event.
      pull_request: { branches: [branch], ...(closes ? { types: ["opened", "synchronize", "reopened", "closed"] } : {}) },
      ...(pushes ? { push: { branches: [branch] } } : {}),
      ...(prEnv ? { ...prEnvTrigger(branch), schedule: [{ cron: PR_ENV_SWEEP_CRON }] } : {}),
      ...(comments ? { issue_comment: { types: ["created"] } } : {}),
      ...(dispatch || action
        ? {
            workflow_dispatch: {
              inputs: {
                ...(action ? actionDispatchInputs(action, jobs.words) : {}),
                ...(dispatch ? { pr: { description: "The number of a pull request to plan again", required: false, type: "string" },
                [dispatch.argument]: { description: targets.length > 0 ? `One target of it to plan again: ${targets.join(", ")}` : "The one word the plan command takes after it, to plan part of it again", required: false, type: "string" } } : {}),
              },
            },
          }
        : {}),
    },
    env: { CHANT_ENV: env },
    ...(concurrency ? { concurrency } : {}),
    jobsDoc,
  };
  return { doc, jobs, path: productPlanWorkflowFile(forge, env, plan, options.member) };
}

/**
 * The jobs beside the plan that the pull request loop has too (#5709),
 * GitHub-shaped for both forges, from the renderers it uses
 * (`./pr-side-jobs.ts`): the apply before merge and the record, the stale
 * notes when no waves workflow marks them, the action job and the pull
 * request environment's jobs. Each runs on its stage's runner.
 */
function sideJobsDoc(forge: "github" | "forgejo", env: string, options: ProductPlanPipelineOptions, jobs: ProductPipelineJobs, image: string, beforeScript: string[], extraScript: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const loop = { ...options, words: jobs.words, forge };
  const early = jobs.applyBeforeMerge;
  // #5709: the member is at the repository's root, so its name goes in the groups and the commands and no path moves.
  const member = options.member ? { member: { name: options.member, dir: "." } } : {};
  if ((early || options.productPlan.recordOnMerge) && jobs.record) {
    const { recordJob, greenJobs, refusedJobs } = githubApplySide({ forge, env, image, beforeScript, extraScript: [], loop, apply: early ?? jobs.record, record: jobs.record, waveJobs: [], ...member, ...(jobs.action ? { action: jobs.action } : {}) });
    for (const [name, job] of [recordJob, ...greenJobs, ...refusedJobs]) out[name] = job;
  }
  if (jobs.stale) out[PR_STALE_JOB] = githubStaleJob(jobs.stale, { image, beforeScript, rooted: true });
  if (jobs.action) out[jobs.action.jobName] = githubActionJob(jobs.action, { forge, env, image, beforeScript, loop, ...member });
  if (options.prEnvironment) Object.assign(out, prEnvGithubJobs(forge, image, beforeScript, extraScript, loop, member.member).jobs);
  for (const [name, job] of Object.entries(out)) out[name] = { ...(job as Record<string, unknown>), "runs-on": githubRunsOn(prLoopRunner(options, prLoopJobStage(name))) };
  return out;
}

/**
 * The comment job and the lock jobs (#4946), GitHub-shaped for both forges.
 *
 * - `comment`, with `commentJob`: on every `/<product>` comment (and every
 *   alias's), `chant components pr-comment` answers what no other job
 *   takes. GitHub starts it for an owner, member or collaborator alone; the
 *   command reads the commenter's permission itself on both forges. With
 *   waves on merge it may start the waves' run again, so it asks for
 *   `actions: write`.
 * - With `locks: "plan"`: a `lock` job (`lock-<target>`) after each plan
 *   job takes the locks its `PrReport` selected (`chant lock
 *   --from-report`; a plan note hand-off selects none, so it takes none),
 *   `unlock` releases them when the pull request closes, and the comment
 *   lock and unlock jobs answer `/<product> lock` and `/<product> unlock`.
 *
 * Each runs at the target branch's commit, so none of the change's code
 * runs in a job that holds a write token.
 */
function commentJobsDoc(forge: "github" | "forgejo", jobs: ProductPipelineJobs, plans: ProductPlanJob[], image: string, beforeScript: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const github = forge === "github";
  const onPr = github ? "github.event.issue.pull_request" : "(github.event.issue.pull_request || github.event.is_pull)";
  const trusted = github ? ["contains(fromJSON('[\"OWNER\",\"MEMBER\",\"COLLABORATOR\"]'), github.event.comment.author_association)"] : [];
  const atTarget = { name: "Check out the target branch's commit", uses: CHECKOUT, with: { "fetch-depth": 0 } };
  const c = jobs.comment;
  if (c) {
    out[c.jobName] = {
      if: ["github.event_name == 'issue_comment'", onPr, `(${c.prefixes.map((p) => `startsWith(github.event.comment.body, '${p}')`).join(" || ")})`, ...trusted].join(" && "),
      "runs-on": githubRunsOn(c.runner),
      container: image,
      // #4979: with the waves' op it writes a wave stop on chant/lifecycle before a re-run, so it pushes.
      // #4984: before merge it also reads the checks the requires ask about, and dispatches the waves for the decided head.
      permissions: { actions: c.jobs.applyOnMerge || c.jobs.wavesBeforeMerge ? "write" : "read", contents: c.jobs.waves ? "write" : "read", "pull-requests": "write", statuses: "read", ...(c.jobs.wavesBeforeMerge ? { checks: "read" } : {}) },
      steps: [
        // #4984: the decision diffs the change from the default branch's history, so it takes all of it.
        { name: "Check out the target branch's commit", uses: CHECKOUT, ...(c.jobs.wavesBeforeMerge ? { with: { "fetch-depth": 0 } } : {}) },
        ...runSteps(beforeScript),
        { name: "Answer the comment", env: c.env, run: c.command },
      ],
    };
  }
  if (!jobs.locks?.length) return out;
  const bin = jobs.words.bin;
  const reach = jobs.reachLock;
  // #5027: the comment job's name, the product's, is none of the lock jobs'.
  const lockNames = [...(reach ? [reach.jobName] : plans.map((p) => (p.target ? `${PR_LOCK_JOB}-${p.target}` : PR_LOCK_JOB))), PR_UNLOCK_JOB, ...jobs.locks.map((j) => j.jobName)];
  if (c && lockNames.includes(c.jobName)) throw new Error(`commentJob.jobName ${JSON.stringify(c.jobName)} is the name of another job of the workflow`);
  // #4979: with reach, one lock job beside the plans locks what the change reaches, read from git at the target branch's commit.
  // A fork's pull request takes no lock: its run holds no token that writes.
  if (reach) {
    out[reach.jobName] = {
      if: `github.event_name == 'pull_request' && github.event.action != 'closed' && ${SAME_REPOSITORY_IF}`,
      "runs-on": githubRunsOn(reach.runner),
      container: image,
      permissions: { contents: "write", "pull-requests": "read", statuses: "write" },
      steps: [
        { name: "Check out the target branch's commit", uses: CHECKOUT, with: { ref: "${{ github.event.pull_request.base.sha }}", "fetch-depth": 0 } },
        ...runSteps(beforeScript),
        { name: "Lock what the change reaches", env: reach.env, run: reach.command },
      ],
    };
  }
  for (const p of reach ? [] : plans) {
    // #5003: the plan job's report directory, the product's or chant's.
    const dir = productPlanReportDir(p);
    const report = `${dir}/pr-plan.json`;
    out[p.target ? `${PR_LOCK_JOB}-${p.target}` : PR_LOCK_JOB] = {
      // The plan job's outputs carry the report; a plan that was skipped or failed leaves this job skipped.
      needs: [p.jobName],
      if: "github.event_name == 'pull_request' && github.event.action != 'closed'",
      "runs-on": githubRunsOn(p.noteRunner),
      container: image,
      permissions: { contents: "write", "pull-requests": "read", statuses: "write" },
      steps: [
        { name: "Check out the target branch's commit", uses: CHECKOUT, with: { ref: "${{ github.event.pull_request.base.sha }}", "fetch-depth": 0 } },
        ...runSteps(beforeScript),
        { name: "Take the plan report from the plan job", run: takeOverScript(p.jobName, dir, forge) },
        {
          name: p.target ? `Lock what the plan of ${p.target} selected` : "Lock what the plan selected",
          env: { PR_NUMBER: "${{ github.event.pull_request.number }}", HEAD_SHA: "${{ github.event.pull_request.head.sha }}", GITHUB_TOKEN: GITHUB_JOB_TOKEN },
          run: `if [ -f ${report} ]; then ${prLockCommand(forge, bin, dir)}; else echo "The plan wrote no ${report}, so it selected nothing to lock."; fi`,
        },
      ],
    };
  }
  out[PR_UNLOCK_JOB] = {
    if: "github.event_name == 'pull_request' && github.event.action == 'closed'",
    "runs-on": githubRunsOn(jobs.locks[0]!.runner),
    container: image,
    permissions: { contents: "write" },
    steps: [
      { name: "Check out the target branch's commit", uses: CHECKOUT, with: { ref: "${{ github.event.pull_request.base.sha }}", "fetch-depth": 0 } },
      ...runSteps(beforeScript),
      { name: "Release the pull request's locks", env: { PR_NUMBER: "${{ github.event.pull_request.number }}" }, run: prUnlockCommand(bin) },
    ],
  };
  for (const job of jobs.locks) {
    out[job.jobName] = {
      if: ["github.event_name == 'issue_comment'", onPr, `startsWith(github.event.comment.body, '${job.comment}')`, ...trusted].join(" && "),
      "runs-on": githubRunsOn(job.runner),
      container: image,
      permissions: { contents: "write", "pull-requests": "read", statuses: "write" },
      steps: [atTarget, ...runSteps(beforeScript), { name: job.command === "lock" ? "Keep the locks the pull request's plan took" : "Release the pull request's locks", env: job.env, run: job.line }],
    };
  }
  return out;
}

/** The variable the re-plan's checkout script reads the pull request's head commit from (#4899). */
const REPLAN_REF_ENV = "CHANT_REPLAN_REF";
/** A dispatch that names a pull request (#4963): the re-plan's, as terragucci's `REPLAN_DISPATCH`. */
export const REPLAN_DISPATCH_IF = "(github.event_name == 'workflow_dispatch' && github.event.inputs.pr != '')";

/**
 * The product plan workflow on GitHub Actions (#4799): a plan job and a
 * plan-note job per target, from `ProductPipelineOptions` with
 * `productPlan`, and no component graph.
 */
export function generateProductPlanPipeline(env: string, options: ProductPlanPipelineOptions): ProductPlanPipeline {
  const { doc, jobs, path } = buildProductPlanGithubDoc("github", env, options);
  return { yaml: emitWorkflowYAML(doc), doc, jobs, path };
}
