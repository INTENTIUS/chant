/**
 * Generate mode for Azure Pipelines (#5350): `chant build --components
 * --generate azure-devops` writes the deploy pipeline or the gated-wave
 * pipeline of a component project, run by hand from the pipeline's page, as
 * the GitHub generator's run from `workflow_dispatch`.
 *
 * - The deploy pipeline is one stage per wave of the component graph
 *   (`resolveComponentGraph`) and one job per component, each depending on
 *   its dependencies' jobs. A component that another depends on dumps its
 *   outputs, keeps them as a pipeline artifact, and each dependent takes
 *   them and seeds from them. With `promoteTo`, each component with a
 *   publish step keeps its digest and its build archive, and a `promote`
 *   stage promotes the digests this run recorded.
 * - The gated-wave pipeline is one stage per wave, each running `chant
 *   components fan-out` for its wave behind its gate and keeping the attempt
 *   record for the next. A wave that waits fails its job; approve it, then
 *   rerun the stage's failed jobs.
 *
 * - The pull request loop (`prLoop`) is one pipeline that plans each pull
 *   request in the run its build validation policy starts, posts the note
 *   and status, records each merge, and with `noteCommands` polls the
 *   threads for comment commands on a schedule (./generate-pr-pipeline.ts).
 *   The loop's options with no Azure Pipelines form are refused by name.
 */

import { resolveComponentGraph, type DriverComponent } from "@intentius/chant/components/driver";
import { hasPublishStep, promoteArchivePaths } from "@intentius/chant/components/promote";
import { gatedWaveJobs, GATED_WAVE_RECORD } from "@intentius/chant/components/gated-wave-pipeline";
import { CI_IMAGE, ciJobName, fillCommand } from "@intentius/chant/ci-jobs";
import type { ComponentPipelineJob, ComponentPipelineOptions, ComponentPipelineResult } from "@intentius/chant/lexicon";
import { emitPipelineYAML } from "../serializer";
import { adoJob, adoName, adoPool, CHECKOUT_STEP, keepSteps, memberDir, scriptStep, takeSteps } from "./ado-jobs";
import { azurePrLoopDoc, azurePrLoopJobs, azureRunners } from "./generate-pr-pipeline";

/** The deploy pipeline's stages and jobs. */
function deployDoc(components: DriverComponent[], env: string, options: ComponentPipelineOptions, image: string, dir: string | undefined): { stages: Array<Record<string, unknown>>; waveStages: string[]; jobs: ComponentPipelineJob[] } {
  const runCommand = options.runCommand ?? ["chant", "run", "--components", "{name}", "--env", env];
  const { waves } = resolveComponentGraph(components);
  const byName = new Map(components.map((c) => [c.name, c]));
  const dependedUpon = new Set<string>();
  for (const c of components) for (const dep of c.dependsOn ?? []) dependedUpon.add(dep);
  const promoteTo = options.promoteTo;
  const pinned = new Set<string>();
  if (promoteTo !== undefined) {
    for (const c of components) if (hasPublishStep(c)) pinned.add(c.name);
    if (pinned.size === 0) throw new Error("no component has a publish step, so no deploy records a release for the promote job to promote");
  }
  const kept = (name: string) => `components-${env}-${name}`;
  const jobName = (name: string) => adoName(ciJobName(name));
  const pool = adoPool("the pipeline", undefined, options.azureDevOps);
  const stages: Array<Record<string, unknown>> = [];
  const waveStages: string[] = [];
  const jobs: ComponentPipelineJob[] = [];
  waves.forEach((wave, i) => {
    const stage = `wave_${i + 1}`;
    waveStages.push(`wave-${i + 1}`);
    const jobsDoc = wave.map((name) => {
      const component = byName.get(name)!;
      const deps = component.dependsOn ?? [];
      const parts = fillCommand(runCommand, name);
      for (const dep of deps) parts.push("--seed-outputs", `${dep}.outputs.json`);
      if (dependedUpon.has(name)) parts.push("--dump-outputs", `${name}.outputs.json`);
      if (pinned.has(name)) parts.push("--digest-file", `${name}.digest`);
      const keep = [...(dependedUpon.has(name) ? [`${name}.outputs.json`] : []), ...(promoteTo !== undefined ? promoteArchivePaths(component) : []), ...(pinned.has(name) ? [`${name}.digest`] : [])];
      jobs.push({ jobName: jobName(name), component: name, stage: `wave-${i + 1}`, needs: deps.map(jobName).sort() });
      return adoJob(jobName(name), `Deploy ${name} to ${env}`, {
        pool,
        image,
        // A job in a later stage waits for its stage; its dependencies ran in earlier ones.
        steps: [
          CHECKOUT_STEP,
          ...(deps.length > 0 ? takeSteps(deps.map(kept), `the outputs of ${deps.join(", ")}`, dir) : []),
          scriptStep([...(options.beforeScript ?? []), parts.join(" "), ...(options.extraScript ?? [])], `chant run --components ${name}`, dir ? { dir } : {}),
          ...(keep.length > 0 ? keepSteps(kept(name), keep, `what ${name}'s later jobs read`, dir) : []),
        ],
      });
    });
    stages.push({ stage, displayName: `wave ${i + 1}`, ...(i > 0 ? { dependsOn: [`wave_${i}`] } : { dependsOn: [] }), jobs: jobsDoc });
  });
  if (promoteTo !== undefined) {
    const command = [...(options.promoteCommand ?? ["chant", "components", "promote", "--from", env, "--to", promoteTo])];
    for (const name of [...pinned].sort()) command.push("--digest", `"${name}=$(cut -d= -f2- ${name}.digest)"`);
    const promoteJob = `promote-${ciJobName(promoteTo)}`;
    if (components.some((c) => ciJobName(c.name) === promoteJob)) throw new Error(`the promote job "${promoteJob}" has the same name as a component job; rename the component`);
    jobs.push({ jobName: adoName(promoteJob), component: promoteJob, stage: promoteJob, needs: jobs.map((j) => j.jobName).sort() });
    stages.push({
      stage: "promote",
      displayName: `promote to ${promoteTo}`,
      dependsOn: [`wave_${waves.length}`],
      jobs: [
        adoJob(adoName(promoteJob), `Promote to ${promoteTo}`, {
          pool,
          image,
          steps: [
            CHECKOUT_STEP,
            ...takeSteps(components.filter((c) => pinned.has(c.name) || promoteArchivePaths(c).length > 0).map((c) => kept(c.name)), "the digests and build archives", dir),
            scriptStep([...(options.beforeScript ?? []), command.join(" "), ...(options.extraScript ?? [])], `chant components promote --to ${promoteTo}`, dir ? { dir } : {}),
          ],
        }),
      ],
    });
  }
  return { stages, waveStages, jobs };
}

