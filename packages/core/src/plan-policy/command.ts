/**
 * `chant plan policy <path...>` (#5654): read a plan on stdin, run the plan
 * policies the paths name inside the sandbox, print the verdict.
 *
 * The contract a caller (choudoufu's `-policy-command`, a script) relies on:
 *
 * - stdin is one JSON document, the plan as the engine prints it. Core
 *   names no engine; a lexicon's adapter reads the document.
 * - stdout is one JSON document,
 *   `{"denials":[{"rule","resource","message"}],"warnings":[...]}`, both
 *   arrays always present.
 * - A denial is in the verdict, not the exit code: exit 0 whenever the
 *   policies ran, denying or not.
 * - Exit 1, with the reason on stderr and nothing on stdout, when they could
 *   not be run: no files, a file that fails to load or exports no policy, a
 *   sandbox violation, a policy that throws or reads a value known only
 *   after apply, or input that is not a JSON object.
 */
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { PlanVerdict } from "../plan-policy";
import { PolicyFilesError, resolvePolicyPaths, type PolicyFile } from "./files";

export interface PlanPolicyCommandInput {
  /** The paths after `chant plan policy`. */
  paths: readonly string[];
  /** Everything read from stdin. */
  stdin: string;
  cwd?: string;
  timeoutMs?: number;
  /** `--resolve-from <dir>`: where `@intentius/chant` and `@intentius/chant-*` resolve from when the policy's own folders hold none. */
  resolveFrom?: string;
}

export interface PlanPolicyCommandResult {
  exitCode: 0 | 1;
  stdout: string;
  stderr: string;
  /** The verdict when the policies ran. */
  verdict?: PlanVerdict;
}

export const PLAN_POLICY_USAGE = "chant plan policy [--resolve-from <dir>] <file-or-dir...> < plan.json";

function refuse(message: string): PlanPolicyCommandResult {
  return { exitCode: 1, stdout: "", stderr: `chant plan policy: ${message}\n` };
}

/** The whole command, without the process: what `../cli/handlers/plan-policy.ts` and the test helpers call. */
export async function runPlanPolicyCommand(input: PlanPolicyCommandInput): Promise<PlanPolicyCommandResult> {
  let resolveFrom: string | undefined;
  if (input.resolveFrom !== undefined) {
    resolveFrom = resolve(input.cwd ?? process.cwd(), input.resolveFrom);
    if (!existsSync(resolveFrom) || !statSync(resolveFrom).isDirectory()) {
      return refuse(`--resolve-from ${resolveFrom} is not a directory`);
    }
  }
  let files: PolicyFile[];
  try {
    files = resolvePolicyPaths(input.paths, input.cwd);
  } catch (err) {
    if (err instanceof PolicyFilesError) return refuse(`${err.message}\nusage: ${PLAN_POLICY_USAGE}`);
    throw err;
  }
  if (input.stdin.trim() === "") return refuse("no plan on stdin: pipe in the plan as one JSON document");
  let plan: unknown;
  try {
    plan = JSON.parse(input.stdin);
  } catch (err) {
    return refuse(`stdin is not JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) return refuse("stdin is not a JSON object");

  let verdict: PlanVerdict;
  try {
    const { runPlanPoliciesSandboxed } = await import("./sandbox");
    verdict = await runPlanPoliciesSandboxed({ files, plan, timeoutMs: input.timeoutMs, resolveFrom });
  } catch (err) {
    return refuse(err instanceof Error ? err.message : String(err));
  }
  return { exitCode: 0, stdout: `${JSON.stringify(verdict)}\n`, stderr: "", verdict };
}
