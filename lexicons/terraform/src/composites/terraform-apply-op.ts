/**
 * TerraformApplyOp composite (#2086), init, plan, approve, apply for one root
 * module named in `terraform.roots`.
 *
 * Authority stays with terraform: chant runs the binary, reads its plan, and
 * hands the same saved plan to apply. The Apply step never applies something
 * no gate saw, because it takes the Plan step's own `planFile` as a
 * `StepOutputRef`.
 *
 * Phases: Init, Plan, Gate, Apply. One shape, both kinds of root. A live root
 * (#2103, `terraform.binary: "choudoufu"` plus a declared estate) ran a
 * different shape for one release, because choudoufu refused `-out` and
 * `apply <planfile>`; choudoufu v0.13.0 admits both under a `live` block
 * ([choudoufu #878](https://github.com/INTENTIUS/choudoufu/issues/878),
 * PR 889), so the plan-file discipline is back and the two shapes are one
 * again.
 *
 * **What the approval covers on a live root.** `plan -out=<planFile>` writes
 * stock's own plan file, and that file is what the approver reads and what
 * the Apply step names. `apply <planFile>` does not replay it: prior state on
 * a live root is a projection rebuilt from the live system every run, so the
 * apply re-plans against the live system the way every live-markers run does,
 * then compares its fresh plan with the file's. Same addresses, same actions,
 * same live objects, and the same planned values, or it refuses before
 * anything changes:
 *
 *   - `The approved plan no longer matches the live system`, and
 *   - `The approved plan belongs to a different estate`,
 *
 * both with exit status **3**, which is neither 1 (any ordinary failure) nor
 * `-detailed-exitcode`'s 2. `terraformApply` maps that status to a named
 * result rather than a thrown error (`refused: "approval-mismatch" |
 * "wrong-estate"`, with choudoufu's message in `refusal`), so a workflow
 * reading the Apply step's output can route the run back to review instead of
 * treating it as a broken step. The seam #2106 left named and unused on the
 * apply args is now the plan file itself.
 *
 * TF101 therefore fires on a live root's `terraformApply` call again: there
 * is a plan file to pair once more, and pairing it is what the refusal above
 * has to compare against.
 *
 * **Delete modes.** chant's `delete: "never" | "owned-only" | "gated"`
 * (`terraform.roots.<name>.delete`, `../config.ts`) maps onto choudoufu's
 * `policy` block. `"owned-only"` is choudoufu's own default verb for the
 * `undeclared_tagged` quadrant (an orphaned marked resource) and needs
 * nothing; `"gated"` needs nothing beyond this composite's own approval gate;
 * `"never"` requires the root's `policy` block to set `undeclared_tagged` to
 * `"keep"`, `"untag"` or `"report"`, and TF026 (`../lint/post-synth/tf026.ts`)
 * enforces that at build time, naming the setting to add. Separately, and
 * regardless of `delete`, this composite refuses outright to build against a
 * root whose `policy` sets `undeclared_untagged = "delete"` (account-scoped
 * reconciliation, which needs a `scope` block): that quadrant deletes
 * resources the estate never claimed, anywhere the scope reaches, and chant
 * never proposes deleting a resource it does not own, not for a root, and not
 * for an Op it generated.
 *
 * A gate is a fact on the gate ledger, not a wait (#2119). Reaching one,
 * `chant run` consults the ledger (`packages/core/src/op/gate.ts`): a
 * resolution recorded for this run's own plan lets the run walk through, and
 * anything else records the pending fact and ends the run with status `gated`
 * and exit 3. `chant approve <op> <gate>` writes the resolution, and the next
 * run reads it. `gate: "never"` drops the Gate phase entirely, so a run never
 * stops.
 *
 * **The gate binds the plan** (#2300). The Plan step publishes
 * `planDigest` — its `terraform show -json` change set, hashed — and the Gate
 * step references it, so the resolution names the plan it approves. That
 * closes the window the exit-3 refusal above does not: exit 3 compares the
 * Apply step's fresh plan against the *file* it was handed inside one run,
 * and this compares a later run's fresh plan against what a human actually
 * approved. INTENTIUS/choudoufu#1026 measured the gap by approving, renaming
 * a resource, and re-running: the second run applied without complaint. It
 * now stops, naming the approved digest and the planned one.
 *
 * @example
 * ```typescript
 * import { TerraformApplyOp } from "@intentius/chant-lexicon-terraform";
 *
 * export const { op } = TerraformApplyOp({ name: "app-apply", root: "app" });
 * ```
 */

import { Op, phase, gate, activity, OpResource, type GateApproval } from "@intentius/chant/op";
import { DEFAULT_PLAN_FILE } from "../op/activities/terraform";
import { detectLivePolicyVerbs } from "../op/activities/live-detect";
import { resolveRootModeSync } from "../op/resolve-root-mode";
import {
  terraformInit as initStep,
  terraformPlan as planStep,
  terraformApply as applyStep,
  terraformShow as showStep,
} from "../op/builders";

