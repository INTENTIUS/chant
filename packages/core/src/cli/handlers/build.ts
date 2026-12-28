import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { buildCommand, buildCommandWatch, printErrors, printWarnings, resolveBuildFormat } from "../commands/build";
import { formatError, formatInfo, formatSuccess, formatBold, formatWarning } from "../format";
import { reportUninstalledDependencies } from "../dependencies";
import type { CommandContext } from "../registry";
import { generateComponentsPipeline } from "../../components/cli-support";
import { loadChantConfigUpward, resolveSourceDir, type ChantConfig } from "../../config";
import { resolveCliBuildParams, parseParamFlags } from "../build-params-cli";
import { findWorkspaceRoot } from "../../project-root";
import { resolvePromotionSource } from "../../components/promote-order";
import type { PrLoopPipelineOptions } from "../../components/pr-pipeline";
import { activeProductWords, isChantWords } from "../../ci-product-words";
import { PR_APPLY_MERGES, PR_MERGE_METHODS } from "../../pr-merge";
import { parseRespondList, type CiResponses } from "../../ci-respond";
import { AGENT_FACTS_TRIGGERS, type AgentFactsOption, type AgentFactsTrigger } from "../../ci-agent-triggers";
import { waveSummarySpecProblem, type WaveSummarySpec } from "../../ci-respond-summary-env";

/**
 * The engine install lines the project's lexicons give (#4550,
 * `LexiconPlugin.ciSetup`), for the default image. A lexicon that cannot
 * load gives none; with none at all the pipeline keeps installing OpenTofu.
 */
async function engineSetupFor(path: string): Promise<string[]> {
  const { loadPlugin, resolveProjectLexicons } = await import("../plugins");
  const { engineSetupLines } = await import("../../components/pr-pipeline");
  let names: string[];
  try {
    names = await resolveProjectLexicons(path);
  } catch {
    return [];
  }
  const lines: Array<string[] | undefined> = [];
  for (const name of names) {
    try {
      const plugin = await loadPlugin(name);
      lines.push(plugin.ciSetup?.({ dir: path }));
    } catch {
      // not installed: it gives no lines
    }
  }
  return engineSetupLines(lines);
}

/**
 * The `prLoop` generator option from `--pr-loop`'s flags (#3183): the gate
 * and the branch, and with `--events-json` and `--report-url` (#4007) the
 * flags the generated jobs pass to pr-plan and pr-apply. `--pr-build` and
 * `--pr-build-command` (#4088) add the build and lint steps before both.
 * `reportUrl` is `--report-url`, else the workspace's `ci.reportUrl` (#4160).
 * `requireReview` is `--require-review`, or a workspace that opts into the
 * `review-rules` security group (#4168); off otherwise. `requireRunnerStart`
 * is `--require-runner-start`, or the `isolated-runners` group. `--apply-on-merge`
 * (#4168) writes the apply job on merge in place of the record job.
 * `--pr-env` (#4298) adds the jobs of a pull request's environment.
 * `--apply-before-merge` (#4301) writes the apply job that applies an open
 * pull request before it merges, beside the record job.
 * `--note-commands` (#4785) writes GitLab's scheduled job that answers the
 * product's comment commands by polling the merge requests' notes.
 * `--preview-comment` (#4620) writes the jobs that answer the product's plan
 * comment with a preview of the pull request's head. `--action-job` (#4654)
 * writes the job that answers the product's action comment and a dispatch
 * with a member and an action.
 * `--pr-runner`, `--pr-variable`, `--pr-secret` and `--parallelism` (#4625)
 * set each stage's runner, the plan and apply jobs' variables and passed
 * secrets, and how many members the plan plans at once.
 * `--merge auto --merge-token-env <VAR> [--merge-method <m>]` (#4636) merges
 * the pull request after its update before merge. `--respond <list>`,
 * `--decide-backend` and `--decide-model` (#4629) set the apply and note
 * jobs' responses and the description check's service.
 * `--evidence-runner-key-secret <NAME>`, or `--evidence-identity oidc` with
 * `--evidence-audience` (#4935), give the loop its runner identity: the note
 * job signs `plan` and `policy`. `--check-job` and `--ref-gate-status`
 * (#4935) write the check job and the ref gate's status job. {@link prLoopFlagsProblem}
 * has checked all of them first.
 */
