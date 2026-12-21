/**
 * Runs plan policies inside the sandbox (#5654). There is no unsandboxed path.
 *
 * Each policy file runs in a child of its own (#5660), with the
 * `--permission` profile every sandboxed child gets
 * (`../discovery/sandbox/fork.ts`): it may read its bundle, the path it was
 * named by (a directory, or the file), and nothing else; it cannot write,
 * start processes or worker threads, or open the inspector; its environment
 * is `PATH` alone; and built-in objects are frozen before any code runs.
 * One file's code therefore cannot change the plan, the built-ins or the
 * verdict of another.
 *
 * The bundles are built in one esbuild run, one self-contained file per
 * policy file, under `../discovery/sandbox/bundle-guard.ts`: the build reads
 * the policy directories, chant's own modules and installed packages, as
 * code or JSON, and nothing else, and no `tsconfig.json` (#5659).
 *
 * The answer. The parent gives each child a random key with its request on
 * the IPC channel. The generated bootstrap below takes the key and the plan
 * before any policy code is loaded, deletes the key from the message, closes
 * the IPC channel, and keeps the key only in its own closure. It writes its
 * one answer, carrying the key, to a pipe of its own, and the parent accepts
 * that line and nothing else (`forkSandboxedSealed`). Policy code cannot
 * reach the key: the message is gone before it runs, the IPC channel is
 * closed, the key is not in `process.argv`, the environment or the bundle,
 * the inspector is closed by the permission model, and the bootstrap
 * replaces `node:v8`'s heap snapshot, object query and flag functions
 * before it loads the policy. The built-ins the bootstrap uses afterwards are frozen
 * (`--frozen-intrinsics`), and the functions it calls are ones it took
 * before the policy loaded.
 *
 * A policy's own output goes to stderr, so stdout carries only the verdict.
 *
 * Network egress is not closed: Node has no flag for it. The plan holds
 * sensitive values, and a policy can read them.
 */
import { rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join } from "node:path";
import { bundleDrivers } from "../discovery/sandbox/bundle";
import { forkSandboxedSealed, SEALED_RESULT_FD, type SealedChild } from "../discovery/sandbox/fork";
import { chantModule, chantSourceDir } from "../ts-loader";
import { isPlanVerdict, type PlanVerdict } from "../plan-policy";
import { resolvePolicyPaths, type PolicyFile } from "./files";

const HERE = chantSourceDir(import.meta.url);
const SRC = dirname(HERE);
const PLAN_POLICY_MODULE = chantModule(join(SRC, "plan-policy.ts"));
const CHILD_ERRORS_MODULE = chantModule(join(SRC, "discovery", "sandbox", "child-errors.ts"));
const INTEROP_MODULE = chantModule(join(SRC, "module-interop.ts"));

/** Per policy file. Tight enough that a hung policy is reported while the caller still holds its lock; the caller may well have a shorter limit of its own. */
export const PLAN_POLICY_TIMEOUT_MS = 60_000;

/** At most this many policy files run at once. */
export const PLAN_POLICY_PARALLELISM = Math.max(1, Math.min(4, availableParallelism()));

const lit = (value: unknown): string => JSON.stringify(value);

/**
 * The bootstrap one child runs for one policy file. Everything above the
 * `import()` of the policy runs first: the policy module is imported
 * dynamically, so the bundler evaluates it only there.
 */
