/**
 * The `aws` namespace in `chant.config.ts`: the profiles
 * `chant run <op> --on aws` starts CodeBuild builds from.
 *
 * ```ts
 * import type { ChantConfig } from "@intentius/chant/config";
 * import "@intentius/chant-lexicon-aws";   // brings the `aws` key into ChantConfig
 *
 * export default {
 *   lexicons: ["aws"],
 *   aws: {
 *     profiles: {
 *       prod: {
 *         region: "eu-central-1",
 *         project: "chant-ops",
 *         gitToken: { secretsManager: "chant/git-token" },
 *       },
 *     },
 *     defaultProfile: "prod",
 *   },
 * } satisfies ChantConfig;
 * ```
 *
 * Core validates the namespace against the schema at load, the types below are
 * derived from it, and they augment `ChantConfig`.
 */

import { z } from "zod";
import type { ChantConfig } from "@intentius/chant/config";

/** A secret by its name in the AWS account. The build reads it with the project's service role. */
const secretRef = z.union([
  /** `<name or ARN>[:<json key>[:<version stage>[:<version id>]]]`, as CodeBuild takes it. */
  z.strictObject({ secretsManager: z.string().min(1) }),
  /** A Systems Manager parameter's name. */
  z.strictObject({ parameterStore: z.string().min(1) }),
]);

/** CodeBuild reserves the prefix, and the runtime keeps a run's identity under the second one. */
const envName = z.string().regex(/^(?!CODEBUILD_|CHANT_CODEBUILD_)[A-Za-z_][A-Za-z0-9_]*$/, "not a variable name a build can have");

export const awsProfileSchema = z.strictObject({
  /** The CodeBuild project the builds are started in. Its service role is the run's identity. */
  project: z.string().min(1),
  /** The project's region. Default `AWS_REGION`, then `AWS_DEFAULT_REGION`. */
  region: z.string().min(1).optional(),
  /**
   * The profile of the AWS shared config files this machine calls CodeBuild
   * with. Default: the AWS CLI's own order, which starts with the environment.
   */
  awsProfile: z.string().min(1).optional(),
  /** The repository the build clones, as an https URL. Default: `origin`'s URL, with an ssh URL rewritten to https. */
  repo: z.string().optional(),
  /** Where the account keeps the token for that repository. The build gets it as `CHANT_GIT_TOKEN`. */
  gitToken: secretRef.optional(),
  /** More secrets for the run, by the variable each becomes. */
  secrets: z.record(envName, secretRef).optional(),
  /** More environment for the run. CodeBuild shows it in the console. */
  env: z.record(envName, z.string()).optional(),
  /** Bash run before the clone, for a repository git reaches with a credential helper of its own, such as CodeCommit. Its exports reach the clone only. CodeBuild shows it with the build. */
  beforeClone: z.string().min(1).optional(),
  /** Bash run once the dependencies are installed. What it exports, the op sees. CodeBuild shows it with the build. */
  preamble: z.string().min(1).optional(),
  /** An image in place of the project's. It needs bash, git and Node. */
  image: z.string().min(1).optional(),
  /** A compute type in place of the project's, such as `BUILD_GENERAL1_MEDIUM`. */
  computeType: z.string().min(1).optional(),
  /** Minutes the build may run, in place of the project's. */
  timeoutMinutes: z.number().int().min(5).max(2160).optional(),
  /** Minutes the build may wait for a machine, in place of the project's. */
  queuedTimeoutMinutes: z.number().int().min(5).max(480).optional(),
  /** Follow the build's CloudWatch log. Default true. Without it the run's steps are read from its record. */
  followLog: z.boolean().optional(),
});

export const awsConfigSchema = z.strictObject({
  profiles: z.record(z.string(), awsProfileSchema).optional(),
  /** Profile used when a run names none. */
  defaultProfile: z.string().optional(),
  /** Written by `chant workspace graph` into the reader project of a `cloudformation` or `cdk` member. */
  member: z.strictObject({ kind: z.enum(["cloudformation", "cdk"]).optional(), dir: z.string().min(1), label: z.string().optional() }).optional(),
});

export type AwsSecretRef = z.infer<typeof secretRef>;
export type AwsProfile = z.infer<typeof awsProfileSchema>;
export type AwsConfig = z.infer<typeof awsConfigSchema>;

declare module "@intentius/chant/config" {
  interface ChantConfig {
    aws?: AwsConfig;
  }
}

/** Compile-time proof that the augmentation reaches `ChantConfig`. */
export type AwsConfigNamespace = NonNullable<ChantConfig["aws"]>;

/** The named profile, else `defaultProfile`. Throws when there is none: a run needs a project to start in. */
export function resolveAwsProfile(config: Pick<ChantConfig, "aws"> | undefined, name?: string): AwsProfile {
  const wanted = name ?? config?.aws?.defaultProfile;
  if (wanted === undefined) {
    throw new Error("aws runtime: no profile. Declare aws.profiles in chant.config.ts, and name one with --profile or aws.defaultProfile.");
  }
  const profile = config?.aws?.profiles?.[wanted];
  if (!profile) throw new Error(`aws runtime: no profile "${wanted}" under aws.profiles in chant.config.ts.`);
  return profile;
}
