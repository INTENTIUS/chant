/**
 * `chant ci` (#3573, ws-103): which commits passed CI.
 *
 *   ci last-green [--json] [--from <rev>] the newest commit on the branch with a green tag and no revoked tag
 *   ci list [--json] [--limit <n>] [--since <rev>] [--forge github] [--source checks|runs]
 *                                        the branch's commits within the window, each with its state and phase results
 *   ci tick [--dry-run] [--forge github] [--source checks|runs] [--key <runner key.pem>]
 *                                        tag the commits that turned green, revoke the ones that turned red
 *   ci workflow [--workflow <name>]... [--output <file>] [--chant <command>] [--install <command>]
 *               [--token-secret <NAME> | --app-id-var <VAR> --app-key-secret <NAME>] [--runner-key-secret <NAME>]
 *                                        write the root CI file that runs the tick, and the triggers and
 *                                        concurrency of the workflows holding a phase that sets build (#4169)
 *
 * The tick signs its tags with a runner key (#4031) from `--key <file>` or
 * the PEM in `CHANT_RUNNER_KEY`, which the generated workflow sets from the
 * secret `--runner-key-secret` names.
 *
 * `--source runs` (or `ci.green.source: "runs"`) reads phase results from
 * chant's own signed Op runs on `chant/lifecycle` in place of the forge's
 * check runs (#4044); a tick from runs needs no forge token.
 *
 * `last-green --json` prints `ci-last-green.schema.json` and `list --json` prints
 * `ci-list.schema.json`. The tick and the
 * workflow print text.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { CHANT_EXIT } from "../exit-codes";
import { join, relative, resolve, sep } from "node:path";
import { formatError } from "../cli/format";
import type { CommandContext } from "../cli/registry";
import { findWorkspaceRoot } from "../project-root";
import { ciBase, ciList, ciTick, ciVerdict, CiGreenError, CiVerdictGaveUpError, formatList, formatTick, lastGreen, RUNNER_KEY_ENV } from "./ci-green";
import { ciForgeFromEnv } from "./ci-green-forge";
import { ACTIONS_NAME, buildTriggerEdits, CI_GREEN_WORKFLOW_FILE, ciGreenHeader, MERGE_QUEUE_VERDICT_JOB, MERGE_QUEUE_WORKFLOW_FILE, PULL_REQUEST_WORKFLOW_FILE, type PushToken, queueOnly, readWorkflowSources, renderPullRequestWorkflow, renderCiGreenWorkflow, renderMergeQueueWorkflow, workflowsHolding, writeWorkflowFile } from "./ci-green-workflow";
import { greenBranches, readDeclaration, readerVersion, WorkspaceReadError, type CiSource } from "./declaration";
import { recordGeneratedFiles, resolveMemberContext, shellArg } from "./member-pipeline";
import { gitTop, workingTree } from "./tree";

const USAGE =
  "chant ci last-green [--json] [--lane <name>] [--from <rev>] [--branch <branch>] | ci base [--json] [--phase <name> | --lane <name>] [--from <rev>] [--branch <branch>] | ci verdict [--commit <sha>] [--wait [--retries <n>] [--timeout-minutes <n>]] | ci list [--json] [--branch <branch>] [--limit <n>] [--since <rev>] [--forge github] [--source checks|runs] | ci tick [--dry-run] [--forge github] [--source checks|runs] [--key <runner key.pem>] | " +
  "ci workflow [--workflow <name>]... [--output <file>] [--chant <command>] [--install <command>] [--token-secret <NAME> | --app-id-var <VAR> --app-key-secret <NAME>] [--runner-key-secret <NAME>]";

export { RUNNER_KEY_ENV };

/** `--source`, checked (#4044): `checks` or `runs`, or undefined to follow `ci.green.source`. */
function sourceOf(args: CommandContext["args"]): CiSource | undefined {
  const v = args.source;
  if (v === undefined) return undefined;
  if (v !== "checks" && v !== "runs") throw new Error(`--source takes checks (the forge's check runs) or runs (chant's own Op runs), not ${JSON.stringify(v)}`);
  return v;
}

/** Each ignored tag as a warning line for stderr (#4031). */
function warnIgnored(ignored: readonly { tag: string; status: string; reason: string }[]): void {
  for (const t of ignored) console.error(`warning: ignored ${t.tag} (${t.status}): ${t.reason}`);
}