export function prLoopOption(args: CommandContext["args"], reportUrl: string | undefined, requireReview = false, requireRunnerStart = false): PrLoopPipelineOptions {
  const respond = args.respond ? (parseRespondList(args.respond) as CiResponses) : undefined;
  // #4550: a product's bin set its words; the generated jobs answer its comment and run its bin.
  const words = activeProductWords();
  return {
    ...(isChantWords(words) ? {} : { words }),
    ...(args.gate ? { gate: args.gate } : {}),
    ...(args.branch ? { branch: args.branch } : {}),
    ...(args.eventsJson ? { events: true } : {}),
    ...(reportUrl ? { reportUrl } : {}),
    ...(args.prBuild ? { build: true } : {}),
    ...(args.prBuildCommand ? { buildCommand: args.prBuildCommand } : {}),
    ...(args.requireReview === true || requireReview ? { requireReview: true } : {}),
    ...(args.countAuthorApprovals ? { countAuthorApprovals: true } : {}),
    ...(args.requireRunnerStart === true || requireRunnerStart ? { requireRunnerStart: true } : {}),
    ...(args.applyOnMerge ? { applyOnMerge: true } : {}),
    ...(args.prEnv ? { prEnvironment: true } : {}),
    ...(args.applyBeforeMerge ? { applyBeforeMerge: true } : {}),
    ...(args.previewComment ? { previewComment: true } : {}),
    // #4654: the job that answers the action comment and the action dispatch.
    ...(args.actionJob ? { actionJob: true } : {}),
    // #4628: the note carries its target commit, and a push marks the open notes stale.
    ...(args.staleNotes ? { staleNotes: true } : {}),
    // #4785: GitLab's scheduled job that answers the comment commands from the merge requests' notes.
    ...(args.noteCommands ? { noteCommands: true } : {}),
    ...(args.requires ? { applyRequires: args.requires } : {}),
    // #4625: where the jobs run, and what the jobs that plan or apply get.
    ...(args.prRunners ? { runners: Object.fromEntries(Object.entries(args.prRunners).map(([stage, labels]) => [stage, labels.length === 1 ? labels[0]! : labels])) } : {}),
    ...(args.prVariables ? { variables: args.prVariables } : {}),
    ...(args.prSecrets ? { secrets: args.prSecrets } : {}),
    ...(args.parallelism !== undefined ? { parallelism: args.parallelism } : {}),
    // #4627: the plan refreshes each step's state first.
    ...(args.refresh ? { refresh: true } : {}),
    // #4636: the update before merge merges with its own token.
    ...(args.merge === "auto" && args.mergeTokenEnv ? { applyMerge: { tokenEnv: args.mergeTokenEnv, ...(args.mergeMethod ? { method: args.mergeMethod as "merge" | "squash" | "rebase" } : {}) } } : {}),
    // #4629: the responses on the apply and note jobs, and the description check's service.
    ...(respond && Object.keys(respond).length > 0 ? { respond } : {}),
    // #5399: the refused-wave summary's settings; the jobs carry them only with wave-refused=summary.
    ...(args.waveSummary ? (() => { const s = waveSummaryFromFlags(args.waveSummary); return "spec" in s ? { waveSummary: s.spec } : {}; })() : {}),
    // #5399: the facts a failed apply records for an agent, with the relay key.
    ...(() => { const f = agentFactsFromFlags(args); return "facts" in f && f.facts ? { agentFacts: f.facts } : {}; })(),
    ...(args.decideBackend && args.decideModel ? { decide: { backend: args.decideBackend, model: args.decideModel } } : {}),
    // #4935: the runner identity the note job signs with, the check job and the ref gate's status job.
    ...(args.evidenceRunnerKeySecret ? { evidence: { runnerKeySecret: args.evidenceRunnerKeySecret } } : {}),
    ...(args.evidenceIdentity === "oidc" ? { evidence: { identity: "oidc" as const, ...(args.evidenceAudience ? { audience: args.evidenceAudience } : {}) } } : {}),
    ...(args.checkJob ? { checkJob: true } : {}),
    ...(args.refGateStatus ? { refGateStatus: true } : {}),
  };
}

/**
 * Why the pull request loop's merge, respond, decide and plan flags (#4636,
 * #4629, #4627) do not hold together on `chant build`, or undefined when
 * they do. Each value is refused by name, as `pr-apply` and `pr-post` refuse
 * it, so a build never writes a job that fails on its own line.
 */
export function prLoopFlagsProblem(args: Pick<CommandContext["args"], "prLoop" | "applyBeforeMerge" | "merge" | "mergeTokenEnv" | "mergeMethod" | "respond" | "decideBackend" | "decideModel" | "targetDependents"> & Partial<Pick<CommandContext["args"], "waveSummary" | "agentFactsTriggers" | "agentFactsKeyEnv" | "controlRepo" | "controlSettings" | "evidenceRunnerKeySecret" | "evidenceIdentity" | "evidenceAudience" | "checkJob" | "refGateStatus">>): string | undefined {
  const given = [
    ...(args.evidenceRunnerKeySecret !== undefined ? ["--evidence-runner-key-secret"] : []),
    ...(args.evidenceIdentity !== undefined ? ["--evidence-identity"] : []),
    ...(args.evidenceAudience !== undefined ? ["--evidence-audience"] : []),
    ...(args.checkJob ? ["--check-job"] : []),
    ...(args.refGateStatus ? ["--ref-gate-status"] : []),
    ...(args.controlRepo !== undefined ? ["--control"] : []),
    ...(args.controlSettings !== undefined ? ["--control-setting"] : []),
    ...(args.merge !== undefined ? ["--merge"] : []),
    ...(args.mergeTokenEnv !== undefined ? ["--merge-token-env"] : []),
    ...(args.mergeMethod !== undefined ? ["--merge-method"] : []),
    ...(args.respond !== undefined ? ["--respond"] : []),
    ...(args.decideBackend !== undefined ? ["--decide-backend"] : []),
    ...(args.decideModel !== undefined ? ["--decide-model"] : []),
    ...(args.waveSummary !== undefined ? ["--wave-summary"] : []),
    ...(args.agentFactsTriggers !== undefined ? ["--agent-facts"] : []),
    ...(args.agentFactsKeyEnv !== undefined ? ["--agent-facts-key-env"] : []),
  ];
  if (!args.prLoop) return given.length > 0 ? `${given.join(", ")} set the pull request loop's jobs, so ${given.length === 1 ? "it needs" : "they need"} --pr-loop` : undefined;
  if (args.targetDependents) return "--target-dependents widens a --target, and the pull request's plan job plans with no target, so build takes no --target-dependents; give it in the preview comment beside --target";
  if (args.merge === undefined) {
    if (args.mergeTokenEnv !== undefined || args.mergeMethod !== undefined) return "--merge-token-env and --merge-method go with --merge auto";
  } else if (!(PR_APPLY_MERGES as readonly string[]).includes(args.merge)) {
    return `--merge takes ${PR_APPLY_MERGES.join(" or ")}, not ${args.merge}`;
  } else if (args.merge === "manual") {
    if (args.mergeTokenEnv !== undefined || args.mergeMethod !== undefined) return "--merge manual leaves the merge to a person, so it takes no --merge-token-env or --merge-method";
  } else {
    if (!args.applyBeforeMerge) return "--merge auto merges a pull request once its update before merge applied, so it needs --apply-before-merge";
    if (!args.mergeTokenEnv) return "--merge auto merges with a token of its own, never the job's: --merge-token-env <VAR> (on GitLab a protected variable)";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(args.mergeTokenEnv)) return `--merge-token-env takes a variable name, not ${args.mergeTokenEnv}`;
    if (args.mergeMethod !== undefined && !(PR_MERGE_METHODS as readonly string[]).includes(args.mergeMethod)) return `--merge-method takes ${PR_MERGE_METHODS.join(", ")}, not ${args.mergeMethod}`;
  }
  if (args.controlSettings !== undefined && args.controlRepo === undefined) return "--control-setting sets the control repo's settings, so it needs --control <repo>";
  // #4935: one runner identity, as PipelineEvidence takes it.
  if (args.evidenceRunnerKeySecret !== undefined && args.evidenceIdentity !== undefined) return "--evidence-runner-key-secret and --evidence-identity each name the runner identity the jobs sign with; give one of them";
  if (args.evidenceAudience !== undefined && args.evidenceIdentity === undefined) return "--evidence-audience is the keyless signing token's audience, so it goes with --evidence-identity oidc";
  if (args.evidenceRunnerKeySecret !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(args.evidenceRunnerKeySecret)) return `--evidence-runner-key-secret takes a secret name of letters, digits and _, not ${args.evidenceRunnerKeySecret}`;
  const respond = args.respond ? parseRespondList(args.respond) : {};
  if ("error" in respond) return respond.error;
  const check = respond.description === "check";
  if (check && (!args.decideBackend || !args.decideModel)) return "--respond description=check asks a decide service, so it needs --decide-backend <name> and --decide-model <id>";
  if (!check && (args.decideBackend !== undefined || args.decideModel !== undefined)) return "--decide-backend and --decide-model name the description check's service, so they go with --respond description=check";
  if (args.waveSummary !== undefined) {
    const summary = waveSummaryFromFlags(args.waveSummary);
    if ("error" in summary) return summary.error;
    if (respond["wave-refused"] !== "summary") return "--wave-summary sets the refused-wave summary's model run, so it goes with --respond wave-refused=summary";
  }
  const facts = agentFactsFromFlags(args);
  if ("error" in facts) return facts.error;
  return undefined;
}

