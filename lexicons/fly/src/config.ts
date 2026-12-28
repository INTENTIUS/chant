/**
 * The `fly` namespace in `chant.config.ts` (#5717): the profiles
 * `chant run <op> --on fly` starts machines from.
 *
 * ```ts
 * import type { ChantConfig } from "@intentius/chant/config";
 * import "@intentius/chant-lexicon-fly";   // brings the `fly` key into ChantConfig
 *
 * export default {
 *   lexicons: ["fly"],
 *   fly: {
 *     profiles: {
 *       prod: {
 *         app: "acme-ops",
 *         region: "fra",
 *         gitToken: { env: "GITHUB_TOKEN" },
 *         identity: { aws: { roleArn: "arn:aws:iam::123456789012:role/ops" } },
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

/** A secret named by its environment variable, never a literal value. */
const envRef = z.strictObject({ env: z.string().min(1) });

export const flyProfileSchema = z.strictObject({
  /** The Fly app the machines are started in. It must exist, and is best kept for op runs alone. */
  app: z.string().min(1),
  /** The Fly region, such as `fra`. Omitted, Fly picks one. */
  region: z.string().min(1).optional(),
  /** The image. It needs bash, git and Node. Default `node:22-bookworm`. */
  image: z.string().min(1).optional(),
  /** The machine's size. Default: 2 shared CPUs and 2048 MB. */
  size: z.strictObject({
    cpuKind: z.enum(["shared", "performance"]).optional(),
    cpus: z.number().int().positive().optional(),
    memoryMb: z.number().int().positive().optional(),
  }).optional(),
  /** A volume made for each run and deleted after it, holding the clone and `TMPDIR`. For a run the 8 GB root disk is too small for. */
  volume: z.strictObject({ sizeGb: z.number().int().positive() }).optional(),
  /** The Fly API token, by environment variable. Default `FLY_API_TOKEN`. */
  apiToken: envRef.optional(),
  /** The Machines API's base URL. Default `FLY_FLAPS_BASE_URL`, then the real API. */
  apiUrl: z.string().min(1).optional(),
  /** The repository the machine clones, as an https URL. Default: `origin`'s URL, with an ssh URL rewritten to https. */
  repo: z.string().optional(),
  /**
   * A token for that repository, by environment variable. It is handed
   * to the running machine and is not in the machine's config. Leave it out
   * when the app has a Fly secret named `CHANT_GIT_TOKEN`.
   */
  gitToken: envRef.optional(),
  /** More environment for the run. It is stored in the open in the machine's config. */
  env: z.record(z.string(), z.string()).optional(),
  /** Cloud roles the run takes with the machine's own OIDC token. */
  identity: z.strictObject({
    aws: z.strictObject({ roleArn: z.string().min(1) }).optional(),
    gcp: z.strictObject({
      /** `projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>`. */
      provider: z.string().regex(/^projects\/[^/]+\/locations\/[^/]+\/workloadIdentityPools\/[^/]+\/providers\/[^/]+$/),
      /** The service account to act as. Omitted, the run acts as the federated identity itself. */
      serviceAccount: z.string().min(1).optional(),
    }).optional(),
    azure: z.strictObject({ clientId: z.string().min(1), tenantId: z.string().min(1) }).optional(),
  }).optional(),
});

export const flyConfigSchema = z.strictObject({
  profiles: z.record(z.string(), flyProfileSchema).optional(),
  /** Profile used when a run names none. */
  defaultProfile: z.string().optional(),
});

export type FlyProfile = z.infer<typeof flyProfileSchema>;
export type FlyConfig = z.infer<typeof flyConfigSchema>;

declare module "@intentius/chant/config" {
  interface ChantConfig {
    fly?: FlyConfig;
  }
}

/** Compile-time proof that the augmentation reaches `ChantConfig`. */
export type FlyConfigNamespace = NonNullable<ChantConfig["fly"]>;

/** The named profile, else `defaultProfile`. Throws when there is none: a run needs an app to start in. */
export function resolveFlyProfile(config: Pick<ChantConfig, "fly"> | undefined, name?: string): FlyProfile {
  const wanted = name ?? config?.fly?.defaultProfile;
  if (wanted === undefined) {
    throw new Error("fly runtime: no profile. Declare fly.profiles in chant.config.ts, and name one with --profile or fly.defaultProfile.");
  }
  const profile = config?.fly?.profiles?.[wanted];
  if (!profile) throw new Error(`fly runtime: no profile "${wanted}" under fly.profiles in chant.config.ts.`);
  return profile;
}
