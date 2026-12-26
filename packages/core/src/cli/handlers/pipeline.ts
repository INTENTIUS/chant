/**
 * `chant pipeline` (#5324): the member's folded pipeline.
 *
 *   pipeline spec [--stage <stage> [--own-run-jobs <name,...>]] [--at <commit>]
 *       print the folded spec, or with --stage that stage's op-waves spec.
 *       With --at, or CHANT_WAVES_SPEC_AT set (a wave job's render), the file
 *       is folded as it stood at that commit, and a commit with no pipeline
 *       prints nothing and exits 0, which a wave job reads as a spec absent
 *       at base. A file outside the subset exits 1 with its finding.
 *       --own-run-jobs <name,...> (with --stage): the jobs the first stage's
 *       release-cut hook passes to release cut (terragucci#1531), which
 *       `pipeline generate` writes into the wave jobs' render command.
 *   pipeline generate <github|gitlab|forgejo> [--output <dir>] [--format json]
 *       write the merge's waves workflow and the promote workflow
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { GENERATED_MARKER } from "../../discovery/files";
import { detectForge } from "../../pr-forge";
import { followOnRunFromEnv } from "../../op/follow-on-run";
import { OP_WAVES_SPEC_AT_ENV } from "../../op/op-waves-render-spec";
import { readMemberPipeline, readPipelineAt, type PipelineRead } from "../../pipeline/read";
import { stageWavesSpec } from "../../pipeline/stages";
import { PIPELINE_FILE } from "../../pipeline/spec";
import { formatBold, formatError, formatSuccess } from "../format";
import type { CommandContext } from "../registry";
import { DEFAULT_OP_PIPELINE_DIRS } from "./run-generate";

const USAGE = "chant pipeline spec [--stage <stage> [--own-run-jobs <name,...>]] [--at <commit>] | chant pipeline generate <github|gitlab|forgejo> [--output <dir>] [--format json]";

function refused(read: Extract<PipelineRead, { status: "refused" }>): number {
  console.error(formatError({ message: `${read.line}`, hint: "A pipeline file stays inside the TypeScript-as-data subset: it is folded, never run." }));
  return 1;
}

/**
 * Whether the run renders the spec inside a follow-on run: one that carries a
 * commit, or a wave after the stage's last (rest) wave. A follow-on, or a run
 * resumed by a dispatch, has none of the first run's jobs, so a release cut
 * there must not name them as its own (terragucci#1531).
 */
export function renderedInFollowOn(lastWave: number, env: Record<string, string | undefined> = process.env): boolean {
  const { wave, commit } = followOnRunFromEnv(env);
  return commit !== undefined || (wave !== undefined && Number(wave) > lastWave);
}

/**
 * Whether the run is one Forgejo reports no commit status for (#5677): a run
 * started by hand. A release cut there cannot find a job of its own run, so
 * it names none and is judged by the commit's other checks, the push run's
 * among them, since Forgejo tells runs apart by number.
 */
export function renderedInUnreportedRun(env: Record<string, string | undefined> = process.env): boolean {
  return detectForge(env) === "forgejo" && (env.FORGEJO_EVENT_NAME ?? env.GITHUB_EVENT_NAME) === "workflow_dispatch";
}

export async function runPipelineSpec(ctx: CommandContext): Promise<number> {
  const { args } = ctx;
  const at = args.at ?? process.env[OP_WAVES_SPEC_AT_ENV] ?? undefined;
  const read = at ? readPipelineAt(at, process.cwd()) : readMemberPipeline(process.cwd());
  if (read.status === "absent") {
    if (at) return 0;
    console.error(formatError({ message: `this member has no ${PIPELINE_FILE}`, hint: USAGE }));
    return 1;
  }
  if (read.status === "refused") return refused(read);
  try {
    if (args.ownRunJobs && !args.lockStage) throw new Error("--own-run-jobs goes with --stage: it names the jobs that stage's release-cut hook counts");
    let out = args.lockStage ? stageWavesSpec(read.spec, args.lockStage, args.ownRunJobs ? { ownRunJobs: args.ownRunJobs } : {}) : read.spec;
    // A follow-on or resumed run has none of the first run's jobs: the cut then names no own-run jobs and needs a check from another workflow.
    if (args.lockStage && args.ownRunJobs && (renderedInFollowOn((out as { waves: unknown[] }).waves.length) || renderedInUnreportedRun())) out = stageWavesSpec(read.spec, args.lockStage);
    console.log(JSON.stringify(out, null, 2));
    return 0;
  } catch (err) {
    console.error(formatError({ message: err instanceof Error ? err.message : String(err) }));
    return 1;
  }
}