/**
 * The refused-wave summary's settings of `--wave-summary <field>=<value>`
 * (#5399), with the numeric fields as numbers, or the reason they are not
 * settings. The fields are those of {@link WaveSummarySpec}.
 */
export function waveSummaryFromFlags(flags: Record<string, string>): { spec: WaveSummarySpec } | { error: string } {
  const spec: Record<string, string | number> = {};
  for (const [field, value] of Object.entries(flags)) {
    spec[field] = field === "timeout" || field === "maxRuns" || field === "maxCostUsd" ? (value.trim() === "" ? Number.NaN : Number(value)) : value;
  }
  const problem = waveSummarySpecProblem(spec);
  return problem ? { error: `--wave-summary: ${problem}` } : { spec: spec as WaveSummarySpec };
}

/**
 * The agent facts of `--agent-facts` and `--agent-facts-key-env` (#5399), or
 * the reason they are not settings.
 */
export function agentFactsFromFlags(args: { agentFactsTriggers?: string[]; agentFactsKeyEnv?: string }): { facts?: AgentFactsOption } | { error: string } {
  if (args.agentFactsTriggers === undefined) {
    return args.agentFactsKeyEnv === undefined ? {} : { error: "--agent-facts-key-env names the relay key of the recorded facts, so it goes with --agent-facts" };
  }
  const unknown = args.agentFactsTriggers.filter((t) => !(AGENT_FACTS_TRIGGERS as readonly string[]).includes(t));
  if (args.agentFactsTriggers.length === 0 || unknown.length > 0) return { error: `--agent-facts takes ${AGENT_FACTS_TRIGGERS.join(" or ")}${unknown.length ? `, not ${unknown.join(", ")}` : ""}` };
  if (args.agentFactsKeyEnv !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(args.agentFactsKeyEnv)) return { error: `--agent-facts-key-env takes a variable name, not ${args.agentFactsKeyEnv}` };
  return { facts: { triggers: args.agentFactsTriggers as AgentFactsTrigger[], ...(args.agentFactsKeyEnv ? { relayKeyEnv: args.agentFactsKeyEnv } : {}) } };
}

/**
 * `--own-jobs <file>` and `--keep-own-jobs` (#4769): `yaml` with the jobs of
 * `file` after chant's, then the jobs of the file at `target` that the new
 * one lacks and that run neither chant nor the product's bin. A
 * collision, a GitLab keyword, a file that is not a map of jobs, or a forge
 * with no jobs file is refused.
 */
