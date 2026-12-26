/** The terraform check steps (#5712): init and validate with a fake exec, so no binary runs and no state is read. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { runCheckSteps } from "@intentius/chant/components/check-steps";
import { checkBinaries, terraformCheckSteps, terraformMemberCheck } from "./check-step";
import { terraformPlugin } from "./plugin";
import type { BinaryExec, Ran } from "./state/exec";

function rootWith(...files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-tf-check-"));
  for (const f of files) writeFileSync(join(dir, f), "");
  return dir;
}
const ran = (code: number, stdout = "", stderr = ""): Ran => ({ code, stdout, out: stdout + stderr, stderr });
const missing = (binary: string): Ran => ({ ...ran(127, "", `spawn ${binary} ENOENT`), error: `spawn ${binary} ENOENT` });
const VALID = JSON.stringify({ format_version: "1.0", valid: true, error_count: 0, diagnostics: [] });

/** An exec that answers by subcommand and records what ran. */
function fake(answers: { init?: Ran; validate?: Ran; absent?: string[] }) {
  const calls: { command: string; dir: string; env: NodeJS.ProcessEnv }[] = [];
  const exec: BinaryExec = async (binary, args, dir, env) => {
    calls.push({ command: [binary, ...args].join(" "), dir, env });
    if (answers.absent?.includes(binary)) return missing(binary);
    return args[0] === "init" ? (answers.init ?? ran(0)) : (answers.validate ?? ran(0, VALID));
  };
  return { exec, calls };
}
const member = (dir: string, kind = "terraform") => ({ name: "network", dir, kind, fields: null });

describe("terraform check steps", () => {
  test("init opens no backend and validate prints JSON, with the check job's environment and nothing else", async () => {
    const dir = rootWith("main.tf");
    const { exec, calls } = fake({});
    const steps = await terraformMemberCheck(member(dir), { env: { PATH: "/bin" } }, { exec });
    expect(calls.map((c) => c.command)).toEqual(["terraform init -backend=false -input=false -no-color", "terraform validate -json -no-color"]);
    expect(calls.every((c) => c.dir === dir)).toBe(true);
    expect(calls[0].env).toEqual({ PATH: "/bin" });
    expect(steps.map((s) => `${s.step} ${s.outcome}`)).toEqual(["terraform-init passed", "terraform-validate passed"]);
  });

  test("a choudoufu member runs choudoufu, a root with .tofu files tofu, and another falls back to tofu", async () => {
    expect(checkBinaries(member(rootWith("main.tf"), "choudoufu"))).toEqual(["choudoufu"]);
    expect(checkBinaries(member(rootWith("main.tf", "extra.tofu")))).toEqual(["tofu"]);
    const { exec, calls } = fake({ absent: ["terraform"] });
    const steps = await terraformMemberCheck(member(rootWith("main.tf")), { env: {} }, { exec });
    expect(calls.at(-1)!.command).toMatch(/^tofu validate/);
    expect(steps[0].detail).toEqual({ binary: "tofu" });
  });

  test("a failed init names the member and skips validate", async () => {
    const { exec, calls } = fake({ init: ran(1, "", "Error: Failed to query available provider packages\n") });
    const steps = await terraformMemberCheck(member(rootWith("main.tf")), { env: {} }, { exec });
    expect(calls).toHaveLength(1);
    expect(steps.map((s) => s.outcome)).toEqual(["failed", "skipped"]);
    expect(steps[0].reason).toBe("terraform init failed for member network: Error: Failed to query available provider packages");
  });

  test("a job with neither binary says so", async () => {
    const { exec } = fake({ absent: ["terraform", "tofu"] });
    const [init] = await terraformMemberCheck(member(rootWith("main.tf")), { env: {} }, { exec });
    expect(init.reason).toContain("terraform and tofu are not installed in the check job");
  });

  test("validate's errors are the reason, and every diagnostic is in the detail", async () => {
    const doc = {
      valid: false,
      diagnostics: [
        { severity: "error", summary: "Unsupported argument", detail: "An argument named \"x\" is not expected here.", range: { filename: "main.tf", start: { line: 3 } } },
        { severity: "warning", summary: "Deprecated" },
      ],
    };
    const { exec } = fake({ validate: ran(1, JSON.stringify(doc)) });
    const validate = (await terraformMemberCheck(member(rootWith("main.tf")), { env: {} }, { exec }))[1];
    expect(validate).toMatchObject({ outcome: "failed", exit: 1, reason: "terraform validate failed for member network: main.tf:3 Unsupported argument" });
    expect((validate.detail as { diagnostics: unknown[] }).diagnostics).toHaveLength(2);
  });

  test("validate that prints no JSON fails", async () => {
    const { exec } = fake({ validate: ran(0, "Success!") });
    expect((await terraformMemberCheck(member(rootWith("main.tf")), { env: {} }, { exec }))[1]).toMatchObject({ outcome: "failed", exit: 1 });
  });

  test("the check stage runs them for terraform and choudoufu members, through the plugin's adapter", async () => {
    expect(terraformPlugin.checkSteps!()!.kinds).toEqual(["terraform", "choudoufu"]);
    const dir = rootWith("main.tf");
    const { exec, calls } = fake({});
    const members = [member(dir), { ...member(dir, "choudoufu"), name: "live" }, { ...member(dir, "pulumi"), name: "app" }];
    const steps = await runCheckSteps({ adapters: [terraformCheckSteps({ exec })], members, cwd: dir, env: {}, log: () => {} });
    expect(new Set(steps.map((s) => s.member))).toEqual(new Set(["network", "live"]));
    expect(calls).toHaveLength(4);
  });
});
