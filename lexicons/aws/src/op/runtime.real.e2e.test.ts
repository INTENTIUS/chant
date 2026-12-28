/**
 * Whole `chant run <op> --on aws` runs in CodeBuild: the real CLI, a real
 * build, a real clone and install, and the run record pushed to the repository.
 *
 * It needs chant packed from this checkout and somewhere to run builds, so it
 * is skipped unless both are named:
 *
 *   (cd packages/core && npm run build && npm pack --ignore-scripts --pack-destination <packs>)   # and lexicons/aws
 *
 * In an AWS account, with the AWS CLI signed in. It makes one CodeBuild
 * project, its role, a CodeCommit repository, a secret and a log group, all
 * named `chant-op-runtime-test-<id>` and tagged `chant:test=op-runtime`, and
 * deletes them at the end:
 *
 *   CHANT_AWS_RUN_REAL=1 AWS_REGION=us-east-2 CHANT_AWS_RUN_PACKS=<packs> \
 *     npx vitest run --project e2e lexicons/aws/src/op/runtime.real.e2e.test.ts
 *
 * On Floci, which runs each build in a container of the local Docker:
 *
 *   docker run --rm -d --name chant-aws-run -p 127.0.0.1:14566:4566 -v /var/run/docker.sock:/var/run/docker.sock floci/floci:2.7.0
 *   CHANT_AWS_RUN_FLOCI=http://127.0.0.1:14566 CHANT_AWS_RUN_PACKS=<packs> \
 *     npx vitest run --project e2e lexicons/aws/src/op/runtime.real.e2e.test.ts
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REAL = process.env.CHANT_AWS_RUN_REAL === "1";
const FLOCI = REAL ? undefined : process.env.CHANT_AWS_RUN_FLOCI;
const PACKS = process.env.CHANT_AWS_RUN_PACKS;
const REGION = REAL ? (process.env.AWS_REGION ?? "") : "us-east-1";
const NAME = `chant-op-runtime-test-${Date.now().toString(36)}`;
const LOG_GROUP = `/aws/codebuild/${NAME}`;
const TAG = { key: "chant:test", value: "op-runtime" };
const CODECOMMIT = `https://git-codecommit.${REGION}.amazonaws.com`;
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  AWS_REGION: REGION,
  AWS_PAGER: "",
  ...(FLOCI ? { AWS_ENDPOINT_URL: FLOCI, AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test", AWS_SESSION_TOKEN: undefined, AWS_PROFILE: undefined } : {}),
};

const exec = promisify(execFile);
/** An account id never reaches the test's output. */
const redact = (text: string) => text.replace(/\b\d{12}\b/g, "<account-id>");
const aws = async (...args: string[]): Promise<any> => {
  try {
    const { stdout } = await exec("aws", ["--region", REGION, "--output", "json", ...args], { env: ENV });
    return stdout.trim() ? JSON.parse(stdout) : undefined;
  } catch (err) {
    throw new Error(redact(`aws ${args.slice(0, 2).join(" ")}: ${(err as { stderr?: string }).stderr ?? err}`));
  }
};

const op = (name: string, steps: string[]) => `import { Op, phase, shell, gate } from "@intentius/chant/op";
export default Op({ name: "${name}", overview: "${name}", phases: [
${steps.map((s, i) => `  phase("P${i + 1}", [${s}]),`).join("\n")}
] });
`;
const sh = (command: string) => `shell(${JSON.stringify(command)})`;