export function generatePlanPolicyDriverSource(file: string): string {
  return [
    `import { writeSync as fsWriteSync } from "node:fs";`,
    `import * as nodeV8 from "node:v8";`,
    `import { syncBuiltinESMExports } from "node:module";`,
    `import { classifyChildError } from ${lit(CHILD_ERRORS_MODULE)};`,
    `import { planPoliciesOf, evaluatePlanPolicies, PlanPolicyError } from ${lit(PLAN_POLICY_MODULE)};`,
    `import { esModuleNamespace } from ${lit(INTEROP_MODULE)};`,
    ``,
    `// Taken before any policy code runs.`,
    `const stringify = JSON.stringify;`,
    `const writeSync = fsWriteSync;`,
    `const bufferFrom = Buffer.from;`,
    `const exit = process.exit;`,
    `const disconnect = process.disconnect;`,
    `const off = process.off;`,
    `const scheduleImmediate = setImmediate;`,
    `const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);`,
    `const FILE = ${lit(file)};`,
    `const RESULT_FD = ${SEALED_RESULT_FD};`,
    ``,
    `// Nothing may read this process's heap: the key lives in it.`,
    `{`,
    `  const v8 = nodeV8.default ?? nodeV8;`,
    `  for (const name of ["getHeapSnapshot", "writeHeapSnapshot", "queryObjects", "setHeapSnapshotNearHeapLimit", "setFlagsFromString"]) {`,
    `    const refused = () => { throw new Error("v8." + name + " is not available to a plan policy"); };`,
    `    Object.defineProperty(v8, name, { value: refused, writable: false, configurable: false, enumerable: true });`,
    `  }`,
    `  syncBuiltinESMExports();`,
    `}`,
    ``,
    `let key;`,
    `let plan;`,
    ``,
    `function describe(err) {`,
    `  try {`,
    `    if (err instanceof PlanPolicyError) {`,
    `      const thrown = err.thrown;`,
    `      if (thrown && thrown.code === "ERR_ACCESS_DENIED") return String(classifyChildError(err.file, thrown).message);`,
    `      return String(err.message);`,
    `    }`,
    `    if (err && err.code === "ERR_ACCESS_DENIED") return String(classifyChildError(FILE, err).message);`,
    `    return "loading " + FILE + ": " + String(err instanceof Error ? err.message : err);`,
    `  } catch {`,
    `    return "the policy threw something that cannot be shown";`,
    `  }`,
    `}`,
    ``,
    `function answer(result) {`,
    `  const bytes = bufferFrom(stringify({ kind: "chant-plan-policy", secret: key, ...result }) + "\\n", "utf-8");`,
    `  let at = 0;`,
    `  while (at < bytes.length) {`,
    `    try {`,
    `      at += writeSync(RESULT_FD, bytes, at);`,
    `    } catch (err) {`,
    `      if (err && err.code === "EAGAIN") { pause(2); continue; }`,
    `      writeSync(2, "chant: the plan policy child could not write its answer: " + String(err && err.message) + "\\n");`,
    `      exit.call(process, 1);`,
    `    }`,
    `  }`,
    `  exit.call(process, 0);`,
    `}`,
    ``,
    `async function run() {`,
    `  let result;`,
    `  try {`,
    `    const found = planPoliciesOf(esModuleNamespace(await import(${lit(file)})), FILE);`,
    `    if (found.length === 0) throw new Error("the file exports no plan policy; export one made with policy(), or move a helper into a subdirectory");`,
    `    const doc = plan;`,
    `    plan = undefined;`,
    `    const verdict = await evaluatePlanPolicies(found, doc);`,
    `    const copy = (xs) => xs.map((e) => ({ rule: String(e.rule), resource: String(e.resource), message: String(e.message) }));`,
    `    result = { ok: true, verdict: { denials: copy(verdict.denials), warnings: copy(verdict.warnings) } };`,
    `  } catch (err) {`,
    `    result = { ok: false, error: describe(err) };`,
    `  }`,
    `  answer(result);`,
    `}`,
    ``,
    `function onRequest(request) {`,
    `  off.call(process, "message", onRequest);`,
    `  if (!request || request.kind !== "chant-plan-policy-request" || typeof request.secret !== "string") {`,
    `    writeSync(2, "chant: the plan policy child got a request it does not read\\n");`,
    `    exit.call(process, 1);`,
    `  }`,
    `  key = request.secret;`,
    `  plan = request.plan;`,
    `  delete request.secret;`,
    `  delete request.plan;`,
    `  disconnect.call(process);`,
    `  scheduleImmediate(() => { run(); });`,
    `}`,
    `process.on("message", onRequest);`,
  ].join("\n");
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

/** esbuild's errors, one per line, rather than its "Build failed" summary. */
function bundleErrorMessage(err: unknown): string {
  const errors = (err as { errors?: Array<{ text?: string }> }).errors;
  if (!Array.isArray(errors) || errors.length === 0) return err instanceof Error ? err.message : String(err);
  return errors.map((e) => e.text ?? "the policy could not be bundled").join("\n");
}

export interface SandboxedPlanPolicyRun {
  /** The policy files, as `./files.ts` resolves them. A bare path is read as a named file. */
  files: readonly (string | PolicyFile)[];
  /** The parsed plan document. */
  plan: unknown;
  /** Per policy file. Default {@link PLAN_POLICY_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** How many files run at once. Default {@link PLAN_POLICY_PARALLELISM}. */
  parallelism?: number;
  /** A directory to resolve `@intentius/chant` and `@intentius/chant-*` from when the policy's own folders hold none. See `bundleGuardPlugin`. */
  resolveFrom?: string;
}

/**
 * Run each policy file over `plan` in a sandboxed child of its own, at most
 * `parallelism` at once, and merge the verdicts in file order. Throws when
 * any file could not be run to a verdict; the others are stopped then.
 */
export async function runPlanPoliciesSandboxed(run: SandboxedPlanPolicyRun): Promise<PlanVerdict> {
  if (run.files.length === 0) throw new Error("no policy files to run");
  const files: PolicyFile[] = run.files.flatMap((f) => (typeof f === "string" ? resolvePolicyPaths([f]) : [f]));
  const roots = [...new Set(files.map((f) => f.bundleRoot))];
  let bundled: Awaited<ReturnType<typeof bundleDrivers>>;
  try {
    bundled = await bundleDrivers(
      files.map((f) => generatePlanPolicyDriverSource(f.file)),
      { guard: { roots, what: "a plan policy", resolveFrom: run.resolveFrom }, tsconfigRaw: {} },
    );
  } catch (err) {
    throw new Error(bundleErrorMessage(err));
  }
  const { bundlePaths, bundleDir, externalReadPaths } = bundled;
  const timeoutMs = run.timeoutMs ?? PLAN_POLICY_TIMEOUT_MS;
  const parallelism = Math.max(1, run.parallelism ?? PLAN_POLICY_PARALLELISM);
  const running = new Set<SealedChild<PlanPolicyChildResponse>>();
  const verdicts: PlanVerdict[] = new Array(files.length);
  let failed: Error | undefined;

  const one = async (i: number): Promise<void> => {
    const f = files[i]!;
    const child = forkSandboxedSealed(
      {
        bundlePath: bundlePaths[i]!,
        readPaths: [bundlePaths[i]!, f.readPath, ...externalReadPaths],
        env: { PATH: process.env.PATH ?? "" },
        timeoutMs,
        label: `plan policy ${f.file}`,
        outputPrefix: `[plan-policy:${basename(f.file)}]`,
        request: { kind: "chant-plan-policy-request", plan: run.plan as Record<string, unknown> },
      },
      isResponse,
    );
    running.add(child);
    try {
      const response = await child.result;
      if (!response.ok) throw new Error(response.error ?? `${f.file}: the policy failed without a message`);
      if (!isPlanVerdict(response.verdict)) throw new Error(`${f.file}: the policy's answer is not a verdict`);
      verdicts[i] = response.verdict;
    } finally {
      running.delete(child);
    }
  };

  try {
    let next = 0;
    const lane = async (): Promise<void> => {
      while (failed === undefined && next < files.length) {
        const i = next++;
        try {
          await one(i);
        } catch (err) {
          if (failed === undefined) failed = err instanceof Error ? err : new Error(String(err));
          for (const c of running) c.kill();
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallelism, files.length) }, lane));
    if (failed) throw failed;
    return { denials: verdicts.flatMap((v) => v.denials), warnings: verdicts.flatMap((v) => v.warnings) };
  } finally {
    rmSync(bundleDir, { recursive: true, force: true });
  }
}
