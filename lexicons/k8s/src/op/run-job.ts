/**
 * The Job of one op run (#5718), as data: its manifest, and how it ended read
 * from the Job and its pod. Nothing here talks to a cluster.
 */

import {
  MACHINE_STOP_GRACE_S,
  runIdentityOf,
  runMetadata,
  type RunIdentity,
  type RunMachineExit,
  type RunMachineSpec,
} from "@intentius/chant/op/host";
import type { K8sObject } from "@intentius/chant-k8s-client";
import type { K8sRunProfile } from "../config";

/** On every Job and pod made for a run. Which run it is, is in annotations: a repository's URL is no label value. */
export const RUN_LABEL = "chant/op-run";
/** Set on a Job that was asked to stop, so any client can tell that from a missed deadline. */
export const STOP_ANNOTATION = "chant/run-stopped";
/** The container the run is in. A sidecar an admission webhook adds is another one. */
export const RUN_CONTAINER = "run";

export const DEFAULT_DEADLINE_S = 7200;
export const DEFAULT_REQUESTS = { memory: "1Gi", "ephemeral-storage": "4Gi" } as const;
/** How long an ended Job stays when no client removed it, so `chant run status` can still say how it ended. */
export const JOB_TTL_S = 86_400;
/** Where `tokens` are, one file each. */
export const TOKEN_DIR = "/var/run/secrets/chant";
/** How far past its grace period a pod may go before its node is taken for dead. */
const DELETION_MARGIN_MS = 60_000;

/** Kubernetes expands `$(NAME)` and turns `$$` into `$` in a command and in env values. The script has both. */
const literal = (text: string): string => text.replaceAll("$", "$$$$");

export function runJobManifest(spec: RunMachineSpec, profile: K8sRunProfile, secretName: string): K8sObject {
  const { requests, limits } = profile.resources ?? {};
  const defaults = Object.entries(DEFAULT_REQUESTS).filter(([name]) => !limits?.[name]);
  const annotations = runMetadata(spec.run);
  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: { name: spec.name, namespace: profile.namespace, labels: { [RUN_LABEL]: "true" }, annotations },
    spec: {
      backoffLimit: 0,
      completions: 1,
      parallelism: 1,
      activeDeadlineSeconds: profile.deadlineSeconds ?? DEFAULT_DEADLINE_S,
      ttlSecondsAfterFinished: JOB_TTL_S,
      template: {
        metadata: {
          labels: { ...profile.podLabels, [RUN_LABEL]: "true" },
          annotations: {
            // A run cannot be moved, so ask the node autoscalers to leave its node alone.
            "cluster-autoscaler.kubernetes.io/safe-to-evict": "false",
            "karpenter.sh/do-not-disrupt": "true",
            ...profile.podAnnotations,
            ...annotations,
          },
        },
        spec: {
          restartPolicy: "Never",
          terminationGracePeriodSeconds: MACHINE_STOP_GRACE_S,
          enableServiceLinks: false,
          ...(profile.serviceAccount ? { serviceAccountName: profile.serviceAccount } : {}),
          ...(profile.runtimeClass ? { runtimeClassName: profile.runtimeClass } : {}),
          ...(profile.nodeSelector ? { nodeSelector: profile.nodeSelector } : {}),
          ...(profile.tolerations ? { tolerations: profile.tolerations } : {}),
          containers: [
            {
              name: RUN_CONTAINER,
              image: profile.image,
              command: spec.command.map(literal),
              env: [
                ...Object.entries(spec.env).map(([name, value]) => ({ name, value: literal(value) })),
                ...Object.keys(spec.secretEnv).map((name) => ({ name, valueFrom: { secretKeyRef: { name: secretName, key: name } } })),
              ],
              resources: { requests: { ...Object.fromEntries(defaults), ...requests }, ...(limits ? { limits } : {}) },
              ...(profile.tokens?.length ? { volumeMounts: [{ name: "chant-tokens", mountPath: TOKEN_DIR, readOnly: true }] } : {}),
            },
          ],
          ...(profile.tokens?.length
            ? {
                volumes: [
                  {
                    name: "chant-tokens",
                    projected: {
                      sources: profile.tokens.map((t) => ({
                        serviceAccountToken: { path: t.name, audience: t.audience, expirationSeconds: t.expirationSeconds ?? 3600 },
                      })),
                    },
                  },
                ],
              }
            : {}),
        },
      },
    },
  };
}

/** The run's credentials, owned by the Job so that the cluster deletes them with it. */
export function runSecretManifest(name: string, job: K8sObject, secretEnv: Record<string, string>): K8sObject {
  return {
    apiVersion: "v1",
    kind: "Secret",
    metadata: {
      name,
      namespace: job.metadata?.namespace,
      labels: { [RUN_LABEL]: "true" },
      ownerReferences: [{ apiVersion: "batch/v1", kind: "Job", name: job.metadata?.name, uid: job.metadata?.uid }],
    },
    type: "Opaque",
    immutable: true,
    stringData: secretEnv,
  };
}

// ── Reading a Job and its pod ─────────────────────────────────────────────