/**
 * When to pause for a human before applying.
 *
 * `GateStep` (`packages/core/src/op/types.ts`) carries a signal name, a
 * timeout and a description, and nothing conditional — so `"on-destroy"`
 * cannot branch at build time on a count the plan only produces at run time.
 * The workable v1 is that `"on-destroy"` and `"always"` emit the same Gate
 * phase, and the approver is told what is at stake instead: the phase reports
 * the plan's `destroys` count as the `Destroys` run outcome before the
 * gate is reached, and the gate description says so. A gate that skips itself
 * when the plan turns out additive is a new step kind, out of scope here.
 */
export type TerraformGateMode = "on-destroy" | "always" | "never";

export interface TerraformApplyOpConfig {
  /** Op name (kebab-case). `gateName` defaults to `approve-<name>`. */
  name: string;
  /** Key into the project's `terraform.roots`. The root carries dir, workspace, var files and backend config. */
  root: string;
  /** Plan file written by Plan and consumed by Apply, relative to the root dir. Default: `chant.tfplan`. */
  planFile?: string;
  /**
   * When to emit the approval gate. Default: `"on-destroy"`. See
   * {@link TerraformGateMode} for why `"on-destroy"` and `"always"` build the
   * same phase.
   */
  gate?: TerraformGateMode;
  /** The gate's name. Default: `approve-<name>`, as `ApplyOp` does. */
  gateName?: string;
  /**
   * @deprecated The gate's name was `signalName` through 0.58.0 and is
   * `gateName` since #2202 (`gate` is taken here by {@link TerraformGateMode}).
   * Still read; removed in 0.60.0.
   */
  signalName?: string;
  /** How long a recorded pending gate stays valid, as a duration string. Default: core's own (48h). */
  gateTimeout?: string;
  /** Override the gate description shown to the approver. */
  gateDescription?: string;
  /**
   * The gate's approval block (#2508): a quorum, and a policy such as the
   * cedar lexicon's starter pack (`gatePolicy("prod", starterGatePolicies())`).
   * The gate binds the Plan step, so the policy reads the plan's change-set
   * summary as `context.plan` with nothing more here (#3182).
   */
  gateApproval?: GateApproval;
  /** `-upgrade` on the Init step: re-resolve provider and module versions. */
  upgrade?: boolean;
  /**
   * Directory each step starts the `chant.config.*` search from, which is
   * what `terraform.roots` and the root's relative `dir` resolve against.
   * Default: the running process's cwd, which is the project root under
   * `chant run`.
   */
  cwd?: string;
  /**
   * Saga-style rollback on a failed apply, run as an `onFailure` phase.
   *
   * Terraform has no automatic rollback: a half-applied plan is undone by
   * planning and applying the inverse, which is a decision about the estate
   * rather than something chant can synthesize. So compensation here is
   * total or refused, the same stance `ApplyOp` takes (`packages/core/src/op/
   * composites/apply-op.ts`) — `true`, or an object with no `command`, throws
   * when the Op is built, naming the Op, rather than warning at the moment a
   * rollback is already needed. Supply `compensate: { command: "..." }` with a
   * rollback of your own, or leave it unset.
   */
  compensate?: boolean | {
    command?: string;
    /** Run the rollback command in a container pinned by digest (#4015), as `shell()`'s `image` does. */
    image?: string;
  };
}

export interface TerraformApplyOpResources {
  /** Op resource — generates the Init/Plan/[Gate]/Apply workflow. */
  op: InstanceType<typeof OpResource>;
}

