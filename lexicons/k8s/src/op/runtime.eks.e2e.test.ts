/**
 * `chant run --on k8s` on a real EKS cluster with a real IAM role (#5718).
 *
 * It costs money and needs an AWS account, so a person starts it. Skipped
 * unless all of these are set, and CI sets none of them:
 *
 * - `CHANT_EKS_CONTEXT`: the kubeconfig context of the cluster that
 *   `lexicons/k8s/scripts/op-runtime-eks.sh up` made. `KUBECONFIG` names its file.
 * - `CHANT_EKS_REPO`: the https URL of the CodeCommit repository it made.
 * - `CHANT_EKS_PACKS`: a directory with `npm pack` tarballs of `packages/core`,
 *   `packages/k8s-client` and `lexicons/k8s`.
 *
 * Everything goes through the CLI of the packed chant, in a project that
 * installs it, on both sides. The pod clones and pushes with the role of its
 * service account through the AWS CLI's credential helper, so the run holds no
 * stored key of any kind.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const context = process.env.CHANT_EKS_CONTEXT;
const repo = process.env.CHANT_EKS_REPO;
const packs = process.env.CHANT_EKS_PACKS;
const REGION = process.env.AWS_REGION ?? "us-east-2";
const NS = "chant-runs";
/** Git asks this helper for a password the role signs. Needs the aws CLI. */
const HELPER = "!aws codecommit credential-helper $@";

const OPS: Record<string, string[]> = {
  whoami: [
    "aws sts get-caller-identity --query Arn --output text | sed -E 's/[0-9]{12}/<account-id>/; s/^/caller: /'",
    'echo "stored key: ${AWS_ACCESS_KEY_ID:-none}, token file: ${AWS_WEB_IDENTITY_TOKEN_FILE:-none}, pod identity: ${AWS_CONTAINER_CREDENTIALS_FULL_URI:-none}"',
    "sleep 5; echo later",
  ],
  fails: ["echo about to fail", "exit 7"],
  slow: ["echo started", "sleep 600"],
};

const run = (serviceAccount: string) => ({
  namespace: NS,
  serviceAccount,
  // The aws CLI, git and Node in one public image.
  image: "public.ecr.aws/sam/build-nodejs22.x:latest",
  deadlineSeconds: 900,
  env: {
    AWS_REGION: REGION,
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: HELPER,
    GIT_CONFIG_KEY_1: "credential.UseHttpPath",
    GIT_CONFIG_VALUE_1: "true",
  },
});

