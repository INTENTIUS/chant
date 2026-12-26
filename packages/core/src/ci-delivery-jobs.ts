/**
 * Two jobs of a CI product's delivery, for the three forges:
 *
 * - `request`: started by hand or by a form, it runs the product's `request`
 *   and opens the pull request that adds an app from a template.
 * - `rollout`: on a schedule it continues every rollout in flight, and
 *   started by hand with a package it starts that package's rollout.
 *
 * Each runs from the default branch, holds no cloud identity, and hands the
 * forge token to the product's command alone: the checkout keeps none, and
 * the install lines before the command see none. The values a person types
 * reach the command as variables, never as text in the script.
 *
 * This file holds the settings, the inputs and the shell lines. The github,
 * gitlab and forgejo lexicons render them (`components/delivery-jobs`).
 */
import type { CiRunner } from "./ci-jobs";

export const REQUEST_JOB = "request";
export const ROLLOUT_JOB = "rollout";
export const REQUEST_TIMEOUT_MINUTES = 15;
export const ROLLOUT_TIMEOUT_MINUTES = 60;

/** GitLab's variable for the project's token when `tokenEnv` names none: a job token can neither push nor open a merge request. */
export const DELIVERY_GITLAB_TOKEN_ENV = "GITLAB_TOKEN";

export interface DeliveryJobSettings {
  /** The product's name: the file is `<product>-request` or `<product>-rollout`. */
  product: string;
  /**
   * The secret (GitLab: the CI/CD variable) with the token that pushes and
   * opens the pull request. Without it GitHub and Forgejo use the job's own
   * token, whose pull requests start no workflow, so they get no plan.
   */
  tokenEnv?: string;
  /** More secrets the command reads, such as a private registry's token, each under its own name. */
  secrets?: readonly string[];
  /** Install lines before the command. They hold no secret. */
  beforeScript?: readonly string[];
  /** Where the job runs. Default the forge's default runner. */
  runner?: CiRunner;
  /** The job's container image. Default chant's CI image. */
  image?: string;
}

export interface RequestJobSettings extends DeliveryJobSettings {
  /** The product's request command, such as `["npx", "--no-install", "acme", "request"]`. The template and its flags follow it. */
  command: readonly string[];
}

export interface RolloutJobSettings extends DeliveryJobSettings {
  /** The five-field cron the rollouts continue on. On GitLab the project's pipeline schedule holds it. */
  schedule: string;
  /** The command that continues every rollout in flight, whole. */
  continue: readonly string[];
  /** The command that starts one, which the package and the version follow. */
  start: readonly string[];
  /** The rollouts' soak has a `drift` check, so the job reads the open drift issue. */
  driftSoak?: boolean;
  /** GitLab: the schedule's variable and its value. Default `CHANT_SCHEDULED_OP` = `<product>-rollout`. */
  gitlabSchedule?: { variable: string; value: string };
}

/** One value a person gives the job: the dispatch input's name, and the variable the script reads. */
export interface DeliveryInput {
  name: string;
  variable: string;
  description: string;
  required?: true;
  default?: string;
}

export const REQUEST_INPUTS: readonly DeliveryInput[] = Object.freeze([
  { name: "template", variable: "CHANT_REQUEST_TEMPLATE", description: "The template's address, such as acme/bucket/aws", required: true },
  { name: "version", variable: "CHANT_REQUEST_VERSION", description: "The template version; empty for the newest one a request may name" },
  { name: "name", variable: "CHANT_REQUEST_NAME", description: "The app's name, or with app the add-on's: a lowercase letter, then lowercase letters, digits and -", required: true },
  { name: "inputs", variable: "CHANT_REQUEST_INPUTS", description: "The template's inputs as one JSON object, by name", default: "{}" },
  { name: "app", variable: "CHANT_REQUEST_APP", description: "For an add-on template: the existing app it goes into; empty for a new app" },
  { name: "claimed_by", variable: "CHANT_REQUEST_CLAIMED_BY", description: "Who the client says asked; shown as claimed, next to the run's actor" },
]);

export const ROLLOUT_INPUTS: readonly DeliveryInput[] = Object.freeze([
  { name: "package", variable: "CHANT_ROLLOUT_PACKAGE", description: "The package to roll out; empty continues every rollout in flight" },
  { name: "version", variable: "CHANT_ROLLOUT_VERSION", description: "The version to move to; empty for the newest published one" },
]);

/** The variable with who started the run, as the forge vouches for it. */
export const REQUEST_ACTOR_VAR = "CHANT_REQUEST_ACTOR";

