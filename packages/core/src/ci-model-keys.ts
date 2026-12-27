/**
 * The model keys a GitLab job drops before it runs a change's code.
 *
 * GitHub and Forgejo hand a secret to the step that names it. GitLab hands a
 * project's CI/CD variables to every job their scope covers, so a job that
 * runs a merge request's code starts with the AI provider's key of the review
 * and the agents. A pipeline names those variables (`modelKeys`), and each
 * generated GitLab job that runs the change's code unsets them with the forge
 * tokens. GitLab's shell cannot start itself again, so on Linux its first
 * environment stays readable in `/proc` (`GITLAB_DROP_JOB_TOKENS`).
 */

import { WAVE_SUMMARY_KEY_ENV } from "./ci-respond-summary-env";

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The names in `lists`, each once. Throws on one that is not a variable name, which would break out of the `unset` line. */
export function modelKeyNames(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
  const names = [...new Set(lists.flatMap((l) => l ?? []))];
  for (const n of names) if (typeof n !== "string" || !VARIABLE.test(n)) throw new Error(`modelKeys names ${JSON.stringify(n)}, which is not a variable name`);
  return names;
}

/** The script line that drops `keys`, or no line when there are none. */
export function gitlabDropModelKeys(keys: readonly string[]): string[] {
  return keys.length > 0 ? [`unset ${keys.join(" ")}`] : [];
}

/** What {@link pipelineModelKeys} reads: the pull request loop's options, or a product pipeline's. */
export interface ModelKeyOptions {
  modelKeys?: readonly string[];
  respond?: { "wave-refused"?: string };
  waveSummary?: { keyEnv?: string };
  agent?: boolean | { keyEnv?: string };
}

/** The model keys a pipeline's options name: `modelKeys`, the refused-wave summary's with `wave-refused: summary`, and the agent's. */
export function pipelineModelKeys(options: ModelKeyOptions): string[] {
  const { agent } = options;
  return modelKeyNames(
    options.modelKeys,
    options.respond?.["wave-refused"] === "summary" ? [options.waveSummary?.keyEnv ?? WAVE_SUMMARY_KEY_ENV] : [],
    // The agent's key has the summary's default name (`AGENT_KEY_ENV`).
    agent ? [(agent === true ? undefined : agent.keyEnv) ?? WAVE_SUMMARY_KEY_ENV] : [],
  );
}
