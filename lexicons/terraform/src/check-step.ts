/**
 * The terraform lexicon's steps in chant's check stage (#5712). `chant ci
 * check` runs them after the `ci.hooks.check` hooks, for each workspace
 * member of kind `terraform` or `choudoufu` (`LexiconPlugin.checkSteps`,
 * `@intentius/chant/components/check-steps`):
 *
 * - `terraform-init`: `init -backend=false -input=false`, which fetches the
 *   root's providers and modules and opens no state;
 * - `terraform-validate`: `validate -json`, the engine's own check of the
 *   configuration against its providers' schemas, with its diagnostics in the
 *   report.
 *
 * The environment is the check job's ({@link CheckStepsContext.env}): no
 * forge token, no OIDC request variables, no cloud credential. A `choudoufu`
 * member runs choudoufu. A `terraform` member runs tofu when its files are
 * OpenTofu's (`.tofu`), and otherwise the first of terraform and tofu the job
 * has.
 *
 * The exec is injectable, so the tests run no binary.
 */
import type { CheckStageMember, CheckStepOutcome, CheckStepsAdapter, CheckStepsContext } from "@intentius/chant/components/check-steps";
import { listConfigFilesSafe } from "./hcl/files";
import { runBinary, type BinaryExec, type Ran } from "./state/exec";

/** The lexicon name the report carries. */
const LEXICON = "terraform";

/** One diagnostic of `validate -json`, as the report keeps it. */
export interface TerraformValidateDiagnostic {
  severity: string;
  summary: string;
  detail?: string;
  /** `<file>:<line>`, when the engine says where. */
  at?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Read `validate -json`'s document. Undefined when it is not one. */
export function terraformValidateResult(stdout: string): { valid: boolean; diagnostics: TerraformValidateDiagnostic[] } | undefined {
  let doc: unknown;
  try {
    doc = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!isRecord(doc) || typeof doc.valid !== "boolean") return undefined;
  const diagnostics = (Array.isArray(doc.diagnostics) ? doc.diagnostics : []).filter(isRecord).map((d): TerraformValidateDiagnostic => {
    const range = isRecord(d.range) ? d.range : undefined;
    const start = isRecord(range?.start) ? range.start : undefined;
    const at = typeof range?.filename === "string" ? `${range.filename}${typeof start?.line === "number" ? `:${start.line}` : ""}` : undefined;
    return {
      severity: String(d.severity ?? "error"),
      summary: String(d.summary ?? ""),
      ...(typeof d.detail === "string" && d.detail ? { detail: d.detail } : {}),
      ...(at ? { at } : {}),
    };
  });
  return { valid: doc.valid, diagnostics };
}

/** The binaries to try for a member, in order. */
export function checkBinaries(member: Pick<CheckStageMember, "dir" | "kind">): string[] {
  if (member.kind === "choudoufu") return ["choudoufu"];
  const files = listConfigFilesSafe(member.dir, "tofu");
  return files.some((f) => f.endsWith(".tofu") || f.endsWith(".tofu.json")) ? ["tofu"] : ["terraform", "tofu"];
}

/** The last lines of what a failed run printed, for its reason. */
const tail = (text: string): string => text.trim().split("\n").map((l) => l.trim()).filter(Boolean).slice(-3).join(" | ");

/** The binary could not be started because the job has none, so the next one is tried. */
const notInstalled = (r: Ran): boolean => r.code === 127 && r.error !== undefined;

export interface TerraformCheckStepsOptions {
  /** How the binary runs. Default {@link runBinary}. */
  exec?: BinaryExec;
}

/** The steps for one member, in order: init, then validate. */
export async function terraformMemberCheck(member: CheckStageMember, ctx: Pick<CheckStepsContext, "env">, opts: TerraformCheckStepsOptions = {}): Promise<CheckStepOutcome[]> {
  const exec = opts.exec ?? runBinary;
  const base = { lexicon: LEXICON, member: member.name };
  const binaries = checkBinaries(member);
  let binary = binaries[0]!;
  let init!: Ran;
  for (const b of binaries) {
    binary = b;
    init = await exec(b, ["init", "-backend=false", "-input=false", "-no-color"], member.dir, ctx.env);
    if (!notInstalled(init)) break;
  }
  if (init.code !== 0) {
    const why = notInstalled(init) ? `${binaries.join(" and ")} ${binaries.length === 1 ? "is" : "are"} not installed in the check job` : tail(init.stderr || init.out);
    return [
      { ...base, step: "terraform-init", exit: init.code, outcome: "failed", reason: `${binary} init failed for member ${member.name}: ${why}` },
      { ...base, step: "terraform-validate", exit: 0, outcome: "skipped", reason: `member ${member.name}: ${binary} init failed, so validate did not run` },
    ];
  }
  const out: CheckStepOutcome[] = [{ ...base, step: "terraform-init", exit: 0, outcome: "passed", detail: { binary } }];
  const ran = await exec(binary, ["validate", "-json", "-no-color"], member.dir, ctx.env);
  const result = terraformValidateResult(ran.stdout);
  const step = { ...base, step: "terraform-validate" };
  if (!result) {
    const said = tail(ran.stderr || ran.out);
    out.push({ ...step, exit: ran.code || 1, outcome: "failed", reason: `${binary} validate -json for member ${member.name} printed no result${said ? `: ${said}` : ""}` });
    return out;
  }
  const detail = { binary, diagnostics: result.diagnostics };
  if (result.valid && ran.code === 0) {
    out.push({ ...step, exit: 0, outcome: "passed", detail });
    return out;
  }
  const errors = result.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.at ? `${d.at} ` : ""}${d.summary}`);
  out.push({ ...step, exit: ran.code || 1, outcome: "failed", reason: `${binary} validate failed for member ${member.name}: ${errors.join("; ") || "no reason given"}`, detail });
  return out;
}

/** The terraform lexicon's check steps, for `LexiconPlugin.checkSteps`. */
export function terraformCheckSteps(opts: TerraformCheckStepsOptions = {}): CheckStepsAdapter {
  return {
    lexicon: LEXICON,
    kinds: ["terraform", "choudoufu"],
    async run(ctx) {
      const out: CheckStepOutcome[] = [];
      for (const member of ctx.members) out.push(...(await terraformMemberCheck(member, ctx, opts)));
      return out;
    },
  };
}
