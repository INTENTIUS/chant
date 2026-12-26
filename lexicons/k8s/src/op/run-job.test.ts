/** The Job of one op run: its manifest, and every way it can have ended. */

import { describe, expect, test } from "vitest";
import type { K8sObject } from "@intentius/chant-k8s-client";
import type { RunMachineSpec } from "@intentius/chant/op/host";
import { runExit, runJobManifest, runSecretManifest, STOP_ANNOTATION, waitingReason } from "./run-job";

const RUN = { repo: "https://github.com/acme/infra.git", op: "deploy", runId: "r-1", startedAt: "2026-12-01T10:00:00.000Z" };
const SPEC: RunMachineSpec = {
  run: RUN,
  name: "chant-deploy-0a1b2c3d",
  command: ["bash", "-c", 'echo "$HOME" $(git rev-parse HEAD) $$'],
  env: { REGION: "eu-west-1", ODD: "$(REGION)" },
  secretEnv: { CHANT_GIT_TOKEN: "s3cret" },
};
const PROFILE = { namespace: "chant-runs", image: "node:22-bookworm" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const specOf = (job: K8sObject) => job.spec as any;

describe("runJobManifest", () => {
  test("runs once, with a deadline, a grace period and requests", () => {
    const job = runJobManifest(SPEC, PROFILE, "secret-1");
    expect(job).toMatchObject({
      apiVersion: "batch/v1",
      kind: "Job",
      metadata: {
        name: "chant-deploy-0a1b2c3d",
        namespace: "chant-runs",
        labels: { "chant/op-run": "true" },
        annotations: { "chant/run-repo": RUN.repo, "chant/run-op": "deploy", "chant/run-id": "r-1", "chant/run-started": RUN.startedAt },
      },
      spec: {
        backoffLimit: 0,
        activeDeadlineSeconds: 7200,
        ttlSecondsAfterFinished: 86400,
        template: { spec: { restartPolicy: "Never", terminationGracePeriodSeconds: 60 } },
      },
    });
    const [container] = specOf(job).template.spec.containers;
    expect(container.resources).toEqual({ requests: { memory: "1Gi", "ephemeral-storage": "4Gi" } });
    expect(container.env).toContainEqual({ name: "CHANT_GIT_TOKEN", valueFrom: { secretKeyRef: { name: "secret-1", key: "CHANT_GIT_TOKEN" } } });
    expect(JSON.stringify(job)).not.toContain("s3cret");
    expect(specOf(job).template.spec).not.toHaveProperty("volumes");
  });

  test("the kubelet's $ expansion gives the command and the values back as they were", () => {
    const expand = (s: string) => s.replace(/\$\$|\$\(REGION\)/g, (m) => (m === "$$" ? "$" : "eu-west-1"));
    const [container] = specOf(runJobManifest(SPEC, PROFILE, "s")).template.spec.containers;
    expect(container.command.map(expand)).toEqual(SPEC.command);
    expect(expand(container.env[1].value)).toBe("$(REGION)");
  });

  test("takes the pod's settings from the profile", () => {
    const job = runJobManifest(SPEC, {
      ...PROFILE,
      serviceAccount: "prod-apply",
      runtimeClass: "kata",
      deadlineSeconds: 600,
      resources: { requests: { cpu: "500m" }, limits: { memory: "512Mi" } },
      tokens: [{ name: "aws", audience: "sts.amazonaws.com" }],
      podLabels: { "azure.workload.identity/use": "true", "chant/op-run": "no" },
      podAnnotations: { "karpenter.sh/do-not-disrupt": "false" },
      nodeSelector: { pool: "runs" },
      tolerations: [{ key: "runs", operator: "Exists" }],
    }, "s");
    expect(specOf(job).activeDeadlineSeconds).toBe(600);
    const { metadata, spec } = specOf(job).template;
    expect(metadata.labels).toEqual({ "azure.workload.identity/use": "true", "chant/op-run": "true" });
    expect(metadata.annotations["karpenter.sh/do-not-disrupt"]).toBe("false");
    expect(spec).toMatchObject({
      serviceAccountName: "prod-apply",
      runtimeClassName: "kata",
      nodeSelector: { pool: "runs" },
      tolerations: [{ key: "runs", operator: "Exists" }],
      volumes: [{ name: "chant-tokens", projected: { sources: [{ serviceAccountToken: { path: "aws", audience: "sts.amazonaws.com", expirationSeconds: 3600 } }] } }],
    });
    // A limit stands in for the request it would otherwise be below.
    expect(spec.containers[0].resources).toEqual({ requests: { "ephemeral-storage": "4Gi", cpu: "500m" }, limits: { memory: "512Mi" } });
    expect(spec.containers[0].volumeMounts).toEqual([{ name: "chant-tokens", mountPath: "/var/run/secrets/chant", readOnly: true }]);
  });

  test("the Secret belongs to the Job", () => {
    const job = { metadata: { name: "chant-deploy-0a1b2c3d", namespace: "chant-runs", uid: "u-1" } };
    expect(runSecretManifest("s", job, SPEC.secretEnv)).toMatchObject({
      metadata: { name: "s", namespace: "chant-runs", ownerReferences: [{ apiVersion: "batch/v1", kind: "Job", name: "chant-deploy-0a1b2c3d", uid: "u-1" }] },
      stringData: { CHANT_GIT_TOKEN: "s3cret" },
    });
  });
});

describe("runExit", () => {
  const NOW = Date.parse("2026-12-01T10:10:00Z");
  const cond = (type: string, reason?: string, message?: string) => ({ type, status: "True", reason, message });
  const job = (over: { conditions?: object[]; stopped?: boolean } = {}): K8sObject => ({
    metadata: { name: "j", ...(over.stopped ? { annotations: { [STOP_ANNOTATION]: "true" } } : {}) },
    spec: { activeDeadlineSeconds: 7200 },
    status: { conditions: over.conditions ?? [] },
  });
  const pod = (state: object | undefined, over: { phase?: string; reason?: string; message?: string; conditions?: object[]; deleted?: string } = {}): K8sObject => ({
    metadata: { name: "p", ...(over.deleted ? { deletionTimestamp: over.deleted } : {}) },
    spec: { nodeName: "node-1" },
    status: {
      phase: over.phase ?? "Running",
      reason: over.reason,
      message: over.message,
      conditions: over.conditions ?? [],
      containerStatuses: state ? [{ name: "istio-proxy", state: { running: {} } }, { name: "run", state }] : undefined,
    },
  });
  const ended = (exitCode: number, reason = "Error", message?: string) => ({ terminated: { exitCode, reason, message } });
  const failed = cond("Failed", "BackoffLimitExceeded");
  const expired = cond("Failed", "DeadlineExceeded");

  test.each<[string, Parameters<typeof runExit>[0], ReturnType<typeof runExit>]>([
    ["no pod yet", { job: job() }, undefined],
    ["running", { job: job(), pod: pod({ running: {} }) }, undefined],
    ["done", { job: job(), pod: pod(ended(0, "Completed")) }, { kind: "exited", exitCode: 0 }],
    ["gated", { job: job(), pod: pod(ended(3)) }, { kind: "exited", exitCode: 3 }],
    ["out of memory", { job: job(), pod: pod(ended(137, "OOMKilled")) }, { kind: "exited", exitCode: 137, reason: "OOMKilled" }],
    ["no bash in the image", { job: job(), pod: pod(ended(128, "StartError", "bash: not found")) }, { kind: "exited", exitCode: 128, reason: "StartError: bash: not found" }],
    ["complete, its pod collected", { job: job({ conditions: [cond("Complete")] }) }, { kind: "exited", exitCode: 0 }],
    ["evicted", { job: job(), pod: pod(ended(137), { phase: "Failed", reason: "Evicted", message: "low on ephemeral-storage" }) }, { kind: "lost", reason: "Evicted: low on ephemeral-storage" }],
    ["refused by the node", { job: job(), pod: pod(undefined, { phase: "Failed", reason: "OutOfmemory" }) }, { kind: "lost", reason: "OutOfmemory" }],
    ["drained", { job: job(), pod: pod(ended(143), { conditions: [cond("DisruptionTarget", "EvictionByEvictionAPI", "evicting")] }) }, { kind: "lost", reason: "EvictionByEvictionAPI: evicting" }],
    ["node rebooted", { job: job(), pod: pod(ended(137, "ContainerStatusUnknown")) }, { kind: "lost", reason: "the node no longer knows how the container ended" }],
    ["stopping", { job: job({ stopped: true }), pod: pod({ running: {} }, { deleted: "2026-12-01T10:10:30Z" }) }, undefined],
    ["stopped", { job: job({ stopped: true }), pod: pod(ended(1), { deleted: "2026-12-01T10:10:30Z" }) }, { kind: "stopped" }],
    ["stopped before it had a pod", { job: job({ stopped: true, conditions: [expired] }) }, { kind: "stopped" }],
    ["past its deadline, still recording", { job: job({ conditions: [cond("FailureTarget", "DeadlineExceeded")] }), pod: pod({ running: {} }, { deleted: "2026-12-01T10:10:30Z" }) }, undefined],
    ["past its deadline", { job: job({ conditions: [expired] }) }, { kind: "lost", reason: "DeadlineExceeded: the run took longer than 7200 s" }],
    ["pod deleted, the Job has not said why", { job: job(), pod: pod(ended(143), { deleted: "2026-12-01T10:10:30Z" }) }, undefined],
    ["pod deleted", { job: job({ conditions: [failed] }), pod: pod(ended(143), { deleted: "2026-12-01T10:10:30Z" }) }, { kind: "lost", reason: "pod p was deleted" }],
    ["pod deleted and gone", { job: job({ conditions: [failed] }) }, { kind: "lost", reason: "its pod was deleted" }],
    ["Job deleted, still recording", { pod: pod({ running: {} }, { deleted: "2026-12-01T10:10:30Z" }) }, undefined],
    ["Job deleted", {}, { kind: "lost", reason: "its Job was deleted" }],
    ["node gone", { job: job(), pod: pod({ running: {} }, { deleted: "2026-12-01T10:05:00Z" }) }, { kind: "lost", reason: "pod p was deleted and node node-1 has not ended it" }],
  ])("%s", (_name, sight, exit) => {
    expect(runExit(sight, NOW)).toEqual(exit);
  });

  test("a pod that went away takes its reason along, unless it was seen", () => {
    const evicted = pod(undefined, { phase: "Failed", reason: "Evicted", message: "node pressure" });
    expect(runExit({ job: job({ conditions: [failed] }) }, NOW, evicted)).toEqual({ kind: "lost", reason: "Evicted: node pressure" });
  });

  test("says why a pod waits", () => {
    expect(waitingReason(pod({ waiting: { reason: "ImagePullBackOff", message: "no such image" } }))).toBe("ImagePullBackOff: no such image");
    const unscheduled = pod(undefined, { phase: "Pending", conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "0/3 nodes" }] });
    expect(waitingReason(unscheduled)).toBe("Unschedulable: 0/3 nodes");
  });
});