const NAME = /^[a-z][a-z0-9-]*$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;
const CRON = /^\S+( \S+){4}$/;

/** Refuse settings that would render a broken or an unsafe job. */
export function assertDeliveryJob(s: RequestJobSettings | RolloutJobSettings): void {
  const refuse = (why: string): never => {
    throw new Error(`the ${"schedule" in s ? ROLLOUT_JOB : REQUEST_JOB} job: ${why}`);
  };
  if (!NAME.test(s.product)) refuse(`${JSON.stringify(s.product)} is not a product's name`);
  for (const v of [...(s.tokenEnv !== undefined ? [s.tokenEnv] : []), ...(s.secrets ?? [])]) if (!VARIABLE.test(v)) refuse(`${JSON.stringify(v)} is not a variable's name`);
  for (const argv of "schedule" in s ? [s.continue, s.start] : [s.command]) {
    if (argv.length === 0) refuse("a command is empty");
    for (const word of argv) if (!WORD.test(word)) refuse(`${JSON.stringify(word)} is not a plain word of a command`);
  }
  if ("schedule" in s) {
    if (!CRON.test(s.schedule)) refuse(`${JSON.stringify(s.schedule)} is not a five-field cron`);
    const g = s.gitlabSchedule;
    if (g && (!VARIABLE.test(g.variable) || !/^[A-Za-z0-9_.-]+$/.test(g.value))) refuse("gitlabSchedule is a variable's name and a value of letters, digits, _, . and -");
  }
}

/** A value that starts with `-` would be read as a flag. */
function guardLines(variables: readonly string[]): string[] {
  return [`for v in ${variables.map((v) => `"\${${v}:-}"`).join(" ")}; do`, '  case "$v" in -*) echo "a value cannot start with -" >&2; exit 2 ;; esac', "done"];
}

/**
 * Git's token for this forge's own host, through git's environment and never
 * in the checkout's config. The header names the host, so a package manager
 * that fetches from another one with git does not send it the token.
 */
export function deliveryGitAuthLines(tokenVar: string, serverVar: "GITHUB_SERVER_URL" | "CI_SERVER_URL"): string[] {
  const user = serverVar === "CI_SERVER_URL" ? "oauth2" : "x-access-token";
  return [
    `chant_auth="$(printf '${user}:%s' "$${tokenVar}" | base64 | tr -d '\\n')"`,
    `export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http.\${${serverVar}%/}/.extraheader" GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $chant_auth"`,
    "unset chant_auth",
  ];
}

/** The lines that turn the inputs into the product's request command. */
export function requestLines(s: RequestJobSettings): string[] {
  return [
    ...guardLines(REQUEST_INPUTS.filter((i) => i.name !== "inputs").map((i) => i.variable)),
    'inputs="$(mktemp)"',
    `printf '%s' "\${CHANT_REQUEST_INPUTS:-}" > "$inputs"`,
    `[ -s "$inputs" ] || printf '{}' > "$inputs"`,
    `set -- "$CHANT_REQUEST_TEMPLATE" --name "$CHANT_REQUEST_NAME" --inputs-file "$inputs" --via form --requested-by "$${REQUEST_ACTOR_VAR}"`,
    '[ -z "${CHANT_REQUEST_VERSION:-}" ] || set -- "$@" --version "$CHANT_REQUEST_VERSION"',
    '[ -z "${CHANT_REQUEST_APP:-}" ] || set -- "$@" --app "$CHANT_REQUEST_APP"',
    '[ -z "${CHANT_REQUEST_CLAIMED_BY:-}" ] || set -- "$@" --claimed-by "$CHANT_REQUEST_CLAIMED_BY"',
    `${s.command.join(" ")} "$@"`,
  ];
}

/** The lines that start the named package's rollout, or continue every one. Exit 3, a rollout that waits, passes. */
export function rolloutLines(s: RolloutJobSettings): string[] {
  return [
    ...guardLines(ROLLOUT_INPUTS.map((i) => i.variable)),
    "code=0",
    'if [ -n "${CHANT_ROLLOUT_PACKAGE:-}" ]; then',
    '  set -- "$CHANT_ROLLOUT_PACKAGE"',
    '  [ -z "${CHANT_ROLLOUT_VERSION:-}" ] || set -- "$@" "$CHANT_ROLLOUT_VERSION"',
    `  ${s.start.join(" ")} "$@" || code=$?`,
    "else",
    `  ${s.continue.join(" ")} || code=$?`,
    "fi",
    '[ "$code" -eq 3 ] || exit "$code"',
  ];
}
