/**
 * The `fly` namespace in `chant.config.ts` (#5717): the profiles
 * `chant run <op> --on fly` starts machines from, and under `sprites` the ones
 * `chant run <op> --on sprites` runs with.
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
  /**
   * Keep up to `size` stopped machines and run on one of them, in place of a
   * machine made for each run. Omitted, there is no pool. Not with `volume`.
   */
  pool: z.strictObject({
    size: z.number().int().min(1).max(100),
    /** With every machine in use, `wait` (the default) for one, or start a `machine` for the run alone, named after its op. */
    whenFull: z.enum(["wait", "machine"]).optional(),
  }).optional(),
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

/** The name of an environment variable a run is given. */
const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);

/** One rule of a Sprite's network policy: a domain, a preset of Fly's, or an address. */
const networkRule = z.union([
  z.strictObject({
    /** `api.example.com`, `*.example.com` or `*`. */
    domain: z.string().min(1),
    action: z.enum(["allow", "deny"]),
    methods: z.array(z.string().min(1)).optional(),
    paths: z.array(z.string().min(1)).optional(),
  }),
  z.strictObject({ include: z.enum(["ai-apis", "package-registries", "os-packages", "source-hosting", "container-registries", "cloud-apis", "fly", "telemetry", "schemas", "defaults"]) }),
  z.strictObject({
    address: z.string().min(1),
    protocol: z.enum(["tcp", "udp", "icmp"]),
    port: z.number().int().positive().optional(),
  }),
]);

/** A profile of `chant run <op> --on sprites`. */
export const spritesProfileSchema = z.strictObject({
  /** The Sprite's name. The first run makes it. One run at a time goes on it. */
  sprite: z.string().max(64).regex(/^[a-z0-9](?:[a-z0-9_.]|-(?!-))*$/, "lowercase letters, digits, `_`, `.` and single `-`"),
  /** The image a new Sprite is made from, with a tag or digest. It needs bash, git, Node, coreutils and util-linux. Default: Fly's Sprites image. */
  image: z.string().min(1).optional(),
  /** A new Sprite's size. Default: Fly's. */
  size: z.strictObject({
    cpus: z.number().int().min(1).max(16).optional(),
    memoryGb: z.number().positive().max(32).optional(),
    diskGb: z.number().int().positive().max(1024).optional(),
  }).optional(),
  /** Bash that prepares the Sprite, such as installing tools. Run before the op when it has not run on this disk, or its text changed. It sees no credentials. */
  setup: z.string().min(1).optional(),
  /**
   * The disk between runs. `disk` (the default) keeps it: the clone, the
   * dependencies and the caches stay, and so does all an op wrote.
   * `{ checkpoint }` restores the newest checkpoint with that comment before
   * each run.
   */
  state: z.union([z.literal("disk"), z.strictObject({ checkpoint: z.string().min(1).max(512) })]).optional(),
  /** The Sprite's outbound network rules, set before a run when they differ. Omitted, the Sprite's own are left alone. */
  networkPolicy: z.array(networkRule).min(1).optional(),
  /** The Sprites API token, by environment variable. Default `SPRITES_API_TOKEN`, then `SPRITE_TOKEN`. */
  apiToken: envRef.optional(),
  /** The Sprites API's base URL. Default `SPRITES_BASE_URL`, then the real API. */
  apiUrl: z.string().min(1).optional(),
  /** The repository the Sprite clones, as an https URL. Default: `origin`'s URL, with an ssh URL rewritten to https. */
  repo: z.string().optional(),
  /** A token for that repository, by environment variable. Default `CHANT_GIT_TOKEN`, when set. */
  gitToken: envRef.optional(),
  /** More environment for the run. */
  env: z.record(envName, z.string()).optional(),
  /** Short-lived credentials for one run, handed to it in its environment and written to no file. */
  credentials: z.strictObject({
    /** A command run where chant runs, as the run starts. It prints `NAME=value` lines. */
    command: z.array(z.string()).min(1).optional(),
    /** Variables of the run, each read from one here. */
    env: z.record(envName, envRef).optional(),
  }).optional(),
});

export const spritesConfigSchema = z.strictObject({
  profiles: z.record(z.string(), spritesProfileSchema).optional(),
  /** Profile used when a run names none. */
  defaultProfile: z.string().optional(),
});

export const flyConfigSchema = z.strictObject({
  profiles: z.record(z.string(), flyProfileSchema).optional(),
  /** Profile used when a run names none. */
  defaultProfile: z.string().optional(),
  /** The profiles of `chant run <op> --on sprites`. */
  sprites: spritesConfigSchema.optional(),
});

export type FlyProfile = z.infer<typeof flyProfileSchema>;
export type SpritesProfile = z.infer<typeof spritesProfileSchema>;
export type FlyConfig = z.infer<typeof flyConfigSchema>;

declare module "@intentius/chant/config" {
  interface ChantConfig {
    fly?: FlyConfig;
  }
}

/** Compile-time proof that the augmentation reaches `ChantConfig`. */
export type FlyConfigNamespace = NonNullable<ChantConfig["fly"]>;

/** The profile a run uses: the one it names, else `defaultProfile`. */
export const flyProfileName = (config: Pick<ChantConfig, "fly"> | undefined, name?: string): string | undefined => name ?? config?.fly?.defaultProfile;

/** The named profile, else `defaultProfile`. Throws when there is none: a run needs an app to start in. */
export function resolveFlyProfile(config: Pick<ChantConfig, "fly"> | undefined, name?: string): FlyProfile {
  const wanted = flyProfileName(config, name);
  if (wanted === undefined) {
    throw new Error("fly runtime: no profile. Declare fly.profiles in chant.config.ts, and name one with --profile or fly.defaultProfile.");
  }
  const profile = config?.fly?.profiles?.[wanted];
  if (!profile) throw new Error(`fly runtime: no profile "${wanted}" under fly.profiles in chant.config.ts.`);
  return profile;
}

/** The named profile of the sprites runtime, else its `defaultProfile`. Throws when there is none: a run needs a Sprite. */
export function resolveSpritesProfile(config: Pick<ChantConfig, "fly"> | undefined, name?: string): SpritesProfile {
  const sprites = config?.fly?.sprites;
  const wanted = name ?? sprites?.defaultProfile;
  if (wanted === undefined) {
    throw new Error("sprites runtime: no profile. Declare fly.sprites.profiles in chant.config.ts, and name one with --profile or fly.sprites.defaultProfile.");
  }
  const profile = sprites?.profiles?.[wanted];
  if (!profile) throw new Error(`sprites runtime: no profile "${wanted}" under fly.sprites.profiles in chant.config.ts.`);
  return profile;
}