describe.skipIf(!context || !repo || !packs)("chant run --on k8s on EKS (#5718)", () => {
  let dir: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = (kind: string): any[] => JSON.parse(kubectl("get", kind, "-l", "chant/op-run=true", "-o", "json")).items;
  const kubectl = (...args: string[]): string => execFileSync("kubectl", ["--context", context!, "-n", NS, ...args], { encoding: "utf8" });
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8" });
  const env = { ...process.env, NO_COLOR: "1" };
  delete (env as NodeJS.ProcessEnv).CHANT_GIT_TOKEN;

  /** One `chant` command. `out` fills as it prints. */
  function chant(...args: string[]) {
    const child = spawn(join(dir, "node_modules", ".bin", "chant"), args, { cwd: dir, env });
    const seen = { out: "" };
    child.stdout.on("data", (d) => { seen.out += d; });
    child.stderr.on("data", (d) => { seen.out += d; });
    const exit = new Promise<number | null>((done) => child.on("close", done));
    return { seen, exit };
  }
  async function done(...args: string[]): Promise<{ code: number | null; out: string }> {
    const { seen, exit } = chant(...args);
    const code = await exit;
    console.log(`$ chant ${args.join(" ")}\n${seen.out}exit ${code}`);
    return { code, out: seen.out };
  }
  async function until(what: () => boolean, ms = 240_000): Promise<void> {
    const end = Date.now() + ms;
    while (!what()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "chant-5718-eks-"));
    mkdirSync(join(dir, "packs"));
    mkdirSync(join(dir, "ops"));
    const dependencies: Record<string, string> = {};
    for (const [name, file] of [["chant", "chant"], ["chant-k8s-client", "chant-k8s-client"], ["chant-lexicon-k8s", "chant-lexicon-k8s"]]) {
      const tarball = readdirSync(packs!).find((f) => new RegExp(`^intentius-${file}-\\d.*\\.tgz$`).test(f));
      if (!tarball) throw new Error(`no tarball of @intentius/${name} in ${packs}`);
      copyFileSync(join(packs!, tarball), join(dir, "packs", tarball));
      dependencies[`@intentius/${name}`] = `file:packs/${tarball}`;
    }
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "chant-op-rt-k8s", private: true, type: "module", dependencies: { ...dependencies, tsx: "^4" } }, null, 2));
    writeFileSync(join(dir, ".gitignore"), "node_modules\n");
    writeFileSync(join(dir, "chant.config.ts"), `export default ${JSON.stringify({
      lexicons: ["k8s"],
      k8s: {
        profiles: { irsa: { context, run: run("runner") }, podIdentity: { context, run: run("runner-pod-identity") } },
        defaultProfile: "irsa",
      },
    }, null, 2)};\n`);
    for (const [name, steps] of Object.entries(OPS)) {
      writeFileSync(join(dir, "ops", `${name}.op.ts`), [
        'import { Op, phase, shell } from "@intentius/chant/op";',
        `export default Op({ name: "${name}", overview: "${name}", phases: [`,
        ...steps.map((s, i) => `  phase("Step ${i + 1}", [shell(${JSON.stringify(s)})]),`),
        "] });",
        "",
      ].join("\n"));
    }
    execFileSync("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: dir, stdio: "inherit" });
    git("init", "--quiet");
    // The empty helper first: it keeps the machine's own keychain out of this.
    git("config", "--local", "credential.helper", "");
    git("config", "--local", "--add", "credential.helper", HELPER);
    git("config", "--local", "credential.UseHttpPath", "true");
    git("remote", "add", "origin", repo!);
    git("add", "--all", ".");
    git("commit", "--quiet", "-m", "project");
    git("push", "--quiet", "--force", "origin", "HEAD:refs/heads/main");
  }, 180_000);

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  test("a run takes the IAM role of its service account, live, and leaves its record", async () => {
    const { seen, exit } = chant("run", "whoami", "--on", "k8s");
    await until(() => seen.out.includes("caller: "));
    expect(seen.out).not.toMatch(/\| later/);
    const [job] = items("jobs");
    console.log(JSON.stringify({ ...job.spec, template: undefined }), JSON.stringify(job.metadata.annotations));
    expect(job.spec).toMatchObject({ backoffLimit: 0, activeDeadlineSeconds: 900, template: { spec: { restartPolicy: "Never", serviceAccountName: "runner" } } });
    expect(items("secrets")).toHaveLength(0);
    const code = await exit;
    console.log(seen.out);
    expect(code).toBe(0);
    expect(seen.out).toMatch(/caller: arn:aws:sts::<account-id>:assumed-role\/eksctl-chant-op-rt-k8s-addon-iamserviceaccoun/);
    expect(seen.out).toMatch(/stored key: none, token file: \/var\/run\/secrets\/eks\.amazonaws\.com\/serviceaccount\/token/);
    expect(seen.out).toMatch(/\| later/);
    expect((await done("run", "log", "whoami", "--on", "k8s")).out).toMatch(/\bok\b/);
    expect(items("jobs")).toHaveLength(0);
  }, 600_000);

  test("EKS Pod Identity gives the other account its role", async () => {
    const { code, out } = await done("run", "whoami", "--on", "k8s", "--profile", "podIdentity");
    expect(code).toBe(0);
    expect(out).toMatch(/caller: arn:aws:sts::<account-id>:assumed-role\/eksctl-chant-op-rt-k8s-podidentityrole-/);
    expect(out).toMatch(/stored key: none, token file: none, pod identity: http:\/\/169\.254\.170\.23/);
  }, 600_000);

  test("a failing op fails here, with its record on the repository", async () => {
    const { code, out } = await done("run", "fails", "--on", "k8s");
    expect(code).toBe(1);
    expect(out).toContain("command exited 7");
    expect((await done("run", "log", "fails", "--on", "k8s")).out).toMatch(/\bfail\b/);
  }, 600_000);

  test("refuses a second run, and a cancel stops the first and keeps its record", async () => {
    const first = chant("run", "slow", "--on", "k8s");
    await until(() => first.seen.out.includes("| started"));
    const second = await done("run", "slow", "--on", "k8s");
    expect(second.code).toBe(1);
    expect(second.out).toContain('is running op "slow"');
    expect((await done("run", "status", "slow", "--on", "k8s")).out).toMatch(/State\s+: running/);
    expect((await done("run", "cancel", "slow", "--on", "k8s", "--force")).code).toBe(0);
    expect(await first.exit).not.toBe(0);
    console.log(first.seen.out);
    expect((await done("run", "log", "slow", "--on", "k8s")).out).toMatch(/\bfail\b/);
    expect(items("jobs")).toHaveLength(0);
  }, 600_000);

  test("a pod deleted before its op could record is a lost machine", async () => {
    const lost = chant("run", "slow", "--on", "k8s");
    // While it clones and installs: chant itself records even in the two seconds a forced delete leaves.
    await until(() => items("pods")[0]?.status.phase === "Running");
    kubectl("delete", "pod", "-l", "chant/op-run=true", "--grace-period=0", "--force");
    expect(await lost.exit).not.toBe(0);
    console.log(lost.seen.out);
    expect(lost.seen.out).toMatch(/was lost before the run ended: .*pod.* deleted/);
    expect((await done("run", "log", "slow", "--on", "k8s")).out).toMatch(/\bfail\b/);
    expect(items("jobs")).toHaveLength(0);
  }, 600_000);
});
