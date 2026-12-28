/**
 * `chant run wave --spec <file> --wave <k> --promotion <file>`: one job of a
 * promoted stage's wave, under the promotion file the promote's deciding job
 * wrote (`../../pipeline/promotion-file.ts`). `--decide` plans the wave and
 * settles its gate, `--share` or `--group` applies under that decision, on a
 * runtime with `--on`, and with none of them the job does both.
 *
 * The spec comes from the pipeline at the file's base commit, never from the
 * checkout, and is written to the stage's rendered spec file. The checkout is
 * put on the release's commit for the job, so the machine an applying job
 * starts checks out that commit. A job that plans runs the promote's
 * `--after-checkout` line first; the forge's job that only starts a machine
 * leaves it to the machine.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CHANT_EXIT } from "../../exit-codes";
import { fetchLifecycle } from "../../lifecycle/git";
import { opWaveJobs, opWaveRecordPath, type OpWavesSpec } from "../../op/op-waves";
import { tellProductWaveEnd, activeProductWaveHook } from "../../op/op-waves-after-plan";
import { opWaveHostUnit, type OpWaveHost } from "../../op/op-waves-host";
import { notifyOpWave } from "../../op/op-waves-notify";
import { HOSTED_CHECK_ENV } from "../../op/host/scripts";
import { gitOpWaveReleasePort } from "../../op/op-waves-release-port";
import { runOpWave, type OpWaveDecision, type RunOpWaveOptions, type RunOpWaveResult } from "../../op/op-waves-run";
import { gitStageArtifactPort, resolveStageReads, withStageReadVariables } from "../../pipeline/artifacts";
import { parsePromotionFile, promotionDecisionProblem } from "../../pipeline/promotion-file";
import { readPipelineAt } from "../../pipeline/read";
import { promoteApprovalOf } from "../../pipeline/spec";
import { bindStageWave, pipelineStageShow, stageRunSpec, writeStageSpec } from "../../pipeline/stage-waves";
import { formatError, formatInfo } from "../format";
import type { CommandContext } from "../registry";
import { onReleaseCommit, productWaveOptions } from "./release-checkout";

/** `run` is `runOpWave`, and `host` resolves `--on`; tests pass their own. */
export interface PromotedWaveSeams {
  run?: (options: RunOpWaveOptions) => Promise<RunOpWaveResult>;
  host?: (on: string, profile: string | undefined, signal: AbortSignal) => Promise<OpWaveHost>;
  options?: Partial<RunOpWaveOptions>;
}

