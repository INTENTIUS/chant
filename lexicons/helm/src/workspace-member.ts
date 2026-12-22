/**
 * Reading a helm-chart workspace member into the graph (#3179).
 *
 * `chant workspace graph` writes a reader project for a member of kind
 * `helm-chart`, with `helm.member` in its config (see `workspace-kinds.json`).
 * The plugin's `buildRoots` hook calls {@link readHelmMember}: `helm template`
 * over the chart directory, and the rendered objects are the member's nodes.
 *
 * With no `helm` binary the member contributes no objects, and its report says
 * `rendered: false` with the reason. A render the binary ran and refused (a
 * template that doesn't parse, a dependency that isn't built) is not that case
 * and throws, so a broken chart is never a quiet empty graph.
 */
import { execFile } from "node:child_process";
import * as path from "node:path";
import { promisify } from "node:util";
import type { Declarable } from "@intentius/chant/declarable";
import * as portable from "./portable/workspace-member";
import type { HelmMemberConfig, HelmMemberReport, HelmRunner } from "./portable/workspace-member";

export type { HelmMemberConfig, HelmMemberReport, HelmRunner } from "./portable/workspace-member";

const execFileAsync = promisify(execFile);

export const defaultHelmRunner: HelmRunner = (args) => execFileAsync("helm", args, { maxBuffer: 64 * 1024 * 1024 });

/** The exact render argv: the release is named for the chart directory. */
export function helmTemplateArgs(dir: string): string[] {
  return portable.helmTemplateArgs(path, dir);
}

export async function readHelmMember(opts: {
  member: HelmMemberConfig;
  run?: HelmRunner;
}): Promise<{ entities: Map<string, Declarable>; warnings: string[]; report: HelmMemberReport }> {
  return portable.readHelmMember(path, { member: opts.member, run: opts.run ?? defaultHelmRunner });
}

export { lastMemberReport, setLastMemberReport } from "./member-report";