export function TerraformApplyOp(config: TerraformApplyOpConfig): TerraformApplyOpResources {
  const planFile = config.planFile ?? DEFAULT_PLAN_FILE;
  const gateMode: TerraformGateMode = config.gate ?? "on-destroy";

  // Terraform has no rollback to run, so asking for one without supplying it
  // fails here, at build time, with the Op named — not as a warning when the
  // apply has already half-run. Same shape as ApplyOp's refusal (#1449).
  const compensateCommand = typeof config.compensate === "object" ? config.compensate.command : undefined;
  const compensateImage = typeof config.compensate === "object" ? config.compensate.image : undefined;
  if (config.compensate !== undefined && config.compensate !== false && compensateCommand === undefined) {
    throw new Error(
      `TerraformApplyOp "${config.name}": compensate is enabled, but terraform has no automatic ` +
        `rollback — undoing a partial apply means planning and applying the inverse, which is a ` +
        `decision about the estate rather than something chant can synthesize. Either supply ` +
        `compensate: { command: "..." } with a rollback of your own, or set compensate: false.`,
    );
  }

  // Every step resolves the root through the same project config, so the cwd
  // travels with each of them rather than being read off the process once.
  const where = config.cwd ? { cwd: config.cwd } : {};

  // Best-effort, synchronous (chant.config.json only, see resolveRootModeSync's
  // own doc comment). The mode no longer changes which steps are emitted; it
  // words the gate below, and it decides whether the policy refusal is even
  // asked. "Unknown" reads as stock, which for the gate wording is harmless
  // and for the refusal is the permissive direction, so the refusal is not
  // this function's to guarantee: on a chant.config.ts project, which is
  // every project in this repository, the mode never resolves and the
  // refusal below never runs (#2216).
  const resolved = resolveRootModeSync(config.root, config.cwd);
  const live = resolved?.mode === "live";

  if (live) {
    // Regardless of `delete`: an unscoped account-wide purge is never something
    // chant proposes on an Op's own initiative. A `scope` block inside the
    // policy bounds it, which is what choudoufu's `live-check` asks for. TF026 handles the narrower,
    // config-driven `delete: "never"` requirement; this is unconditional.
    //
    // TF027 (`../lint/post-synth/tf027.ts`) makes the same refusal off the
    // parsed HCL, whatever the config file is written in, and is the check
    // that guarantees it. This throw is kept for the projects whose mode does
    // resolve here, where failing at the moment the Op is built names the Op
    // as well as the root.
    const verbs = detectLivePolicyVerbs(resolved!.dir);
    if (verbs?.undeclaredUntagged === "delete" && !verbs.scoped) {
      throw new Error(
        `TerraformApplyOp "${config.name}": root "${config.root}"'s policy block sets ` +
          `undeclared_untagged = "delete" with no \`scope\` block inside the policy that names a service, ` +
          "type or region (an unscoped account-wide purge). chant never proposes deleting a resource it " +
          "does not own, and neither does an Op it generates. Add a scope block to the policy block, " +
          "or remove that setting, or narrow the estate's ownership answer instead of the account's.",
      );
    }
  }

  // The Init step names the root's directory in the workspace (chant#4482),
  // so a read of the run ledger can tell which member's root this run applied
  // when the Op is declared in another member: `chant ledger runs`'s
  // `root_member` column comes from this outcome.
  const init = initStep(config.root, { ...where, ...(config.upgrade ? { upgrade: true } : {}) });
  init.outcomeAttribute = { name: "TerraformRootPath", from: "rootPath" };
  const phases = [phase("Init", [init])];

  // `id` is what makes `plan.out` legal, and `plan.out.planFile` is how the
  // Apply step below names this step's saved plan. On a live root that file
  // is also the approval artifact the apply re-plans against, so the same
  // reference carries the approval as well as the path.
  const plan = planStep(config.root, { planFile, ...where, id: "plan" });
  plan.outcomeAttribute = { name: "Changed", from: "changed" };
  phases.push(phase("Plan", [plan]));

  if (gateMode !== "never") {
    // Re-render the saved plan just before the gate, so the approver's
    // `Destroys` attribute comes off the plan that will actually apply.
    // `show` against a plan file calls no provider, on either kind of root.
    const show = showStep(config.root, { ...where, planFile: plan.out.planFile });
    show.outcomeAttribute = { name: "Destroys", from: "destroys" };
    phases.push(
      phase("Gate", [
        show,
        gate(config.gateName ?? config.signalName ?? `approve-${config.name}`, {
          ...(config.gateTimeout ? { timeout: config.gateTimeout } : {}),
          // #2300: the approval is for this plan, not for the next run. The
          // Plan step's digest rides onto the pending fact, `chant approve`
          // copies it onto the resolution, and a later run whose fresh plan
          // digests differently is refused with both digests named.
          plan: plan.out.planDigest,
          ...(config.gateApproval ? { approval: config.gateApproval } : {}),
          description:
            config.gateDescription ??
            `Approve terraform apply of ${live ? "live " : ""}root "${config.root}" (gate: ${gateMode}). ` +
              `The Destroys run outcome from this phase is the plan's destroy count.` +
              (live
                ? " The apply that follows re-plans against the live system and applies this plan file only" +
                  " if its own fresh plan agrees; otherwise it refuses with exit status 3 and the Apply" +
                  " step reports a named refusal for review (choudoufu #878)."
                : ""),
        }),
      ]),
    );
  }

  phases.push(phase("Apply", [applyStep(config.root, { ...where, planFile: plan.out.planFile })]));

  const op = Op({
    name: config.name,
    overview: `Init, plan and apply the "${config.root}" terraform root`,
    labels: {
      Apply: "true",
      TerraformRoot: config.root,
    },
    phases,
    ...(compensateCommand
      ? { onFailure: [phase("Rollback", [activity("shellCmd", { cmd: compensateCommand, ...(compensateImage ? { image: compensateImage } : {}) })])] }
      : {}),
  });

  return { op };
}
