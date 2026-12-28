/** `chant run <op> --on aws` over CodeBuild and CloudWatch Logs in memory. */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ChantConfig } from "@intentius/chant/config";
import type { OpConfig, StepRecord } from "@intentius/chant/op";
import { runMetadata, type RunMachineSpec } from "@intentius/chant/op/host";
import { memoryRunLedger } from "@intentius/chant/op/host/fake";
import type { AwsReadHttp } from "../api/read-client";
import { awsConfigSchema, resolveAwsProfile, type AwsProfile } from "../config";
import { awsPlugin } from "../plugin";
import { buildExit, codeBuildRunMachines, runBuildspec, type Build } from "./codebuild";
import { awsRunTarget, createAwsOpRuntime } from "./runtime";

const OP = { name: "deploy", overview: "Deploy", phases: [], labels: {} } as unknown as OpConfig;
const STEP: StepRecord = { phase: "Apply", fn: "shellCmd", status: "ok", durationMs: 5 };
const KEYS = { AWS_ACCESS_KEY_ID: "AKIDEXAMPLE", AWS_SECRET_ACCESS_KEY: "secret-key" };
const REPO = "https://github.com/acme/infra.git";
const NOW = () => Date.now() / 1000;

type Json = Record<string, any>;
type FakeBuild = Omit<Build, "environment"> & { environment: { environmentVariables: Array<{ name: string; value: string; type?: string }> }; events: string[]; input: Json };

/** The operations the runtime uses, as the API reference has them. */
function fakeAws(opts: { onStart?: (b: FakeBuild) => void; pageSize?: number; ignoreTokens?: boolean } = {}) {
  const builds: FakeBuild[] = [];
  const calls: Array<{ op: string; input: Json; headers: Record<string, string>; url: string }> = [];
  const tokens = new Map<string, { input: string; build: FakeBuild }>();
  const fail: Array<{ op: string; status: number; body: Json }> = [];
  const refused = (type: string, message: string) => ({ status: 400, body: { __type: type, message } });

  const add = (input: Json, over: Partial<Omit<Build, "environment">> = {}): FakeBuild => {
    const n = builds.length + 1;
    const b: FakeBuild = {
      id: `${input.projectName}:${n}`, buildNumber: n, buildStatus: "IN_PROGRESS", buildComplete: false, currentPhase: "BUILD", startTime: NOW(), timeoutInMinutes: 60,
      environment: { environmentVariables: input.environmentVariablesOverride ?? [] }, phases: [{ phaseType: "BUILD", phaseStatus: "IN_PROGRESS" }],
      logs: { groupName: "/aws/codebuild/ops", streamName: String(n) }, events: [], input, ...over,
    };
    builds.push(b);
    return b;
  };
  const view = ({ events: _e, input: _i, ...b }: FakeBuild) => structuredClone(b);
  const answer = (op: string, input: Json): { status: number; body: Json } => {
    const planned = fail.findIndex((f) => f.op === op);
    if (planned >= 0) return fail.splice(planned, 1)[0];
    switch (op) {
      case "StartBuild": {
        const { idempotencyToken: token } = input;
        const seen = opts.ignoreTokens ? undefined : tokens.get(token);
        if (seen) return seen.input === JSON.stringify(input) ? { status: 200, body: { build: view(seen.build) } } : refused("InvalidInputException", "parameter mismatch for token");
        const build = add(input);
        tokens.set(token, { input: JSON.stringify(input), build });
        opts.onStart?.(build);
        return { status: 200, body: { build: view(build) } };
      }
      case "ListBuildsForProject": {
        if (input.sortOrder && builds.length > 100) return refused("InvalidInputException", "sortOrder");
        const size = opts.pageSize ?? 100;
        const at = Number(input.nextToken ?? 0);
        const ids = [...builds].reverse().map((b) => b.id);
        return { status: 200, body: { ids: ids.slice(at, at + size), ...(at + size < ids.length ? { nextToken: String(at + size) } : {}) } };
      }
      case "BatchGetBuilds":
        return { status: 200, body: { builds: builds.filter((b) => input.ids.includes(b.id)).map(view) } };
      case "StopBuild": {
        const b = builds.find((x) => x.id === input.id)!;
        if (!b.buildComplete) end(b, "STOPPED");
        return { status: 200, body: { build: view(b) } };
      }
      case "GetLogEvents": {
        const b = builds.find((x) => x.logs?.streamName === input.logStreamName);
        if (!b || b.events.length === 0) return refused("ResourceNotFoundException", "The specified log stream does not exist.");
        const at = Number(String(input.nextToken ?? "f/0").slice(2));
        const page = b.events.slice(at, at + 2);
        return { status: 200, body: { events: page.map((message) => ({ message })), nextForwardToken: `f/${at + page.length}` } };
      }
      default:
        throw new Error(`unexpected ${op}`);
    }
  };
  const http: AwsReadHttp = async (url, init) => {
    const op = init.headers["x-amz-target"].split(".")[1];
    const input = JSON.parse(init.body);
    calls.push({ op, input, headers: init.headers, url });
    const { status, body } = answer(op, input);
    return { status, text: JSON.stringify(body) };
  };
  const end = (b: FakeBuild, buildStatus: string, over: Partial<Build> = {}) => Object.assign(b, { buildStatus, buildComplete: true, currentPhase: "COMPLETED", ...over });
  return { http, builds, calls, fail, add, end };
}
type Fake = ReturnType<typeof fakeAws>;

