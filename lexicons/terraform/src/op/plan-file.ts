/**
 * The two facts about plan files the Op composites word their steps with.
 * Apart from `./activities/terraform.ts`, which runs the binary, so a composite
 * also builds its Op in a browser. That module re-exports both.
 */

/** Plan file written into the root directory when a step names none. */
export const DEFAULT_PLAN_FILE = "chant.tfplan";

/**
 * choudoufu's own refusal summary for `-out` on the `live-plan -estate`
 * surface (`internal/command/live_mode.go`). That is the one surface where a
 * saved plan file is still refused: a directory reached through `-estate` has
 * no `live` block, so plain `plan` and `apply` there are ordinary state-backed
 * commands and a file written from this form would be applied by something
 * that never heard of the estate. Under a `live` block `plan -out` is
 * accepted (choudoufu #878).
 */
export const CHOUDOUFU_LIVE_PLAN_OUT_REFUSAL =
  "Saved plan files are not available under live resource markers";
