/**
 * A job that reads several stacks runs each stack's engine with the
 * identity `ci.identity.cloud` gives it. The job's trade leaves every plan
 * identity in the CHANT_CLOUD_TARGETS file; a fake `pulumi` on PATH prints
 * the credentials it was started with.
 */
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resolveCloudIdentity, type CloudIdentityDeclaration } from "@intentius/chant/ci-identity";
import { defaultPulumiRunner, pulumiIdentityTarget, runAllowedPulumi, runApplyPulumi, runCheckPulumi, runReviewStackPulumi } from "./run";

const role = (name: string) => `arn:aws:iam::123456789012:role/${name}`;
const DECL: CloudIdentityDeclaration = {
  aws: { region: "eu-west-1", rules: [
    { targets: ["shop/prod"], plan: role("shop-prod-preview"), apply: role("shop-prod-up") },
    { plan: role("preview"), apply: role("up") },
  ] },
  pulumi: { organization: "acme", rules: [
    { targets: ["shop/*"], plan: "team:shop-preview", apply: "team:shop-up" },
    { plan: "team:preview", apply: "team:up" },
  ] },
};

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "chant-stack-identity-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "pulumi"), '#!/bin/sh\necho "aws=${AWS_ACCESS_KEY_ID-none} session=${AWS_SESSION_TOKEN-none} token=${PULUMI_ACCESS_TOKEN-none} backend=${PULUMI_BACKEND_URL-none}"\n');
  chmodSync(join(bin, "pulumi"), 0o755);
  for (const [dir, project] of [["shop", "shop"], ["net", "network"]] as const) {
    mkdirSync(join(root, dir));
    writeFileSync(join(root, dir, "Pulumi.yaml"), `name: ${project}\nruntime: yaml\n`);
  }
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  vi.stubEnv("PULUMI_BACKEND_URL", undefined);
  // The job's own identities, as the trade's env file sets them.
  vi.stubEnv("AWS_ACCESS_KEY_ID", role("preview"));
  vi.stubEnv("AWS_SESSION_TOKEN", "job-session");
  vi.stubEnv("PULUMI_ACCESS_TOKEN", "team:preview");
});
afterEach(() => vi.unstubAllEnvs());

/** The file the trade of a preview (or a wave's decide job) leaves: its own identity and its targets', with each one's variables. */
function trade(): void {
  const plan = resolveCloudIdentity(DECL, "prod")!.plan;
  const aws = plan.aws!;
  const pulumi = plan.pulumi!;
  const file = join(root, "targets.json");
  writeFileSync(file, JSON.stringify({
    version: 1,
    clouds: {
      // The target's identity has no session token here, so the job's must not stay beside its key.
      aws: { default: aws.role, targets: aws.targets!.map((t) => ({ targets: t.targets, identity: t.role })), vars: { [aws.role!]: { AWS_ACCESS_KEY_ID: aws.role }, [aws.targets![0]!.role]: { AWS_ACCESS_KEY_ID: aws.targets![0]!.role } } },
      pulumi: { default: pulumi.token, targets: pulumi.targets!.map((t) => ({ targets: t.targets, identity: t.token })), vars: { [pulumi.token!]: { PULUMI_ACCESS_TOKEN: pulumi.token }, [pulumi.targets![0]!.token]: { PULUMI_ACCESS_TOKEN: pulumi.targets![0]!.token } } },
    },
  }));
  vi.stubEnv("CHANT_CLOUD_TARGETS", file);
}

const preview = async (dir: string, stack: string, env?: Record<string, string>) => (await runAllowedPulumi(defaultPulumiRunner, ["preview", "--json", "--stack", stack], join(root, dir), env)).stdout.trim();

describe("a stack's identity in a job that traded for several", () => {
  test("each preview has its own stack's credentials and none of the job's", async () => {
    trade();
    expect(await preview("shop", "prod")).toBe(`aws=${role("shop-prod-preview")} session=none token=team:shop-preview backend=none`);
    expect(await preview("shop", "dev")).toBe(`aws=${role("preview")} session=job-session token=team:shop-preview backend=none`);
    expect(await preview("net", "prod")).toBe(`aws=${role("preview")} session=job-session token=team:preview backend=none`);
  });

  test("an organization in front of the stack changes nothing, and the caller's variables win", async () => {
    trade();
    expect(pulumiIdentityTarget(join(root, "net"), "acme/network/prod")).toBe("network/prod");
    expect(await preview("shop", "acme/shop/prod", { PULUMI_BACKEND_URL: "s3://state" })).toBe(`aws=${role("shop-prod-preview")} session=none token=team:shop-preview backend=s3://state`);
  });

  test("the update and a review stack's commands take their stack's identity too", async () => {
    trade();
    const up = await runApplyPulumi(defaultPulumiRunner, ["up", "--yes", "--json", "--stack", "prod"], join(root, "shop"));
    expect(up.stdout).toContain("token=team:shop-preview");
    const init = await runReviewStackPulumi(defaultPulumiRunner, ["stack", "init", "pr-7", "--no-select"], join(root, "shop"));
    expect(init.stdout).toContain("token=team:shop-preview");
  });

  test("a check gets no credential from the file", async () => {
    trade();
    let env: Record<string, string> | undefined = { unset: "" };
    await runCheckPulumi(async (_args, o) => ((env = o.env), { stdout: "" }), ["about", "--json", "--stack", "prod"], join(root, "shop"));
    expect(env).toBeUndefined();
  });

  test("with no targets file every stack runs with the job's identity", async () => {
    vi.stubEnv("CHANT_CLOUD_TARGETS", undefined);
    expect(await preview("shop", "prod")).toBe(`aws=${role("preview")} session=job-session token=team:preview backend=none`);
  });
});
