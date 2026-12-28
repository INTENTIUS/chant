/**
 * The aws op runtime: `chant run <op> --on aws` starts a CodeBuild build for
 * the run, with the project's service role as its identity.
 *
 * Core's `createMachinePerRunRuntime` is the runtime. This file turns a
 * profile into the host (./codebuild.ts).
 */

import { createMachinePerRunRuntime, GIT_TOKEN_ENV, type MachinePerRunRuntimeOptions, type MachinePerRunTarget } from "@intentius/chant/op/host";
import type { OpRuntimeProvider } from "@intentius/chant/op";
import type { AwsReadHttp } from "../api/read-client";
import { resolveAwsProfile, type AwsProfile } from "../config";
import { codeBuildRunMachines, type CodeBuildRunMachinesOptions } from "./codebuild";

/** What a test replaces. */
export type AwsRunTuning = Pick<CodeBuildRunMachinesOptions, "pollMs" | "patienceMs" | "note"> & { http?: AwsReadHttp };

/** The environment the client's calls resolve credentials from. A named profile wins over keys in it, as `aws --profile` does. */
function clientEnv(env: NodeJS.ProcessEnv, awsProfile: string | undefined): NodeJS.ProcessEnv {
  if (!awsProfile) return env;
  const { AWS_ACCESS_KEY_ID: _id, AWS_SECRET_ACCESS_KEY: _key, AWS_SESSION_TOKEN: _token, ...rest } = env;
  return { ...rest, AWS_PROFILE: awsProfile };
}

/** What a profile runs with. Pure: no request is made here. */
export function awsRunTarget(profile: AwsProfile, env: NodeJS.ProcessEnv, { http, ...tuning }: AwsRunTuning = {}): MachinePerRunTarget {
  const region = profile.region ?? (env.AWS_REGION || env.AWS_DEFAULT_REGION);
  if (!region) throw new Error("aws runtime: no region. Set `region` in the profile, or AWS_REGION.");
  const secrets = { ...profile.secrets, ...(profile.gitToken ? { [GIT_TOKEN_ENV]: profile.gitToken } : {}) };
  const open = Object.keys(profile.env ?? {}).find((name) => name in secrets);
  if (open) throw new Error(`aws runtime: the profile names ${open} under env and as a secret. Keep the secret.`);
  const { project, image, computeType, timeoutMinutes, queuedTimeoutMinutes, followLog } = profile;
  return {
    host: codeBuildRunMachines({
      ...tuning,
      project,
      client: { region, env: clientEnv(env, profile.awsProfile), ...(http ? { http } : {}) },
      secrets,
      image,
      computeType,
      timeoutMinutes,
      queuedTimeoutMinutes,
      followLog,
    }),
    ...(profile.repo ? { repo: profile.repo } : {}),
    ...(profile.beforeClone ? { beforeClone: profile.beforeClone } : {}),
    ...(profile.preamble ? { preamble: profile.preamble } : {}),
    ...(profile.env ? { env: profile.env } : {}),
  };
}

/** The `opRuntime` of the aws lexicon. Construction does nothing; the profile is resolved on the first call. */
export function createAwsOpRuntime(opts: Partial<Omit<MachinePerRunRuntimeOptions, "name" | "resolve">> & { tuning?: AwsRunTuning } = {}): OpRuntimeProvider {
  const { tuning, ...rest } = opts;
  const write = opts.stderr ?? ((chunk: string) => void process.stderr.write(chunk));
  return createMachinePerRunRuntime({
    ...rest,
    name: "aws",
    resolve: ({ profile, config, env }) =>
      awsRunTarget(resolveAwsProfile(config, profile), env, { note: (line) => write(`aws: ${line}\n`), ...tuning }),
  });
}