describe.skipIf(!PACKS || !(REAL || FLOCI))(`runs in CodeBuild (${REAL ? "AWS" : "Floci"})`, () => {
  let dir = "";
  let daemon: ChildProcess | undefined;
  const git = (...args: string[]) => exec("git", args, { cwd: dir, env: ENV }).then((r) => r.stdout.trim());
  const builds = async (): Promise<any[]> => {
    const { ids } = await aws("codebuild", "list-builds-for-project", "--project-name", NAME);
    return ids.length ? (await aws("codebuild", "batch-get-builds", "--ids", ...ids)).builds : [];
  };
  const ledger = async () => {
    await git("fetch", "--quiet", "origin", "chant/lifecycle");
    return git("log", "-p", "FETCH_HEAD");
  };

  /** The project's own chant, with each line it prints and when. */
  const chant = (args: string[], onLine?: (line: string) => void) => new Promise<{ code: number | null; lines: { at: number; text: string }[]; text: string }>((done) => {
    const child = spawn(join(dir, "node_modules/.bin/chant"), args, { cwd: dir, env: ENV });
    const lines: { at: number; text: string }[] = [];
    const read = (chunk: Buffer) => {
      for (const text of redact(chunk.toString()).split("\n").filter(Boolean)) { lines.push({ at: Date.now(), text }); onLine?.(text); }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("close", (code) => {
      const text = lines.map((l) => l.text).join("\n");
      console.log(`--- chant ${args.join(" ")} -> ${code}\n${text.slice(-2500)}`);
      done({ code, lines, text });
    });
  });

  /** Where the project is pushed and the build clones it from. */
  async function repository(root: string): Promise<{ origin: string; repo?: string }> {
    if (REAL) {
      await aws("codecommit", "create-repository", "--repository-name", NAME, "--tags", `${TAG.key}=${TAG.value}`);
      return { origin: `${CODECOMMIT}/v1/repos/${NAME}` };
    }
    const origin = join(root, "project.git");
    await exec("git", ["init", "--quiet", "--bare", "-b", "main", origin]);
    const port = await new Promise<number>((done) => {
      const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
    });
    daemon = spawn("git", ["daemon", "--reuseaddr", "--export-all", "--enable=receive-pack", `--base-path=${root}`, `--port=${port}`, root], { stdio: "ignore" });
    return { origin, repo: `git://host.docker.internal:${port}/project.git` };
  }

  beforeAll(async () => {
    if (!REGION) throw new Error("set AWS_REGION");
    const root = await mkdtemp(join(tmpdir(), "chant-aws-run-"));
    dir = join(root, "project");
    await mkdir(join(dir, "packs"), { recursive: true });
    const packs = await readdir(PACKS!);
    const dependencies: Record<string, string> = { tsx: "^4.0.0", zod: "^4.3.6" };
    for (const [name, prefix] of [["@intentius/chant", /^intentius-chant-\d/], ["@intentius/chant-lexicon-aws", /^intentius-chant-lexicon-aws-/]] as const) {
      const file = packs.find((f) => prefix.test(f));
      if (!file) throw new Error(`no pack of ${name} in ${PACKS}`);
      await copyFile(join(PACKS!, file), join(dir, "packs", file));
      dependencies[name] = `file:packs/${file}`;
    }

    const { origin, repo } = await repository(root);
    const secret = randomBytes(16).toString("hex");
    const statements: unknown[] = [{ Effect: "Allow", Action: ["logs:CreateLogStream", "logs:PutLogEvents"], Resource: `arn:aws:logs:${REGION}:*:log-group:${LOG_GROUP}:*` }];
    await aws("logs", "create-log-group", "--log-group-name", LOG_GROUP, "--tags", `${TAG.key}=${TAG.value}`);
    if (REAL) {
      const { ARN } = await aws("secretsmanager", "create-secret", "--name", NAME, "--secret-string", secret, "--tags", `Key=${TAG.key},Value=${TAG.value}`);
      statements.push(
        { Effect: "Allow", Action: "secretsmanager:GetSecretValue", Resource: ARN },
        { Effect: "Allow", Action: ["codecommit:GitPull", "codecommit:GitPush"], Resource: `arn:aws:codecommit:${REGION}:*:${NAME}` },
      );
    }
    const trust = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "codebuild.amazonaws.com" }, Action: "sts:AssumeRole" }] };
    const { Role } = await aws("iam", "create-role", "--role-name", NAME, "--assume-role-policy-document", JSON.stringify(trust), "--tags", `Key=${TAG.key},Value=${TAG.value}`);
    await aws("iam", "put-role-policy", "--role-name", NAME, "--policy-name", NAME, "--policy-document", JSON.stringify({ Version: "2012-10-17", Statement: statements }));
    const create = () => aws(
      "codebuild", "create-project", "--name", NAME, "--service-role", Role.Arn,
      "--source", JSON.stringify({ type: "NO_SOURCE", buildspec: "version: 0.2\nphases:\n  build:\n    commands:\n      - echo started by chant run\n" }),
      "--artifacts", "type=NO_ARTIFACTS",
      "--environment", `type=LINUX_CONTAINER,computeType=BUILD_GENERAL1_SMALL,image=${REAL ? "aws/codebuild/standard:8.0" : "node:22-bookworm"}`,
      "--logs-config", JSON.stringify({ cloudWatchLogs: { status: "ENABLED", groupName: LOG_GROUP } }),
      "--timeout-in-minutes", "10", "--queued-timeout-in-minutes", "10",
      "--tags", `key=${TAG.key},value=${TAG.value}`,
    );
    // IAM takes some seconds to let CodeBuild assume a role that was just made.
    for (let left = 10; ; left--) {
      try { await create(); break; } catch (err) {
        if (left === 0 || !/AssumeRole|not authorized/.test(String(err))) throw err;
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }

    const base = {
      project: NAME, region: REGION, ...(repo ? { repo } : {}), env: { GREETING: "hello from the profile" },
      ...(REAL ? {
        secrets: { TEST_SECRET: { secretsManager: NAME } },
        // CodeCommit takes the role's own credentials for git.
        beforeClone: `git config --global credential.${CODECOMMIT}.helper '!aws codecommit credential-helper $@'\ngit config --global credential.${CODECOMMIT}.UseHttpPath true`,
      } : {}),
    };
    const profiles = { ops: base, short: { ...base, timeoutMinutes: 5 }, nosecret: { ...base, secrets: { TEST_SECRET: { secretsManager: `${NAME}-missing` } } } };
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "aws-run", private: true, type: "module", dependencies }, null, 2),
      ".gitignore": "node_modules\n",
      "chant.config.ts": `export default { lexicons: ["aws"], aws: { profiles: ${JSON.stringify(profiles)}, defaultProfile: "ops" } };\n`,
      "hello.op.ts": op("hello", [sh('test "$GREETING" = "hello from the profile"'), sh("sleep 20"), sh("echo bye")]),
      "fails.op.ts": op("fails", [sh("exit 7")]),
      "gated.op.ts": op("gated", [`gate("approve")`]),
      "slow.op.ts": op("slow", [sh("echo started"), sh("sleep 540")]),
      "identity.op.ts": op("identity", [
        sh('test -z "${AWS_ACCESS_KEY_ID:-}" && test -n "$AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"'),
        sh(`aws sts get-caller-identity --query Arn --output text | grep -q ':assumed-role/${NAME}/'`),
        sh(`printf %s "$TEST_SECRET" | sha256sum | grep -q ${createHash("sha256").update(secret).digest("hex")}`),
      ]),
    };
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
    await exec("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir });
    await git("init", "--quiet", "-b", "main");
    await git("config", "user.name", "chant");
    await git("config", "user.email", "chant@localhost");
    if (REAL) {
      // The empty helper leaves out the ones of this machine, so nothing is stored in its keychain.
      await git("config", "--add", "credential.helper", "");
      await git("config", "--add", "credential.helper", "!aws codecommit credential-helper $@");
      await git("config", "credential.UseHttpPath", "true");
    }
    await git("remote", "add", "origin", origin);
    await git("add", ".");
    await git("commit", "--quiet", "-m", "project");
    await git("push", "--quiet", "origin", "main");
  }, 600_000);

  afterAll(async () => {
    daemon?.kill();
    if (!NAME.startsWith("chant-op-runtime-test-")) return;
    const left: string[] = [];
    /** Delete, then look: the look has to fail with "not found". */
    const gone = async (what: string, remove: string[], look: string[]) => {
      const removed = await aws(...remove).then(() => "deleted", (e: Error) => e.message);
      const there = () => aws(...look).then((r) => !(Array.isArray(r) && r.length === 0), (e: Error) => !/NotFound|NoSuchEntity|DoesNotExist|cannot be found|can't find/i.test(e.message));
      let still = await there();
      // Secrets Manager takes a while to delete a secret, forced or not.
      for (let left = 12; still && left > 0; left--) { await new Promise((r) => setTimeout(r, 5_000)); still = await there(); }
      console.log(`${what}: ${removed}, ${still ? "STILL THERE" : "gone"}`);
      if (still) left.push(what);
    };
    for (const b of (await builds().catch(() => [])).filter((x) => !x.buildComplete)) await aws("codebuild", "stop-build", "--id", b.id).catch(() => {});
    await gone("project", ["codebuild", "delete-project", "--name", NAME], ["codebuild", "batch-get-projects", "--names", NAME, "--query", "projects"]);
    await gone("role policy", ["iam", "delete-role-policy", "--role-name", NAME, "--policy-name", NAME], ["iam", "get-role-policy", "--role-name", NAME, "--policy-name", NAME]);
    await gone("role", ["iam", "delete-role", "--role-name", NAME], ["iam", "get-role", "--role-name", NAME]);
    if (REAL) {
      await gone("secret", ["secretsmanager", "delete-secret", "--secret-id", NAME, "--force-delete-without-recovery"], ["secretsmanager", "describe-secret", "--secret-id", NAME]);
      await gone("repository", ["codecommit", "delete-repository", "--repository-name", NAME], ["codecommit", "get-repository", "--repository-name", NAME]);
    }
    await gone("log group", ["logs", "delete-log-group", "--log-group-name", LOG_GROUP], ["logs", "describe-log-groups", "--log-group-name-prefix", LOG_GROUP, "--query", "logGroups"]);
    expect(left).toEqual([]);
  }, 180_000);

  it("runs the op, follows its log live and has the build push the record", async () => {
    const run = await chant(["run", "hello", "--on", "aws", "--progress-json"]);
    expect(run.code, run.text).toBe(0);
    const steps = run.lines.filter((l) => l.text.startsWith("{") && l.text.includes('"phase"') && l.text.includes('"fn"'));
    expect(steps.length, run.text).toBeGreaterThanOrEqual(3);
    // P1's step came back while P2 slept.
    expect(steps[2].at - steps[0].at).toBeGreaterThan(8_000);
    expect(run.text).not.toContain("could not push");
    expect(await ledger()).toContain('"op":"hello"');
    expect((await chant(["run", "status", "hello", "--on", "aws"])).text).toMatch(/completed|ok/);
  }, 600_000);

  it("ends as a failing op ends", async () => {
    const run = await chant(["run", "fails", "--on", "aws"]);
    expect(run.code, run.text).toBe(1);
    expect(await ledger()).toContain('"op":"fails"');
    const build = (await builds()).find((b) => b.environment.environmentVariables.some((v: any) => v.value === "fails"));
    expect(build.buildStatus).toBe("FAILED");
    if (REAL) expect(build.exportedEnvironmentVariables).toContainEqual({ name: "CHANT_EXIT_CODE", value: "1" });
  }, 600_000);

  it("exits 3 at a gate", async () => {
    const run = await chant(["run", "gated", "--on", "aws"]);
    expect(run.code, run.text).toBe(3);
  }, 600_000);

  it.skipIf(!REAL)("has the service role's identity with no stored key, and a secret by reference", async () => {
    const run = await chant(["run", "identity", "--on", "aws"]);
    expect(run.code, run.text).toBe(0);
    const build = (await builds()).find((b) => b.environment.environmentVariables.some((v: any) => v.value === "identity"));
    expect(build.environment.environmentVariables).toContainEqual({ name: "TEST_SECRET", value: NAME, type: "SECRETS_MANAGER" });
  }, 600_000);

  it.skipIf(!REAL)("says why a build never reached the op", async () => {
    const run = await chant(["run", "hello", "--on", "aws", "--profile", "nosecret"]);
    expect(run.code).not.toBe(0);
    expect(run.text).toMatch(/DOWNLOAD_SOURCE/);
  }, 600_000);

  it("refuses a second run of the op, and stops the first from another client", async () => {
    let second: ReturnType<typeof chant> | undefined;
    const first = await chant(["run", "slow", "--on", "aws", "--progress-json"], (line) => {
      if (!second && line.includes('"phase":"P1"')) {
        second = chant(["run", "slow", "--on", "aws"]).then(async (busy) => {
          await chant(["run", "cancel", "slow", "--on", "aws", "--force"]);
          return busy;
        });
      }
    });
    const busy = await second!;
    expect(busy.code).not.toBe(0);
    expect(busy.text).toContain('is running op "slow"');
    expect(first.code).not.toBe(0);
    expect(first.text).toMatch(/cancelled/);
    expect((await builds()).filter((b) => b.buildStatus === "STOPPED")).toHaveLength(1);
  }, 600_000);

  it.skipIf(!REAL)("starts one build for two runs started together", async () => {
    const before = (await builds()).length;
    let cancelled: Promise<unknown> | undefined;
    const both = await Promise.all([1, 2].map(() => chant(["run", "slow", "--on", "aws", "--progress-json"], (line) => {
      if (line.includes('"phase":"P1"')) cancelled ??= chant(["run", "cancel", "slow", "--on", "aws", "--force"]);
    })));
    await cancelled;
    // CodeBuild may have made two. One reached the op, and the later one was stopped before it.
    expect((await builds()).length - before).toBeLessThanOrEqual(2);
    expect(both.filter((r) => /is running op "slow"/.test(r.text))).toHaveLength(1);
    expect(both.filter((r) => r.text.includes('"phase":"P1"'))).toHaveLength(1);
    expect(both.every((r) => r.code !== 0)).toBe(true);
  }, 600_000);

  it.skipIf(!REAL)("loses the run at the build's timeout", async () => {
    const run = await chant(["run", "slow", "--on", "aws", "--profile", "short"]);
    expect(run.code).not.toBe(0);
    expect(run.text).toContain("timeout of 5 minutes");
  }, 900_000);
});
