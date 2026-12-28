/**
 * Which GitLab jobs a project's secrets reach.
 *
 * GitLab hands a CI/CD variable to every job of a pipeline that may read it,
 * whatever the job declares, and the job's first process keeps it. The one
 * thing a pipeline file and a variable agree on is the variable's environment
 * scope: a variable scoped to an environment reaches the jobs that name that
 * environment and no other. So:
 *
 * - each generated job of the target branch's pipelines that runs the target
 *   branch's code names `<product>-forge`, where the forge token and the
 *   other secrets chant reads belong ({@link withGitlabForgeEnvironment});
 * - each job that runs a model names `<product>-model`, where the AI
 *   providers' keys belong;
 * - the job that starts a machine on an op runtime names `<product>-apply` or
 *   an environment of its own, where the credential that starts it belongs,
 *   and every other job ends when that credential reaches it
 *   ({@link withGitlabStartCredentials});
 * - the job that applies a merge request's approved commit names neither, and
 *   its script ends before any of that code when one of those secrets reaches
 *   it all the same ({@link gitlabRefuseSecrets}).
 *
 * `action: access` makes no deployment of a job that names an environment.
 */

import { applyEnvironmentName } from "./ci-apply-stage";
import { JOB_GUARD_ENV } from "./ci-job-guard";
import { CHANT_EXIT } from "./exit-codes";
import { FORGE_TOKEN_VARS } from "./forge-token-vars";
import { modelKeyNames } from "./ci-model-keys";

/** The environment the forge token and the other secrets of the target branch's jobs are scoped to. */
export function gitlabForgeEnvironment(product: string): string {
  return `${product}-forge`;
}

/** The environment the AI providers' keys are scoped to. */
export function gitlabModelEnvironment(product: string): string {
  return `${product}-model`;
}

/** A job's `environment:` that reads its variables and deploys nothing. */
export const gitlabAccess = (name: string): { environment: { name: string; action: "access" } } => ({ environment: { name, action: "access" } });

/** The forge token variables a project may set. `CI_JOB_TOKEN` is GitLab's own, in every job. */
const PROJECT_TOKENS: readonly string[] = FORGE_TOKEN_VARS.filter((v) => v !== "CI_JOB_TOKEN");

const HELD = "chant_held=";

/**
 * The line that ends a job with chant's guard code when a forge token, one of
 * `secrets`, one of `models` or one of `summaries` has a value in it. It goes
 * before the first line that runs a merge request's code. The line prints
 * names, never values.
 *
 * `summaries` are the model keys the op waves' own jobs read to summarize a
 * refused wave. Those jobs name `<product>-forge`, so the message names that
 * environment for them, whether or not `models` lists them too, and the model
 * jobs' beside it for a key an agent or a review reads as well.
 *
 * `starts` are the variables that start a machine on an op runtime
 * ({@link GitlabStart}). The message names the environment of the job that
 * starts it, whether or not `secrets` lists them too.
 */
export function gitlabRefuseSecrets(o: { product: string; secrets?: readonly string[]; models?: readonly string[]; summaries?: readonly string[]; starts?: readonly GitlabStart[] }): string {
  const starting = (o.starts ?? []).flatMap((s) => s.names);
  const summaries = modelKeyNames(o.summaries);
  const models = modelKeyNames(o.models).filter((v) => !summaries.includes(v));
  const secrets = modelKeyNames(PROJECT_TOKENS, o.secrets).filter((v) => !models.includes(v) && !summaries.includes(v) && !starting.includes(v));
  const held = (names: readonly string[]): string => names.map((v) => `\${${v}:+ ${v}}`).join("");
  const scope = (env: string): string => `scope each to the environment ${env}, protected and masked`;
  const some = summaries.length > 0;
  const all = `$chant_held$chant_held_models${some ? "$chant_held_summaries" : ""}`;
  return [
    `${HELD}"${held(secrets)}"; chant_held_models="${held(models)}"${some ? `; chant_held_summaries="${held(summaries)}"` : ""}`,
    `if [ -n "${all}" ]; then`,
    `  echo "${o.product}: this job works on a merge request's code, and these CI/CD variables reach it:${all}" >&2`,
    `  if [ -n "$chant_held" ]; then echo "${o.product}: under Settings > CI/CD > Variables, ${scope(gitlabForgeEnvironment(o.product))}:$chant_held" >&2; fi`,
    `  if [ -n "$chant_held_models" ]; then echo "${o.product}: under Settings > CI/CD > Variables, ${scope(gitlabModelEnvironment(o.product))}:$chant_held_models" >&2; fi`,
    ...(some
      ? [
          `  if [ -n "$chant_held_summaries" ]; then echo "${o.product}: under Settings > CI/CD > Variables, ${scope(gitlabForgeEnvironment(o.product))}, where the wave jobs summarize a refused plan:$chant_held_summaries. When an agent or a review reads the same variable, add it a second time for the environment ${gitlabModelEnvironment(o.product)}" >&2; fi`,
        ]
      : []),
    `  exit ${CHANT_EXIT.misplaced}`,
    "fi",
    ...(starting.length > 0 ? [gitlabRefuseStartCredentials(o.product, o.starts!)] : []),
  ].join("\n");
}