async function withOwnJobs(yaml: string, lexicon: string, file: string | undefined, keep: boolean, target: string | undefined): Promise<{ yaml: string } | { error: string }> {
  const ownJobs = await import("../../ci-own-jobs");
  if (!(ownJobs.OWN_JOBS_FORGES as readonly string[]).includes(lexicon)) return { error: `--own-jobs and --keep-own-jobs take a ${ownJobs.OWN_JOBS_FORGES.join(", ")} pipeline, not ${lexicon}` };
  const forge = lexicon as import("../../ci-own-jobs").OwnJobsForge;
  if (keep && !target) return { error: "--keep-own-jobs keeps the jobs of the file the build writes over, so it needs --output <file>" };
  let out = yaml;
  try {
    if (file !== undefined) out = ownJobs.mergeOwnJobs(out, forge, ownJobs.readOwnJobsFile(resolve(file), file), { where: file });
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  if (keep && target) {
    const { existsSync, readFileSync } = await import("node:fs");
    const previous = existsSync(target) ? readFileSync(target, "utf-8") : undefined;
    const words = activeProductWords();
    const kept = ownJobs.keepOwnJobs(previous, out, forge, { bins: words.bin ? [words.bin] : [] });
    out = kept.text;
  }
  return { yaml: out };
}

/**
 * The pull request loop's `control` from `--control <repo>` and each
 * `--control-setting <key>=<value>` (#4772), checked as an op waves spec's
 * `control` is: `op` and `member` are needed, since a build has no
 * repository name to default the member to, and the read secret is never
 * the dispatch token's. The generated note job then reads the control
 * repo's records with the read secret (`controlNoteCheckout`), and an apply
 * on merge sends its dispatch.
 */
async function buildControl(repo: string, settings: Record<string, string>): Promise<{ control: { target: import("../../control/dispatch").ControlTarget; sentCheck?: string; markSent?: string } } | { error: string }> {
  const { controlSettingsProblems, resolveControlTarget, CONTROL_NAME } = await import("../../control/dispatch");
  const { sentCheck, markSent, ...rest } = settings;
  const input = { repo, ...rest } as import("../../control/dispatch").ControlSettingsInput;
  const problems = controlSettingsProblems(input, "control");
  if (!(typeof input.member === "string" && CONTROL_NAME.test(input.member))) problems.push("control.member must name this repo in the control repo's workspace");
  for (const [key, line] of [["sentCheck", sentCheck], ["markSent", markSent]] as const) {
    if (line !== undefined && line.includes("\n")) problems.push(`control.${key} must be one shell line`);
  }
  if (problems.length > 0) return { error: `--control: ${problems.join("; ")} (set each with --control-setting <key>=<value>)` };
  try {
    return { control: { target: resolveControlTarget(input, input.member!), ...(sentCheck ? { sentCheck } : {}), ...(markSent ? { markSent } : {}) } };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * `chant build --components --generate <lexicon>` — generate mode (#563,
 * epic #551 Phase 3). Discovers `Component` declarations under `args.path`
 * and synthesizes a thin CI pipeline for `lexicon` instead of running a
 * normal lexicon build: no entity discovery, no serializers, no post-synth
 * checks — those apply to lexicon resources, which is a different input to
 * a different command path (`chant build` without `--components`).
 *
 * chant #1108 — resolves this invocation's declared build-time parameters
 * (`chant.config.ts`'s `buildParams`, against `--param`/`--params-file`/a
 * declared `env` mapping) the exact same way `chant build` does
 * (`resolveCliBuildParams`, shared with `buildCommand`), BEFORE
 * `generateComponentsPipeline` discovers/imports any `*.component.ts` file.
 * Before this, `params.*` (`@intentius/chant/params`) was always `{}` under
 * this command too — generate mode shares `discoverComponents` with `chant
 * run --components`, so it had the identical gap.
 *
 * chant #1117 — loads config by walking up from `args.path` to the project
 * root (`loadChantConfigUpward`), same as `chant build` proper, instead of
 * `args.path` alone: a components-only project built from a subdirectory
 * otherwise never sees the root `chant.config.ts`'s `buildParams` either.
 */
async function runGenerateComponents(ctx: CommandContext): Promise<number> {
  const { args } = ctx;
  const lexicon = args.generate as string;

  // #4636, #4629, #4627: the pull request loop's flags are checked before anything loads.
  // #4785: the note-commands job polls GitLab's notes; GitHub and Forgejo start a workflow on a comment.
  const notesProblem = args.noteCommands && !args.prLoop ? "--note-commands adds a job to the pull request loop, so it needs --pr-loop" : args.noteCommands && lexicon !== "gitlab" ? `--note-commands polls GitLab's merge request notes, and ${lexicon} starts a workflow on a comment; drop --note-commands` : undefined;
  const flagsProblem = notesProblem ?? prLoopFlagsProblem(args);
  if (flagsProblem) {
    console.error(formatError({ message: flagsProblem }));
    return 1;
  }

  const { config } = await loadChantConfigUpward(resolve(args.path)).catch(() => ({ config: {} as ChantConfig }));
  const paramsResolution = resolveCliBuildParams(config.buildParams, {
    cli: parseParamFlags(args.param),
    paramsFile: args.paramsFile,
    verbose: args.verbose,
  });
  if (!paramsResolution.success) {
    for (const message of paramsResolution.errors) console.error(message);
    return 1;
  }

  // #4030: the generated promote job runs `promote --from <env> --to <promote-to>`,
  // which the member's declared promotion order refuses when it skips a step.
  // Refuse here, with the same code, rather than write a job that fails.
  if (args.promoteTo) {
    // Loaded here, not at the top: a build without --promote-to loads no workspace module (#2526).
    const { promotionOrder } = await import("../../workspace/promotion-order");
    const resolved = resolvePromotionSource({
      order: promotionOrder(config.environments),
      to: args.promoteTo,
      from: args.env ?? "production",
      ...(args.allowSkip ? { allowSkip: true } : {}),
    });
    if ("error" in resolved) {
      console.error(formatError({ message: `${resolved.error.message} [${resolved.error.code}]`, hint: resolved.error.fix }));
      return 1;
    }
  }

  // A project inside a workspace member gets that member's pipeline (#2542):
  // path-filtered, run in the member's directory, written to a file named
  // after the member and recorded as the member's generated file. The
  // workspace module loads only when a declaration was found, so a project
  // outside any workspace generates exactly what it did before.
  const found = findWorkspaceRoot(resolve(args.path));
  // #5170: the declaration's ci.system names the CI system whose files this build may write. Read only inside a workspace.
  if (found) {
    const { ciForgeAt, generateTargetProblem } = await import("../../workspace/ci-forge");
    let declared: import("../../ci-system").ForgeCi | null = null;
    try {
      declared = ciForgeAt(resolve(args.path));
    } catch {
      // A declaration that does not read is reported by the member pipeline below.
    }
    const problem = generateTargetProblem(lexicon, declared);
    if (problem) {
      console.error(formatError({ message: problem }));
      return 1;
    }
  }
  let plan: import("../../workspace/member-pipeline").MemberComponentPlan | undefined;
  let memberPipeline: typeof import("../../workspace/member-pipeline") | undefined;
  // #4160: without --report-url, the declaration's ci.reportUrl. Read only inside a workspace.
  let reportUrl = args.reportUrl;
  if (found && args.prLoop && !reportUrl) {
    try {
      reportUrl = await (await import("../../workspace/ci-report-url")).declaredReportUrl(resolve(args.path));
    } catch (err) {
      console.error(formatError({ message: err instanceof Error ? err.message : String(err) }));
      return 1;
    }
  }
  // #4168: the review-rules group turns on --require-review in the generated apply. Read only inside a workspace.
  let reviewRules = false;
  let isolatedRunners = false;
  if (found && args.prLoop) {
    const groups = (await import("../../workspace/security")).securityGroupsAt(resolve(args.path));
    reviewRules = groups.has("review-rules");
    isolatedRunners = groups.has("isolated-runners");
  }
  if (found) {
    memberPipeline = await import("../../workspace/member-pipeline");
    try {
      plan = memberPipeline.planMemberComponentPipeline({
        projectDir: resolve(args.path),
        found,
        lexicon,
        env: args.env,
        promoteTo: args.promoteTo,
        ...(args.allowSkip ? { allowSkip: true } : {}),
        output: args.output,
        params: args.param,
        paramsFile: args.paramsFile,
        ...(args.waveGate ? { waveGate: { gate: args.waveGate, ...(args.canary?.length ? { canary: args.canary } : {}), ...(args.base ? { base: args.base } : {}) } } : {}),
        ...(args.prLoop ? { prLoop: prLoopOption(args, reportUrl, reviewRules, isolatedRunners) } : {}),
        ...(args.image ? { image: args.image } : {}),
        ...(args.beforeScript?.length ? { beforeScript: args.beforeScript } : {}),
      });
    } catch (err) {
      console.error(formatError({ message: memberPipeline.describeError(err) }));
      return 1;
    }
  }

  // #4296: the plan and apply cloud identities ci.identity.cloud gives this pipeline's environment and member.
  let identity: import("../../ci-identity").PipelineCloudIdentity | undefined;
  if (found && args.prLoop) {
    try {
      identity = await (await import("../../workspace/ci-cloud-identity")).declaredCloudIdentity(resolve(args.path), args.env ?? "production", plan?.member.name);
      // #4332: the pull-request pipeline applies a member in one job, which may hold one apply identity per cloud.
      const applies = args.applyOnMerge || args.applyBeforeMerge;
      const problem = identity && applies ? (await import("../../ci-identity")).oneApplyIdentityProblem(identity.apply) : undefined;
      if (problem) throw new Error(`${problem}; the pull-request pipeline applies ${plan?.member.name ?? "the project"} in one job, so give its targets one apply identity, or apply them through Op waves with a job group per identity (cloudIdentityWave)`);
    } catch (err) {
      console.error(formatError({ message: err instanceof Error ? err.message : String(err) }));
      return 1;
    }
  }
  // #5348: the declaration's config and secret sets; the loop hands the pipeline's environment its own.
  let environmentSets: import("../../components/environment-sets").EnvironmentSets | undefined;
  if (found && args.prLoop) {
    try {
      environmentSets = await (await import("../../workspace/ci-cloud-identity")).declaredEnvironmentSets(resolve(args.path));
    } catch (err) {
      console.error(formatError({ message: err instanceof Error ? err.message : String(err) }));
      return 1;
    }
  }
  // #4330: the identity a pull request environment's jobs trade for, from a rule that names those environments.
  // ci.prEnvironment.identity says whether they plan with the plan identity first.
  let prEnvIdentity: import("../../workspace/ci-cloud-identity").DeclaredPrEnvIdentity | undefined;
  if (found && args.prLoop && args.prEnv) {
    try {
      prEnvIdentity = await (await import("../../workspace/ci-cloud-identity")).declaredPrEnvCloudIdentity(resolve(args.path), plan?.member.name);
    } catch (err) {
      console.error(formatError({ message: err instanceof Error ? err.message : String(err) }));
      return 1;
    }
  }

  // #4327: ci.locks: plan adds the lock and unlock jobs. Read from the declaration, as the security groups are; GitLab keeps its own jobs.
  let locks: "plan" | undefined;
  if (found && args.prLoop && lexicon !== "gitlab") {
    locks = (await import("../../workspace/ci-locks")).ciLocksAt(resolve(args.path)) === "plan" ? "plan" : undefined;
  }

  // #4550: the engine lines of the project's lexicons, in place of OpenTofu for every project.
  const engineSetup = args.prLoop && !args.image ? await engineSetupFor(resolve(args.path)) : [];

  // #4552: ci.lockGrain: repo keeps one apply at a time in the repository, read from the declaration like ci.locks.
  let lockGrain: "repo" | undefined;
  if (found && args.prLoop) {
    lockGrain = (await import("../../workspace/ci-lock-grain")).ciLockGrainAt(resolve(args.path), undefined, plan?.member.name) === "repo" ? "repo" : undefined;
  }

  // #4772: --control names the control repo; the note job reads its records, and an apply on merge tells it.
  let control: { target: import("../../control/dispatch").ControlTarget; sentCheck?: string; markSent?: string } | undefined;
  if (args.prLoop && args.controlRepo !== undefined) {
    const resolved = await buildControl(args.controlRepo, args.controlSettings ?? {});
    if ("error" in resolved) {
      console.error(formatError({ message: resolved.error }));
      return 1;
    }
    control = resolved.control;
  }

  // #5189: Prow keys the jobs by the GitHub repository's owner/name, from --repo or the origin remote.
  let forgeRepo: string | undefined;
  if (lexicon === "prow") {
    const resolved = (await import("../../forge-remote")).prowRepoOf(resolve(args.path), args.ciRepo);
    if ("error" in resolved) {
      console.error(formatError({ message: resolved.error }));
      return 1;
    }
    forgeRepo = resolved.repo;
  }

  // Which lexicons support generate mode is a property of the loaded lexicon
  // plugins (those implementing `generateComponentPipeline`, #688), not a
  // hard-coded core list — `generateComponentsPipeline` returns a descriptive
  // error when the target lexicon has no generator.
  const result = await generateComponentsPipeline(
    args.path,
    lexicon,
    {
      env: args.env,
      ...(args.promoteTo ? { promoteTo: args.promoteTo } : {}),
      // #4030: the job passes --allow-skip through, so it is not refused again at deploy time.
      ...(args.promoteTo && args.allowSkip
        ? { promoteCommand: ["chant", "components", "promote", "--from", args.env ?? "production", "--to", args.promoteTo, "--allow-skip"] }
        : {}),
      ...(plan ? { member: plan.member } : {}),
      // #3049: one job per wave of a gated-wave fan-out instead of one per component.
      ...(args.waveGate
        ? { gatedWaves: { gate: args.waveGate, ...(args.canary?.length ? { canary: args.canary } : {}), ...(args.base ? { base: args.base } : {}) } }
        : {}),
      // #3183: a plan job per pull request and an apply job per merge.
      // #4292: on the branch ci.branches routes the member to, when it routes it.
      ...(args.prLoop ? { prLoop: { ...prLoopOption(args, reportUrl, reviewRules, isolatedRunners), ...(plan?.branch ? { branch: plan.branch } : {}), ...(identity ? { identity } : {}), ...(environmentSets ? { environmentSets } : {}), ...(prEnvIdentity?.apply ? { prEnvIdentity: prEnvIdentity.apply } : {}), ...(prEnvIdentity?.plan && prEnvIdentity.mode !== "apply" ? { prEnvPlanIdentity: prEnvIdentity.plan } : {}), ...(prEnvIdentity?.mode ? { prEnvironmentIdentity: prEnvIdentity.mode } : {}), ...(locks ? { locks } : {}), ...(engineSetup.length > 0 ? { engineSetup } : {}), ...(lockGrain ? { lockGrain } : {}), ...(control ? { control } : {}) } } : {}),
      // #4002: the job image and the lines that install what it lacks, chant itself included.
      ...(args.image ? { image: args.image } : {}),
      ...(args.beforeScript?.length ? { beforeScript: args.beforeScript } : {}),
      // #4771: a workflow-level run group, which Forgejo's generator writes.
      ...(args.runGroup ? { runGroup: args.runGroup } : {}),
      ...(forgeRepo ? { forgeRepo } : {}),
    },
    args.sandbox,
    paramsResolution.provenance,
  );

  if (!result.success) {
    console.error(formatError({ message: result.error ?? "Failed to generate CI pipeline from components" }));
    return 1;
  }

  let yaml = result.yaml ?? "";
  // #4769: the repository's own jobs, from a file and from the file this build writes over.
  if (args.ownJobs !== undefined || args.keepOwnJobs) {
    const target = plan ? plan.target : args.output ? resolve(args.output) : undefined;
    const own = await withOwnJobs(yaml, lexicon, args.ownJobs, args.keepOwnJobs === true, target);
    if ("error" in own) {
      console.error(formatError({ message: own.error }));
      return 1;
    }
    yaml = own.yaml;
  }
  if (args.format === "json") {
    console.log(
      JSON.stringify(
        {
          stages: result.stages,
          jobs: result.jobs,
          yaml,
          // The environment the generated pipeline deploys (#2046), the
          // generator's own resolution, forwarded rather than left for a
          // consumer to re-derive by parsing the YAML back (#2060).
          ...(result.env ? { env: result.env } : {}),
          // A workspace member's pipeline (#2542): the member and the file
          // the pipeline belongs in, relative to the repository root.
          ...(plan ? { member: plan.member.name, file: plan.file } : {}),
        },
        null,
        2,
      ),
    );
  } else if (plan && memberPipeline) {
    memberPipeline.writeMemberComponentPipeline(plan, yaml);
    console.error(formatSuccess(`wrote ${formatBold(plan.file)} for member ${formatBold(plan.member.name)}`));
  } else if (args.output) {
    const outputPath = resolve(args.output);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, yaml);
  } else {
    console.log(yaml);
  }

  if (args.verbose || args.output) {
    console.error(
      formatSuccess(
        `Generated ${formatBold(lexicon)} pipeline: ${formatBold(String(result.jobs?.length ?? 0))} job(s) across ${formatBold(String(result.stages?.length ?? 0))} wave(s)`,
      ),
    );
  }

  return 0;
}

/**
 * The directory `chant build` builds (#4794). A path argument wins. With
 * none, at the root of a project, it is the one source-dir rule's
 * (`resolveSourceDir`): the config's `sourceDir`, else the root. Below the
 * root it is the directory the command runs in, as it always was. Kept
 * relative, so the paths the build prints read as before.
 */
export async function buildPathOf(args: Pick<CommandContext["args"], "path" | "pathGiven">): Promise<string> {
  if (args.pathGiven) return args.path;
  const here = resolve(args.path);
  const loaded = await loadChantConfigUpward(here).catch(() => undefined);
  if (!loaded?.configPath || resolve(dirname(loaded.configPath)) !== here || loaded.config.sourceDir === undefined) return args.path;
  return join(args.path, relative(here, resolveSourceDir(here, loaded.config)));
}

/**
 * The build's refusals of `onVerifyFail: "rollback"` (#5328): each step the
 * member's stages apply (its components' deploy steps, build and publish
 * steps left out, and the pipeline's `defaults.step`) read against its
 * capability by `verifyRollbackProblems`. Empty when no stage sets it, and
 * then nothing is loaded.
 */
export async function verifyRollbackBuildProblems(dir: string, spec: import("../../pipeline/spec").PipelineSpec): Promise<string[]> {
  if (!spec.stages.some((s) => s.onVerifyFail === "rollback")) return [];
  const { verifyRollbackProblems } = await import("../../pipeline/verify-rollback");
  const { loadChantConfig } = await import("../../config");
  const { discoverComponents } = await import("../../components/discover");
  const { fanOutRegistry } = await import("../../components/fan-out-support");
  const { BUILD_STEP_KINDS, PUBLISH_STEP_KINDS } = await import("../../components/promote");
  const { config } = await loadChantConfig(dir).catch(() => ({ config: {} as import("../../config").ChantConfig }));
  const steps: { where: string; kind: string }[] = [];
  if (spec.defaults?.step) steps.push({ where: "defaults.step", kind: spec.defaults.step.kind });
  const discovered = await discoverComponents(dir);
  if (discovered.errors.length > 0) return discovered.errors.map((e) => `onVerifyFail: "rollback" reads the member's components, and they did not load: ${e.message}`);
  type Entry = { kind?: unknown; phase?: unknown; steps?: unknown[] };
  for (const { component } of [...discovered.components.values()].sort((a, b) => a.component.name.localeCompare(b.component.name))) {
    const walk = (phase: Entry): void => {
      for (const step of (phase.steps ?? []) as Entry[]) {
        if (typeof step.phase === "string" && Array.isArray(step.steps)) walk(step);
        else if (typeof step.kind === "string" && step.kind !== "gate" && !BUILD_STEP_KINDS.includes(step.kind) && !PUBLISH_STEP_KINDS.includes(step.kind)) {
          steps.push({ where: `component "${component.name}" step ${String(phase.phase)}/${step.kind}`, kind: step.kind });
        }
      }
    };
    for (const phase of component.deploy as Entry[]) walk(phase);
  }
  const registry = await fanOutRegistry(dir, config);
  return verifyRollbackProblems({
    spec,
    steps,
    capability: (kind) => {
      if (!registry.has(kind)) return undefined;
      const c = registry.resolve(kind);
      return { releaseInputs: typeof c.releaseInputs === "function", rollbackPolicy: c.rollbackPolicy ?? (c.rollback ? "native" : "none-by-design") };
    },
  });
}

/**
 * The build's refusals of gate steps that name an environment the member
 * does not declare (#5401). The member declares the `environments` of its
 * `chant.config.ts`, its pipeline's stages, and each component's own
 * `environments`. Components are loaded only when a component file mentions
 * `environments`, so a member whose gates name none builds as before; a
 * component that fails to load is left to `chant lint` and the run.
 */
export async function gateEnvironmentBuildProblems(path: string): Promise<string[]> {
  const loaded = await loadChantConfigUpward(resolve(path)).catch(() => undefined);
  const dir = loaded?.configPath ? dirname(loaded.configPath) : resolve(path);
  const { findComponentFiles, discoverComponents } = await import("../../components/discover");
  const { readFileSync } = await import("node:fs");
  const files = await findComponentFiles(dir).catch(() => [] as string[]);
  const mentions = files.some((file) => {
    try {
      return readFileSync(file, "utf8").includes("environments");
    } catch {
      return false;
    }
  });
  if (!mentions) return [];
  const discovered = await discoverComponents(dir).catch(() => undefined);
  if (!discovered) return [];
  const components = [...discovered.components.values()].map((d) => d.component);
  const { environmentName, isEnvironmentPattern } = await import("../../config");
  const declared = new Set<string>();
  for (const entry of loaded?.config.environments ?? []) {
    const name = environmentName(entry);
    if (!isEnvironmentPattern(name)) declared.add(name);
  }
  const { readMemberPipeline } = await import("../../pipeline/read");
  const pipeline = readMemberPipeline(dir);
  if (pipeline.status === "folded") for (const stage of pipeline.spec.stages) declared.add(stage.name);
  for (const c of components) for (const e of c.environments ?? []) declared.add(e.name);
  const { unknownGateEnvironments } = await import("../../components/step-environments");
  return unknownGateEnvironments(components as never, declared).map((p) => p.message);
}

/**
 * The build's findings for `identity.gates.<gate>.agentPassesAlone` (#5388),
 * from the declaration of the workspace holding `path`. `stages` refuses the
 * key on an entry naming one of those stages' gates; with `opsDir`, the Ops
 * built there are read for the warnings. Undefined outside a workspace, or
 * when the declaration does not read: the build reports that elsewhere.
 */
export async function agentPermitBuildCheck(
  path: string,
  options: { stages?: readonly { name: string }[]; opsDir?: string },
): Promise<import("../../op/agent-permit").AgentPermitFindings | undefined> {
  const found = findWorkspaceRoot(resolve(path));
  if (!found) return undefined;
  const { readDeclaration } = await import("../../workspace/declaration");
  const { workingTree } = await import("../../workspace/tree");
  let gates: Record<string, import("../../workspace/declaration").SignedGate>;
  try {
    gates = readDeclaration(workingTree(found.dir)).identity?.gates ?? {};
  } catch {
    return undefined;
  }
  if (!Object.values(gates).some((g) => g.agentPassesAlone === true) && !options.opsDir) return { warnings: [], refusals: [] };
  const { agentPermitBuildFindings, opGatesWithApproval } = await import("../../op/agent-permit");
  let ops: import("../../op/agent-permit").AgentPermitOpGate[] | undefined;
  if (options.opsDir) {
    const { existsSync, readdirSync, readFileSync } = await import("node:fs");
    ops = [];
    for (const name of existsSync(options.opsDir) ? readdirSync(options.opsDir).sort() : []) {
      const file = join(options.opsDir, name, "op.json");
      if (!existsSync(file)) continue;
      try {
        ops.push(...opGatesWithApproval(JSON.parse(readFileSync(file, "utf8")), name));
      } catch {
        // An op.json that does not parse is the build's own error to report.
      }
    }
  }
  return agentPermitBuildFindings({ gates, ...(ops ? { ops } : {}), ...(options.stages ? { stages: options.stages } : {}) });
}

/** Print the warnings of {@link agentPermitBuildCheck} over the Ops just built under `path`. */
async function warnAgentPermits(path: string): Promise<void> {
  const findings = await agentPermitBuildCheck(path, { opsDir: resolve(path, "dist", "ops") }).catch(() => undefined);
  for (const message of findings?.warnings ?? []) console.error(formatWarning({ message }));
}

/**
 * Fold the member's `.chant/pipeline.ts` (#5324) and write the spec to
 * `.chant/pipeline.json`. The member is the project the build path belongs
 * to. A file outside the subset fails the build with its finding; it is
 * never run. Returns the exit code of a refusal already printed, or
 * undefined when the build goes on.
 */
export async function foldMemberPipeline(path: string): Promise<number | undefined> {
  const loaded = await loadChantConfigUpward(resolve(path)).catch(() => undefined);
  const dir = loaded?.configPath ? dirname(loaded.configPath) : resolve(path);
  const { readMemberPipeline } = await import("../../pipeline/read");
  const read = readMemberPipeline(dir);
  if (read.status === "absent") return undefined;
  if (read.status === "refused") {
    console.error(formatError({ message: `the pipeline does not fold: ${read.line}`, hint: "A pipeline file stays inside the TypeScript-as-data subset: it is folded, never run." }));
    return 1;
  }
  // #5328: a stage that rolls back on a failed verify or soak applies only steps an earlier release restores.
  const refusals = await verifyRollbackBuildProblems(dir, read.spec);
  // #5388: a stage gate never passes on an agent's permit alone.
  refusals.push(...((await agentPermitBuildCheck(dir, { stages: read.spec.stages }))?.refusals ?? []));
  if (refusals.length > 0) {
    for (const message of refusals) console.error(formatError({ message }));
    return 1;
  }
  const { PIPELINE_SPEC_FILE } = await import("../../pipeline/spec");
  const out = join(dir, PIPELINE_SPEC_FILE);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(read.spec, null, 2)}\n`);
  console.error(formatInfo(`[fold:fold] ${read.file}: pipeline "${read.spec.name}", ${read.spec.stages.length} stage(s), written to ${relative(process.cwd(), out) || PIPELINE_SPEC_FILE}`));
  return undefined;
}

export async function runBuild(ctx: CommandContext): Promise<number> {
  const { plugins } = ctx;
  let { serializers } = ctx;

  // Generate mode (#563): synthesize CI YAML from components instead of
  // running a normal lexicon build. Checked first since it does not need
  // `serializers`/lexicon resources at all.
  if (ctx.args.components && ctx.args.generate) {
    return runGenerateComponents(ctx);
  }
  // #4794: the lexicon build reads the config's sourceDir when no path is given.
  const args = { ...ctx.args, path: await buildPathOf(ctx.args) };
  // #5324: the member's pipeline folds first; one outside the subset stops the build.
  const pipelineRefused = await foldMemberPipeline(args.path);
  if (pipelineRefused !== undefined) return pipelineRefused;
  // #5401: a gate that names an environment the member does not declare would be skipped where it was meant to apply.
  const gateProblems = await gateEnvironmentBuildProblems(args.path);
  if (gateProblems.length > 0) {
    for (const message of gateProblems) console.error(formatError({ message }));
    return 1;
  }

  // Filter to a single lexicon when --lexicon is specified
  if (args.lexicon) {
    serializers = serializers.filter((s) => s.name === args.lexicon);
    if (serializers.length === 0) {
      console.error(formatError({ message: `No serializer found for lexicon "${args.lexicon}". Available: ${ctx.serializers.map((s) => s.name).join(", ")}` }));
      return 1;
    }
  }

  if (args.format && args.format !== "json" && args.format !== "yaml") {
    console.error(formatError({ message: `Invalid format for build: ${args.format}. Expected 'json' or 'yaml'.` }));
    return 1;
  }
  // Infer format from the -o extension when --format is not given; an explicit
  // --format wins but a mismatch warns (#284 bug 1).
  const { format: buildFormat, warning: formatWarningMsg } = resolveBuildFormat(args.format, args.output);
  if (formatWarningMsg) {
    console.error(formatInfo(formatWarningMsg));
  }

  // #1064 — `--param name=value`, repeated, into a flat { name: value } record.
  const params = parseParamFlags(args.param);

  // `--lexicon-output <lexicon>=<path>`: each named lexicon builds into its own
  // file. One build per file, over the same project, so every write, check and
  // diagnostic path is the one a single-lexicon `--lexicon` build already takes.
  if (args.lexiconOutput?.length) {
    if (args.watch || args.lexicon) {
      console.error(formatError({ message: "--lexicon-output cannot be combined with --watch or --lexicon" }));
      return 1;
    }
    const targets = new Map<string, string>();
    for (const spec of args.lexiconOutput) {
      const eq = (spec ?? "").indexOf("=");
      if (eq <= 0 || eq === spec.length - 1) {
        console.error(formatError({ message: `Invalid --lexicon-output "${spec}". Expected <lexicon>=<path>.` }));
        return 1;
      }
      const name = spec.slice(0, eq);
      if (targets.has(name)) {
        console.error(formatError({ message: `--lexicon-output names lexicon "${name}" twice.` }));
        return 1;
      }
      if (!serializers.some((s) => s.name === name)) {
        console.error(formatError({ message: `No serializer found for lexicon "${name}". Available: ${serializers.map((s) => s.name).join(", ")}. List the lexicon in chant.config.ts.` }));
        return 1;
      }
      targets.set(name, spec.slice(eq + 1));
    }
    const groups: { serializers: typeof serializers; output: string }[] = [...targets].map(([name, output]) => ({
      serializers: serializers.filter((s) => s.name === name),
      output,
    }));
    const rest = serializers.filter((s) => !targets.has(s.name));
    if (args.output && rest.length > 0) groups.push({ serializers: rest, output: args.output });

    const seenWarnings = new Set<string>();
    let failed = false;
    // One build for every file: each group takes its own lexicons' outputs.
    const sharedBuild = { serializers };
    for (const group of groups) {
      const { format, warning } = resolveBuildFormat(args.format, group.output);
      if (warning) console.error(formatInfo(warning));
      const result = await buildCommand({
        path: args.path,
        output: group.output,
        format,
        serializers: group.serializers,
        sharedBuild,
        plugins,
        verbose: args.verbose,
        env: args.env,
        fold: args.fold,
        sandbox: args.sandbox,
        foldRank: args.foldRank,
        foldRankCollapsedFile: args.foldRankCollapsedFile,
        params: parseParamFlags(args.param),
        paramsFile: args.paramsFile,
      });
      // The lexicons built by another group are not missing serializers.
      const own = result.warnings.filter((w) => !w.includes("No serializer found for lexicon") && !seenWarnings.has(w));
      for (const w of own) seenWarnings.add(w);
      printWarnings(own);
      // #4116: once, before the first failing group's errors.
      if (!result.success && !failed) reportUninstalledDependencies(result.errors, resolve(args.path));
      printErrors(result.errors);
      if (!result.success) failed = true;
    }
    if (!failed) await warnAgentPermits(args.path);
    return failed ? 1 : 0;
  }

  if (args.watch) {
    const cleanup = buildCommandWatch({
      path: args.path,
      output: args.output,
      format: buildFormat,
      serializers,
      plugins,
      fold: args.fold,
      sandbox: args.sandbox,
      verbose: args.verbose,
      params,
      paramsFile: args.paramsFile,
    });
    process.on("SIGINT", () => {
      cleanup();
      console.error(formatInfo("\nWatch mode stopped."));
      process.exit(0);
    });
    await new Promise(() => {});
  }

  const result = await buildCommand({
    path: args.path,
    output: args.output,
    format: buildFormat,
    serializers,
    plugins,
    verbose: args.verbose,
    env: args.env,
    fold: args.fold,
    sandbox: args.sandbox,
    foldRank: args.foldRank,
    foldRankCollapsedFile: args.foldRankCollapsedFile,
    params,
    paramsFile: args.paramsFile,
  });

  // When --lexicon filters to a subset, suppress "No serializer" warnings for excluded lexicons
  let warnings = result.warnings;
  if (args.lexicon) {
    warnings = warnings.filter((w) => !w.includes('No serializer found for lexicon'));
  }
  printWarnings(warnings);
  // #5388: agent permits on the Ops just built.
  if (result.success) await warnAgentPermits(args.path);
  // #4116: errors that are imports of uninstalled packages are led by the dependencies message.
  if (!result.success) reportUninstalledDependencies(result.errors, resolve(args.path));
  printErrors(result.errors);

  return result.success ? 0 : 1;
}
