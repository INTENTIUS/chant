/**
 * The names of a pull request's plan jobs (#5709): the plan, its note, the
 * plan a comment asks for again and that plan's note. Every renderer takes
 * them from here, and the CI product contract (../product/contract.ts) holds
 * the same four, so a required check reads the same in each product. No
 * module is imported, so a generator or a product's bundle can read the
 * names alone.
 *
 * A name here is one a repository's branch protection may ask for: changing
 * one stops the pull requests of every repository that requires it.
 */

/** The plan jobs' names, by role. */
export const PLAN_JOB_NAMES = {
  plan: "plan",
  note: "plan-note",
  replan: "replan",
  replanNote: "replan-note",
} as const;

/** A role of {@link PLAN_JOB_NAMES}. */
export type PlanJobRole = keyof typeof PLAN_JOB_NAMES;

/**
 * The names the pull request loop (`chant build --pr-loop`) gives the plan a
 * comment asks for again. They stay its default, since a repository may
 * require them; `previewJobNames: "replan"` gives the loop's jobs the names
 * in {@link PLAN_JOB_NAMES}.
 */
export const PREVIEW_JOB_NAMES = { replan: "comment-preview", replanNote: "comment-preview-note" } as const;
