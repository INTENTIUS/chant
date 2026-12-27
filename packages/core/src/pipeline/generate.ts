/**
 * The pipeline's jobs for a forge, from the folded spec (#5324).
 *
 * Two files:
 *
 * - the merge's waves: the first stage's op-waves spec, rendered by the
 *   lexicon's `generateOpWavesPipeline` with `renderSpec`, so every wave
 *   job runs `chant run wave --render-spec` and reads its spec, and its gate
 *   at the base commit, from `chant pipeline spec --stage <first>`, which
 *   folds `.chant/pipeline.ts` at the commit it is handed. The release cut
 *   and the control dispatch come with that stage's spec;
 * - the promote jobs: one manual job per later stage, from the lexicon's
 *   `generatePipelinePromote`, each running `components promote --to
 *   <stage> --release <release>`. A stage with agent steps (#5358) gets a
 *   job before its promote that holds a read token only and runs them.
 *
 * With `promote.first` (#5677) a merge applies nothing, so the merge's waves
 * give way to the release cut: the lexicon's `generatePipelineReleaseCut`
 * renders one job that runs `releaseCutHook`'s command on a merge.
 *
 * Each stage's jobs log in as that stage alone and take that stage's config
 * and secret set (#5348): the first stage's waves trade for the apply
 * identity `ci.identity.cloud` gives the first stage, and each promote job
 * for its own stage's, with its stage's set as variables and the read of
 * its store secrets.
 */

import { importLexiconPackage, lexiconModulePath } from "../lexicon-module";
import { isLexiconPlugin, type LexiconPlugin, type OpPipelineFile, type OpWavesPipelineOptions, type PipelinePromoteStageInputs } from "../lexicon";
import type { OpWavesSpec } from "../op/op-waves";
import { resolveCloudIdentity, type CloudIdentityDeclaration } from "../ci-identity";
import { environmentSetJobInputs, resolveEnvironmentSet, type EnvironmentSetForge } from "../components/environment-sets";
import { environmentSetForgeVariables } from "../op/op-waves-environment-sets";
import { activeProductWords } from "../ci-product-words";
import type { ReviewRead } from "../ci-review-read";
import { opWaveBinArgv, type OpWaveJob } from "../op/op-waves";
import { opWavesNamer } from "../op/op-waves-names";
import { PR_STALE_JOB } from "../components/pr-pipeline";
import type { PipelineSpec } from "./spec";
import { releaseCutHook, releaseCutOwnRunJobs, stagePromoteForgeReads, stageWavesName, stageWavesSpec } from "./stages";
import { stageAgentKeyEnvs, stageAgentSteps } from "./agent-steps";

/**
 * Options for {@link generatePipeline}: the op-waves generator's, without
 * the spec file and the render, which the pipeline sets, and the cloud
 * identities (#5348): `ci.identity.cloud`, which gives each stage's jobs
 * that stage's apply identity, resolved for the stage and `member`. With
 * `environmentSets`, each stage's jobs take that stage's config and secret
 * set: the first stage's wave jobs through the op-waves generator, and each
 * later stage's promote job here. With `staleNotes` the first stage's
 * workflow, which a merge starts, marks the open pull requests' plan notes
 * stale (#5709); the product plan's `mergeWorkflow` leaves the job out of
 * the pull request workflow. It is refused with `promote.first`, where a
 * merge starts no waves. `releaseCut.ownRunJobs` goes with `promote.first`
 * on GitLab: the jobs of the merge's pipeline that the release cut counts as
 * the commit's checks, since the cut runs in that pipeline.
 */
export type PipelineGenerateOptions = Omit<OpWavesPipelineOptions, "specFile" | "renderSpec"> & {
  identity?: CloudIdentityDeclaration;
  member?: string;
  releaseCut?: { ownRunJobs?: readonly string[] };
  /**
   * The product's config asks the review questions (`risk.questions`), so the
   * promote and recheck jobs of each stage with `holds.risk` read the review:
   * `pull-requests: read` on GitHub, with `actions: read` for `artifacts`, and
   * on GitLab the reading token named here. Without it those jobs hold no
   * token for it, and each question counts as unanswered.
   */
  promoteReviewRead?: ReviewRead;
  /** The shell line the promote and recheck jobs run on the release's commit before the stage's waves (`PipelinePromoteInput.afterCheckout`). */
  promoteAfterCheckout?: string;
  /** The shell that line runs in (`PipelinePromoteInput.afterCheckoutShell`). */
  promoteAfterCheckoutShell?: "sh" | "bash";
  /** GitLab: the product's own note poll schedule, `noteCommandsJob.schedule`, which starts no recheck or resume job (`PipelinePromoteInput.noteSchedule`). */
  noteSchedule?: { variable: string; value: string };
  /** GitLab: the one schedule that starts the recheck jobs (`PipelinePromoteInput.recheckSchedule`). */
  recheckSchedule?: { variable: string; value: string };
};