/** The gated-wave pipeline's stages and jobs. */
function gatedWaveDoc(components: DriverComponent[], env: string, options: ComponentPipelineOptions, image: string, dir: string | undefined): { stages: Array<Record<string, unknown>>; waveStages: string[]; jobs: ComponentPipelineJob[] } {
  const waveJobs = gatedWaveJobs(components, env, options.gatedWaves!);
  const pool = adoPool("the pipeline", undefined, options.azureDevOps);
  const record = (wave: number) => `components-${env}-fan-out-wave-${wave}`;
  const stages = waveJobs.map((j) => ({
    stage: adoName(j.jobName),
    displayName: `wave ${j.wave}`,
    dependsOn: j.needs.map(adoName),
    jobs: [
      adoJob(adoName(j.jobName), `Fan out wave ${j.wave} behind ${options.gatedWaves!.gate}-wave-${j.wave}`, {
        pool,
        image,
        steps: [
          CHECKOUT_STEP,
          ...(j.wave > 1 ? takeSteps([record(j.wave - 1)], "the attempt record", dir) : []),
          scriptStep([...(options.beforeScript ?? []), j.command.join(" "), ...(options.extraScript ?? [])], `chant components fan-out --wave ${j.wave}`, dir ? { dir } : {}),
          ...keepSteps(record(j.wave), [GATED_WAVE_RECORD], "the attempt record", dir),
        ],
      }),
    ],
  }));
  return {
    stages,
    waveStages: waveJobs.map((j) => j.jobName),
    jobs: waveJobs.map((j) => ({ jobName: adoName(j.jobName), component: `wave ${j.wave}`, stage: j.jobName, needs: j.needs.map(adoName) })),
  };
}

/**
 * `chant build --components --generate azure-devops`: the pipeline for a
 * component project. Throws for a dependency cycle or an unknown
 * dependency, as the other generators do.
 */
export function generateAzureDevOpsPipeline(components: DriverComponent[], options: ComponentPipelineOptions = {}): ComponentPipelineResult {
  const env = options.env ?? "production";
  const image = options.image ?? CI_IMAGE;
  // Every graph is resolved first, so a cycle is refused whichever pipeline it is.
  resolveComponentGraph(components);
  const dir = memberDir(options.member);
  if (options.prLoop) {
    if (options.gatedWaves || options.promoteTo !== undefined) throw new Error("--generate azure-devops writes the pull request loop on its own; drop --wave-gate and --promote-to with --pr-loop");
    const loop = options.prLoop;
    const jobs = azurePrLoopJobs(env, loop, options.member?.name);
    const { doc, header, jobNames } = azurePrLoopDoc(jobs, {
      env,
      title: `chant pull request loop${options.member ? ` of member ${options.member.name}` : ""}, environment ${env}.`,
      ...(loop.branch ? { branch: loop.branch } : {}),
      image,
      ...(options.beforeScript ? { beforeScript: options.beforeScript } : {}),
      ...(options.extraScript ? { extraScript: options.extraScript } : {}),
      ...(loop.engineSetup ? { engineSetup: loop.engineSetup } : {}),
      ...(options.variables ? { variables: options.variables } : {}),
      ...(dir ? { dir } : {}),
      ...(options.azureDevOps ? { azureDevOps: options.azureDevOps } : {}),
      ...azureRunners(loop),
    });
    return { yaml: emitPipelineYAML(doc, header), stages: jobNames, jobs: jobNames.map((j) => ({ jobName: j, component: "pull request loop", stage: j, needs: j === "plan_note" ? ["plan"] : [] })), env };
  }
  let body: ReturnType<typeof deployDoc>;
  if (options.gatedWaves) {
    if (options.promoteTo !== undefined) throw new Error("a gated-wave pipeline has no promote job; drop --promote-to or --wave-gate");
    body = gatedWaveDoc(components, env, options, image, dir);
  } else {
    body = deployDoc(components, env, options, image, dir);
  }
  const header = [
    `chant components${options.member ? ` of member ${options.member.name}` : ""}, environment ${env}: add this file as a pipeline in Azure DevOps and run it from the pipeline's page.`,
    ...(options.gatedWaves ? ["A wave that waits at its gate fails its job; approve it with chant approve, then rerun the stage's failed jobs."] : []),
  ].join("\n");
  const yaml = emitPipelineYAML({ trigger: "none", pr: "none", variables: { ...options.variables, CHANT_ENV: env }, stages: body.stages }, header);
  return { yaml, stages: body.waveStages, jobs: body.jobs, env };
}