/** A job that starts a machine: the CI/CD variables that start it, and the environment they are scoped to, `<product>-apply` when none is named. */
export interface GitlabStart {
  names: readonly string[];
  environment?: string;
}

/**
 * The line that ends a job with chant's guard code when a variable that
 * starts a machine has a value in it. It goes in each job but the one that
 * starts that machine, and prints names, never values.
 */
export function gitlabRefuseStartCredentials(product: string, starts: readonly GitlabStart[]): string {
  const names = [...new Set(starts.flatMap((s) => s.names))];
  const placed = new Map<string, Set<string>>();
  for (const s of starts) {
    const environment = s.environment ?? applyEnvironmentName(product);
    placed.set(environment, new Set([...(placed.get(environment) ?? []), ...s.names]));
  }
  const scopes = [...placed].map(([environment, own]) => `${[...own].join(" ")} to the environment ${environment}`);
  return [
    `chant_start="${names.map((v) => `\${${v}:+ ${v}}`).join("")}"`,
    `if [ -n "$chant_start" ]; then`,
    `  echo "${product}: this job starts no machine with them, and these CI/CD variables reach it:$chant_start" >&2`,
    `  echo "${product}: under Settings > CI/CD > Variables, scope ${scopes.join(", and ")}, protected and masked. A job that needs a value of its own takes a variable of another name" >&2`,
    `  exit ${CHANT_EXIT.misplaced}`,
    "fi",
  ].join("\n");
}

/**
 * A pipeline file's entries, where each job ends when a variable that starts
 * another job's machine reaches it ({@link gitlabRefuseStartCredentials}).
 * `starting` gives each job that starts a machine the names it starts it
 * with (`startCredentialNames`, ./ci-apply-stage.ts). The line comes first in
 * the script, or right after the job guard. A job that names a starting job's
 * environment and starts no machine would be handed the credential however it
 * is scoped, so it is refused here.
 */
export function withGitlabStartCredentials(entries: ReadonlyArray<readonly [string, unknown]>, product: string, starting: ReadonlyMap<string, readonly string[]>): Array<readonly [string, unknown]> {
  const environmentOf = (value: unknown): string | undefined => (value as { environment?: { name?: string } } | null | undefined)?.environment?.name;
  const starts = new Map<string, GitlabStart>();
  for (const [name, value] of entries) {
    const names = starting.get(name);
    const environment = environmentOf(value);
    if (names && names.length > 0 && environment !== undefined) starts.set(name, { names, environment });
  }
  if (starts.size === 0) return [...entries];
  return entries.map(([name, value]) => {
    const job = value as Record<string, unknown> | null;
    if (!job || typeof job !== "object" || !Array.isArray(job.script)) return [name, value] as const;
    const own = starts.get(name)?.names ?? [];
    const others = [...starts.values()].map((s) => ({ ...s, names: s.names.filter((v) => !own.includes(v)) })).filter((s) => s.names.length > 0);
    const shared = [...starts].find(([, s]) => s.environment === environmentOf(value) && s.names.some((v) => !own.includes(v)));
    if (shared) {
      throw new Error(`The job ${name} names the environment "${shared[1].environment}", whose variables ${shared[1].names.join(", ")} start the machine of ${shared[0]}. GitLab hands them to every job in it; give one of the two another environment.`);
    }
    if (others.length === 0) return [name, value] as const;
    const at = (job.variables as Record<string, unknown> | undefined)?.[JOB_GUARD_ENV] !== undefined ? 1 : 0;
    const script = job.script as unknown[];
    return [name, { ...job, script: [...script.slice(0, at), gitlabRefuseStartCredentials(product, others), ...script.slice(at)] }] as const;
  });
}

const MERGE_REQUEST = '$CI_PIPELINE_SOURCE == "merge_request_event"';

/** A job that runs in a merge request's own pipeline alone, which gets no protected variable. */
function onMergeRequestAlone(job: Record<string, unknown>): boolean {
  const rules = job.rules as Array<{ if?: string; when?: string }> | undefined;
  return rules !== undefined && rules.length > 0 && rules.every((r) => r.when === "never" || r.if?.includes(MERGE_REQUEST) === true);
}

/**
 * A pipeline file's entries, where each job of the target branch's pipelines
 * that names no environment names `<product>-forge`. A job of a merge
 * request's own pipeline, and one with {@link gitlabRefuseSecrets}, stay as
 * they are.
 */
export function withGitlabForgeEnvironment(entries: ReadonlyArray<readonly [string, unknown]>, product: string): Array<readonly [string, unknown]> {
  return entries.map(([name, value]) => {
    const job = value as Record<string, unknown> | null;
    const script = job !== null && typeof job === "object" ? job.script : undefined;
    if (!job || !Array.isArray(script) || job.environment !== undefined || onMergeRequestAlone(job) || script.some((l) => typeof l === "string" && l.startsWith(HELD))) return [name, value] as const;
    return [name, { ...job, ...gitlabAccess(gitlabForgeEnvironment(product)) }] as const;
  });
}
