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

import { nodeRootMode } from "./node-root-mode";
import { terraformApplyOpWith, type TerraformApplyOpConfig, type TerraformApplyOpResources } from "./portable-apply-op";

export type { TerraformGateMode, TerraformApplyOpConfig, TerraformApplyOpResources } from "./portable-apply-op";

export function TerraformApplyOp(config: TerraformApplyOpConfig): TerraformApplyOpResources {
  return terraformApplyOpWith(nodeRootMode, config);
}