/** The forges a pipeline renders for, as the set's forge words spell them. */
const SET_FORGES = new Set(["github", "gitlab", "forgejo"]);

/**
 * The first stage's op-waves spec with each wave's cloud identity, from
 * `identity` for the stage, on every wave that names none of its own: the
 * apply identity, or for a wave that applies on a runtime the plan identity,
 * since its deciding job plans here and the machine applies with its own.
 */
function withStageIdentity(shape: OpWavesSpec, stage: string, identity: CloudIdentityDeclaration | undefined, member: string | undefined): OpWavesSpec {
  const found = identity ? resolveCloudIdentity(identity, stage, member) : undefined;
  if (!found) return shape;
  return { ...shape, waves: shape.waves.map((w) => (w.cloud ? w : { ...w, cloud: w.runtime ? found.plan : found.apply })) };
}

/** The runner every wave of a stage names, which its one promote job then runs on. Waves that differ, or name none, leave it to the pipeline's `defaults.runner`. */
function promoteRunner(stage: PipelineSpec["stages"][number]): Pick<PipelinePromoteStageInputs, "runner"> {
  const runner = stage.waves?.[0]?.runner;
  const one = JSON.stringify(runner);
  return runner !== undefined && stage.waves!.every((w) => JSON.stringify(w.runner) === one) ? { runner } : {};
}

/** What a stage's promote reads from the forge, the review its `holds.risk` asks the questions of among it. */
function promoteForgeReads(spec: PipelineSpec, stage: string, review: ReviewRead | undefined): PipelinePromoteStageInputs {
  const reads = stagePromoteForgeReads(spec, stage);
  const asks = review !== undefined && spec.defaults?.step !== undefined && stageWavesSpec(spec, stage).holds?.risk !== undefined;
  const all = [...new Set([...reads, ...(asks ? (["pull-requests", ...(review.artifacts ? ["actions" as const] : [])] as const) : [])])];
  return { ...(all.length > 0 ? { forgeReads: all } : {}), ...(asks ? { reviewRead: review } : {}) };
}

/** What one later stage's promote job adds: its identity and its set. */
function promoteStageInputs(stage: string, lexicon: string, options: PipelineGenerateOptions): PipelinePromoteStageInputs {
  const cloud = options.identity ? resolveCloudIdentity(options.identity, stage, options.member)?.apply : undefined;
  const out: PipelinePromoteStageInputs = cloud ? { cloud } : {};
  if (options.environmentSets && SET_FORGES.has(lexicon)) {
    const forge = lexicon as EnvironmentSetForge;
    const set = resolveEnvironmentSet(options.environmentSets, stage);
    out.variables = environmentSetForgeVariables(set, forge);
    const setup = environmentSetJobInputs(set, forge).setup;
    if (setup.length > 0) out.setup = setup;
  }
  return out;
}

/**
 * What a stage promoted onto an op runtime adds: its waves, which the promote
 * file runs in jobs of their own, and the plan identity in place of the
 * apply identity for the job that decides. Nothing for any other stage.
 */
function hostedStageInputs(spec: PipelineSpec, stage: PipelineSpec["stages"][number], identity: CloudIdentityDeclaration | undefined, member: string | undefined): PipelinePromoteStageInputs {
  const hosted = stage.waves.find((w) => w.runtime !== undefined);
  if (!hosted) return {};
  // A promote runs a stage's op waves when the pipeline applies through a step; else it deploys the member's components here.
  if (spec.defaults?.step === undefined) throw new Error(`stage "${stage.name}" wave "${hosted.name}" has runtime, and a promotion applies a stage's waves only through defaults.step: set the step, or leave runtime out`);
  const cloud = identity ? resolveCloudIdentity(identity, stage.name, member)?.plan : undefined;
  return {
    cloud,
    waves: {
      spec: withStageIdentity(stageWavesSpec(spec, stage.name), stage.name, identity, member),
      specFile: pipelineStageSpecFile(spec, stage.name),
      ...(stage.publish && Object.keys(stage.publish).length > 0 ? { publishes: true } : {}),
    },
  };
}

/** What {@link generatePipeline} rendered. */
export interface PipelineGenerateResult {
  success: boolean;
  files?: OpPipelineFile[];
  jobs?: OpWaveJob[];
  error?: string;
}