interface Condition { type?: string; status?: string; reason?: string; message?: string }
interface ContainerState {
  waiting?: { reason?: string; message?: string };
  running?: { startedAt?: string };
  terminated?: { exitCode?: number; reason?: string; message?: string };
}
interface PodStatus {
  phase?: string;
  reason?: string;
  message?: string;
  conditions?: Condition[];
  containerStatuses?: Array<{ name?: string; state?: ContainerState }>;
}

export const runOf = (object: K8sObject | undefined): RunIdentity | undefined => runIdentityOf(object?.metadata?.annotations);

const podStatus = (pod: K8sObject | undefined): PodStatus => (pod?.status ?? {}) as PodStatus;

/** The run container's state, or `{}` before there is one. */
export function containerState(pod: K8sObject | undefined): ContainerState {
  return podStatus(pod).containerStatuses?.find((c) => c.name === RUN_CONTAINER)?.state ?? {};
}

const conditionOf = (object: K8sObject | undefined, ...types: string[]): Condition | undefined =>
  ((object?.status?.conditions ?? []) as Condition[]).find((c) => types.includes(c.type ?? "") && c.status === "True");

const words = (reason?: string, message?: string): string => [reason, message].filter(Boolean).join(": ");

/** Why the platform took the pod away, when it did: an eviction, a drain, a preemption, a node that failed. */
function disruption(pod: K8sObject | undefined): string | undefined {
  const { reason, message } = podStatus(pod);
  if (reason) return words(reason, message);
  const target = conditionOf(pod, "DisruptionTarget");
  if (target) return words(target.reason, target.message);
  return containerState(pod).terminated?.reason === "ContainerStatusUnknown" ? "the node no longer knows how the container ended" : undefined;
}

/** Why the container is not running yet, as far as the pod says. */
export function waitingReason(pod: K8sObject): string {
  const { waiting } = containerState(pod);
  if (waiting?.reason) return words(waiting.reason, waiting.message);
  const unscheduled = podStatus(pod).conditions?.find((c) => c.type === "PodScheduled" && c.status === "False");
  return unscheduled ? words(unscheduled.reason, unscheduled.message) : "the pod is starting";
}

/** The pod's container has ended, or never will start. */
export const podEnded = (pod: K8sObject): boolean =>
  containerState(pod).terminated !== undefined || ["Failed", "Succeeded"].includes(podStatus(pod).phase ?? "");

/** The Job has its result: `Complete` or `Failed`. */
export const jobFinished = (job: K8sObject): boolean => conditionOf(job, "Complete", "Failed") !== undefined;

/** One look at a run: its Job and its pod, each absent when the cluster has none. */
export interface RunSight {
  job?: K8sObject;
  pod?: K8sObject;
}

/**
 * How the run ended, or `undefined` while it goes on.
 *
 * `exited` is for a container that ran to its end, `OOMKilled` included.
 * `stopped` is a stop asked for through chant. A deadline, an eviction, a
 * drained or dead node, and a Job or pod somebody deleted are `lost`. The run
 * may still have pushed its record in its grace period, and then the record is
 * what counts.
 *
 * A pod on its way out is waited for, since it is still recording. `lastPod`
 * is the pod as last seen, for a reason that went away with it.
 */
export function runExit({ job, pod }: RunSight, now: number, lastPod?: K8sObject): RunMachineExit | undefined {
  const lost = (reason: string): RunMachineExit => ({ kind: "lost", reason });
  const deleting = pod?.metadata?.deletionTimestamp as string | undefined;
  const overdue = deleting !== undefined && now > Date.parse(deleting) + DELETION_MARGIN_MS;
  const name = pod?.metadata?.name;

  if (pod && !podEnded(pod)) {
    if (!overdue) return undefined;
    const node = (pod.spec as { nodeName?: string } | undefined)?.nodeName;
    return lost(`pod ${name} was deleted and node ${node ?? "(none)"} has not ended it`);
  }

  const terminated = containerState(pod).terminated;
  if (terminated?.exitCode === 0 || (!pod && job && conditionOf(job, "Complete"))) return { kind: "exited", exitCode: 0 };
  if (!job) return lost(disruption(pod ?? lastPod) ?? "its Job was deleted");
  if (job.metadata?.annotations?.[STOP_ANNOTATION]) return pod || jobFinished(job) ? { kind: "stopped" } : undefined;

  const deadline = conditionOf(job, "Failed", "FailureTarget");
  if (deadline?.reason === "DeadlineExceeded") {
    return lost(`DeadlineExceeded: the run took longer than ${(job.spec as { activeDeadlineSeconds?: number }).activeDeadlineSeconds} s`);
  }
  if (!pod) return jobFinished(job) ? lost(disruption(lastPod) ?? "its pod was deleted") : undefined;

  const disrupted = disruption(pod);
  if (disrupted) return lost(disrupted);
  // The Job controller deletes the pod of a Job past its deadline before it says so on the Job.
  if (deleting) return deadline || overdue ? lost(`pod ${name} was deleted`) : undefined;
  if (terminated?.exitCode === undefined) return lost(`pod ${name} failed before its container started`);
  const reason = ["Error", "Completed", undefined].includes(terminated.reason) ? undefined : words(terminated.reason, terminated.message);
  return { kind: "exited", exitCode: terminated.exitCode, ...(reason ? { reason } : {}) };
}
