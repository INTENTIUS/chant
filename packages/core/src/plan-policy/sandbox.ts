/**
 * Runs plan policies inside the sandbox (#5654). There is no unsandboxed path.
 *
 * The same machinery `lint.policies` uses under `--sandbox`
 * (`../discovery/sandbox/policy-run.ts`): a generated driver imports each
 * policy file by a literal specifier, `../discovery/sandbox/bundle.ts` bundles
 * it with esbuild so the child resolves nothing at runtime, and
 * `../discovery/sandbox/fork.ts` starts it with the one `--permission` profile
 * every sandboxed child gets. The child may read the bundle and the policy
 * directory and nothing else; it cannot write, start processes or worker
 * threads, and its environment is `PATH` alone. The plan crosses on the IPC
 * channel, never on disk, and the verdict comes back the same way. A policy's
 * own output goes to stderr, so stdout carries only the verdict.
 *
 * Network egress is not closed: Node has no flag for it. The plan holds
 * sensitive values, and a policy can read them.
 */
import { realpathSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { bundleDriver } from "../discovery/sandbox/bundle";
import { sendFunctionSource } from "../discovery/sandbox/driver";
import { forkSandboxed } from "../discovery/sandbox/fork";
import { chantModule, chantSourceDir } from "../ts-loader";
import { isPlanVerdict, type PlanVerdict } from "../plan-policy";

const HERE = chantSourceDir(import.meta.url);
const SRC = dirname(HERE);
const PLAN_POLICY_MODULE = chantModule(join(SRC, "plan-policy.ts"));
const CHILD_ERRORS_MODULE = chantModule(join(SRC, "discovery", "sandbox", "child-errors.ts"));
const INTEROP_MODULE = chantModule(join(SRC, "module-interop.ts"));

/** Tight enough that a hung policy is reported while the caller still holds its lock; the caller may well have a shorter limit of its own. */
export const PLAN_POLICY_TIMEOUT_MS = 60_000;

const lit = (value: unknown): string => JSON.stringify(value);

/** The driver the child runs: import every policy file, evaluate, send one message back. */
export function generatePlanPolicyDriverSource(files: readonly string[]): string {
  const lines = [
    `import { classifyChildError } from ${lit(CHILD_ERRORS_MODULE)};`,
    `import { planPoliciesOf, evaluatePlanPolicies, PlanPolicyError } from ${lit(PLAN_POLICY_MODULE)};`,
    `import { esModuleNamespace } from ${lit(INTEROP_MODULE)};`,
    `import { writeSync } from "node:fs";`,
    ``,
    ...sendFunctionSource(),
    ``,
    `function describe(file, err) {`,
    `  if (err instanceof PlanPolicyError) {`,
    `    const thrown = err.thrown;`,
    `    if (thrown && thrown.code === "ERR_ACCESS_DENIED") return classifyChildError(err.file, thrown).message;`,
    `    return err.message;`,
    `  }`,
    `  if (err && err.code === "ERR_ACCESS_DENIED") return classifyChildError(file, err).message;`,
    `  const message = err instanceof Error ? err.message : String(err);`,
    `  return file ? "loading " + file + ": " + message : message;`,
    `}`,
    ``,
    `function fail(file, err) {`,
    `  return send({ kind: "chant-plan-policy", ok: false, error: describe(file, err) });`,
    `}`,
    ``,
    `async function main(request) {`,
    `  const policies = [];`,
  ];
  for (const file of files) {
    lines.push(
      `  try {`,
      `    const found = planPoliciesOf(esModuleNamespace(await import(${lit(file)})), ${lit(file)});`,
      `    if (found.length === 0) throw new Error("the file exports no plan policy; export one made with policy(), or move a helper into a subdirectory");`,
      `    policies.push(...found);`,
      `  } catch (err) {`,
      `    await fail(${lit(file)}, err);`,
      `    return;`,
      `  }`,
    );
  }
  lines.push(
    `  let verdict;`,
    `  try {`,
    `    verdict = await evaluatePlanPolicies(policies, request.plan);`,
    `  } catch (err) {`,
    `    await fail("", err);`,
    `    return;`,
    `  }`,
    `  await send({ kind: "chant-plan-policy", ok: true, verdict: JSON.parse(JSON.stringify(verdict)) });`,
    `}`,
    ``,
    `let started = false;`,
    `function onRequest(request) {`,
    `  if (started || !request || request.kind !== "chant-plan-policy-request") return;`,
    `  started = true;`,
    `  process.off("message", onRequest);`,
    `  main(request).catch((err) => fail("", err));`,
    `}`,
    `process.on("message", onRequest);`,
  );
  return lines.join("\n");
}

interface PlanPolicyChildResponse {
  kind: "chant-plan-policy";
  ok: boolean;
  verdict?: unknown;
  error?: string;
}

function isResponse(value: unknown): value is PlanPolicyChildResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "chant-plan-policy" &&
    typeof (value as { ok?: unknown }).ok === "boolean"
  );
}

/** The directory every file sits under, for the child's read allowance. */
function commonDir(files: readonly string[]): string {
  let dir = dirname(files[0]);
  for (const f of files.slice(1)) {
    while (relative(dir, f).startsWith("..") || relative(dir, f).startsWith(sep)) {
      const up = dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return dir;
}

export interface SandboxedPlanPolicyRun {
  /** Absolute policy files, as `./files.ts` resolves them. */
  files: readonly string[];
  /** The parsed plan document. */
  plan: unknown;
  timeoutMs?: number;
}

/** Run the policy files over `plan` in a sandboxed child. Throws when they could not be run to a verdict. */
export async function runPlanPoliciesSandboxed(run: SandboxedPlanPolicyRun): Promise<PlanVerdict> {
  const { files, plan } = run;
  if (files.length === 0) throw new Error("no policy files to run");
  const { bundlePath, bundleDir, externalReadPaths } = await bundleDriver(generatePlanPolicyDriverSource(files));
  try {
    let policyDir = resolve(commonDir(files));
    try {
      policyDir = realpathSync(policyDir);
    } catch {
      // keep the resolved path
    }
    const response = await forkSandboxed(
      {
        bundlePath,
        bundleDir,
        projectRealpath: policyDir,
        externalReadPaths,
        env: { PATH: process.env.PATH ?? "" },
        timeoutMs: run.timeoutMs ?? PLAN_POLICY_TIMEOUT_MS,
        label: `plan policies (${files.length} file(s))`,
        send: { kind: "chant-plan-policy-request", plan: plan as Record<string, unknown> },
        outputPrefix: "[plan-policy]",
      },
      isResponse,
    );
    if (!response.ok) throw new Error(response.error ?? "the plan policies failed without a message");
    if (!isPlanVerdict(response.verdict)) throw new Error("the plan policies returned a verdict of the wrong shape");
    return response.verdict;
  } finally {
    rmSync(bundleDir, { recursive: true, force: true });
  }
}