export async function runCiLastGreen(ctx: CommandContext): Promise<number> {
  const doc = lastGreen({ cwd: process.cwd(), ...(ctx.args.lane !== undefined ? { lane: ctx.args.lane } : {}), ...(ctx.args.branch !== undefined ? { branch: ctx.args.branch } : {}), ...(ctx.args.migrateFrom !== undefined ? { from: ctx.args.migrateFrom } : {}) });
  if (ctx.args.json) {
    console.log(JSON.stringify(doc, null, 2));
    return "error" in doc ? 1 : 0;
  }
  if ("error" in doc) {
    console.error(formatError({ message: doc.error.message, hint: USAGE }));
    return 1;
  }
  warnIgnored(doc.ignored);
  if (!doc.commit) {
    const lane = ctx.args.lane !== undefined ? `-${ctx.args.lane}` : "";
    console.error(`No first-parent commit of ${doc.ref} has a ci/green${lane} tag without a ci/revoked${lane} one. Fetch the tags first: git fetch origin --tags`);
    return 1;
  }
  console.log(doc.commit.sha);
  return 0;
}

/**
 * `chant ci base` (#4643): prints the commit a path filter should diff
 * against, or exits 1 with a message when none qualifies, so the caller can
 * run everything.
 */
export async function runCiBase(ctx: CommandContext): Promise<number> {
  try {
    const doc = ciBase({ cwd: process.cwd(), ...(ctx.args.phase !== undefined ? { phase: ctx.args.phase } : {}), ...(ctx.args.lane !== undefined ? { lane: ctx.args.lane } : {}), ...(ctx.args.branch !== undefined ? { branch: ctx.args.branch } : {}), ...(ctx.args.migrateFrom !== undefined ? { from: ctx.args.migrateFrom } : {}) });
    if (ctx.args.json) {
      console.log(JSON.stringify(doc, null, 2));
      return "error" in doc ? 1 : 0;
    }
    if ("error" in doc) {
      console.error(formatError({ message: doc.error.message, hint: USAGE }));
      return 1;
    }
    warnIgnored(doc.ignored);
    if (!doc.commit) {
      console.error(`No first-parent ancestor of ${doc.ref} ${doc.phase ? `built and passed phase ${doc.phase}` : "built and passed every required phase"}, and none has a ci/green tag. Fetch the tags and the records first: git fetch origin --tags chant/lifecycle`);
      return 1;
    }
    console.log(doc.commit.sha);
    return 0;
  } catch (err) {
    console.error(formatError({ message: `chant ci base: ${describe(err)}`, hint: USAGE }));
    return 1;
  }
}

/**
 * `chant ci verdict [--commit <sha>] [--wait] [--retries <n>] [--timeout-minutes <n>]`
 * (#4644): exits 0 when every required phase passed on the commit
 * (GITHUB_SHA, else HEAD), 1 when one failed or wasn't built, and 3 when one
 * is still pending without --wait. With --wait (#4729) it looks past forge
 * errors that say to look again, re-runs a failed job's workflow run up to
 * --retries times (else ci.green.mergeQueue.retries), and with
 * --timeout-minutes exits 1 with a message once that time is up.
 */
