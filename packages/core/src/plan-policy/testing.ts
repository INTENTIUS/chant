/**
 * Test helpers for plan policy authors (#5654), for vitest or any runner.
 *
 * - {@link checkPlan} runs policies in the test's own process: quick, for a
 *   policy's logic.
 * - {@link runPolicyCommand} runs policy files the way `chant plan policy`
 *   does, sandboxed, and returns the exit code, stdout, stderr and verdict.
 *
 * ```ts
 * import { checkPlan, runPolicyCommand } from "@intentius/chant/plan-policy/testing";
 * import t3Only from "./t3-only";
 *
 * expect((await checkPlan(t3Only, plan, { file: "./policy/t3-only.ts" })).denials).toHaveLength(1);
 * expect((await runPolicyCommand({ policies: "./policy", plan })).verdict?.denials).toHaveLength(1);
 * ```
 */
import { evaluatePlanPolicies, isPlanPolicy, planPoliciesOf, planPolicyFileRule, type LoadedPlanPolicy, type PlanPolicy, type PlanVerdict } from "../plan-policy";
import { runPlanPolicyCommand, type PlanPolicyCommandResult } from "./command";

/**
 * Run `policies` over `plan` in this process. `policies` is one policy, an
 * array of them, or a module namespace (`await import("./policy/x")`).
 * Throws what `chant plan policy` would refuse with.
 *
 * `options.file` is the policy file the policies come from. A policy with no
 * name of its own then reports under the rule name the command gives it: the
 * export's name, or the file's base name for a default export. Without it, an
 * unnamed policy reports as `policy`, or `policy-<n>` in an array.
 */
export async function checkPlan(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  policies: PlanPolicy<any> | readonly PlanPolicy<any>[] | Record<string, unknown>,
  plan: unknown,
  options: { file?: string } = {},
): Promise<PlanVerdict> {
  const file = options.file ?? "<test>";
  const fallback = options.file !== undefined ? planPolicyFileRule(options.file) : undefined;
  let loaded: LoadedPlanPolicy[];
  if (isPlanPolicy(policies)) loaded = [{ policy: policies, file, rule: policies.name ?? fallback ?? "policy" }];
  else if (Array.isArray(policies)) {
    loaded = policies.map((p: PlanPolicy, i: number) => ({ policy: p, file, rule: p.name ?? (fallback !== undefined ? `${fallback}-${i + 1}` : `policy-${i + 1}`) }));
  } else loaded = planPoliciesOf(policies as Record<string, unknown>, options.file ?? "policy");
  if (loaded.length === 0) throw new Error("checkPlan: no plan policy given");
  return evaluatePlanPolicies(loaded, typeof plan === "string" ? JSON.parse(plan) : plan);
}

/**
 * Run policy files through the command, sandboxed: `policies` are the paths
 * `chant plan policy` takes, `plan` the document (or its JSON text) it reads
 * on stdin.
 */
export async function runPolicyCommand(opts: {
  policies: string | readonly string[];
  plan: unknown;
  cwd?: string;
  timeoutMs?: number;
  /** `--resolve-from <dir>`. */
  resolveFrom?: string;
}): Promise<PlanPolicyCommandResult> {
  return runPlanPolicyCommand({
    paths: typeof opts.policies === "string" ? [opts.policies] : opts.policies,
    stdin: typeof opts.plan === "string" ? opts.plan : JSON.stringify(opts.plan),
    cwd: opts.cwd,
    timeoutMs: opts.timeoutMs,
    resolveFrom: opts.resolveFrom,
  });
}
