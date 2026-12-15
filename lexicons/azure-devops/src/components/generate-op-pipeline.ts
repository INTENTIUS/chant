/**
 * Op generate mode for Azure Pipelines (#5350): `chant run --generate
 * azure-devops` writes one pipeline file per Op, as the GitHub and Forgejo
 * generators write one workflow per Op. Each file is added as a pipeline in
 * Azure DevOps once, and its trigger is the Op's:
 *
 * - `cron`: a `schedules:` entry with the Op's cron on the default branch
 *   (`main`), with `always: true`, since Azure Pipelines otherwise skips a
 *   scheduled run when nothing changed since the last one. Azure Pipelines
 *   reads the cron in UTC. `trigger: none` and `pr: none`, so a push does not
 *   run it.
 * - `push`: `trigger:` on the trigger's branches.
 * - `pull_request`: `trigger: none`. An Azure Repos repository starts a
 *   pull request's run from a branch policy's build validation, which names
 *   the pipeline, so the file says which branches to add it to.
 *
 * The job checks the repository out with its history, runs the Op's setup
 * steps, and runs `chant run <name>` in one script step with the Op's
 * variables in its `env`, the way a secret pipeline variable reaches a
 * script (`$(NAME)`). A job that names an `environment` is a deployment job,
 * so the environment's approvals and checks hold it. A job with `cloud`
 * trades the pipeline's OIDC token first (./cloud-login.ts).
 *
 * The Op's finding mode is `report`: an Op's pipeline opens an issue or
 * comments on a pull request on GitHub, GitLab and Forgejo only, so
 * `issue`, `comment`, `pull-request` and `merge-request` are refused by
 * name. A pull request's job keeps no token in git's config, and takes no
 * `cloud`, since the pull request's code runs in its job before a trade
 * could. Also refused by name: an agent, a commit job, a review split, an update on drift,
 * GitHub token `permissions` and a GitHub action in `setup`.
 */

import { CI_IMAGE, ciJobName, fillCommand, triggerBranches } from "@intentius/chant/ci-jobs";
import { memberPathFilter, memberRepoPath, resolveOpTrigger, scheduledOpArtifacts } from "@intentius/chant/lexicon";
import type { ComponentPipelineOptions, OpPipelineJob, OpPipelineResult, OpTrigger, ScheduledOpSpec } from "@intentius/chant/lexicon";
import { emitPipelineYAML } from "../serializer";
import type { PipelineProps } from "../resources";
import { adoJob, adoName, adoPool, CHECKOUT_STEP, keepSteps, PR_CHECKOUT_STEP, memberDir, scriptStep, setupSteps } from "./ado-jobs";
import { adoTradeEnv, adoTradeLines } from "./cloud-login";

/** What a scheduled Op asks for that has no Azure Pipelines form here, with the reason. */
const NO_ADO_FORM: Array<[keyof ScheduledOpSpec, string]> = [
  ["agent", "an agent job, which answers a comment or follows a drift run through a forge client chant has for GitHub, GitLab and Forgejo"],
  ["commit", "a commit job, which pushes to a pull request's branch through a forge client chant has for GitHub, GitLab and Forgejo"],
  ["reviewAgent", "a review split, which posts its note through a forge client chant has for GitHub, GitLab and Forgejo"],
  ["update", "an update on drift, a job started by the Op's exit code"],
  ["permissions", "GitHub token scopes; an Azure Pipelines job's token is the build service's, and a cloud login takes `cloud` with a service connection"],
];

/** The default branch a schedule runs on. */
const SCHEDULE_BRANCH = "main";

function assertAdoOp(spec: ScheduledOpSpec): void {
  for (const [key, what] of NO_ADO_FORM) {
    const v = spec[key];
    if (v === undefined || v === false || (typeof v === "object" && v !== null && Object.keys(v).length === 0)) continue;
    throw new Error(`Scheduled Op "${spec.name}" sets ${key}, ${what}, which --generate azure-devops writes no job for; drop it, or generate it for GitHub Actions`);
  }
  const mode = spec.findingMode ?? "report";
  if (mode !== "report") {
    throw new Error(`Scheduled Op "${spec.name}" has findingMode "${mode}", which opens an issue or comments on a pull request from an Op's pipeline, which chant writes for GitHub, GitLab and Forgejo; on Azure Pipelines use findingMode "report"`);
  }
}