const exported = (value: string) => ({ exportedEnvironmentVariables: [{ name: "CHANT_EXIT_CODE", value }] });
const runIdOf = (b: FakeBuild) => b.environment.environmentVariables.find((v) => v.name === "CHANT_CODEBUILD_RUN_ID")!.value;
const record = (id: string, status = "ok") => ({
  version: 1, id, op: "deploy", env: "prod", started: "2026-12-01T10:00:00.000Z", ended: "2026-12-01T10:01:00.000Z",
  status, labels: {}, outcomes: {}, phases: [{ name: "Apply", status, steps: [{ fn: "shellCmd", status: "ok", durationMs: 5 }] }],
});

function setup(aws: Fake, profile: Partial<AwsProfile> = {}, env: NodeJS.ProcessEnv = KEYS) {
  const ledger = memoryRunLedger();
  const stderr: string[] = [];
  const git: Record<string, string> = { "remote get-url origin": "git@github.com:acme/infra.git", "rev-parse HEAD": "0".repeat(40) };
  const runtime = createAwsOpRuntime({
    config: { aws: { profiles: { prod: { project: "ops", region: "eu-central-1", ...profile } }, defaultProfile: "prod" } } as ChantConfig,
    env,
    git: async (args) => git[args.join(" ")] ?? "",
    ledger,
    stderr: (c) => void stderr.push(c),
    tuning: { http: aws.http, pollMs: 2, patienceMs: 30 },
  });
  return { runtime, ledger, stderr };
}

const spec = (runId: string, over: Partial<RunMachineSpec> = {}): RunMachineSpec => ({
  run: { repo: REPO, op: "deploy", runId, startedAt: "2026-12-01T10:00:00.000Z" }, name: "chant-deploy-1", command: ["bash", "-c", "true"], env: {}, secretEnv: {}, ...over,
});
const host = (aws: Fake) => codeBuildRunMachines({ project: "ops", client: { http: aws.http, region: "eu-central-1", env: KEYS }, pollMs: 2, patienceMs: 30 });

