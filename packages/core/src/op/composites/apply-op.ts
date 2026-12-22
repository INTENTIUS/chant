/**
 * ApplyOp composite — the code → cloud workflow as an Op.
 *
 * Compute the plan, then apply via the target's native mechanism. Authority
 * stays with the platform (the CloudFormation stack, the Kubernetes API
 * server, the ARM resource group) — chant never hosts a state file.
 *
 * Phases: build → plan → [preflight] → [approve] → apply → [verify] (#3370).
 * `preflight` steps run after the plan and before the approval, and a failing
 * one stops the run before anything is approved or applied. `verify` steps
 * run after the apply, and a failing one fails the run, which runs `onFailure`
 * (the Rollback phase, when there is one). Deletes ride the native
 * prune path, whose bound is per target: the ownership marker on `kubectl`,
 * the ownership tag on `arm` (chant #1448 — previously `--mode Complete`, which
 * removed resources chant never applied), the ownership label on `gcp`
 * (chant #1449), the metadata marker (machines) and managed app
 * (volumes/ips/certs/secrets) on `fly` (chant #1449), the ownership labels on
 * `grafana` (chant #3011), the comment marker on `clickhouse` (chant #3208)
 * and `postgres` (chant #3280), the declared ruler namespaces on `ruler`
 * (chant #3372),
 * and the stack itself on `cloudformation`, which a
 * resource CFN did not create is not in. All of
 * them are owned-only. See {@link DeleteMode}.
 *
 * A gate is a fact, not a wait (#2119): the local executor reads the gate
 * ledger, and a run that finds no resolution ends `gated` with the `chant
 * approve <op> <gate>` line to run. Approve, run again, and the same Op
 * converges — no durable workflow engine is involved.
 *
 * The gate binds the plan (#2300). The Plan phase's `lifecycleDiff` publishes
 * a digest of its change set, the gate step references it, and a resolution
 * counts only for that digest. Approve, change the declared source, re-run,
 * and the run stops again with both digests named rather than applying a
 * change set the approver never saw.
 *
 * @example
 * ```typescript
 * // additive, local executor
 * export const { op } = ApplyOp({ name: "prod-apply", env: "prod", target: "kubectl" });
 *
 * // gated destructive apply — `chant approve prod-apply approve-apply`, then re-run
 * export const { op } = ApplyOp({
 *   name: "prod-apply",
 *   env: "prod",
 *   target: "kubectl",
 *   delete: "gated",
 *   gate: { gate: "approve-apply", description: "Approve prod apply with deletes" },
 * });
 *
 * // the gate asks the prod-apply decision point (#3170): answered with
 * // `chant workspace points answer <id>`, then re-run
 * export const { op } = ApplyOp({
 *   name: "prod-apply",
 *   env: "prod",
 *   target: "kubectl",
 *   gate: { gate: "approve-apply", point: "prod-apply" },
 * });
 *
 * // validate before, check after (#3370), for any target
 * export const { op } = ApplyOp({
 *   name: "collector-rollout",
 *   env: "prod",
 *   target: "kubectl",
 *   preflight: [shell("otelcol-contrib validate --config dist/collector.yaml")],
 *   verify: [activity("rulesLoadedObserve", { env: "prod" })],
 * });
 * ```
 *
 * @see #112 — stateless-authoritative state model + live import
 */

import { Op, phase, activity, gate } from "../builders";
import { stepOutput } from "../step-output";
import { gateName } from "../gate-name";
import type { OpResource } from "../resource";
import type { GateStep, StepDefinition } from "../types";
import type { ApplyTarget, DeleteMode } from "../activities/apply";
import { defaultOutput, hasNativeRollback } from "../activities/apply-target";

