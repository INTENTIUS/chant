/** {@link RootModeReader} over the project on disk. */
import { detectLivePolicyVerbs } from "../op/activities/live-detect";
import { resolveRootModeSync } from "../op/resolve-root-mode";
import type { RootModeReader } from "./root-mode";

export const nodeRootMode: RootModeReader = { mode: resolveRootModeSync, policyVerbs: (dir) => detectLivePolicyVerbs(dir) };