export async function runCiVerdict(ctx: CommandContext): Promise<number> {
  try {
    if (!ctx.args.ciWait && (ctx.args.ciRetries !== undefined || ctx.args.ciTimeoutMinutes !== undefined)) {
      throw new Error("--retries and --timeout-minutes go with --wait: without it the verdict reads the check runs once");
    }
    const sha = ctx.args.commit ?? process.env.GITHUB_SHA ?? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).trim();
    const forge = ciForgeFromEnv("github");
    const { verdict, repeated } = await ciVerdict({
      cwd: process.cwd(),
      sha,
      forge,
      ...(ctx.args.ciWait ? { wait: true } : {}),
      ...(ctx.args.branch !== undefined ? { branch: ctx.args.branch } : {}),
      ...(ctx.args.ciRetries !== undefined ? { retries: ctx.args.ciRetries } : {}),
      ...(ctx.args.ciTimeoutMinutes !== undefined ? { timeoutMs: ctx.args.ciTimeoutMinutes * 60_000 } : {}),
      onPending: (v) => console.error(`waiting on ${v.phases.filter((p) => p.verdict === "pending").map((p) => p.phase).join(", ")}`),
      onNote: (line) => console.error(line),
    });
    const short = sha.slice(0, 12);
    if (verdict.verdict === "pass") {
      console.log(`${short}: every required phase passed (${verdict.phases.map((p) => p.phase).join(", ")})`);
      return 0;
    }
    if (repeated) {
      const wr = repeated.workflowRun;
      console.error(`${short}: phase ${repeated.phase} failed in ${repeated.run.name} (${repeated.run.conclusion}) again on attempt ${wr.attempt} of workflow run ${wr.name}${wr.url ? ` (${wr.url})` : ""}`);
      return 1;
    }
    if (verdict.verdict === "fail") {
      console.error(`${short}: phase ${verdict.failure!.phase} failed in ${verdict.failure!.run.name} (${verdict.failure!.run.conclusion})`);
      return 1;
    }
    const open = verdict.phases.filter((p) => p.verdict === verdict.verdict).map((p) => p.phase);
    console.error(`${short}: ${verdict.verdict === "pending" ? "still waiting on" : "never built"} ${open.join(", ")}`);
    return verdict.verdict === "pending" ? CHANT_EXIT.waiting : 1;
  } catch (err) {
    // #4729: out of time or out of forge errors to look past says so, without the usage.
    if (err instanceof CiVerdictGaveUpError) console.error(`chant ci verdict: ${err.message}`);
    else console.error(formatError({ message: `chant ci verdict: ${describe(err)}`, hint: USAGE }));
    return 1;
  }
}

export async function runCiList(ctx: CommandContext): Promise<number> {
  try {
    const limit = ctx.args.limit;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new Error("--limit takes a whole number of commits, 1 or more");
    // Only an explicit --forge reaches the network; without it the list reads local refs and tags.
    const forge = ctx.args.forge !== undefined ? ciForgeFromEnv(ctx.args.forge) : undefined;
    const source = sourceOf(ctx.args);
    const doc = await ciList({ cwd: process.cwd(), ...(ctx.args.branch !== undefined ? { branch: ctx.args.branch } : {}), limit, since: ctx.args.since, forge, ...(source ? { source } : {}) });
    if (ctx.args.json) {
      console.log(JSON.stringify(doc, null, 2));
      return "error" in doc ? 1 : 0;
    }
    if ("error" in doc) {
      console.error(formatError({ message: doc.error.message, hint: USAGE }));
      return 1;
    }
    console.log(formatList(doc));
    return 0;
  } catch (err) {
    console.error(formatError({ message: `chant ci list: ${describe(err)}`, hint: USAGE }));
    return 1;
  }
}

const describe = (err: unknown) => (err instanceof WorkspaceReadError ? err.describe() : err instanceof Error ? err.message : String(err));

export async function runCiTick(ctx: CommandContext): Promise<number> {
  try {
    const source = sourceOf(ctx.args);
    // The forge is made only when the source is check runs, so a tick from chant runs needs no forge token.
    const forge = () => ciForgeFromEnv(ctx.args.forge ?? "github");
    const runnerKey = ctx.args.key !== undefined ? readFileSync(resolve(ctx.args.key), "utf-8") : process.env[RUNNER_KEY_ENV] || undefined;
    // #4168: under who-ran-it every tag the tick makes is signed, so a tick without a key makes none.
    if (runnerKey === undefined && ctx.args.dryRun !== true) {
      const { securityGroupsAt } = await import("./security");
      if (securityGroupsAt(process.cwd()).has("who-ran-it")) {
        throw new Error(`the workspace opts into who-ran-it, so the tick signs every tag it makes and needs a runner key; pass --key <runner key.pem> or set ${RUNNER_KEY_ENV}`);
      }
    }
    const result = await ciTick({ cwd: process.cwd(), forge, dryRun: ctx.args.dryRun === true, ...(source ? { source } : {}), ...(runnerKey !== undefined ? { runnerKey } : {}) });
    console.log(formatTick(result, ctx.args.dryRun === true));
    return 0;
  } catch (err) {
    console.error(formatError({ message: `chant ci tick: ${describe(err)}`, hint: USAGE }));
    return 1;
  }
}