export async function runPipelineGenerate(ctx: CommandContext): Promise<number> {
  const { args } = ctx;
  const provider = args.extraPositional;
  if (!provider) {
    console.error(formatError({ message: "pipeline generate needs a forge: github, gitlab or forgejo", hint: USAGE }));
    return 1;
  }
  const read = readMemberPipeline(process.cwd());
  if (read.status === "absent") {
    console.error(formatError({ message: `this member has no ${PIPELINE_FILE}`, hint: USAGE }));
    return 1;
  }
  if (read.status === "refused") return refused(read);
  const { generatePipeline } = await import("../../pipeline/generate");
  // #5348: each stage's identity and its config and secret set, from the workspace declaration.
  let declared: { identity?: import("../../ci-identity").CloudIdentityDeclaration; environmentSets?: import("../../components/environment-sets").EnvironmentSets; member?: string } = {};
  try {
    const { declaredCloudIdentityDeclaration, declaredEnvironmentSets } = await import("../../workspace/ci-cloud-identity");
    const [identity, environmentSets] = await Promise.all([declaredCloudIdentityDeclaration(process.cwd()), declaredEnvironmentSets(process.cwd())]);
    const member = await memberName(process.cwd());
    declared = { ...(identity ? { identity } : {}), ...(environmentSets ? { environmentSets } : {}), ...(member ? { member } : {}) };
  } catch (err) {
    console.error(formatError({ message: err instanceof Error ? err.message : String(err) }));
    return 1;
  }
  const result = await generatePipeline(read.spec, provider, declared);
  if (!result.success) {
    console.error(formatError({ message: result.error ?? "Failed to generate the pipeline" }));
    return 1;
  }
  const header = `# ${GENERATED_MARKER}. Regenerate with: chant pipeline generate ${provider}\n`;
  const outDir = args.output ?? DEFAULT_OP_PIPELINE_DIRS[provider] ?? ".";
  const files = (result.files ?? []).map((f) => ({ name: f.name, path: join(outDir, f.name), content: header + f.yaml }));
  if (args.format === "json") {
    console.log(JSON.stringify({ files, jobs: result.jobs ?? [] }, null, 2));
    return 0;
  }
  for (const file of files) {
    const target = resolve(file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
    console.error(formatSuccess(`wrote ${formatBold(file.path)}`));
  }
  return 0;
}

/** The workspace member whose directory holds `cwd`, or undefined. */
async function memberName(cwd: string): Promise<string | undefined> {
  const { findWorkspaceRoot } = await import("../../project-root");
  const found = findWorkspaceRoot(cwd);
  if (!found) return undefined;
  const [{ readDeclaration }, { workingTree }, { memberHolding }, { relative, sep }] = await Promise.all([import("../../workspace/declaration"), import("../../workspace/tree"), import("../../workspace/record-assets"), import("node:path")]);
  const rel = relative(found.dir, resolve(cwd));
  if (rel.startsWith("..")) return undefined;
  const posix = sep === "/" ? rel : rel.split(sep).join("/");
  return memberHolding(posix === "" ? "." : posix, readDeclaration(workingTree(found.dir)).members ?? []) ?? undefined;
}

export async function runPipelineUnknown(): Promise<number> {
  console.error(formatError({ message: "chant pipeline takes spec, generate, artifacts or release-of", hint: USAGE }));
  return 1;
}
