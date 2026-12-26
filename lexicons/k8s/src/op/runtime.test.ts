/**
 * `chant run --on k8s` over the real API client and a cluster in memory: a
 * request layer that keeps Jobs, pods and Secrets, and does what the Job
 * controller does where a test needs it.
 */

import { describe, expect, test } from "vitest";
import type { ChantConfig } from "@intentius/chant/config";
import type { OpConfig, StepRecord } from "@intentius/chant/op";
import { memoryRunLedger } from "@intentius/chant/op/host/fake";
import { createK8sClient, type K8sObject } from "@intentius/chant-k8s-client";
import { apiResourceList, fakeKubeconfig, fakeRequestLayer, fakeWatchStream, statusBody, type FakeResponse } from "@intentius/chant-k8s-client/testing";
import { STOP_ANNOTATION } from "./run-job";
import { logJoiner } from "./job-host";
import { createK8sOpRuntime, resolveRunProfile, type K8sOpRuntimeOptions } from "./runtime";

const OP = { name: "deploy", overview: "Deploy", phases: [], labels: { Env: "prod" } } as unknown as OpConfig;
const STEP: StepRecord = { phase: "Apply", fn: "shellCmd", status: "ok", durationMs: 5 };
const CONFIG = {
  k8s: {
    profiles: {
      prod: { context: "test-context", run: { namespace: "runs", image: "node:22-bookworm", serviceAccount: "prod-apply" } },
      reads: { context: "test-context" },
    },
    defaultProfile: "prod",
  },
} as ChantConfig;

const record = (id: string) => ({
  version: 1, id, op: "deploy", env: "prod", started: "2026-12-01T10:00:00.000Z", ended: "2026-12-01T10:01:00.000Z",
  status: "ok", labels: {}, outcomes: {}, phases: [{ name: "Apply", status: "ok", steps: [{ fn: "shellCmd", status: "ok", durationMs: 5 }] }],
});

type Stored = K8sObject & { metadata: NonNullable<K8sObject["metadata"]> };

function cluster(over: (req: { method: string; path: string }) => FakeResponse | undefined = () => undefined) {
  const store = { jobs: new Map<string, Stored>(), pods: new Map<string, Stored>(), secrets: new Map<string, Stored>(), events: new Map<string, Stored>() };
  const logs: Array<{ sinceTime?: string; stream: ReturnType<typeof fakeWatchStream> }> = [];
  let uid = 0;
  const layer = fakeRequestLayer((req) => {
    const custom = over(req);
    if (custom) return custom;
    if (req.path === "/api/v1") {
      return { body: apiResourceList("v1", [{ name: "pods", kind: "Pod" }, { name: "secrets", kind: "Secret" }, { name: "events", kind: "Event" }]) };
    }
    if (req.path === "/apis/batch/v1") return { body: apiResourceList("batch/v1", [{ name: "jobs", kind: "Job" }]) };
    const m = /^\/(?:api\/v1|apis\/batch\/v1)\/namespaces\/runs\/(jobs|pods|secrets|events)(?:\/([^/]+))?(\/log)?$/.exec(req.path);
    if (!m) return { status: 404, body: statusBody(404, "NotFound", `${req.path} not found`) };
    const kind = store[m[1] as keyof typeof store];
    const name = m[2];
    if (m[3]) {
      const stream = fakeWatchStream();
      logs.push({ sinceTime: req.query.sinceTime, stream });
      return { stream };
    }
    if (req.method === "POST") {
      const object = JSON.parse(String(req.body)) as Stored;
      if (kind.has(object.metadata.name!)) return { status: 409, body: statusBody(409, "AlreadyExists", "exists") };
      object.metadata.uid = `u-${++uid}`;
      kind.set(object.metadata.name!, object);
      return { status: 201, body: object };
    }
    if (!name) return { body: { items: [...kind.values()] } };
    const object = kind.get(name);
    if (!object) return { status: 404, body: statusBody(404, "NotFound", `${name} not found`) };
    if (req.method === "DELETE") kind.delete(name);
    if (req.method === "PATCH") {
      const patch = JSON.parse(String(req.body)) as Stored;
      object.metadata.annotations = { ...object.metadata.annotations, ...patch.metadata.annotations };
      object.spec = { ...(object.spec as object), ...(patch.spec as object) };
    }
    return { body: object };
  });
  const job = () => [...store.jobs.values()][0];
  /** The Job controller and the kubelet: a pod for the Job, in this state. */
  const setPod = (state: object | undefined, status: object = {}, metadata: object = {}) => {
    const { name, annotations } = job().metadata;
    store.pods.set("p", {
      metadata: { name: "p", labels: { "job-name": name! }, annotations, ...metadata },
      status: { phase: "Running", ...(state ? { containerStatuses: [{ name: "run", state }] } : {}), ...status },
    });
  };
  return { store, layer, logs, job, setPod };
}