describe("a run", () => {
  it("starts a build, follows its log a page at a time, and reads its exit code", async () => {
    const aws = fakeAws({ onStart: (b) => setTimeout(() => {
      b.events.push("[Container] Running command bash\n", "cloning", `${JSON.stringify(STEP)}\n`);
      setTimeout(() => { b.events.push(`${JSON.stringify(record(runIdOf(b)))}\n`); aws.end(b, "SUCCEEDED", exported("0")); }, 10);
    }, 10) });
    const { runtime, ledger, stderr } = setup(aws);
    const steps: StepRecord[] = [];
    const handle = await runtime.start(OP, { progress: (s) => void steps.push(s) });
    expect(await handle.result()).toMatchObject({ runId: handle.runId, state: "completed" });
    expect(steps).toEqual([STEP]);
    expect(stderr.join("")).toBe("aws: build ops:1 is BUILD\n[Container] Running command bash\ncloning\n");
    // The build could not push it, so this client did.
    expect(ledger.records.map((r) => r.id)).toEqual([handle.runId]);
    expect(await runtime.status("deploy")).toMatchObject({ state: "completed" });

    const { input, url, headers } = aws.calls.find((c) => c.op === "StartBuild")!;
    expect(url).toBe("https://codebuild.eu-central-1.amazonaws.com/");
    expect(headers.authorization).toContain("/eu-central-1/codebuild/aws4_request");
    expect(input).toMatchObject({ projectName: "ops", sourceTypeOverride: "NO_SOURCE", artifactsOverride: { type: "NO_ARTIFACTS" }, autoRetryLimitOverride: 0 });
    expect(input).not.toHaveProperty("imageOverride");
  });

  it("reads its result from the ledger when the log is off, in the project or the profile", async () => {
    for (const [logs, profile] of [[{ cloudWatchLogs: { status: "DISABLED" } }, {}], [undefined, { followLog: false }]] as const) {
      const aws = fakeAws({ onStart: (b) => { if (logs) b.logs = logs; } });
      const { runtime, ledger, stderr } = setup(aws, profile);
      const handle = await runtime.start(OP, {});
      ledger.records.push(record(handle.runId) as never);
      setTimeout(() => aws.end(aws.builds[0], "SUCCEEDED", exported("0")), 10);
      expect(await handle.result()).toMatchObject({ state: "completed" });
      expect(aws.calls.some((c) => c.op === "GetLogEvents")).toBe(false);
      expect(stderr.join("").includes("does not log to CloudWatch")).toBe(logs !== undefined);
    }
  });

  it("goes by the build's exit code when it could not push and nobody read its log", async () => {
    for (const [code, state] of [["0", "completed"], ["3", "gated"]] as const) {
      const aws = fakeAws();
      const { runtime } = setup(aws, { followLog: false });
      const handle = await runtime.start(OP, {});
      aws.end(aws.builds[0], code === "0" ? "SUCCEEDED" : "FAILED", exported(code));
      expect(await handle.result()).toMatchObject({ state });
    }
  });

  it("is running, busy and cancelled as CodeBuild has it", async () => {
    const aws = fakeAws();
    const { runtime } = setup(aws);
    const handle = await runtime.start(OP, {});
    expect(await runtime.status("deploy")).toMatchObject({ state: "running", runId: handle.runId });
    await expect(runtime.start(OP, {})).rejects.toThrow('machine ops:1 is running op "deploy"');
    await runtime.cancel("deploy", { force: true });
    expect(await handle.result()).toMatchObject({ state: "cancelled" });
    expect(aws.builds).toHaveLength(1);
    // The build is still listed, and no longer in the way.
    await expect(runtime.start(OP, {})).resolves.toMatchObject({ op: "deploy" });
  });

  it("whose build timed out is lost, and recorded once", async () => {
    const aws = fakeAws();
    const { runtime, ledger } = setup(aws);
    const handle = await runtime.start(OP, {});
    aws.end(aws.builds[0], "TIMED_OUT");
    expect(await handle.result()).toMatchObject({ state: "failed", failure: { code: "machine-lost", reason: expect.stringContaining("timeout of 60 minutes") } });
    await runtime.start(OP, {});
    expect(ledger.records).toHaveLength(1);
  });

  it("goes on through throttling, and says so when AWS refuses the client", async () => {
    const aws = fakeAws();
    const { runtime } = setup(aws, { followLog: false });
    const handle = await runtime.start(OP, {});
    aws.fail.push({ op: "BatchGetBuilds", status: 400, body: { __type: "ThrottlingException", message: "Rate exceeded" } });
    setTimeout(() => aws.fail.push({ op: "BatchGetBuilds", status: 400, body: { __type: "ExpiredTokenException", message: "expired" } }), 15);
    await expect(handle.result()).rejects.toThrow(/lost touch with machine ops:1 .*expired/);
  });
});