async function pluginOf(name: string): Promise<LexiconPlugin | null> {
  try {
    const mod = (await importLexiconPackage(lexiconModulePath(name) ?? `@intentius/chant-lexicon-${name}`)) as Record<string, unknown>;
    return (Object.values(mod).find((v) => isLexiconPlugin(v)) as LexiconPlugin | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * The command a wave job renders its stage's spec with: `<bin> pipeline
 * spec --stage <stage>`, and `--own-run-jobs` with the jobs the stage's
 * release cut counts (terragucci#1531), when there are any.
 */
export function pipelineSpecCommand(stage: string, bin?: string, ownRunJobs: readonly string[] = []): string[] {
  return [...opWaveBinArgv(bin), "pipeline", "spec", "--stage", stage, ...(ownRunJobs.length > 0 ? ["--own-run-jobs", ownRunJobs.join(",")] : [])];
}

/**
 * The jobs the merge's release cut counts (terragucci#1531): the product's
 * `firstWaveNeeds` and the jobs the last wave depended on. A pipeline of one
 * wave has none, and in its own workflow the `stale-notes` job is no longer
 * the check of another one, so on GitHub and Forgejo the cut counts that job
 * by name (#5677). On GitLab the job was in the cut's own pipeline before,
 * so nothing changes there.
 */
function mergeCutJobs(shape: OpWavesSpec, lexicon: string, jobs: readonly OpWaveJob[], options: PipelineGenerateOptions): string[] {
  const own = releaseCutOwnRunJobs(jobs, options.firstWaveNeeds ?? []);
  if (own.length > 0 || !options.staleNotes || (lexicon !== "github" && lexicon !== "forgejo")) return own;
  return [opWavesNamer(shape, lexicon, options.jobNames).name({ role: "stale-notes", name: PR_STALE_JOB })];
}

/** What the merge's release cut reads under `release.green: forge-checks`: check runs, commit statuses, and the workflow runs behind them. */
const CUT_READS = { actions: "read", checks: "read", statuses: "read" } as const;

const FORGE_TOKEN_VARIABLES = ["CHANT_FORGE_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"];

/**
 * The token of the merge's wave jobs (#5677). Their last wave cuts the
 * release, and `forge-checks`, the default where no `ci/green` tag is
 * written, asks the forge for the commit's checks, which takes a token, and
 * in a private repository these scopes. So a pipeline that cuts a release
 * has a `commandToken` with them, under the product's own permissions. A
 * wave whose variables name a forge token keeps that one: with no
 * `commandToken` of the product's, none is added.
 */
function cutCommandToken(shape: OpWavesSpec, stage: string, lexicon: string, options: PipelineGenerateOptions): Pick<OpWavesPipelineOptions, "commandToken"> {
  if (lexicon !== "github" && lexicon !== "forgejo") return {};
  if (options.commandToken === undefined) {
    const set = options.environmentSets ? environmentSetForgeVariables(resolveEnvironmentSet(options.environmentSets, stage), lexicon) : undefined;
    const sets = [options.variables, set, ...shape.waves.flatMap((w) => [w.variables, ...(w.jobs ?? []).map((g) => g.variables)])];
    if (sets.some((vars) => vars !== undefined && FORGE_TOKEN_VARIABLES.some((name) => name in vars))) return {};
  }
  return { commandToken: { ...options.commandToken, permissions: { ...CUT_READS, ...options.commandToken?.permissions } } };
}

/** The file the first stage's wave jobs write their rendered spec over. */
export function pipelineStageSpecFile(spec: Pick<PipelineSpec, "name">, stage: string): string {
  return `.chant/op-waves/${spec.name}-${stage}.spec.json`;
}

/** Render the pipeline's files for `lexicon`. `plugin` is injected in tests. */
export async function generatePipeline(spec: PipelineSpec, lexicon: string, options: PipelineGenerateOptions = {}, plugin?: LexiconPlugin | null): Promise<PipelineGenerateResult> {
  const found = plugin === undefined ? await pluginOf(lexicon) : plugin;
  if (!found?.generateOpWavesPipeline || !found.generatePipelinePromote) {
    return { success: false, error: `Lexicon "${lexicon}" does not render a pipeline. GitHub, GitLab and Forgejo do.` };
  }
  try {
    const first = spec.stages[0]!.name;
    const bin = options.bin ?? activeProductWords().bin;
    const { identity, member, releaseCut: cutOptions, promoteAfterCheckout, promoteAfterCheckoutShell, noteSchedule, recheckSchedule, ...waveOptions } = options;
    const generate = found.generateOpWavesPipeline.bind(found);
    const render = (ownRunJobs: readonly string[]) =>
      generate(withStageIdentity(stageWavesSpec(spec, first, { ownRunJobs }), first, identity, member), {
        ...waveOptions,
        ...(noteSchedule ? { noteSchedule } : {}),
        ...(spec.release?.cut === false ? {} : cutCommandToken(stageWavesSpec(spec, first), first, lexicon, options)),
        ...(bin ? { bin } : {}),
        specFile: pipelineStageSpecFile(spec, first),
        renderSpec: { command: pipelineSpecCommand(first, bin, ownRunJobs) },
      });
    // #5677: with promote.first a merge applies nothing, so the first stage has a promote job like the others and there is no waves workflow.
    const promotesFirst = spec.promote?.first === true;
    if (promotesFirst && options.staleNotes) throw new Error("staleNotes runs beside the first stage's waves on a merge, and with promote.first a merge starts none; leave the stale-notes job in the pull request workflow");
    const cutOwnRunJobs = cutOptions?.ownRunJobs ?? [];
    if (cutOwnRunJobs.length > 0 && !(promotesFirst && lexicon === "gitlab")) throw new Error("releaseCut.ownRunJobs names the jobs of the merge's GitLab pipeline that the release cut counts under promote.first; on GitHub and Forgejo that cut has a workflow of its own, and without promote.first chant names the jobs itself");
    let waves: ReturnType<typeof render> = promotesFirst ? { files: [], jobs: [] } : render([]);
    // terragucci#1531: the merge's release cut counts the jobs its wave depended on, named as this render named them.
    const ownRunJobs = spec.release?.cut === false ? [] : mergeCutJobs(stageWavesSpec(spec, first), lexicon, waves.jobs, options);
    if (ownRunJobs.length > 0) waves = render(ownRunJobs);
    const later = promotesFirst ? spec.stages : spec.stages.slice(1);
    const promote = later.length === 0
      ? []
      : found.generatePipelinePromote({
          pipeline: spec.name,
          stages: later.map((s) => ({
            name: s.name,
            ...(s.forgeEnvironment ? { environment: s.forgeEnvironment } : {}),
            ...promoteRunner(s),
            ...promoteStageInputs(s.name, lexicon, options),
            ...hostedStageInputs(spec, s, identity, member),
            // #5677: the read scopes a review, the change's author or a drift soak needs, and the token to read with.
            ...promoteForgeReads(spec, s.name, options.promoteReviewRead),
            // #5358: the stage's agent steps run in a job of their own before the promote.
            ...(stageAgentSteps(spec, s.name).length > 0 ? { agentSteps: { keyEnvs: stageAgentKeyEnvs(spec, s.name) } } : {}),
          })),
          ...(bin ? { bin } : {}),
          ...(spec.defaults?.runner ? { runner: spec.defaults.runner } : {}),
          // #5425: the product's image and install lines, as the wave jobs take them.
          ...(options.image ? { image: options.image } : {}),
          ...(options.beforeScript && options.beforeScript.length > 0 ? { beforeScript: [...options.beforeScript] } : {}),
          ...(options.jobTimeoutMinutes ? { jobTimeoutMinutes: options.jobTimeoutMinutes } : {}),
          // #5677: with promote.first the first stage applies in its promote, so the control repo is told after that.
          ...(promotesFirst && spec.control
            ? { control: { stage: first, settings: spec.control, waves: stageWavesName(spec, first), specFile: pipelineStageSpecFile(spec, first), ...(options.words ? { words: options.words } : {}) } }
            : {}),
          // #5326: the scheduled re-run of the promotions a soak holds.
          ...(spec.recheck ? { recheck: { schedule: spec.recheck.schedule } } : {}),
          ...(noteSchedule ? { noteSchedule } : {}),
          ...(recheckSchedule ? { recheckSchedule } : {}),
          ...(promoteAfterCheckout !== undefined ? { afterCheckout: promoteAfterCheckout, ...(promoteAfterCheckoutShell !== undefined ? { afterCheckoutShell: promoteAfterCheckoutShell } : {}) } : {}),
          // #5339: with verify-failed among agentFacts' triggers, the promote jobs record failed verifies and soaks for the agent.
          ...(options.agentFacts?.triggers?.includes("verify-failed") ? { agentFacts: { ...(options.agentFacts.relayKeyEnv ? { relayKeyEnv: options.agentFacts.relayKeyEnv } : {}) } } : {}),
        });
    // #5677: with promote.first no wave runs on a merge, so the release cut has a job of its own.
    const cut = promotesFirst ? releaseCutHook(spec, cutOwnRunJobs) : undefined;
    const defaults = spec.defaults;
    const release = cut
      ? (found.generatePipelineReleaseCut?.({
          pipeline: spec.name,
          command: cut.command,
          ...(defaults?.branches ? { branches: defaults.branches } : {}),
          ...(defaults?.defaultBranch ? { defaultBranch: true } : {}),
          ...(defaults?.runner ? { runner: defaults.runner } : {}),
          ...(options.image ? { image: options.image } : {}),
          ...(options.beforeScript && options.beforeScript.length > 0 ? { beforeScript: [...options.beforeScript] } : {}),
        }) ?? [])
      : [];
    return { success: true, files: [...waves.files, ...release, ...promote], jobs: waves.jobs };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