/** The push token the flags ask for, or none for the Actions token. Throws on a half-given or clashing pair. */
function pushToken(args: CommandContext["args"]): PushToken | undefined {
  const { ciTokenSecret: secret, ciAppIdVar: appIdVar, ciAppKeySecret: appKeySecret } = args;
  for (const [flag, name] of [["--token-secret", secret], ["--app-id-var", appIdVar], ["--app-key-secret", appKeySecret], ["--runner-key-secret", args.ciRunnerKeySecret]] as const) {
    if (name !== undefined && !ACTIONS_NAME.test(name)) throw new Error(`${flag} takes a secret or variable name, letters, digits and underscores, not ${JSON.stringify(name)}`);
  }
  if (secret !== undefined && (appIdVar !== undefined || appKeySecret !== undefined)) throw new Error("--token-secret and --app-id-var/--app-key-secret each name the push token; pass one or the other");
  if ((appIdVar === undefined) !== (appKeySecret === undefined)) throw new Error("a GitHub App token needs both the App's id and its key: --app-id-var <VAR> --app-key-secret <NAME>");
  if (secret !== undefined) return { secret };
  if (appIdVar !== undefined && appKeySecret !== undefined) return { appIdVar, appKeySecret };
  return undefined;
}

export async function runCiWorkflow(ctx: CommandContext): Promise<number> {
  const cwd = process.cwd();
  try {
    const push = pushToken(ctx.args);
    const found = findWorkspaceRoot(cwd);
    if (!found) throw new WorkspaceReadError("declaration-missing", "no chant.workspace.json or .jsonc between this directory and the git root");
    const declaration = readDeclaration(workingTree(found.dir));
    const green = declaration.ci?.green;
    if (!green) throw new CiGreenError("ci-green-undeclared", `${declaration.file} declares no ci.green, so there is nothing for the workflow to run`);
    // git reports its top with symlinks resolved (/private/var on macOS), so resolve the root too.
    const root = realpathSync(found.dir);
    const repoRoot = gitTop(root) ?? root;
    const member = resolveMemberContext(cwd, found);
    // #4909: under `chant dev generated-check` the file goes to the render
    // tree; it is read and named as the committed file it stands for. #4950:
    // with no --output too, so a render needs no `--output {out}/...`.
    const { committedPathOf, isRenderPath, renderPathOf } = await import("../generated-check");
    const target = ctx.args.output ? resolve(realpathSync(cwd), ctx.args.output) : renderPathOf(join(repoRoot, CI_GREEN_WORKFLOW_FILE));
    const rendering = isRenderPath(target);
    const asCommitted = committedPathOf(target);
    const fromRepo = relative(repoRoot, asCommitted).split(sep).join("/");

    // The merge queue's verdict (#4644) is ours too, and holds no phase.
    const sources = readWorkflowSources(repoRoot, fromRepo).filter((s) => s.path !== MERGE_QUEUE_WORKFLOW_FILE);
    const scan = workflowsHolding(green, sources);
    // #4169: the triggers and concurrency of the workflows holding a phase that sets build. Refused before anything is written.
    // #4220: under a ci.workflow, composed releases' branches run the phases and tick too.
    const compose = declaration.ci?.workflow !== undefined || declaration.members.some((m) => m.ciWorkflow !== null);
    const edits = buildTriggerEdits(green, sources, { compose });
    const extra = ctx.args.ciWorkflows ?? [];
    const workflows = [...new Set([...scan.workflows, ...extra])].sort();
    for (const f of scan.unreadable) console.error(`warning: ${f} is not valid YAML, so its jobs were not read`);
    for (const u of scan.unmatched) console.error(`warning: no job in .github/workflows/ reports a check run matching ${JSON.stringify(u.pattern)} (phase ${u.phase}); pass --workflow <name> for the workflow that does`);
    if (workflows.length === 0) {
      throw new Error("no workflow in .github/workflows/ holds a check run of a required phase, so nothing would trigger the tick but its schedule; name one with --workflow <name>");
    }

    const base = member ? member.memberRoot : root;
    const parts = ["chant", "ci", "workflow", ...extra.flatMap((w) => ["--workflow", w])];
    if (ctx.args.output && !(rendering && asCommitted === join(repoRoot, CI_GREEN_WORKFLOW_FILE))) parts.push("--output", relative(base, asCommitted).split(sep).join("/"));
    if (ctx.args.ciChant) parts.push("--chant", ctx.args.ciChant);
    if (ctx.args.ciInstall) parts.push("--install", ctx.args.ciInstall);
    if (push && "secret" in push) parts.push("--token-secret", push.secret);
    if (push && "appIdVar" in push) parts.push("--app-id-var", push.appIdVar, "--app-key-secret", push.appKeySecret);
    const runnerKeySecret = ctx.args.ciRunnerKeySecret;
    if (runnerKeySecret) parts.push("--runner-key-secret", runnerKeySecret);
    const { securityGroupsAt } = await import("./security");
    if ((green.signedSince || securityGroupsAt(root).has("who-ran-it")) && !runnerKeySecret) {
      console.error(`warning: ci.green.signedSince is set or the workspace opts into who-ran-it, so the tick needs a runner key; pass --runner-key-secret <NAME> naming the repository secret that holds it, or every tick will fail`);
    }
    const command = parts.map(shellArg).join(" ");
    const workspaceRoot = relative(repoRoot, root).split(sep).join("/") || ".";
    // The install runs in the workspace root, so its lockfile there keys setup-node's npm cache.
    const npmLock = ctx.args.ciInstall && existsSync(join(root, "package-lock.json")) ? (workspaceRoot === "." ? "package-lock.json" : `${workspaceRoot}/package-lock.json`) : undefined;
    const yaml = renderCiGreenWorkflow({ green, workflows, chantVersion: readerVersion(), workspaceRoot, chant: ctx.args.ciChant, install: ctx.args.ciInstall, npmLock, push, ...(runnerKeySecret ? { runnerKeySecret } : {}), ...(compose ? { compose } : {}) });
    const written = writeWorkflowFile(target, ciGreenHeader(command, member ? "member" : "root") + yaml);
    if (member && !rendering) recordGeneratedFiles(member.memberRoot, [{ path: fromRepo, command }]);
    console.log(`Wrote ${written}: ticks when ${workflows.join(", ")} complete${workflows.length === 1 ? "s" : ""} on ${greenBranches(green).join(", ")}${compose ? " or a chant/compose/ branch" : ""}, and every 15 minutes.`);
    // #4644: the merge queue's verdict, beside the tick and from the same command.
    if (green.mergeQueue && !member) {
      const queue = renderMergeQueueWorkflow({ green, chantVersion: readerVersion(), workspaceRoot, chant: ctx.args.ciChant, install: ctx.args.ciInstall, npmLock });
      const at = writeWorkflowFile(rendering ? renderPathOf(join(repoRoot, MERGE_QUEUE_WORKFLOW_FILE)) : join(repoRoot, MERGE_QUEUE_WORKFLOW_FILE), ciGreenHeader(command, "root") + queue);
      const retries = green.mergeQueue.retries;
      const again = retries > 0 ? `, re-running a failed job's workflow run up to ${retries} time${retries === 1 ? "" : "s"} first` : "";
      console.log(`Wrote ${at}: on each merge group, ${MERGE_QUEUE_VERDICT_JOB} passes when every required phase passed on the group's commit${again}. Require ${MERGE_QUEUE_VERDICT_JOB} in the branch's ruleset.`);
      // mergeQueue.only: a pull request reports the required check runs as skipped jobs, and the queue runs them.
      if (queueOnly(green)) {
        const pr = writeWorkflowFile(rendering ? renderPathOf(join(repoRoot, PULL_REQUEST_WORKFLOW_FILE)) : join(repoRoot, PULL_REQUEST_WORKFLOW_FILE), ciGreenHeader(command, "root") + renderPullRequestWorkflow(green));
        console.log(`Wrote ${pr}: a pull request reports ${green.require.join(", ")}'s check runs as skipped jobs, so it may join the queue at once; the phases run on merge groups only.`);
      }
    }
    for (const e of edits) {
      // A check renders every edited workflow, changed or not, so each has its twin in the render tree.
      if (!e.changed && !rendering) continue;
      const path = writeWorkflowFile(rendering ? renderPathOf(join(repoRoot, e.path)) : join(repoRoot, e.path), e.text);
      console.log(
        e.build === "newest"
          ? `Wrote ${path}'s triggers and concurrency: ${e.phases.join(", ")} build${e.phases.length === 1 ? "s" : ""} the newest commit on ${greenBranches(green).join(", ")} when a run ends, and a ci/build/<sha> tag by hand.`
          : `Wrote ${path}'s triggers and concurrency: ${e.phases.join(", ")} build${e.phases.length === 1 ? "s" : ""} every commit on ${greenBranches(green).join(", ")}, none cancelled, and a ci/build/<sha> tag by hand when the forge ran nothing.`,
      );
    }
    return 0;
  } catch (err) {
    console.error(formatError({ message: `chant ci workflow: ${describe(err)}`, hint: USAGE }));
    return 1;
  }
}
