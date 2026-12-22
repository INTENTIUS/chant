/**
 * TerraformWatchOp composite (#2087): drift reporting for one root module,
 * on a schedule.
 *
 * The observe position on the lifecycle dial. `TerraformApplyOp` next door
 * changes the estate; this one never does: it inits, plans, and reports what
 * the plan found. `terraform plan -detailed-exitcode` is the whole mechanism.
 * Exit 0 is "the world matches the configuration", exit 2 is drift, and
 * `terraformPlan` turns that into the boolean `changed`, which rides out of
 * the Op as the run's `Drift` outcome.
 *
 * Phases: Init, Plan, and (for a finding mode that opens something) Report.
 *
 * ## Only the human plan is ever posted
 *
 * `terraformPlan` returns two renders of the same plan: `json`, from
 * `terraform show -json`, and `text`, from `terraform show -no-color`. The
 * JSON one carries every resource attribute value the plan touches, including
 * provider credentials that no `sensitive` marking covers, because
 * `sensitive_values` describes the configuration's own declarations rather
 * than everything a provider puts in a plan. So the issue and pull-request
 * modes reference `plan.out.text` and nothing else. There is no option to
 * post the JSON, and `terraform-watch-op.test.ts` asserts no reference to it
 * reaches the finding step.
 *
 * The same rule holds on a live root, where the JSON is choudoufu's own
 * bound/omissions/unowned document rather than a plan representation, and
 * carries live identities and tag values for every resource the estate
 * touched. `choudoufuLivePlan` composes the plan text and the adoption ledger
 * into one `finding` string for exactly this reason: the body is one
 * reference to one text field, so there is no arrangement of the args in
 * which the document reaches a body.
 *
 * ## A live root reports three things, not one (#2105)
 *
 * `live: true` swaps the Plan step for `choudoufuLivePlan`. On a choudoufu
 * root ownership is a pair of tags on the resource rather than an entry in a
 * state file, so a plan against the live system can answer three questions
 * where a stock plan answers one: whether the estate drifted (the
 * `-detailed-exitcode` exit, `Drift` as before), how many live resources sit
 * at a declared identity carrying no marker (`Unowned`), and how many of those
 * an exact content match makes claimable (`Adoptable`). All three come off a
 * single live read, published as three run outcomes from the one step.
 *
 * The finding modes then carry the adoption ledger under the plan text: one
 * line per adoptable match with its address, its live identity and the
 * `tofu-estate`/`tofu-address` values that claim it, in the row form
 * `live-plan -adoption-only` prints, followed by any contested address. That
 * is a report, not an action. `TerraformAdoptOp` next door is what writes the
 * markers, and it gates first.
 *
 * ## Findings reuse `reconcilePr`
 *
 * `issue`, `comment` and `pull-request` call core's `reconcilePr` activity,
 * the one place in chant that shells to `gh`, rather than growing a second
 * copy of those calls here.
 * That activity built its own change-set summary and had no way to be handed
 * one, so #2087 added a single field to it (`ReconcilePrArgs.body`), which is
 * what carries the `-no-color` plan through. Note that the pull-request mode
 * of `reconcilePr` regenerates chant TypeScript via `chant import`; a
 * terraform-native regeneration of HCL from live state is #2089, so
 * `findingMode: "issue"` is the mode with an end-to-end answer and
 * `"pull-request"` opens a PR whose body is the plan. `"comment"` (#2231) is
 * the mode for the plan-on-pull-request shape: the plan is posted onto the
 * pull request that triggered the run and re-edited there on the next push,
 * which is where a reviewer is already looking. It needs that trigger; a run
 * without one fails the Report step by name rather than posting elsewhere. On a live root #2089's
 * question has a different answer rather than a pending one, and it is not
 * regeneration: see `TerraformAdoptOp`.
 *
 * ## The schedule
 *
 * A cron lands on the Op itself as `schedule` (#2120), the same field
 * `WatchOp` and `ConvergeOp` set. It is runtime-neutral data: `chant
 * operator` reads it as this Op's tick cadence, `generateOpsPipeline` against
 * the github lexicon renders it as a CI cron, and a hosting lexicon hands it
 * to its own scheduler. The one-shot `chant run app-watch` path ignores it.
 * `examples/scheduled-watch/` is the CI recipe.
 *
 * @example
 * ```typescript
 * import { TerraformWatchOp } from "@intentius/chant-lexicon-terraform";
 *
 * // one-shot, local executor: chant run app-watch
 * export const { op } = TerraformWatchOp({ name: "app-watch", root: "app" });
 *
 * // the plan as a sticky comment on the pull request that triggered the run
 * export const { op } = TerraformWatchOp({
 *   name: "app-plan",
 *   root: "app",
 *   findingMode: "comment",
 * });
 *
 * // nightly, opening an issue when the plan is non-empty
 * export const { op } = TerraformWatchOp({
 *   name: "app-watch",
 *   root: "app",
 *   schedule: "0 6 * * *",
 *   findingMode: "issue",
 * });
 *
 * // a choudoufu estate: drift, unowned and adoptable, with the ledger in the issue
 * export const { op } = TerraformWatchOp({
 *   name: "estate-watch",
 *   root: "estate",
 *   live: true,
 *   findingMode: "issue",
 * });
 * ```
 */

import { nodeRootMode } from "./node-root-mode";
import { terraformWatchOpWith, type TerraformWatchOpConfig, type TerraformWatchOpResources } from "./portable-watch-op";

export type { TerraformFindingMode, TerraformWatchOpConfig, TerraformWatchOpResources } from "./portable-watch-op";

export function TerraformWatchOp(config: TerraformWatchOpConfig): TerraformWatchOpResources {
  return terraformWatchOpWith(nodeRootMode, config);
}