describe("one run at a time", () => {
  it("refuses the second of two starts that both saw nothing running", async () => {
    const aws = fakeAws();
    const both = await Promise.allSettled([host(aws).start(spec("a")), host(aws).start(spec("b"))]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.name).toBe("RunMachineExistsError");
    expect(aws.builds).toHaveLength(1);
  });

  it("stops the later of two builds when CodeBuild made both", async () => {
    const aws = fakeAws({ ignoreTokens: true });
    const both = await Promise.allSettled([host(aws).start(spec("a")), host(aws).start(spec("b"))]);
    expect(both.map((r) => (r.status === "rejected" ? r.reason.name : r.value.id))).toEqual(["ops:1", "RunMachineExistsError"]);
    expect(aws.builds.map((b) => b.buildStatus)).toEqual(["IN_PROGRESS", "STOPPED"]);
  });

  it("lets the next run start right after the last one, and another op beside it", async () => {
    const aws = fakeAws();
    await host(aws).start(spec("a"));
    const other = spec("c", { name: "chant-other-1" });
    await host(aws).start({ ...other, run: { ...other.run, op: "other" } });
    aws.end(aws.builds[0], "SUCCEEDED");
    await host(aws).start(spec("b"));
    expect(aws.builds.map(runIdOf)).toEqual(["a", "c", "b"]);
  });

  it("runs two shares of one wave together, and refuses a second run of the same share", async () => {
    const share = (runId: string, n: number) => {
      const s = spec(runId, { name: `chant-deploy-wave-1-share-${n}` });
      return { ...s, run: { ...s.run, unit: `wave-1-share-${n}` } };
    };
    const aws = fakeAws({ ignoreTokens: true });
    const both = await Promise.all([host(aws).start(share("a", 1)), host(aws).start(share("b", 2))]);
    expect(both.map((m) => m.run.unit)).toEqual(["wave-1-share-1", "wave-1-share-2"]);
    await expect(host(aws).start(share("c", 1))).rejects.toThrow('a machine named "chant-deploy-wave-1-share-1" already exists');
    // A whole-op run is a unit of its own too.
    await expect(host(aws).start(spec("d"))).resolves.toBeDefined();
    expect(aws.builds.map((b) => b.buildStatus)).toEqual(Array(3).fill("IN_PROGRESS"));
  });

  it("stops the later of two builds of one share when CodeBuild made both", async () => {
    const aws = fakeAws({ ignoreTokens: true });
    const s = spec("a", { name: "chant-deploy-wave-1-share-1" });
    const share = { ...s, run: { ...s.run, unit: "wave-1-share-1" } };
    const both = await Promise.allSettled([host(aws).start(share), host(aws).start({ ...share, run: { ...share.run, runId: "b" } })]);
    expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(aws.builds.map((b) => b.buildStatus)).toEqual(["IN_PROGRESS", "STOPPED"]);
  });

  it("asks again when AWS did not answer, and gets the same build", async () => {
    const aws = fakeAws();
    aws.fail.push({ op: "StartBuild", status: 503, body: { message: "unavailable" } });
    expect(await host(aws).start(spec("a"))).toMatchObject({ id: "ops:1" });
  });

  it("passes on a refusal that is about something else", async () => {
    const aws = fakeAws();
    aws.fail.push({ op: "StartBuild", status: 400, body: { __type: "InvalidInputException", message: "no such image" } });
    await expect(host(aws).start(spec("a"))).rejects.toThrow("codebuild StartBuild: no such image");
  });
});

describe("the list", () => {
  it("reads page after page until the builds are too old to be live, and skips builds of other kinds", async () => {
    const aws = fakeAws({ pageSize: 2 });
    const variables = (id: string) => Object.entries(runMetadata(spec(id).run)).map(([k, value]) => ({ name: `CHANT_CODEBUILD_${k.slice(6).replace("-", "_").toUpperCase()}`, value }));
    const old = { startTime: NOW() - 50 * 3600, buildStatus: "SUCCEEDED", buildComplete: true };
    aws.add({ projectName: "ops", environmentVariablesOverride: variables("too-old") }, old);
    aws.add({ projectName: "ops" }, old);
    aws.add({ projectName: "ops" }, old);
    aws.add({ projectName: "ops" }, old);
    aws.add({ projectName: "ops", environmentVariablesOverride: variables("queued-long") }, { startTime: NOW() - 40 * 3600, currentPhase: "QUEUED" });
    aws.add({ projectName: "ops", environmentVariablesOverride: variables("ended") }, { buildStatus: "SUCCEEDED", buildComplete: true });
    aws.add({ projectName: "ops" });
    aws.add({ projectName: "ops", environmentVariablesOverride: variables("live") });
    const list = await host(aws).list();
    expect(list.map((m) => [m.run.runId, m.exit])).toEqual([["live", undefined], ["ended", { kind: "exited", exitCode: 0 }], ["queued-long", undefined]]);
    expect(list[0].run).toEqual(spec("live").run);
    // A page whose oldest build is out of the window is the last one read.
    expect(aws.calls.filter((c) => c.op === "ListBuildsForProject")).toHaveLength(3);
    expect(aws.calls.every((c) => !("sortOrder" in c.input))).toBe(true);
  });
});