function setup(over?: Parameters<typeof cluster>[0], opts: Partial<K8sOpRuntimeOptions> = {}) {
  const c = cluster(over);
  const ledger = memoryRunLedger();
  const stderr: string[] = [];
  const contexts: string[] = [];
  const git: Record<string, string> = {
    "remote get-url origin": "git@github.com:acme/infra.git",
    "rev-parse HEAD": "0123456789abcdef0123456789abcdef01234567",
    "rev-parse --show-prefix": "",
    "status --porcelain --untracked-files=no": "",
  };
  const client = () => createK8sOpRuntime({
    config: CONFIG,
    env: { CHANT_GIT_TOKEN: "s3cret" },
    git: async (args) => git[args.join(" ")],
    ledger,
    stderr: (s) => void stderr.push(s),
    outputDrainMs: 200,
    pollMs: 5,
    connect: async (context) => {
      contexts.push(context);
      return createK8sClient({ kubeconfig: fakeKubeconfig(), context, requestLayer: c.layer });
    },
    ...opts,
  });
  return { ...c, ledger, stderr, contexts, client, runtime: client() };
}

const at = (second: number, text: string) => `2026-12-01T10:00:${String(second).padStart(2, "0")}.123456789Z ${text}`;

describe("a run on Kubernetes", () => {
  test("makes a Job and its Secret, follows the log over a dropped connection, reads the exit and removes the Job", async () => {
    const { runtime, store, logs, job, setPod, stderr, ledger, contexts, layer } = setup();
    const steps: StepRecord[] = [];
    const handle = await runtime.start(OP, { env: "prod", progress: (s) => void steps.push(s) });
    expect(contexts).toEqual(["test-context"]);
    expect(job().spec).toMatchObject({ backoffLimit: 0, template: { spec: { serviceAccountName: "prod-apply", restartPolicy: "Never" } } });
    const [secret] = [...store.secrets.values()];
    expect(secret).toMatchObject({ stringData: { CHANT_GIT_TOKEN: "s3cret" }, metadata: { ownerReferences: [{ kind: "Job", uid: job().metadata.uid }] } });

    setPod({ running: {} });
    await expect.poll(() => logs.length).toBe(1);
    logs[0].stream.push(`${at(1, "cloning")}\n${at(1, "cloning")}\n${at(2, JSON.stringify(STEP))}\n${at(3, "half a li")}`);
    logs[0].stream.close();
    await expect.poll(() => logs.length).toBe(2);
    expect(steps).toEqual([STEP]);
    // The second connection starts at the last whole second and brings its lines again.
    expect(logs[1].sinceTime).toBe("2026-12-01T10:00:03Z");
    const rec = record(handle.runId);
    ledger.records.push(rec as never);
    logs[1].stream.push(`${at(3, "half a li")}\n${at(4, JSON.stringify(rec))}\n`);
    logs[1].stream.close();
    setPod({ terminated: { exitCode: 0, reason: "Completed" } }, { phase: "Succeeded" });
    await expect.poll(() => logs.length).toBeGreaterThan(2);
    logs.at(-1)!.stream.close();

    expect(await handle.result()).toMatchObject({ state: "completed", runId: handle.runId });
    expect(steps).toEqual([STEP]);
    expect(stderr.filter((l) => l === "cloning\n")).toHaveLength(2);
    expect(stderr.filter((l) => l === "half a li\n")).toHaveLength(1);
    expect(store.jobs.size).toBe(0);
    const del = layer.requests.find((r) => r.method === "DELETE")!;
    expect(JSON.parse(String(del.body))).toMatchObject({ propagationPolicy: "Background", preconditions: { uid: "u-1" } });
  });

  test("refuses a second run of the op, also when both start at once", async () => {
    const { runtime, client } = setup();
    const { runId } = await runtime.start(OP, {});
    await expect(client().start(OP, {})).rejects.toThrow(new RegExp(`machine runs/chant-deploy-[0-9a-f]{8} is running op "deploy" \\(run ${runId}\\)`));

    const race = setup();
    const both = await Promise.allSettled([race.client().start(OP, {}), race.client().start(OP, {})]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toContain('is running op "deploy"');
  });

  test("a stop from another client is a deadline already past, and the run ends as cancelled", async () => {
    const { runtime, client, job, setPod } = setup();
    const handle = await runtime.start(OP, {});
    setPod({ running: {} });
    await client().cancel("deploy", {} as never);
    expect(job().spec).toMatchObject({ activeDeadlineSeconds: 1 });
    expect(job().metadata.annotations).toMatchObject({ [STOP_ANNOTATION]: "true", "chant/run-op": "deploy" });
    setPod({ terminated: { exitCode: 143, reason: "Error" } }, {}, { deletionTimestamp: new Date().toISOString() });
    expect(await handle.result()).toMatchObject({ state: "cancelled" });
  });

  test("a deleted pod is a lost machine, and is recorded", async () => {
    const { runtime, store, job, setPod, ledger } = setup();
    const handle = await runtime.start(OP, {});
    setPod({ running: {} });
    await new Promise((r) => setTimeout(r, 20));
    store.pods.clear();
    job().status = { conditions: [{ type: "Failed", status: "True", reason: "BackoffLimitExceeded" }] };
    expect(await handle.result()).toMatchObject({ state: "failed", failure: { code: "machine-lost", reason: expect.stringContaining("its pod was deleted") } });
    expect(ledger.records).toMatchObject([{ id: handle.runId, status: "fail" }]);
    expect(store.jobs.size).toBe(0);
  });

  test("says why no pod comes, and gives up on one that never starts", async () => {
    const { runtime, store, job, stderr } = setup(undefined, { startTimeoutMs: 100 });
    const handle = await runtime.start(OP, {});
    store.events.set("e", {
      type: "Warning", reason: "FailedCreate", message: 'serviceaccount "prod-apply" not found',
      metadata: { name: "e" }, involvedObject: { uid: job().metadata.uid },
    });
    const status = await handle.result();
    expect(status.failure?.reason).toContain('did not start within 0 s: FailedCreate: serviceaccount "prod-apply" not found');
    expect(stderr.join("")).toContain('k8s: waiting for the run\'s container: FailedCreate: serviceaccount "prod-apply" not found\n');
    expect(store.jobs.size).toBe(0);
  });

  test("leaves no Job behind when its Secret is refused", async () => {
    const { runtime, store } = setup((req) =>
      req.method === "POST" && req.path.endsWith("/secrets") ? { status: 403, body: statusBody(403, "Forbidden", "no secrets for you") } : undefined,
    );
    await expect(runtime.start(OP, {})).rejects.toThrow("no secrets for you");
    expect(store.jobs.size).toBe(0);
  });

  test("a client that died is answered for by the Job", async () => {
    const { runtime, client, setPod } = setup();
    const { runId } = await runtime.start(OP, {});
    expect(await client().status("deploy")).toMatchObject({ runId, state: "running" });
    setPod({ terminated: { exitCode: 137, reason: "OOMKilled" } }, { phase: "Failed" });
    expect(await client().status("deploy")).toMatchObject({ state: "failed", failure: { reason: expect.stringContaining("OOMKilled") } });
  });

  test("a cluster that stops answering for a moment is asked again", async () => {
    let failures = 3;
    const { runtime, setPod } = setup((req) =>
      req.method === "GET" && req.path.endsWith("/pods") && failures > 0 && failures-- < 3 ? { status: 503, body: statusBody(503, "ServiceUnavailable", "later") } : undefined,
    );
    const handle = await runtime.start(OP, {});
    setPod({ terminated: { exitCode: 125, reason: "Error" } }, { phase: "Failed" });
    expect(await handle.result()).toMatchObject({ failure: { code: "setup-failed" } });
  });
});

describe("logJoiner", () => {
  const from = async function* (...pieces: string[]) { yield* pieces; };

  test("leaves out what it has, by line and count, and keeps a new line of the same second", async () => {
    const out: string[] = [];
    const log = logJoiner((c) => void out.push(c));
    expect(log.sinceTime()).toBeUndefined();
    await log.read(from(`${at(1, "a")}\n${at(2, "b")}\n${at(2, "b")}\n`, at(2, "cut").slice(0, -1)));
    expect(log.sinceTime()).toBe("2026-12-01T10:00:02Z");
    await log.read(from(`${at(2, "b")}\n${at(2, "b")}\n${at(2, "cut")}\n${at(2, "b")}\n`));
    log.finish();
    expect(out).toEqual(["a\n", "b\n", "b\n", "cut\n", "b\n"]);
  });

  test("passes on a line without a timestamp, and a last one without a newline", async () => {
    const out: string[] = [];
    const log = logJoiner((c) => void out.push(c));
    await log.read(from("failed to watch file\n", at(1, "end")));
    log.finish();
    expect(out).toEqual(["failed to watch file\n", "end\n"]);
  });
});

describe("resolveRunProfile", () => {
  test("takes the named profile, else the default, and never the current context", () => {
    expect(resolveRunProfile(CONFIG.k8s)).toMatchObject({ name: "prod", context: "test-context", run: { namespace: "runs" } });
    expect(() => resolveRunProfile(CONFIG.k8s, "prd")).toThrow('no profile "prd" under k8s.profiles');
    expect(() => resolveRunProfile(CONFIG.k8s, "reads")).toThrow('profile "reads" has no `run` block');
    expect(() => resolveRunProfile({}, undefined)).toThrow("set k8s.defaultProfile");
  });
});
