/**
 * `chant components pr-env check` writes its answer on every run, over
 * whatever an earlier job left there. The decision itself is
 * ../../components/pr-env-run.test.ts's.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PR_ENV_APPROVED_FILE, PR_ENV_REPORT_DIR } from "../../ci-jobs";
import type { CommandContext } from "../registry";
import { runComponentsPrEnv } from "./pr-env";

const HEAD = "b".repeat(40);
let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "chant-pr-env-check-")));
  mkdirSync(join(dir, PR_ENV_REPORT_DIR), { recursive: true });
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  vi.spyOn(console, "error").mockImplementation(() => {});
  // What a job that ran the change's code could have handed on.
  writeFileSync(join(dir, PR_ENV_APPROVED_FILE), "CHANT_PR_ENV_APPROVED=true\n");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const check = (args: object): Promise<number> => runComponentsPrEnv({ args: { extraPositional: "check", ...args }, plugins: [] } as unknown as CommandContext);
const answer = (): string => readFileSync(join(dir, PR_ENV_APPROVED_FILE), "utf-8");
const plan = (status: string): void => writeFileSync(join(dir, PR_ENV_REPORT_DIR, "pr-env-plan.json"), JSON.stringify({ stage: "up", pr: 7, env: "pr-7", status, digest: "", components: [] }));

test("a change that reaches nothing passes and starts no apply", async () => {
  plan("nothing");
  expect(await check({ pr: 7, head: HEAD })).toBe(0);
  expect(answer()).toBe("CHANT_PR_ENV_APPROVED=false\n");
});

test("no report, a plan that failed and a missing head fail, and answer no", async () => {
  expect(await check({ pr: 7, head: HEAD })).toBe(1);
  expect(answer()).toBe("CHANT_PR_ENV_APPROVED=false\n");
  plan("plan-failed");
  expect(await check({ pr: 7, head: HEAD })).toBe(1);
  writeFileSync(join(dir, PR_ENV_APPROVED_FILE), "CHANT_PR_ENV_APPROVED=true\n");
  expect(await check({ pr: 7 })).toBe(1);
  expect(answer()).toBe("CHANT_PR_ENV_APPROVED=false\n");
});