describe("how a build ended", () => {
  const ended = (buildStatus: string, over: Partial<Build> = {}): Build => ({ id: "ops:1", buildStatus, buildComplete: true, timeoutInMinutes: 30, phases: [{ phaseType: "BUILD", phaseStatus: buildStatus }], ...over });
  const context = (phaseType: string, message: string) => ({ phases: [{ phaseType, phaseStatus: "FAILED", contexts: [{ statusCode: "X", message }] }] });

  it.each<[string, Build, unknown]>([
    ["still going", ended("IN_PROGRESS", { buildComplete: false }), undefined],
    ["the exported code", ended("FAILED", exported("3")), { kind: "exited", exitCode: 3 }],
    ["the code in the failed command's message", ended("FAILED", context("BUILD", 'Error while executing command: ( exit "$CHANT_EXIT_CODE" ). Reason: exit status 3')), { kind: "exited", exitCode: 3 }],
    ["an empty export", ended("STOPPED", exported("")), { kind: "stopped" }],
    ["stopped", ended("STOPPED"), { kind: "stopped" }],
    ["succeeded with nothing exported", ended("SUCCEEDED"), { kind: "exited", exitCode: 0 }],
    ["timed out", ended("TIMED_OUT"), { kind: "lost", reason: "the build reached its timeout of 30 minutes" }],
    ["faulted in the build", ended("FAULT", context("BUILD", "Build container found dead")), { kind: "lost", reason: "BUILD FAILED: Build container found dead" }],
    ["never got to the build", ended("FAILED", context("DOWNLOAD_SOURCE", "Secrets Manager can't find\n the secret")), { kind: "exited", exitCode: 125, reason: "DOWNLOAD_SOURCE FAILED: Secrets Manager can't find the secret" }],
    ["timed out, as CodeBuild reports it", ended("FAILED", { exportedEnvironmentVariables: [{ name: "CHANT_EXIT_CODE", value: "" }], phases: [{ phaseType: "BUILD", phaseStatus: "TIMED_OUT", contexts: [{ statusCode: "BUILD_TIMED_OUT", message: "Build has timed out." }] }] }), { kind: "lost", reason: "the build reached its timeout of 30 minutes" }],
    ["timed out in the queue", ended("TIMED_OUT", { phases: [{ phaseType: "QUEUED", phaseStatus: "TIMED_OUT" }] }), { kind: "exited", exitCode: 125, reason: "QUEUED TIMED_OUT" }],
  ])("%s", (_name, build, exit) => expect(buildExit(build)).toEqual(exit));
});

describe("the buildspec", () => {
  it("runs a script with any characters in it, and fails as it failed", () => {
    const script = `printf '%s|' "it's" 'a: "b"' "\${X:-none}" "\${CHANT_ENTRYPOINT:-unset}"\n# é #\nexit 3`;
    const { env, phases } = JSON.parse(runBuildspec(["bash", "-c", script]));
    expect(env["exported-variables"]).toEqual(["CHANT_EXIT_CODE"]);
    // CodeBuild hangs on a shell variable with several lines in it when it goes on to the next command.
    expect(phases.build.commands[0]).not.toMatch(/(^|;\s*)\w+=/);
    // One shell for all commands, as buildspec 0.2 has it.
    const run = `${phases.build.commands[0]}\necho "code $CHANT_EXIT_CODE"\n${phases.build.commands[1]}`;
    let out = "", code = 0;
    try { out = execFileSync("bash", ["-c", run], { env: { PATH: process.env.PATH, ...env.variables }, encoding: "utf8" }); }
    catch (err) { ({ stdout: out, status: code } = err as { stdout: string; status: number }); }
    expect(out).toBe(`it's|a: "b"|none|unset|code 3\n`);
    expect(code).toBe(3);
  });
});

