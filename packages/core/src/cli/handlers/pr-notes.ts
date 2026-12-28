/**
 * `chant components pr-notes --forge gitlab` (#4785): the note-commands job.
 *
 * GitLab starts no pipeline on a note, so a scheduled pipeline of the default
 * branch runs this: it reads the merge requests' notes through chant's forge
 * reads, and for each new command from a Developer or above starts the job
 * that answers it (`../../ci-note-commands.ts`). The flags name the jobs the
 * pipeline has, as `chant build --pr-loop --note-commands` wrote them. Each
 * answered note is recorded on `chant/lifecycle`.
 *
 * `--requester` (#5709) is the action job's first line: it prints the login
 * of whoever asked for the action, the note's author as GitLab gives it, and
 * exits 1 when GitLab does not say.
 *
 * `--forge azure-devops` (#5350): Azure Pipelines starts no run on a
 * comment either, so a scheduled run of the target branch reads the pull
 * requests' threads the same way, answers a command from an identity with
 * Contribute on the repository, and for a plan comment runs the pull
 * request's build validation again (`azureNoteRuns`).
 */

import { resolve } from "node:path";
import { activeProductWords } from "../../ci-product-words";
import { AZURE_DEVOPS_ROLES, azureDevOpsPipelines, actionRequester, azureNoteRuns, chantNoteRuns, gitlabPipelines, ledgerNoteLog, pollNoteCommands, type ChantNoteJobs } from "../../ci-note-commands";
import { COMMENT_ALLOW_ENV, COMMENT_ALLOW_TOKEN_ENV, commentAllowFromEnv, type CommentAllow } from "../../ci-comment-allow";
import { COMMENT_JOBS_ENV, type CommentJobs } from "../../ci-comment-commands";
import { beforeMergeDeps, commentJobsFromEnv } from "./pr-comment";
import { forgeFromEnv, forgeTargetFromEnv, type PrForge } from "../../pr-forge";
import { forgeReadsFor, gitlabNoteReads } from "../../pr-forge-reads";
import { azureForgeClient, azureForgeTarget } from "../../pr-forge-azure-devops";
import { formatError, formatInfo, formatWarning } from "../format";
import type { CommandContext } from "../registry";

const fail = (message: string): number => {
  console.error(formatError({ message }));
  return 1;
};

/** The jobs a note may start, as the generated command's flags and `CHANT_COMMENT_JOBS` name them. */
export function noteJobsOf(args: Pick<CommandContext["args"], "previewComment" | "applyBeforeMerge" | "applyOnMerge" | "locks" | "actionJob" | "agentJob" | "commitJobs">, more: CommentJobs = {}): ChantNoteJobs {
  return {
    ...(args.previewComment ? { preview: true } : {}),
    ...(args.applyBeforeMerge ? { applyBeforeMerge: true } : {}),
    ...(args.applyOnMerge ? { applyOnMerge: true } : {}),
    ...(args.locks ? { locks: true } : {}),
    ...(args.actionJob ? { actions: true } : {}),
    ...(args.agentJob ? { agent: true } : {}),
    ...(args.commitJobs?.length ? { commits: args.commitJobs.map((c) => c.split("=", 1)[0]!) } : {}),
    ...(more.waves ? { waves: more.waves } : {}),
    ...(more.wavesBeforeMerge ? { wavesBeforeMerge: more.wavesBeforeMerge } : {}),
  };
}

/** The pattern of each `--commit-job` word that takes an argument. Throws on one that is no regular expression. */
export function noteCommitArgsOf(args: Pick<CommandContext["args"], "commitJobs">): Record<string, RegExp> {
  return Object.fromEntries((args.commitJobs ?? []).filter((c) => c.includes("=")).map((c) => [c.slice(0, c.indexOf("=")), new RegExp(c.slice(c.indexOf("=") + 1))]));
}

