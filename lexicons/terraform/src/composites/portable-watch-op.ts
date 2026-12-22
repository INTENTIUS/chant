/**
 * How `TerraformWatchOp` builds its Op, with no Node import. `./terraform-watch-op.ts`
 * describes the Op, and is what a project imports on Node.
 */

import { Op, phase } from "@intentius/chant/op/builders";
import { OpResource } from "@intentius/chant/op/resource";
import type { ActivityStep } from "@intentius/chant/op/types";
import { unknownRootMode, type RootModeReader } from "./root-mode";
import { CHOUDOUFU_LIVE_PLAN_OUT_REFUSAL, DEFAULT_PLAN_FILE } from "../op/plan-file";
import {
  terraformInit as initStep,
  terraformPlan as planStep,
  choudoufuLivePlan as livePlanStep,
} from "../op/builders";

/**
 * What to do with a non-empty plan. A subset of core's `OpFindingMode`
 * (`packages/core/src/lexicon.ts`): `merge-request` is GitLab's spelling of
 * `pull-request` and is produced by the CI generator, not chosen here.
 *
 * `comment` (#2231) is the mode a plan-on-pull-request Op wants: the plan
 * lands as one comment on the pull request that triggered the run and the
 * next push edits that same comment. It needs a `pull_request` trigger on the
 * `ScheduledOpSpec` the workflow is generated from, and the github generator
 * refuses it by name on any other trigger.
 */
export type TerraformFindingMode = "report" | "issue" | "comment" | "pull-request";

export interface TerraformWatchOpConfig {
  /** Op name (kebab-case). */
  name: string;
  /** Key into the project's `terraform.roots`. The root carries dir, workspace, var files and backend config. */
  root: string;
  /**
   * Cron expression. When set, it lands on the Op as `schedule` — the cadence
   * `chant operator` ticks on and `generateOpsPipeline` renders as a CI cron.
   * Omit for one-shot `chant run` on the local executor.
   */
  schedule?: string;
  /**
   * What to do when the plan proposes changes. Default: `"report"`, which
   * opens nothing. The `Drift` run outcome and the run's own log are
   * the report.
   */
  findingMode?: TerraformFindingMode;
  /**
   * Watch a live root (#2105): the root runs `terraform.binary: "choudoufu"`
   * and declares an estate, so the Plan phase is `choudoufuLivePlan` rather
   * than `terraformPlan`. See the module doc for what changes.
   *
   * Declared here rather than detected, because a composite is built by
   * `chant build` without reading a root module's `.tf` files. The activities
   * detect the estate at run time (`op/activities/live-detect.ts`), but by then
   * the phases are already serialized.
   *
   * Two things check the answer against the root's real mode, since a wrong
   * one is otherwise silent (#2216). This function refuses a mismatch outright
   * when it can resolve the mode synchronously, which is a
   * `chant.config.json` project (`op/resolve-root-mode.ts`); TF028
   * (`lint/post-synth/tf028.ts`) reports the same mismatch off the parsed HCL
   * for every project, `chant.config.ts` included.
   */
  live?: boolean;
  /**
   * The estate to plan against, for a live root whose estate this Op should
   * name explicitly. Omitted, `choudoufuLivePlan` auto-detects it from the
   * root's own `live` block or `estate.chdf.hcl` sidecar, which is the usual
   * case. Refused on a stock root.
   */
  estate?: string;
  /**
   * Plan file the Plan step writes, relative to the root dir. Default:
   * `chant.tfplan`. Refused on a live root, where choudoufu takes no plan file
   * at all.
   */
  planFile?: string;
  /** `-upgrade` on the Init step: re-resolve provider and module versions. */
  upgrade?: boolean;
  /**
   * Directory each step starts the `chant.config.*` search from, which is
   * what `terraform.roots` and the root's relative `dir` resolve against.
   * Default: the running process's cwd, which is the project root under
   * `chant run`. Same field, same meaning, as `TerraformApplyOpConfig.cwd`.
   */
  cwd?: string;
  /** Issue / PR title. Default: `Terraform drift in root "<root>"`. */
  title?: string;
  /** Branch the pull-request mode opens from. Default: `reconcilePr`'s own. */
  branch?: string;
}

export interface TerraformWatchOpResources {
  /** Op resource. Generates the Init/Plan/[Report] phases. */
  op: InstanceType<typeof OpResource>;
}

