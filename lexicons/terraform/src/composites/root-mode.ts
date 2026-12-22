/**
 * How a composite asks what mode a root runs in, passed in: on Node it reads
 * the project's files (`./node-root-mode.ts`). A page has none to read
 * synchronously and answers "unknown", as Node does for every project on a
 * `chant.config.ts`; TF026, TF027 and TF028 check the same facts of the parsed HCL.
 */
import type { LivePolicyVerbs } from "../op/activities/live-detect";
import type { ResolvedRootMode } from "../op/resolve-root-mode";

export interface RootModeReader {
  mode(root: string, cwd?: string): ResolvedRootMode | undefined;
  policyVerbs(dir: string): LivePolicyVerbs | undefined;
}

export const unknownRootMode: RootModeReader = { mode: () => undefined, policyVerbs: () => undefined };
