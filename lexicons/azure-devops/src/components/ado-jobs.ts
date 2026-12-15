/**
 * What the azure-devops generators share (#5350): names Azure Pipelines
 * accepts, the agent pool, the checkout, script steps, and how a job keeps
 * files for a later job.
 *
 * Every script step starts with `set -e`, since Azure Pipelines runs a
 * script's lines without it and a failed line would otherwise go unnoticed.
 *
 * Files pass between jobs as pipeline artifacts. A job that waits at a gate
 * fails and is run again once the gate is approved, and Azure Pipelines
 * refuses a second artifact of the same name in one run, so each artifact's
 * name ends with the job's attempt (`$(System.JobAttempt)`). The job that
 * reads them downloads the run's artifacts and takes the newest attempt of
 * each one it names ({@link takeSteps}). The files keep their paths from the
 * job's directory, so a later job finds them where the earlier one wrote
 * them. The scripts use GNU `cp --parents` and `tar`, which the Linux agents
 * and the `node` images have.
 */

import type { CiRunner } from "@intentius/chant/ci-jobs";
import { isRunnerGroup } from "@intentius/chant/ci-jobs";
import type { AzureDevOpsPipelineSettings, OpEnvironment, OpSetupStep } from "@intentius/chant/lexicon";

/** A job or stage name Azure Pipelines accepts: letters, digits and `_`, not starting with a digit. */
export function adoName(name: string): string {
  const out = name.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(out) ? `_${out}` : out;
}

/** The default agent pool: Microsoft's hosted Ubuntu image. */
export const DEFAULT_POOL = { vmImage: "ubuntu-latest" } as const;

/**
 * A job's `pool:` from a runner: a label is a pool's name, and a list is a
 * pool's name and the demands an agent in it must meet. No runner: the
 * settings' pool, else {@link DEFAULT_POOL}. A GitHub runner group has no
 * Azure Pipelines form and is refused.
 */
export function adoPool(subject: string, runner: CiRunner | undefined, settings: AzureDevOpsPipelineSettings | undefined): Record<string, unknown> {
  if (runner === undefined) return { ...(settings?.pool ?? DEFAULT_POOL) };
  if (isRunnerGroup(runner)) throw new Error(`${subject} names the runner group ${runner.group}, a GitHub runner group; on Azure Pipelines name an agent pool, and the demands its agents meet after it`);
  const labels = typeof runner === "string" ? [runner] : [...runner];
  if (labels.length === 0 || labels.some((l) => l.trim() === "")) throw new Error(`${subject} names an empty runner; name an agent pool`);
  const [name, ...demands] = labels;
  return { name, ...(demands.length > 0 ? { demands } : {}) };
}

/** The checkout every generated job starts with: the whole history, which a plan diffs against, and the job's token kept for git, which records on `chant/lifecycle` push with. */
export const CHECKOUT_STEP: Record<string, unknown> = { checkout: "self", fetchDepth: 0, persistCredentials: true };

/** The checkout of a job that runs a pull request's code: the whole history, and no token left in git's config for that code to read. */
export const PR_CHECKOUT_STEP: Record<string, unknown> = { checkout: "self", fetchDepth: 0 };

