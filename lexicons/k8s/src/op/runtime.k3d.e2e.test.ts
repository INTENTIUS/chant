/**
 * `chant run --on k8s` against a real API server and a real kubelet (#5718).
 *
 * Skipped unless `CHANT_K3D_CONTEXT` names a kubeconfig context, such as the
 * one `k3d cluster create chant-e2e` writes (`k3d-chant-e2e`). The pods clone
 * from a `git daemon` this test starts, which they reach as
 * `host.k3d.internal`. Each run of the test has a namespace of its own and
 * deletes it afterwards. The first one pulls `node:22-bookworm`.
 *
 * `chant` is a stand-in committed to the repository's `node_modules/.bin`, as
 * in core's entrypoint test: it prints what chant prints and commits a run
 * record. The op's name says what it does.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChantConfig } from "@intentius/chant/config";
import type { OpConfig, StepRecord } from "@intentius/chant/op";
import type { K8sRunProfile } from "../config";
import { createK8sOpRuntime } from "./runtime";

const context = process.env.CHANT_K3D_CONTEXT;
const ns = `chant-runs-${Math.random().toString(36).slice(2, 8)}`;

const CHANT = `#!/usr/bin/env bash
set -euo pipefail
op=$2
step() { echo '{"phase":"Apply","fn":"'"$1"'","status":"ok","durationMs":5}'; }
record() {
  local line idx parent blob
  line='{"version":1,"id":"'"$CHANT_HOSTED_RUN_ID"'","op":"'"$op"'","env":"local","started":"2026-12-01T10:00:00.000Z","ended":"2026-12-01T10:01:00.000Z","status":"'"$1"'","labels":{},"outcomes":{},"phases":[]}'
  parent=$(git rev-parse -q --verify refs/heads/chant/lifecycle || true)
  idx="$(git rev-parse --git-dir)/fake-index"; export GIT_INDEX_FILE="$idx"
  if [ -n "$parent" ]; then git read-tree "$parent"; else git read-tree --empty; fi
  blob=$({ git show "$parent:local/runs__$op.jsonl" 2>/dev/null || true; echo "$line"; } | git hash-object -w --stdin)
  git update-index --add --cacheinfo "100644,$blob,local/runs__$op.jsonl"
  git update-ref refs/heads/chant/lifecycle "$(git -c user.name=t -c user.email=t@example.com commit-tree "$(git write-tree)" \${parent:+-p "$parent"} -m run)"
  unset GIT_INDEX_FILE
  echo "$line"
}
case "$op" in
  deploy)
    echo "token: $(cut -d. -f2 /var/run/secrets/chant/aws | base64 -d 2>/dev/null || true)" >&2
    echo "git token: \${CHANT_GIT_TOKEN:-none}, region: \${REGION:-none}" >&2
    step first; sleep 4
    printf '%040000d\\n' 7 >&2
    for i in $(seq 1 300); do echo "line $i"; done >&2
    step second; record ok;;
  slow) trap 'record fail; exit 1' TERM; echo waiting >&2; while :; do sleep 0.2; done;;
  deaf) trap '' TERM; echo waiting >&2; while :; do sleep 0.2; done;;
  hungry) node -e 'const a = []; for (;;) a.push(Buffer.alloc(1e7, 1))'; echo "node ended with $?" >&2; exit 1;;
esac
`;

const op = (name: string) => ({ name, overview: name, phases: [] }) as unknown as OpConfig;

async function until(what: () => boolean, ms = 90_000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

describe.skipIf(!context)("chant run --on k8s on k3d (#5718)", () => {
  let root: string;
  let port: number;
  let daemon: ChildProcess;

  const kubectl = (...args: string[]): string => execFileSync("kubectl", ["--context", context!, "-n", ns, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = (kind: string): any[] => JSON.parse(kubectl("get", kind, "-l", "chant/op-run=true", "-o", "json")).items;
  const recorded = (name: string): Array<{ id: string; status: string }> => {
    try {
      return git(join(root, "infra.git"), "show", `chant/lifecycle:local/runs__${name}.jsonl`).trim().split("\n").map((l) => JSON.parse(l) as { id: string; status: string });
    } catch {
      return [];
    }
  };

  /** A client: a process of its own, as far as the runtime can tell. */
  function client(run: Partial<K8sRunProfile> = {}, startTimeoutMs?: number) {
    const stderr: string[] = [];
    const runtime = createK8sOpRuntime({
      cwd: join(root, "laptop"),
      env: { ...process.env, CHANT_GIT_TOKEN: "s3cret" },
      stderr: (s) => void stderr.push(s),
      pollMs: 500,
      startTimeoutMs,
      config: {
        k8s: {
          profiles: {
            k3d: {
              context: context!,
              run: {
                namespace: ns,
                serviceAccount: "runner",
                image: "node:22-bookworm",
                repo: `git://host.k3d.internal:${port}/infra.git`,
                resources: { requests: { memory: "128Mi", "ephemeral-storage": "256Mi" } },
                tokens: [{ name: "aws", audience: "sts.amazonaws.com" }],
                env: { REGION: "eu-west-1" },
                ...run,
              },
            },
          },
          defaultProfile: "k3d",
        },
      } as ChantConfig,
    });
    return { runtime, stderr };
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "chant-5718-"));
    execFileSync("git", ["init", "--quiet", "--bare", "infra.git"], { cwd: root });
    port = await new Promise((done) => {
      const probe = createServer().listen(0, () => {
        const { port: free } = probe.address() as { port: number };
        probe.close(() => done(free));
      });
    });
    daemon = spawn("git", ["daemon", "--reuseaddr", "--export-all", "--enable=receive-pack", `--base-path=${root}`, `--port=${port}`, root], { stdio: "ignore", detached: true });

    const laptop = join(root, "laptop");
    git(root, "clone", "--quiet", join(root, "infra.git"), "laptop");
    mkdirSync(join(laptop, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(laptop, "node_modules", ".bin", "chant"), CHANT);
    chmodSync(join(laptop, "node_modules", ".bin", "chant"), 0o755);
    git(laptop, "add", "--force", ".");
    git(laptop, "commit", "--quiet", "-m", "project");
    git(laptop, "push", "--quiet", "origin", "HEAD:main");

    kubectl("create", "namespace", ns);
    kubectl("create", "serviceaccount", "runner");
  }, 60_000);

  afterAll(() => {
    if (daemon?.pid) process.kill(-daemon.pid, "SIGKILL");
    if (root) rmSync(root, { recursive: true, force: true });
    execFileSync("kubectl", ["--context", context!, "delete", "namespace", ns, "--wait=false", "--ignore-not-found"]);
  });

  test("runs an op as a Job, live, with its identity and its record, and removes it", async () => {
    const { runtime, stderr } = client();
    const steps: StepRecord[] = [];
    let ended = false;
    let liveSteps = 0;
    const handle = await runtime.start(op("deploy"), { progress: (s) => { steps.push(s); if (!ended && items("jobs")[0]?.status.active) liveSteps++; } });
    const [job] = items("jobs");
    expect(job.spec).toMatchObject({ backoffLimit: 0, activeDeadlineSeconds: 7200, ttlSecondsAfterFinished: 86400 });
    expect(job.spec.template.spec).toMatchObject({ restartPolicy: "Never", serviceAccountName: "runner", terminationGracePeriodSeconds: 60 });
    expect(items("secrets")).toHaveLength(1);

    const status = await handle.result();
    ended = true;
    expect(status).toMatchObject({ state: "completed", runId: handle.runId });
    expect(steps.map((s) => s.fn)).toEqual(["first", "second"]);
    expect(liveSteps).toBeGreaterThan(0);
    expect(recorded("deploy")).toMatchObject([{ id: handle.runId, status: "ok" }]);

    const lines = stderr.join("").split("\n");
    const token = JSON.parse(/^token: (\{.*)$/m.exec(lines.join("\n"))![1].replace(/[^}]*$/, "")) as { aud: string[]; sub: string };
    expect(token).toMatchObject({ aud: ["sts.amazonaws.com"], sub: `system:serviceaccount:${ns}:runner` });
    expect(lines).toContain("git token: s3cret, region: eu-west-1");
    // Longer than the 16 KiB the container runtime writes a line in.
    expect(lines).toContain("7".padStart(40_000, "0"));
    expect(lines.filter((l) => /^line \d+$/.test(l))).toEqual(Array.from({ length: 300 }, (_, i) => `line ${i + 1}`));

    expect(items("jobs")).toHaveLength(0);
    await until(() => items("pods").length === 0 && items("secrets").length === 0);
  }, 180_000);

  test("refuses a second run, and another client's stop still leaves a record", async () => {
    const { runtime, stderr } = client();
    const handle = await runtime.start(op("slow"), {});
    await until(() => stderr.includes("waiting\n"));
    const other = client().runtime;
    await expect(other.start(op("slow"), {})).rejects.toThrow(`is running op "slow" (run ${handle.runId})`);
    expect(await other.status("slow")).toMatchObject({ state: "running", runId: handle.runId });
    await other.cancel("slow", {} as never);
    expect(await handle.result()).toMatchObject({ runId: handle.runId });
    expect(recorded("slow")).toMatchObject([{ id: handle.runId, status: "fail" }]);
    expect(items("jobs")).toHaveLength(0);
  }, 180_000);

  test("a stop before the container started is a cancelled run", async () => {
    const { runtime } = client({ image: "registry.invalid/none:1" });
    const handle = await runtime.start(op("slow"), {});
    await runtime.cancel("slow", {} as never);
    expect(await handle.result()).toMatchObject({ state: "cancelled" });
  }, 120_000);

  test("a pod deleted underneath is lost, is recorded, and is not started again", async () => {
    const { runtime, stderr } = client();
    const handle = await runtime.start(op("deaf"), {});
    await until(() => stderr.includes("waiting\n"));
    kubectl("delete", "pod", "-l", "chant/op-run=true", "--grace-period=0", "--force");
    expect(await handle.result()).toMatchObject({ state: "failed", failure: { code: "machine-lost" } });
    expect(recorded("deaf")).toMatchObject([{ id: handle.runId, status: "fail" }]);
    expect(items("jobs")).toHaveLength(0);
  }, 180_000);

  test("a run past its deadline records itself in the grace period", async () => {
    const { runtime, stderr } = client({ deadlineSeconds: 15 });
    const handle = await runtime.start(op("slow"), {});
    expect(await handle.result()).toMatchObject({ state: "failed" });
    expect(stderr).toContain("waiting\n");
    expect(recorded("slow").at(-1)).toMatchObject({ id: handle.runId, status: "fail" });
  }, 180_000);

  test("names an out-of-memory kill", async () => {
    const { runtime } = client({ resources: { limits: { memory: "200Mi" } } });
    const status = await (await runtime.start(op("hungry"), {})).result();
    expect(status).toMatchObject({ state: "failed", failure: { exitCode: 137, reason: expect.stringContaining("OOMKilled") } });
  }, 180_000);

  test("says why no pod comes", async () => {
    const { runtime, stderr } = client({ serviceAccount: "nobody" }, 10_000);
    const status = await (await runtime.start(op("deploy"), {})).result();
    expect(status.failure?.reason).toMatch(/did not start within 10 s: FailedCreate: .*serviceaccount "nobody" not found/);
    expect(stderr.join("")).toContain("waiting for the run's container: FailedCreate");
    expect(items("jobs")).toHaveLength(0);
  }, 120_000);
});