/** {@link TerraformWatchOp} over a root-mode reader. */
export function terraformWatchOpWith(rootMode: RootModeReader, config: TerraformWatchOpConfig): TerraformWatchOpResources {
  const findingMode: TerraformFindingMode = config.findingMode ?? "report";
  const where = config.cwd ? { cwd: config.cwd } : {};

  if (config.live && config.planFile !== undefined) {
    throw new Error(
      `TerraformWatchOp "${config.name}": planFile is refused on a live root. choudoufu: ` +
        `"${CHOUDOUFU_LIVE_PLAN_OUT_REFUSAL}". A live plan writes no saved plan, so there is no file to name; ` +
        "drop planFile, or drop live if this root runs stock.",
    );
  }
  if (!config.live && config.estate !== undefined) {
    throw new Error(
      `TerraformWatchOp "${config.name}": estate names the estate a live plan looks for markers of, and ` +
        "this Op is not on a live root. Set live: true, or drop estate.",
    );
  }

  // The `live` flag against the root it names. Best-effort and synchronous:
  // `resolveRootModeSync` reads a `chant.config.json` only and returns
  // undefined for anything else, so a `chant.config.ts` project reaches
  // neither branch and TF028 is what reports the mismatch there. Where the
  // mode does resolve, refusing at build time names the Op, which a
  // post-synth diagnostic does too but a run-time failure at the first step
  // does not.
  const resolvedMode = rootMode.mode(config.root, config.cwd)?.mode;
  if (resolvedMode === "live" && !config.live) {
    throw new Error(
      `TerraformWatchOp "${config.name}": root "${config.root}" runs choudoufu with a declared estate, ` +
        "but this Op watches it in stock mode. A stock plan reports drift alone and stays quiet about " +
        "every unowned and adoptable resource in the estate. Set live: true.",
    );
  }
  if (resolvedMode === "state" && config.live) {
    throw new Error(
      `TerraformWatchOp "${config.name}": live: true, but root "${config.root}" declares no estate (or ` +
        "terraform.binary is not \"choudoufu\"), so there is no live system to plan against. Drop " +
        "live, or declare the root's estate.",
    );
  }

  // `id` is what makes `plan.out` legal, and one field of `plan.out` is the
  // only channel by which any part of the plan leaves this Op.
  //
  // A live root reads the live system instead of a state file, so the three
  // things a watch reports come off one `choudoufuLivePlan`: `drift` from
  // `-detailed-exitcode`, and `unowned`/`adoptable` from the `-json` document
  // the same run wrote. Three attributes, one live read: see
  // `ActivityStep.outcomeAttribute`'s array form (#2105).
  const plan = config.live
    ? livePlanStep(config.root, { ...where, ...(config.estate ? { estate: config.estate } : {}), id: "plan" })
    : planStep(config.root, { planFile: config.planFile ?? DEFAULT_PLAN_FILE, ...where, id: "plan" });
  plan.outcomeAttribute = config.live
    ? [
        { name: "Drift", from: "drift" },
        { name: "Unowned", from: "unowned" },
        { name: "Adoptable", from: "adoptable" },
      ]
    : { name: "Drift", from: "changed" };

  const phases = [
    phase("Init", [initStep(config.root, { ...where, ...(config.upgrade ? { upgrade: true } : {}) })]),
    phase("Plan", [plan]),
  ];

  if (findingMode !== "report") {
    // `env` is `reconcilePr`'s name for the thing being reconciled; for
    // terraform that is the root, which with its workspace is the deployment
    // target. `entries: []` and `body` together mean the activity opens what
    // it is given rather than running `chant lifecycle plan` to find out.
    //
    // `op` is what keeps the sticky issue this Op's own (#2319). The root
    // alone does not: a stock drift watch and a `live: true` watch over one
    // root is the pairing this composite is built for, and before #2319 both
    // resolved to one env-keyed marker, so each nightly run rewrote the
    // other's issue title and body. Two Ops in a project do not share a raw
    // name — it names the Op's output directory — though the marker carries
    // the slug rather than the raw name, and the slug is not injective; see
    // `issueMarker` for what that leaves and why it is accepted.
    const report: ActivityStep = {
      kind: "activity",
      fn: "reconcilePr",
      args: {
        env: config.root,
        op: config.name,
        mode: findingMode,
        entries: [],
        title: config.title ?? `Terraform drift in root "${config.root}"`,
        // Stock: the `-no-color` plan. Live: the same plan text with the
        // adoption ledger under it, which `choudoufuLivePlan` composes into
        // one `finding` field precisely so that a body is one reference and
        // the `-json` document has no path into one at all.
        body: config.live ? plan.out.finding : plan.out.text,
        ...(config.branch ? { branch: config.branch } : {}),
      },
      outcomeAttribute:
        findingMode === "pull-request"
          ? { name: "PR", from: "prUrl" }
          : findingMode === "comment"
            ? { name: "Comment", from: "commentUrl" }
            : { name: "Issue", from: "issueUrl" },
    };
    phases.push(phase("Report", [report]));
  }

  const op = Op({
    name: config.name,
    overview: config.live
      ? `Live-plan the "${config.root}" choudoufu estate and report drift, unowned and adoptable resources`
      : `Plan the "${config.root}" terraform root and report drift`,
    labels: {
      Watch: "true",
      TerraformRoot: config.root,
      ...(config.live ? { TerraformMode: "live" } : {}),
    },
    ...(config.schedule ? { schedule: { cron: config.schedule, overlap: "skip" as const } } : {}),
    phases,
  });

  return { op };
}

/** `TerraformWatchOp` where there is no project on disk to read: see `./root-mode.ts`. */
export function TerraformWatchOp(config: TerraformWatchOpConfig): TerraformWatchOpResources {
  return terraformWatchOpWith(unknownRootMode, config);
}