/** The file's triggers for the Op's trigger, and the header lines that say how it starts. */
function triggersOf(name: string, trigger: OpTrigger, paths: string[] | undefined): { doc: Pick<PipelineProps, "trigger" | "pr" | "schedules">; says: string[] } {
  switch (trigger.kind) {
    case "cron":
      return {
        doc: { trigger: "none", pr: "none", schedules: [{ cron: trigger.schedule, displayName: `chant ${name}`, branches: { include: [SCHEDULE_BRANCH] }, always: true }] },
        says: [`It runs on the cron ${trigger.schedule}, in UTC, on ${SCHEDULE_BRANCH}.`],
      };
    case "push": {
      if (trigger.build === "newest") throw new Error(`Scheduled Op "${name}" has a push trigger with build "newest", which runs on ci/build tags as well; on Azure Pipelines leave build out, or use "every"`);
      const branches = triggerBranches(trigger) ?? [];
      return {
        doc: { trigger: { branches: { include: branches }, ...(paths ? { paths: pathFilter(paths) } : {}) }, pr: "none" },
        says: [`It runs on each push to ${branches.join(", ")}.`],
      };
    }
    case "pull_request": {
      const branches = triggerBranches(trigger) ?? [SCHEDULE_BRANCH];
      return {
        doc: { trigger: "none", pr: "none" },
        says: [
          `It runs on pull requests: add it as the build validation of the branch policy on ${branches.join(", ")}.`,
          ...(paths ? [`Give the policy the path filter ${paths.join(", ")}.`] : []),
        ],
      };
    }
  }
}

/** A GitHub-style path list (`!` excludes) as Azure Pipelines' `include` and `exclude`. */
function pathFilter(paths: readonly string[]): { include: string[]; exclude?: string[] } {
  const include = paths.filter((p) => !p.startsWith("!")).map((p) => (p === "**" ? "/" : p.replace(/\/\*\*$/, "")));
  const exclude = paths.filter((p) => p.startsWith("!")).map((p) => p.slice(1).replace(/\/\*\*$/, ""));
  return { include, ...(exclude.length > 0 ? { exclude } : {}) };
}

/** The file an Op's pipeline is written to: `<op>.yml`, or `<member>-<op>.yml` for a workspace member. */
export function adoOpFileName(op: string, member?: string): string {
  return `${member ? `${member}-` : ""}${op}.yml`;
}

/**
 * One Azure Pipelines file per scheduled Op. Throws for an Op with no
 * trigger, and for one whose job has no Azure Pipelines form.
 */
export function generateAzureDevOpsOpPipeline(ops: ScheduledOpSpec[], options: ComponentPipelineOptions = {}): OpPipelineResult {
  const runCommand = options.runCommand ?? ["chant", "run", "{name}"];
  const member = options.member;
  const dir = memberDir(member);
  const image = options.image ?? CI_IMAGE;
  const files: OpPipelineResult["files"] = [];
  const jobs: OpPipelineJob[] = [];
  for (const spec of ops) {
    assertAdoOp(spec);
    const subject = `Scheduled Op "${spec.name}"`;
    const trigger = resolveOpTrigger(spec);
    const file = adoOpFileName(spec.name, member?.name);
    const paths = member && trigger.kind !== "cron" ? memberPathFilter(member, member.fileDir ? `${member.fileDir}/${file}` : undefined) : undefined;
    const { doc: triggers, says } = triggersOf(spec.name, trigger, paths);
    const jobName = adoName(ciJobName(spec.name));
    jobs.push({ jobName, op: spec.name, trigger, findingMode: "report" });
    if (spec.cloud && trigger.kind === "pull_request") {
      throw new Error(`${subject} sets cloud on a pull_request trigger, and on Azure Pipelines the pull request's code runs in the same job before the trade could; keep cloud on a cron or push Op`);
    }
    const trade = spec.cloud ? adoTradeLines(subject, spec.cloud, options.azureDevOps) : [];
    const artifacts = scheduledOpArtifacts(spec);
    const steps: Array<Record<string, unknown>> = [
      trigger.kind === "pull_request" ? PR_CHECKOUT_STEP : CHECKOUT_STEP,
      ...setupSteps(subject, spec.setup, dir),
      scriptStep([...trade, ...(options.beforeScript ?? []), fillCommand(runCommand, spec.name).join(" "), ...(options.extraScript ?? [])], `chant run ${spec.name}`, {
        env: { ...(spec.cloud ? adoTradeEnv(spec.cloud) : {}), ...spec.variables },
        ...(dir ? { dir } : {}),
      }),
      ...artifacts.flatMap((a) => keepSteps(`${member ? `${member.name}-` : ""}${spec.name}-${a.name}`, member ? a.paths.map((p) => memberRepoPath(member, p)) : a.paths, `the ${a.name} files`)),
    ];
    const job = adoJob(jobName, `chant run ${spec.name}`, {
      pool: adoPool(`${subject} runner`, spec.runner, options.azureDevOps),
      image,
      ...(spec.environment ? { environment: spec.environment } : {}),
      steps,
    });
    const header = [
      `chant Op ${spec.name}${member ? ` of member ${member.name}` : ""}: add this file as a pipeline in Azure DevOps.`,
      ...says,
      ...(spec.environment ? [`Its job is a deployment to the environment ${spec.environment.name}; give the environment the approvals and checks that hold it.`] : []),
      ...(spec.cloud ? ["It requests the pipeline's OIDC token for the service connections it names and trades it for its cloud identity before chant runs."] : []),
    ].join("\n");
    files.push({ name: file, yaml: emitPipelineYAML({ ...triggers, ...(options.variables && Object.keys(options.variables).length > 0 ? { variables: options.variables } : {}), jobs: [job] }, header) });
  }
  return { files, jobs };
}
