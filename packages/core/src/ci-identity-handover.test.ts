/**
 * The Forgejo split of a plan job into the job that trades and the job that
 * runs the change's code: the two rendered steps run as a runner runs them
 * (`sh -e <file>`), against the local emulator of the token URL and the
 * clouds. Test values only; no forge or cloud is reached. The temp
 * directories are left for the system to clear.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { emulatedCredentials, EMULATED_JWT_PREFIX, startOidcEmulator, type OidcEmulator } from "./__fixtures__/oidc-emulator";
import { CLOUD_TARGETS_ENV, TRADE_SPEC_ENV, tradeLine, type CloudTargetsFile, type CloudTradeSpec } from "./ci-identity";
import { JOB_GUARD_ENV } from "./ci-job-guard";
import { PLAN_IDENTITY_ENV, PLAN_IDENTITY_KEY, planIdentityStep, planIdentityTakeStep, splitPlanIdentity } from "./ci-identity-handover";

const run = promisify(execFile);
const PLAN = "arn:aws:iam::111111111111:role/plan";
const OTHER = "arn:aws:iam::222222222222:role/plan";

let emu: OidcEmulator;
beforeAll(async () => {
  emu = await startOidcEmulator();
});
afterAll(async () => {
  await emu.close();
});

type Step = { run: string; env: Record<string, string> };
async function runStep(step: Step, env: Record<string, string>): Promise<{ log: string; env: string; output: string; code: number }> {
  const dir = mkdtempSync(join(tmpdir(), "chant-plan-identity-"));
  const at = (f: string) => join(dir, f);
  for (const f of ["env", "output"]) writeFileSync(at(f), "");
  writeFileSync(at("step.sh"), `${step.run}\n`);
  const done = await run("sh", ["-e", at("step.sh")], { env: { PATH: process.env.PATH!, TMPDIR: dir, RUNNER_TEMP: dir, GITHUB_ENV: at("env"), GITHUB_OUTPUT: at("output"), ...env } }).then(
    (r) => ({ ...r, code: 0 }),
    (e: { stdout: string; stderr: string; code: number }) => e,
  );
  return { log: `${done.stdout}${done.stderr}`, env: readFileSync(at("env"), "utf8"), output: readFileSync(at("output"), "utf8"), code: done.code };
}
const varsOf = (text: string): Record<string, string> => Object.fromEntries(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const tradeStep = (spec: CloudTradeSpec) => ({ name: "Trade", env: { [TRADE_SPEC_ENV]: JSON.stringify(spec) }, run: tradeLine("$GITHUB_ENV", "github-env") });
const unmasked = (log: string): string => log.split("\n").filter((l) => !l.startsWith("::add-mask::")).join("\n");

describe("the plan identity's credentials from the identity job to the job that runs the change's code", () => {
  test("the later steps have the traded credentials and the plan's own id tokens, and no line of a log shows one unmasked", async () => {
    const trade = tradeStep(emu.pointAt({ aws: { role: PLAN, region: "us-east-1", audience: "sts.amazonaws.com" } }));
    const gave = await runStep(planIdentityStep(trade, { idTokens: { PRODUCT_TOKEN: "product.example.com" } }) as Step, { ...emu.requestEnv, [TRADE_SPEC_ENV]: trade.env[TRADE_SPEC_ENV]!, CHANT_PLAN_ID_TOKENS: '{"PRODUCT_TOKEN":"product.example.com"}' });
    expect(gave.log).not.toContain("not handed on");
    expect(gave.code).toBe(0);
    expect(emu.log.assumed.at(-1)!.role).toBe(PLAN);
    expect(emu.log.minted.slice(-2)).toEqual(["sts.amazonaws.com", "product.example.com"]);
    const packed = varsOf(gave.output).identity!;

    const took = await runStep(planIdentityTakeStep("plan-identity") as Step, { [PLAN_IDENTITY_ENV]: packed });
    const vars = varsOf(took.env);
    const want = emulatedCredentials(PLAN);
    expect(vars).toMatchObject({ AWS_ACCESS_KEY_ID: want.accessKeyId, AWS_SECRET_ACCESS_KEY: want.secret, AWS_SESSION_TOKEN: want.token, AWS_REGION: "us-east-1" });
    expect(vars.PRODUCT_TOKEN).toContain(EMULATED_JWT_PREFIX);
    for (const log of [gave.log, took.log]) for (const secret of [want.secret, want.token, vars.PRODUCT_TOKEN!, packed]) expect(unmasked(log)).not.toContain(secret);
    for (const secret of [want.secret, want.token, packed]) expect(took.log).toContain(`::add-mask::${secret}`);
  });

  test("the identities of the targets go along, in a file the job alone reads", async () => {
    const trade = tradeStep(emu.pointAt({ aws: { role: PLAN, region: "us-east-1", audience: "sts.amazonaws.com", targets: [{ targets: ["eu/*"], role: OTHER }] } } as CloudTradeSpec));
    const gave = await runStep(planIdentityStep(trade) as Step, { ...emu.requestEnv, ...trade.env });
    const took = await runStep(planIdentityTakeStep("plan-identity") as Step, { [PLAN_IDENTITY_ENV]: varsOf(gave.output).identity! });
    const file = varsOf(took.env)[CLOUD_TARGETS_ENV]!;
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const targets = JSON.parse(readFileSync(file, "utf8")) as CloudTargetsFile;
    expect(JSON.stringify(targets)).toContain(emulatedCredentials(OTHER).secret);
    expect(took.log).toContain(`::add-mask::${emulatedCredentials(OTHER).secret}`);
    expect(unmasked(took.log)).not.toContain(emulatedCredentials(OTHER).secret);
  });

  test("a trade that fails hands nothing on, and the job after it says so and fails", async () => {
    const trade = tradeStep(emu.pointAt({ aws: { role: PLAN, region: "us-east-1", audience: "sts.amazonaws.com" } }));
    const gave = await runStep(planIdentityStep(trade) as Step, trade.env);
    expect(gave.code).not.toBe(0);
    expect(gave.output).toBe("");
    const took = await runStep(planIdentityTakeStep("plan-identity") as Step, { [PLAN_IDENTITY_ENV]: "" });
    expect(took.code).not.toBe(0);
    expect(took.log).toContain("the identity job before this one handed on no credentials");
    expect(took.env).toBe("");
  });
});

describe("splitPlanIdentity", () => {
  const guard = { name: "Guard", env: { [JOB_GUARD_ENV]: "{}" }, run: "guard" };
  const trade = tradeStep({ aws: { role: PLAN, region: "us-east-1", audience: "sts.amazonaws.com" } });
  const code = { name: "Plan", run: "product plan" };
  const doc = (over: Record<string, unknown> = {}): Record<string, Record<string, unknown>> =>
    splitPlanIdentity({ plan: { [PLAN_IDENTITY_KEY]: {}, needs: ["start"], if: "${{ github.event_name == 'issue_comment' }}", "runs-on": "r", permissions: { contents: "read", "id-token": "write" }, steps: [trade, guard, code], ...over } }) as never;

  test("the identity job asks for the token and runs the guard and the trade alone; the plan job asks for none", () => {
    const { plan, "plan-identity": identity } = doc();
    expect(identity!.permissions).toEqual({ "id-token": "write" });
    expect((identity!.steps as Step[]).map((s) => Object.keys(s.env))).toEqual([[JOB_GUARD_ENV], [TRADE_SPEC_ENV]]);
    expect(plan!.permissions).toEqual({ contents: "read" });
    expect(JSON.stringify(plan)).not.toContain(PLAN_IDENTITY_KEY);
    expect((plan!.steps as Array<{ name: string }>).map((s) => s.name)).toEqual(["Guard", "Take the cloud credentials the job before this one traded for", "Plan"]);
  });

  test("the plan job runs when its identity job failed, and stays out where it did before", () => {
    expect(doc().plan!.if).toBe("!cancelled() && needs.plan-identity.result != 'skipped' && needs.start.result == 'success' && (github.event_name == 'issue_comment')");
    // A condition with a status function of its own says itself what its needs may be.
    expect(doc({ if: "always() && needs.start.result != 'skipped'" }).plan!.if).toBe("!cancelled() && needs.plan-identity.result != 'skipped' && (always() && needs.start.result != 'skipped')");
  });

  test("a job no generator marked stays as it is, and a name already taken is refused", () => {
    const jobs = { build: { steps: [code] } };
    expect(splitPlanIdentity(jobs)).toEqual(jobs);
    expect(() => splitPlanIdentity({ plan: { [PLAN_IDENTITY_KEY]: {}, steps: [] }, "plan-identity": { steps: [] } })).toThrow(/plan-identity trades for plan/);
  });
});
