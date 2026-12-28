/**
 * What an op wave's generated job takes on a forge. Apart from ./op-waves.ts,
 * which the gate-decision and stage-hooks bundles hold: the generators alone
 * need it, and it brings the cloud trade (../ci-identity.ts) with it.
 */

import { applyStage, type ApplyStage } from "../ci-apply-stage";
import { gitlabForgeEnvironment } from "../ci-gitlab-secrets";
import { activeProductWords } from "../ci-product-words";
import { opWaveAt, opWaveGroupOf, opWaveJobCloud, type OpWaveJob, type OpWavesSpec } from "./op-waves";

/**
 * What a job that trades with {@link opWaveJobCloud} takes on `forge`: its
 * trade and the environment it declares. A job that applies takes its apply
 * stage (../ci-apply-stage.ts), so a cloud can tell its token from every plan
 * job's. The deciding job of a wave with `jobs` or a `runtime` holds the plan
 * identity, and keeps the wave's own environment and audience.
 *
 * GitLab hands an environment's variables to every job that names it. With a
 * `runtime` the wave's environment holds what starts the machine, so there
 * the deciding job names `planEnvironment`, else `<product>-forge`, as a
 * split wave's plan job does.
 */
export function opWaveJobStage(forge: string, spec: OpWavesSpec, job: Pick<OpWaveJob, "wave" | "group"> & { kind?: OpWaveJob["kind"] }, product?: string): ApplyStage {
  const wave = opWaveAt(spec, job.wave);
  const cloud = opWaveJobCloud(spec, job);
  const environment = opWaveGroupOf(spec, job)?.environment ?? wave?.environment;
  const plans = job.kind === "decide" && (wave?.jobs !== undefined || wave?.runtime !== undefined);
  if (plans && forge === "gitlab" && wave?.runtime !== undefined) {
    return { ...(cloud ? { cloud } : {}), environment: wave.planEnvironment ?? { name: gitlabForgeEnvironment(product ?? activeProductWords().product) } };
  }
  if (plans) return { ...(cloud ? { cloud } : {}), ...(environment ? { environment } : {}) };
  const starts = job.kind === "share" && wave?.runtime !== undefined;
  const stage = applyStage(forge, cloud, { ...(product !== undefined ? { product } : {}), ...(environment ? { environment } : {}), ...(starts ? { starts } : {}) });
  // A named environment is op-waves.ts's to compare. This is the default one.
  if (starts && stage.environment && stage.environment.name === wave.planEnvironment?.name) {
    throw new Error(`op waves "${spec.name}": wave "${wave.name}" has runtime and its planEnvironment is "${stage.environment.name}", the environment its applying job starts the machine from; the plan runs before the approval, so give it an environment of its own.`);
  }
  return stage;
}
