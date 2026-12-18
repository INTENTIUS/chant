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
 * expect((await checkPlan(t3Only, plan)).denials).toHaveLength(1);
 * expect((await runPolicyCommand({ policies: "./policy", plan })).verdict?.denials).toHaveLength(1);
 * ```
 */
import { evaluatePlanPolicies, isPlanPolicy, planPoliciesOf, type LoadedPlanPolicy, type PlanPolicy, type PlanVerdict } from "../plan-policy";
import { runPlanPolicyCommand, type PlanPolicyCommandResult } from "./command";

/**
 * Run `policies` over `plan` in this process. `policies` is one policy, an
 * array of them, or a module namespace (`await import("./policy/x")`).
 * Throws what `chant plan policy` would refuse with.
 */
export async function checkPlan(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  policies: PlanPolicy<any> | readonly PlanPolicy<any>[] | Record<string, unknown>,
  plan: unknown,
): Promise<PlanVerdict> {
  let loaded: LoadedPlanPolicy[];
  if (isPlanPolicy(policies)) loaded = [{ policy: policies, file: "<test>", rule: policies.name ?? "policy" }];
  else if (Array.isArray(policies)) {
    loaded = policies.map((p: PlanPolicy, i: number) => ({ policy: p, file: "<test>", rule: p.name ?? `policy-${i + 1}` }));
  } else loaded = planPoliciesOf(policies as Record<string, unknown>, "<test>");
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
}): Promise<PlanPolicyCommandResult> {
  return runPlanPolicyCommand({
    paths: typeof opts.policies === "string" ? [opts.policies] : opts.policies,
    stdin: typeof opts.plan === "string" ? opts.plan : JSON.stringify(opts.plan),
    cwd: opts.cwd,
    timeoutMs: opts.timeoutMs,
  });
}
