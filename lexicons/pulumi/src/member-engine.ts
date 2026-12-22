/**
 * Which engine runs a Pulumi member: stock `pulumi` or plunge, its fork
 * (#4453). The rule is in `./run.ts`'s module comment, which re-exports
 * {@link pulumiMemberEngine}. It lives here, apart from the runner, so the
 * graph read (`./workspace-member.ts`, which runs nothing) can ask it too:
 * only a member on plunge has a checked-in `engine-graph.json` read (#4529).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  pulumiMemberEngineOn,
  readPlywoodEngineOn,
  type PulumiMemberEngine,
  type PulumiMemberEngineOptions,
  type PulumiMemberEngineSource,
} from "./member-engine-read";

export type { PulumiMemberEngine, PulumiMemberEngineOptions, PulumiMemberEngineSource } from "./member-engine-read";

/**
 * The `engine` and `backend` keys of the nearest `plywood.yml`, looking in
 * `dir` and each parent up to the repository root. plywood passes no
 * detection of its own: the file is read here (chant#4559).
 */
export function readPlywoodEngine(dir: string, stopAt?: string): { file: string; engine?: PulumiMemberEngine; backend?: string } | undefined {
  return readPlywoodEngineOn({ fs, path }, dir, stopAt);
}

/**
 * Which engine runs the member, the rule that said so, and where it came from
 * (see `./run.ts`'s module comment). First rule that answers:
 * the member's config, `engine` (then a `plunge+` `backend`) in `plywood.yml`,
 * `PULUMI_BACKEND_URL`, `backend.url` in `Pulumi.yaml`, else pulumi.
 */
export function pulumiMemberEngine(
  dir: string,
  configured?: PulumiMemberEngine,
  opts: PulumiMemberEngineOptions = {},
): { engine: PulumiMemberEngine; because: string; source: PulumiMemberEngineSource } {
  return pulumiMemberEngineOn({ fs, path }, dir, configured, { ...opts, env: opts.env ?? process.env });
}