export async function runPromotedWave(ctx: CommandContext, seams: PromotedWaveSeams = {}): Promise<number> {
  const { args } = ctx;
  const fail = (message: string, exitCode: number = CHANT_EXIT.failed): number => {
    console.error(formatError({ message }));
    return exitCode;
  };
  const k = args.wave;
  if (k === undefined) return fail("--promotion runs one wave of a promoted stage: it needs --wave <k>");
  const wrong = args.phase !== undefined ? "--phase" : args.renderSpec ? "--render-spec" : args.policyOnly ? "--policy-only" : undefined;
  if (wrong) return fail(`--promotion reads the stage's waves from the pipeline at the promotion's base, so it takes no ${wrong}`);
  const applying = args.share !== undefined || args.group !== undefined;
  if (args.decide && applying) return fail("--decide and --share or --group are two different jobs; pass one");
  const on = args.on === "local" ? undefined : args.on;
  if (on !== undefined && !applying) return fail("--on runs an applying job's apply on a runtime: pass it with --share or --group");

  const cwd = process.cwd();
  const file = relative(cwd, resolve(args.promotion!));
  let spec: OpWavesSpec | undefined;
  let told = false;
  const checking = process.env[HOSTED_CHECK_ENV] !== undefined;
  const job = { ...(args.share !== undefined ? { share: args.share } : {}), ...(args.group !== undefined ? { group: args.group } : {}) };
  const ending = (of: OpWavesSpec) => ({ spec: of, wave: k, job: args.decide ? ("decide" as const) : args.group !== undefined ? ("group" as const) : args.share !== undefined ? ("share" as const) : ("wave" as const), ...job });
  try {
    if (!existsSync(resolve(file))) return fail(`${file} is not there: a promote's deciding job (components promote --decide) writes it once the release may enter the stage`);
    const text = readFileSync(resolve(file), "utf-8");
    const { promotion, id } = parsePromotionFile(text, file);
    const { stage, base, release } = promotion;
    const read = readPipelineAt(base, cwd);
    if (read.status !== "folded" || read.spec.name !== promotion.pipeline || !read.spec.stages.some((s) => s.name === stage)) {
      return fail(`the pipeline at ${base.slice(0, 12)} has no stage "${stage}" of ${promotion.pipeline}${read.status === "refused" ? `: ${read.line}` : ""}, so nothing is applied`);
    }
    const pipeline = read.spec;
    const shape = stageRunSpec(pipeline, stage);
    if (shape.waves.length !== promotion.waves.length || shape.waves.some((w, i) => w.name !== promotion.waves[i]!.name)) return fail(`the promotion's waves are not stage "${stage}"'s at ${base.slice(0, 12)}, so nothing is applied`);
    const wave = promotion.waves[k - 1];
    if (!wave) return fail(`stage "${stage}" has ${promotion.waves.length} wave(s), so there is no wave ${k}`);
    if (applying) {
      const unit = opWaveHostUnit({ wave: k, ...job });
      if (!opWaveJobs(shape, "spec").some((j) => j.kind === "share" && opWaveHostUnit(j) === unit)) return fail(`wave ${k} of stage "${stage}" has no applying job ${unit}, so nothing is applied`);
      // The decision an apply runs under is this promotion's, whoever handed the file over.
      const path = join(cwd, opWaveRecordPath(shape, k));
      if (!existsSync(path)) return fail(`wave ${k} of stage "${stage}" has no decision (${opWaveRecordPath(shape, k)}), so nothing is applied`);
      const problem = promotionDecisionProblem(promotion, id, k, JSON.parse(readFileSync(path, "utf-8")) as OpWaveDecision);
      if (problem) return fail(`${problem}; nothing is applied`, CHANT_EXIT.moved);
    }

    const stop = new AbortController();
    const onStop = () => stop.abort();
    let host: OpWaveHost | undefined;
    if (on !== undefined) {
      const resolved = seams.host
        ? await seams.host(on, args.profile, stop.signal)
        : await (await import("./wave-host")).opWaveHostOn({ on, ...(args.profile !== undefined ? { profile: args.profile } : {}), plugins: ctx.plugins, signal: stop.signal });
      host = { ...resolved, args: [...(resolved.args ?? []), "--promotion", file], files: { ...resolved.files, [file]: text } };
      process.on("SIGINT", onStop);
      process.on("SIGTERM", onStop);
    }
    // A job that plans reads the artifacts of earlier stages the stage takes; the one that starts a machine plans nothing.
    let variables: Record<string, string> = {};
    if (!host && !checking) {
      await fetchLifecycle().catch(() => false);
      const reads = await resolveStageReads(pipeline, stage, release.digest, gitStageArtifactPort());
      if (reads.status === "refused") return fail(`nothing of stage "${stage}" was applied: ${reads.problems.join("; ")}`);
      variables = reads.variables;
    }
    const product = await productWaveOptions();
    const under = { release: { releaseDigest: release.digest, commit: release.commit }, label: release.label ?? null };
    const named = { releaseDigest: release.digest, ...(release.label ? { label: release.label } : {}) };
    const checkout = host ? { move: promotion.checkout.move } : promotion.checkout;
    // A check on a runtime's machine runs in the target branch's checkout and stays there.
    const at: (run: () => Promise<RunOpWaveResult>) => Promise<RunOpWaveResult | number> = checking ? (run) => run() : (run) => onReleaseCommit(cwd, stage, under, checkout, run, base);
    const got = await at(() =>
      withStageReadVariables(variables, async () => {
        const written = writeStageSpec(pipeline, stage, cwd);
        spec = written.spec;
        let result = await (seams.run ?? runOpWave)({
          ...product,
          ...seams.options,
          ...written,
          wave: k,
          base,
          cwd,
          show: pipelineStageShow(),
          standDown: false,
          releases: seams.options?.releases ?? gitOpWaveReleasePort({ cwd, release: named }),
          promotionId: id,
          ...(promotion.approval && wave.digest !== undefined ? { promotion: { digest: wave.digest, approvedBy: promotion.approval.approvedBy, approvedAt: promotion.approval.approvedAt } } : {}),
          ...(promoteApprovalOf(pipeline) === "pull-request" ? { pullRequestOps: [pipeline.name, written.spec.op] } : {}),
          ...(host ? { host } : {}),
          ...(args.decide ? { decide: true } : {}),
          ...job,
        });
        if (!applying) {
          const bound = await bindStageWave({ spec: pipeline, stage, cwd, release: named, ...(seams.options ? { options: seams.options } : {}), wave: k, name: wave.name, result });
          // The applying jobs and the finish job read the record, so a wave refused as moved says so there.
          if (bound !== result && bound.decision) writeFileSync(join(cwd, opWaveRecordPath(written.spec, k)), `${JSON.stringify(bound.decision, null, 2)}\n`);
          result = bound;
        }
        return result;
      })).finally(() => {
      process.off("SIGINT", onStop);
      process.off("SIGTERM", onStop);
    });
    if (typeof got === "number") return got;
    if (got.checked) return got.exitCode;
    told = true;
    await tellProductWaveEnd(activeProductWaveHook(), { ...ending(spec!), result: got });
    if (args.json) console.log(JSON.stringify(got, null, 2));
    const d = got.decision;
    if (d?.status === "refused" && d.refused?.message) console.error(formatError({ message: d.refused.message, ...(d.approve ? { hint: `Approve the plans made now with: ${d.approve}` } : {}) }));
    if (args.decide && d?.status === "waiting" && d.approve) console.error(formatInfo(`wave ${k} (${wave.name}) waits for an approval of ${d.digest}. Approve it with: ${d.approve}, then run the promote again`));
    await notifyOpWave(spec!, k, { result: got }, job);
    return got.exitCode;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (checking) return fail(message);
    if (spec && !told) await tellProductWaveEnd(activeProductWaveHook(), { ...ending(spec), error: message });
    if (spec) await notifyOpWave(spec, k, { error: message }, job);
    return fail(message);
  }
}
