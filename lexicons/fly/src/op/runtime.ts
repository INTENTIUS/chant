/**
 * The fly op runtime (#5717): `chant run <op> --on fly` starts a Fly Machine
 * for the run and removes it after.
 *
 * Core's `createMachinePerRunRuntime` is the runtime. This file turns a
 * profile into the host (./run-machines.ts) and the cloud identity
 * (./identity.ts) it runs with.
 */

import { createMachinePerRunRuntime, type MachinePerRunRuntimeOptions, type MachinePerRunTarget } from "@intentius/chant/op/host";
import type { OpRuntimeProvider } from "@intentius/chant/op";
import { flyProfileName, resolveFlyProfile, type FlyProfile } from "../config";
import { DEFAULT_FLAPS_BASE_URL, defaultFlyHttp, resolveEndpoint, type FlyHttp } from "./activities/fly-apply";
import { identityPreamble } from "./identity";
import { flyRunMachines, OUTPUT_FILE, VOLUME_PATH, type FlyRunMachinesOptions } from "./run-machines";
import { flyPoolMachineNames } from "./run-pool";

/** Has bash, git and Node, and runs as root. */
export const DEFAULT_RUN_IMAGE = "node:22-bookworm";

/** What a test replaces. */
export type FlyRunTuning = Pick<FlyRunMachinesOptions, "pollMs" | "patienceMs" | "detachMs" | "reclaimAfterMs" | "poolWaitMs"> & { http?: FlyHttp };

/** What a profile runs with. Pure: no request is made here. `name` is the profile's, which a pool's machines are named after. */
export function flyRunTarget(profile: FlyProfile, env: NodeJS.ProcessEnv, { http, ...tuning }: FlyRunTuning = {}, name = "default", note?: (line: string) => void): MachinePerRunTarget {
  if (profile.pool && profile.volume) {
    throw new Error("fly runtime: a profile has a `pool` or a `volume`, not both. A volume stays on its machine and would carry one run's files to the next. Give the run that needs a volume a profile of its own.");
  }
  const base = resolveEndpoint({ endpoint: profile.apiUrl }, env);
  const tokenVar = profile.apiToken?.env ?? "FLY_API_TOKEN";
  const token = env[tokenVar];
  if (!token && (profile.apiToken || base === DEFAULT_FLAPS_BASE_URL)) {
    throw new Error(`fly runtime: the Fly API token variable ${tokenVar} is not set. \`fly tokens create deploy -a ${profile.app}\` makes a token.`);
  }
  const preamble = [
    ...(profile.volume ? [`mkdir -p ${VOLUME_PATH}/tmp && export TMPDIR=${VOLUME_PATH}/tmp`] : []),
    identityPreamble(profile.identity) ?? "",
  ].filter(Boolean).join("\n");
  const cpuKind = profile.size?.cpuKind ?? "shared";
  const cpus = profile.size?.cpus ?? 2;
  return {
    host: flyRunMachines({
      ...tuning,
      base,
      http: http ?? defaultFlyHttp(token ?? ""),
      app: profile.app,
      image: profile.image ?? DEFAULT_RUN_IMAGE,
      // Fly's floor for a performance CPU is 2048 MB each.
      guest: { cpu_kind: cpuKind, cpus, memory_mb: profile.size?.memoryMb ?? (cpuKind === "performance" ? 2048 : 1024) * cpus },
      ...(profile.region ? { region: profile.region } : {}),
      ...(profile.volume ? { volume: profile.volume } : {}),
      ...(profile.pool ? { pool: { ...profile.pool, profile: name } } : {}),
      ...(note ? { note } : {}),
    }),
    outputFile: OUTPUT_FILE,
    ...(profile.volume ? { dir: `${VOLUME_PATH}/run` } : {}),
    ...(preamble ? { preamble } : {}),
    ...(profile.repo ? { repo: profile.repo } : {}),
    ...(profile.gitToken ? { gitToken: profile.gitToken } : {}),
    env: { ...profile.env, ...(profile.identity?.aws ? { AWS_ROLE_ARN: profile.identity.aws.roleArn } : {}) },
  };
}

/** The `opRuntime` of the fly lexicon. Construction does nothing; the profile is resolved on the first call. */
export function createFlyOpRuntime(opts: Partial<Omit<MachinePerRunRuntimeOptions, "name" | "resolve">> & { tuning?: FlyRunTuning } = {}): OpRuntimeProvider {
  const { tuning, ...rest } = opts;
  const note = (line: string) => (opts.stderr ?? ((chunk: string) => void process.stderr.write(chunk)))(`fly: ${line}\n`);
  return {
    ...createMachinePerRunRuntime({
      ...rest,
      name: "fly",
      resolve: ({ profile, config, env }) => flyRunTarget(resolveFlyProfile(config, profile), env, tuning, flyProfileName(config, profile), note),
    }),
    machineNames: ({ repo, profile, config }) => {
      const { pool, repo: own } = resolveFlyProfile(config, profile);
      return pool && flyPoolMachineNames({ size: pool.size, profile: flyProfileName(config, profile)! }, own ?? repo);
    },
  };
}