export interface ApplyOpConfig {
  /** Op name (kebab-case). */
  name: string;
  /** Environment — CFN stack name / ARM resource group / kube context env /
   * the `grafana.profiles.<env>` entry on `grafana` / the `sql.profiles.<env>`
   * entry on `clickhouse` and `postgres`, the `prometheus.profiles.<env>` entry on `ruler`; a log label on `gcp` and
   * `fly`. */
  env: string;
  /** Native apply mechanism. Default: "kubectl". */
  target?: ApplyTarget;
  /** Built manifest/template path. Default per target: `dist` (dir) for kubectl,
   * `template.json` (file) for CloudFormation/ARM, `dist/gcp.yaml` for gcp,
   * `dist/fly.json` for fly, `dist/grafana.json` (the build index) for
   * grafana, `dist/schema.json` for clickhouse and postgres, `dist/rules.yml` for ruler. Must match your
   * build output. */
  output?: string;
  /** Project directory to build. Default: ".". */
  path?: string;
  /** Delete handling. Default: "never". */
  delete?: DeleteMode;
  /**
   * Effect handling (#1834, epic #1703 decision 6). `"gated"` routes the run
   * through the approval gate whenever the plan proposes an effect, so the Plan
   * phase's effect-will-fire rows (#1832) are reviewed before any effect
   * runs. A run that reaches the gate unapproved ends `gated` and is answered
   * by `chant approve`, the same shape `delete: "gated"` has. The generic
   * apply itself never writes a receipt regardless (#1832); only an
   * `effect()` step does, on success, last.
   */
  effects?: "gated";
  /**
   * Approval gate before the apply. Implied when `delete: "gated"`; may also be
   * set explicitly. Omit `gate` to default to `approve-<name>`. The gate
   * is resolved by `chant approve` on the ledger (#2119), which the next run
   * reads; nothing waits in the meantime.
   *
   * `signalName` is the key `gate` carried through 0.58.0 (#2202): still read,
   * removed in 0.60.0.
   */
  gate?: {
    gate?: string;
    /** @deprecated Renamed to `gate` in #2202. Accepted through 0.59.0, removed in 0.60.0. */
    signalName?: string;
    timeout?: string;
    description?: string;
    /**
     * A declared decision point the gate asks (#3170), in place of `chant
     * approve`: its deciders and quorum decide, and `chant workspace points
     * answer` answers an open question. The point declares the input
     * `gate.planDigest`, since the gate binds the plan. See `GateStep.point`.
     */
    point?: GateStep["point"];
  };
  /**
   * Saga-style rollback on partial apply failure, run as an `onFailure` phase.
   *
   * Compensation is total or refused (#1449): it only builds when the target
   * has a rollback to run — a mapped native one (`cloudformation`, the aws
   * lexicon's `rollbackStack`) or an explicit `{ command }`. Asking for it
   * (`true`, or an object without a `command`) on any other target fails at
   * build time rather than warning at rollback time.
   *
   * Defaults on for a destructive apply (`delete !== "never"`) when the target
   * has a native rollback; a destructive apply on a target without one gets no
   * compensation phase unless a `{ command }` supplies the rollback. Pass
   * `false` to disable.
   */
  compensate?: boolean | { command?: string };
  /**
   * kubectl target only (chant #1075). Let the server-side apply take
   * ownership of fields another field manager already owns, instead of failing
   * with a conflict naming them.
   *
   * Off unless set, and chant never turns it on by itself — a conflict means
   * something else in the cluster believes it owns that field, and deciding
   * otherwise is a deliberate act. Set it when chant is meant to be the
   * authority for those fields (adopting objects a previous `kubectl apply`
   * created is the usual case).
   */
  forceConflicts?: boolean;
  /**
   * Steps run after the Plan phase and before the approval gate (#3370), as a
   * `Preflight` phase: a config validation, a dry run, a policy check. A
   * failing step stops the run there, so nothing is approved or applied.
   * Omitted or empty, the Op has no Preflight phase.
   */
  preflight?: StepDefinition[];
  /**
   * Steps run after the apply (#3370), as a `Verify` phase: a readiness
   * check, an observation that the new config loaded. A failing step fails
   * the run, so `onFailure` runs (the Rollback phase, when the Op has one).
   * Omitted or empty, the Op has no Verify phase.
   */
  verify?: StepDefinition[];
}

export interface ApplyOpResources {
  /** Op resource — the build→plan→[approve]→apply Op. */
  op: InstanceType<typeof OpResource>;
}