describe("secrets", () => {
  it("go to the build by their name in the account and never by value", async () => {
    const aws = fakeAws();
    const { runtime, stderr } = setup(
      aws,
      { gitToken: { secretsManager: "chant/git:token" }, secrets: { API_KEY: { parameterStore: "/ops/api-key" } }, env: { STAGE: "prod" } },
      { ...KEYS, CHANT_GIT_TOKEN: "ghp_client" },
    );
    await runtime.start(OP, {});
    const { input } = aws.calls.find((c) => c.op === "StartBuild")!;
    expect(input.environmentVariablesOverride).toEqual(expect.arrayContaining([
      { name: "CHANT_GIT_TOKEN", value: "chant/git:token", type: "SECRETS_MANAGER" },
      { name: "API_KEY", value: "/ops/api-key", type: "PARAMETER_STORE" },
      { name: "STAGE", value: "prod", type: "PLAINTEXT" },
    ]));
    expect(JSON.stringify(aws.calls)).not.toContain("ghp_client");
    expect(stderr.join("")).not.toContain("not sent");
  });

  it("that write to the forge stay out of a build of an unmerged commit, which gets the read token the profile stores", async () => {
    const aws = fakeAws();
    const { runtime } = setup(
      aws,
      { gitToken: { secretsManager: "chant/git:token" }, secrets: { API_KEY: { parameterStore: "/ops/api-key" }, CHANT_GIT_READ_TOKEN: { secretsManager: "chant/git:read" } } },
      { ...KEYS },
    );
    await runtime.start(OP, { command: { unit: "wave-1-share-1", line: "chant run wave", change: { commit: "f".repeat(40), ref: "refs/pull/7/head" } } });
    const sent = (aws.calls.find((c) => c.op === "StartBuild")!.input as { environmentVariablesOverride: { name: string }[] }).environmentVariablesOverride.map((v) => v.name);
    expect(sent).toEqual(expect.arrayContaining(["API_KEY", "CHANT_GIT_READ_TOKEN"]));
    expect(sent).not.toContain("CHANT_GIT_TOKEN");
  });

  it("that only this machine has stay here, and the run says so", async () => {
    const aws = fakeAws();
    const { runtime, stderr } = setup(aws, {}, { ...KEYS, CHANT_GIT_TOKEN: "ghp_client" });
    await runtime.start(OP, {});
    expect(JSON.stringify(aws.calls)).not.toContain("ghp_client");
    expect(aws.builds[0].environment.environmentVariables.map((v) => v.name)).not.toContain("CHANT_GIT_TOKEN");
    expect(stderr.join("")).toContain("CHANT_GIT_TOKEN is set on this machine and is not sent to CodeBuild");
    expect(stderr.join("")).not.toContain("ghp_client");
  });
});

describe("the profile", () => {
  const parse = (profile: unknown) => awsConfigSchema.safeParse({ profiles: { a: profile } }).success;

  it("is on the plugin, validated, and never falls back to another", () => {
    expect(awsPlugin.opRuntime?.name).toBe("aws");
    expect(awsPlugin.configSchema).toBe(awsConfigSchema);
    expect(parse({ project: "ops", gitToken: { secretsManager: "x" }, timeoutMinutes: 2160 })).toBe(true);
    expect(parse({ project: "ops", gitToken: { env: "GITHUB_TOKEN" } })).toBe(false);
    expect(parse({ project: "ops", timeoutMinutes: 4 })).toBe(false);
    expect(parse({ project: "ops", env: { CODEBUILD_X: "1" } })).toBe(false);
    const aws = { profiles: { a: { project: "ops" } }, defaultProfile: "a" };
    expect(resolveAwsProfile({ aws })).toBe(aws.profiles.a);
    expect(() => resolveAwsProfile({ aws }, "b")).toThrow('no profile "b"');
    expect(() => resolveAwsProfile({})).toThrow("Declare aws.profiles");
  });

  it("accepts the member every workspace kind of this lexicon writes", () => {
    const { kinds } = JSON.parse(readFileSync(new URL("../../workspace-kinds.json", import.meta.url), "utf8")) as { kinds: Array<{ name: string; graph: { config: unknown } }> };
    for (const { name, graph } of kinds) expect(awsConfigSchema.safeParse(graph.config).success, name).toBe(true);
  });

  it("needs a region and one meaning for each variable", () => {
    expect(() => awsRunTarget({ project: "ops" }, {})).toThrow("no region");
    expect(() => awsRunTarget({ project: "ops" }, { AWS_REGION: "eu-west-1" })).not.toThrow();
    expect(() => awsRunTarget({ project: "ops", region: "x", env: { K: "1" }, secrets: { K: { parameterStore: "k" } } }, {})).toThrow("names K under env and as a secret");
  });

  it("overrides the project's image, size and timeouts", async () => {
    const started = async (image: string) => {
      const aws = fakeAws();
      await setup(aws, { image, computeType: "BUILD_GENERAL1_MEDIUM", timeoutMinutes: 30, queuedTimeoutMinutes: 10 }).runtime.start(OP, {});
      return aws.calls.find((c) => c.op === "StartBuild")!.input;
    };
    expect(await started("aws/codebuild/standard:7.0")).toMatchObject({ imagePullCredentialsTypeOverride: "CODEBUILD", computeTypeOverride: "BUILD_GENERAL1_MEDIUM", timeoutInMinutesOverride: 30, queuedTimeoutInMinutesOverride: 10 });
    expect(await started("node:22-bookworm")).toMatchObject({ imagePullCredentialsTypeOverride: "SERVICE_ROLE" });
  });
});