export async function runComponentsPrNotes(ctx: CommandContext): Promise<number> {
  const { args } = ctx;
  if (args.requester && args.forge !== "gitlab") return fail("pr-notes --requester names who asked for a GitLab action job's action: --forge gitlab");
  if (args.forge === "azure-devops") return runAzurePrNotes(ctx);
  if (args.forge !== "gitlab") return fail("pr-notes polls GitLab's merge request notes and Azure DevOps's pull request threads: --forge gitlab or --forge azure-devops (GitHub and Forgejo start a workflow on a comment)");
  const env = process.env;
  if (args.requester) {
    const who = await actionRequester({ words: activeProductWords(), env, reads: gitlabNoteReads(env) });
    if ("refused" in who) return fail(`nobody is named as the requester, so the action does not run: ${who.refused}`);
    process.stdout.write(`${who.login}\n`);
    return 0;
  }
  const base = args.branch ?? env.CI_DEFAULT_BRANCH;
  if (!base) return fail("pr-notes needs the target branch: --branch <name>, or CI_DEFAULT_BRANCH in the environment");
  let forge: PrForge;
  let target: ReturnType<typeof forgeTargetFromEnv>;
  try {
    forge = forgeFromEnv("gitlab", env);
    target = forgeTargetFromEnv(env, { kind: "gitlab" });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const cwd = resolve(".");
  const { fetchLifecycle } = await import("../../lifecycle/git");
  // The ledger keeps the notes answered: read it as the remote has it.
  await fetchLifecycle({ cwd });
  const words = activeProductWords();
  // #4984: the waves' op and count, and the waves before merge, as the pipeline wrote them in CHANT_COMMENT_JOBS.
  // The comment limits (`commentAllow`), which the pipeline writes on the command line; a team is read with the token it names.
  let more: CommentJobs;
  let allow: CommentAllow | undefined;
  let commitArgs: Record<string, RegExp>;
  const teamToken = env[COMMENT_ALLOW_TOKEN_ENV];
  try {
    allow = commentAllowFromEnv(env[COMMENT_ALLOW_ENV]);
    more = commentJobsFromEnv(env[COMMENT_JOBS_ENV]);
    commitArgs = noteCommitArgsOf(args);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const beforeMerge = more.wavesBeforeMerge && more.waves ? await beforeMergeDeps(forge, more, env) : undefined;
  // #5354: a reject note is recorded when the product's words map a command onto reject.
  const { commentRejectFromEnv } = await import("../../ci-comment-reject");
  const reject = await commentRejectFromEnv(words, env, cwd);
  const polled = await pollNoteCommands({
    reads: forgeReadsFor(target),
    ...(allow ? { allow, ...(teamToken ? { teams: forgeReadsFor({ ...target, token: teamToken, tokenHeader: undefined }) } : {}) } : {}),
    forge,
    pipelines: gitlabPipelines({ apiBase: target.apiBase, project: target.repo, token: target.token, host: target.host, ...(target.tokenHeader ? { tokenHeader: target.tokenHeader } : {}) }),
    words,
    commitArgs,
    base,
    runs: chantNoteRuns(
      noteJobsOf(args, more),
      { ...(beforeMerge ? { beforeMerge } : {}), ...(reject ? { reject } : {}) },
    ),
    log: ledgerNoteLog({ cwd }),
    env,
    // #4984: a merged merge request's wave-<n> stops the retried waves after it.
    ...(more.waves
      ? {
          stops: async (op, sha, stop) => {
            const { setWaveStop } = await import("../../op/wave-stop");
            await setWaveStop(op, sha, stop, { cwd });
          },
        }
      : {}),
  });
  return report(polled, (mr) => `!${mr}`);
}

/** Print the poll's outcomes; 1 when any failed. */
function report(polled: Awaited<ReturnType<typeof pollNoteCommands>>, at: (mr: number) => string): number {
  let failed = polled.fail !== undefined;
  for (const o of polled.outcomes) {
    const line = `pr-notes: ${at(o.mr)} note ${o.note}: ${o.reason}`;
    if (o.fail) {
      failed = true;
      console.error(formatWarning({ message: line }));
    } else console.error(formatInfo(line));
  }
  if (polled.fail) console.error(formatError({ message: `pr-notes: ${polled.fail}` }));
  if (polled.outcomes.length === 0 && !polled.fail) console.error(formatInfo("pr-notes: no new command"));
  return failed ? 1 : 0;
}

/** `--forge azure-devops` (#5350): the pull requests' threads, read on a schedule. */
async function runAzurePrNotes(ctx: CommandContext): Promise<number> {
  const { args } = ctx;
  if (args.previewComment || args.applyBeforeMerge || args.applyOnMerge || args.locks || args.actionJob || args.agentJob || args.commitJobs) return fail("pr-notes --forge azure-devops answers the plan and reject comments of a loop that records on merge; it takes no --preview-comment, --apply-before-merge, --apply-on-merge, --locks, --action-job, --agent-job or --commit-job");
  const env = process.env;
  let forge: PrForge;
  let target: ReturnType<typeof forgeTargetFromEnv>;
  try {
    target = azureForgeTarget(env, { kind: "azure-devops" });
    forge = azureForgeClient(target);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const base = args.branch ?? (await forge.defaultBranch?.().catch(() => undefined));
  if (!base) return fail("pr-notes needs the target branch: --branch <name>");
  const cwd = resolve(".");
  const { fetchLifecycle } = await import("../../lifecycle/git");
  await fetchLifecycle({ cwd });
  const words = activeProductWords();
  const { commentRejectFromEnv } = await import("../../ci-comment-reject");
  const reject = await commentRejectFromEnv(words, env, cwd);
  const at = target.repo.lastIndexOf("/");
  const polled = await pollNoteCommands({
    reads: forgeReadsFor(target),
    forge,
    pipelines: azureDevOpsPipelines({ collectionUri: target.apiBase, project: target.repo.slice(0, at), repository: target.repo.slice(at + 1), token: target.token }),
    words,
    base,
    roles: AZURE_DEVOPS_ROLES,
    runs: azureNoteRuns(reject ? { reject } : {}),
    log: ledgerNoteLog({ cwd }),
    env,
  });
  return report(polled, (mr) => `pull request ${mr}`);
}