export function ApplyOp(config: ApplyOpConfig): ApplyOpResources {
  const target = config.target ?? "kubectl";
  const output = config.output ?? defaultOutput(target);
  const deleteMode = config.delete ?? "never";
  const gated = deleteMode === "gated" || config.effects === "gated" || config.gate !== undefined;

  const phases = [
    phase("Build", [activity("chantBuild", { path: config.path ?? "." })]),
    phase("Plan", [
      {
        kind: "activity" as const,
        // #2300: the gate below references this step's digest, and a
        // reference needs an id. `plan` rather than `diff`, because what the
        // Approve phase binds to is the plan this step produced.
        id: "plan",
        fn: "lifecycleDiff",
        args: { env: config.env, live: true },
        outcomeAttribute: { name: "Drift", from: "drifted" },
      },
    ]),
  ];

  if (config.preflight !== undefined && config.preflight.length > 0) {
    phases.push(phase("Preflight", config.preflight));
  }

  if (gated) {
    phases.push(
      phase("Approve", [
        gate(gateName(config.gate ?? {}) || `approve-${config.name}`, {
          ...(config.gate?.timeout ? { timeout: config.gate.timeout } : {}),
          // #2300: the approval is for the change set the Plan phase just
          // produced. Edit the source between approving and re-running and
          // the gate refuses, naming the approved digest and the planned one,
          // instead of applying what nobody read.
          plan: stepOutput("plan", "planDigest"),
          ...(config.gate?.point !== undefined ? { point: config.gate.point } : {}),
          description:
            config.gate?.description ??
            `Approve apply to ${config.env} (delete mode: ${deleteMode}` +
              `${config.effects === "gated" ? ", effects: gated" : ""})`,
        }),
      ]),
    );
  }

  phases.push(
    phase("Apply", [
      activity(
        "nativeApply",
        {
          target,
          env: config.env,
          output,
          deleteMode,
          // Only present when the author asked for it, so an Op that does not
          // mention conflicts serializes exactly as it always has.
          ...(config.forceConflicts !== undefined ? { forceConflicts: config.forceConflicts } : {}),
        },
        "longInfra",
      ),
    ]),
  );

  if (config.verify !== undefined && config.verify.length > 0) {
    phases.push(phase("Verify", config.verify));
  }

  // Compensation is total or refused (#1449). A rollback path is either the
  // target's mapped native rollback (cloudformation's rollbackStack) or an
  // explicit command; without one there is nothing a Rollback phase could run,
  // so asking for one is refused here — at build time, with the op named —
  // rather than surfacing as a warn when the rollback is already needed.
  const compensateCommand =
    typeof config.compensate === "object" ? config.compensate.command : undefined;
  const rollbackAvailable = hasNativeRollback(target) || compensateCommand !== undefined;
  if (config.compensate !== undefined && config.compensate !== false && !rollbackAvailable) {
    throw new Error(
      `ApplyOp "${config.name}": compensate is enabled, but target "${target}" has no automatic ` +
        `rollback — the mapped ones are cloudformation's rollbackStack and the ruler's previous-group re-apply. Either supply ` +
        `compensate: { command: "..." } with a rollback of your own, or set compensate: false.`,
    );
  }

  // Compensation defaults on for destructive applies — a partial failure should
  // unwind rather than leave the cloud half-applied — but only where a rollback
  // path exists; a destructive apply on a rollback-less target gets no
  // compensation phase rather than one that could only warn.
  const compensateDefault = deleteMode !== "never" && rollbackAvailable;
  const compensateEnabled = config.compensate === undefined ? compensateDefault : config.compensate !== false;

  const op = Op({
    name: config.name,
    overview: `Apply declared source to the ${config.env} environment (code → cloud)`,
    labels: {
      Apply: "true",
      Env: config.env,
    },
    phases,
    ...(compensateEnabled
      ? {
          onFailure: [
            phase("Rollback", [
              activity("compensateApply", {
                target,
                env: config.env,
                ...(target === "ruler" ? { output } : {}),
                ...(compensateCommand ? { command: compensateCommand } : {}),
              }),
            ]),
          ],
        }
      : {}),
  });

  return { op };
}