/** A shell word, single-quoted unless it is plain. */
export function shQuote(value: string): string {
  return /^[A-Za-z0-9._\/:=@+-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * The step's variables read from a pipeline variable with no dot in its
 * name, `$(NAME)`: a secret variable, or one the pipeline may not set.
 * Azure Pipelines leaves a macro it cannot replace as written, so the step
 * would see the text `$(NAME)`.
 */
function unsetMacros(env: Record<string, string> | undefined): string[] {
  const names = Object.entries(env ?? {}).filter(([, v]) => /^\$\([A-Za-z_][A-Za-z0-9_]*\)$/.test(v)).map(([k]) => k);
  return names.length > 0 ? [`for v in ${names.join(" ")}; do eval "x=\\"\\\${$v-}\\""; case "$x" in '$('*')') unset "$v" ;; esac; done`] : [];
}

/** A script step: `set -e`, then the lines, with its name, variables and directory. A variable whose pipeline variable is not set is unset. */
export function scriptStep(lines: readonly string[], displayName: string, opts: { env?: Record<string, string>; dir?: string; condition?: string } = {}): Record<string, unknown> {
  return {
    script: ["set -e", ...unsetMacros(opts.env), ...lines].join("\n"),
    displayName,
    ...(opts.condition ? { condition: opts.condition } : {}),
    ...(opts.dir ? { workingDirectory: opts.dir } : {}),
    ...(opts.env && Object.keys(opts.env).length > 0 ? { env: opts.env } : {}),
  };
}

/** The job's directory for a workspace member, from the repository root; undefined at the root. */
export function memberDir(member: { dir: string } | undefined): string | undefined {
  return member && member.dir !== "." && member.dir !== "" ? `$(Build.SourcesDirectory)/${member.dir}` : undefined;
}

/** The name an artifact is published under: its base and the job's attempt. */
export function artifactName(base: string): string {
  return `${base}-$(System.JobAttempt)`;
}

/**
 * The steps that keep `paths` (from the job's directory) as the artifact
 * `base`, whatever the job's steps before them ended. A path that does not
 * exist is skipped, and the artifact always holds a marker file, so a job
 * that wrote nothing still publishes.
 */
export function keepSteps(base: string, paths: readonly string[], what: string, dir?: string): Array<Record<string, unknown>> {
  const stage = `$(Agent.TempDirectory)/chant-keep/${base}`;
  return [
    scriptStep(
      [
        `d="${stage}"`,
        'mkdir -p "$d"',
        'touch "$d/.chant-keep"',
        `for p in ${paths.map(shQuote).join(" ")}; do`,
        '  if [ -e "$p" ]; then cp -R --parents "$p" "$d/"; fi',
        "done",
      ],
      `Gather ${what}`,
      { condition: "always()", ...(dir ? { dir } : {}) },
    ),
    {
      task: "PublishPipelineArtifact@1",
      displayName: `Keep ${what}`,
      condition: "always()",
      inputs: { targetPath: stage, artifact: artifactName(base) },
    },
  ];
}

/**
 * The steps that take the newest attempt of each artifact in `bases` into
 * the job's directory, with the paths they were kept under. An artifact no
 * earlier job published is skipped.
 */
export function takeSteps(bases: readonly string[], what: string, dir?: string): Array<Record<string, unknown>> {
  const from = "$(Agent.TempDirectory)/chant-take";
  return [
    {
      task: "DownloadPipelineArtifact@2",
      displayName: `Download ${what}`,
      inputs: { buildType: "current", targetPath: from },
    },
    scriptStep(
      [
        `for b in ${bases.map(shQuote).join(" ")}; do`,
        `  d="$(ls -d "${from}/$b"-* 2>/dev/null | grep -E "/$b-[0-9]+$" | sort -V | tail -n 1 || true)"`,
        '  if [ -n "$d" ]; then tar -C "$d" --exclude=./.chant-keep -cf - . | tar -xf -; fi',
        "done",
      ],
      `Take ${what}`,
      dir ? { dir } : {},
    ),
  ];
}

/**
 * A job: a plain `job`, or a `deployment` job when it names an environment,
 * whose approvals and checks hold it until they pass. A deployment job
 * checks nothing out and downloads every artifact on its own, so its steps
 * start with `download: none` and carry their own checkout.
 */
export function adoJob(
  name: string,
  displayName: string,
  body: { pool: Record<string, unknown>; image?: string; timeoutInMinutes?: number; dependsOn?: string[]; condition?: string; variables?: Record<string, string>; environment?: OpEnvironment; steps: Array<Record<string, unknown>> },
): Record<string, unknown> {
  const head: Record<string, unknown> = {
    displayName,
    ...(body.dependsOn && body.dependsOn.length > 0 ? { dependsOn: body.dependsOn } : {}),
    ...(body.condition ? { condition: body.condition } : {}),
    pool: body.pool,
    ...(body.image ? { container: body.image } : {}),
    ...(body.timeoutInMinutes !== undefined ? { timeoutInMinutes: body.timeoutInMinutes } : {}),
    ...(body.variables && Object.keys(body.variables).length > 0 ? { variables: body.variables } : {}),
  };
  if (!body.environment) return { job: name, ...head, steps: body.steps };
  return { deployment: name, ...head, environment: body.environment.name, strategy: { runOnce: { deploy: { steps: [{ download: "none" }, ...body.steps] } } } };
}

/** A run setup step as a script step; a GitHub action has no Azure Pipelines form and is refused. */
export function setupSteps(subject: string, setup: readonly OpSetupStep[] | undefined, dir?: string): Array<Record<string, unknown>> {
  return (setup ?? []).map((step, i) => {
    if ("uses" in step) throw new Error(`${subject} has the setup step ${step.uses}, a GitHub action; an Azure Pipelines job runs shell lines here, so give it a run step`);
    if (step.run.trim() === "") throw new Error(`${subject} setup step ${i + 1} has an empty run line`);
    return scriptStep([step.run], step.name ?? `Set up (${i + 1})`, { ...(step.env ? { env: step.env } : {}), ...(dir ? { dir } : {}) });
  });
}

/** Each variable read from the pipeline variable of the same name, so a secret one reaches the step. */
export function secretEnv(names: readonly string[]): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, `$(${n})`]));
}

/** Refuse an option the generator has no Azure Pipelines form for, naming it: anything set that is not in `allowed`. */
export function refuseUnsupported(subject: string, given: object, allowed: ReadonlySet<string>, why: (key: string) => string): void {
  for (const [key, value] of Object.entries(given)) {
    if (allowed.has(key)) continue;
    if (value === undefined || value === false || (typeof value === "object" && value !== null && Object.keys(value).length === 0)) continue;
    throw new Error(`${subject}: ${why(key)}`);
  }
}
