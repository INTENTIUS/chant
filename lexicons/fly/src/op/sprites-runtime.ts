/**
 * The sprites op runtime: `chant run <op> --on sprites` runs an op on a Fly
 * Sprite, a machine that keeps its disk between runs and sleeps when idle.
 *
 * Core's `createMachinePerRunRuntime` is the runtime, as it is for fly, k8s
 * and aws. This file turns a profile into the host (./run-sprite.ts), which
 * keeps one Sprite where theirs make a machine, and the run's credentials
 * (./sprite-credentials.ts).
 */

import { createHash } from "node:crypto";
import { createMachinePerRunRuntime, repoName, type MachinePerRunRuntimeOptions, type MachinePerRunTarget } from "@intentius/chant/op/host";
import type { OpRuntimeProvider } from "@intentius/chant/op";
import { resolveSpritesProfile, type SpritesProfile } from "../config";
import { DEFAULT_SPRITES_BASE_URL, defaultSpritesHttp, resolveSpritesEndpoint, resolveSpritesToken } from "./activities/sprites";
import { SPRITES_2_API_VERSION } from "./activities/sprites-api-version";
import { runSprite, type RunSpriteOptions } from "./run-sprite";
import { commandCredentials } from "./sprite-credentials";

/** What a test replaces. */
export type SpritesRunTuning = Pick<RunSpriteOptions, "pollMs" | "patienceMs" | "commandMs" | "readWaits">;

/** Where a repository's clone is on the Sprite, under the user's home. */
export function spriteCloneDir(repo: string): string {
  const name = repoName(repo).replace(/[^A-Za-z0-9._-]+/g, "-");
  return `chant-op/${name}-${createHash("sha256").update(repo).digest("hex").slice(0, 8)}`;
}

/** What a profile runs with. Pure: no request is made and no command is run here. */
export function spritesRunTarget(profile: SpritesProfile, env: NodeJS.ProcessEnv, tuning: SpritesRunTuning = {}): MachinePerRunTarget {
  const base = resolveSpritesEndpoint({ endpoint: profile.apiUrl }, env);
  const token = profile.apiToken ? env[profile.apiToken.env] : resolveSpritesToken(undefined, env);
  if (!token && (profile.apiToken || base === DEFAULT_SPRITES_BASE_URL)) {
    throw new Error(`sprites runtime: the Sprites API token variable ${profile.apiToken?.env ?? "SPRITES_API_TOKEN"} is not set.`);
  }
  const { command, env: named } = profile.credentials ?? {};
  const credentials = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = command ? await commandCredentials(command, env) : {};
    for (const [name, ref] of Object.entries(named ?? {})) {
      const value = env[ref.env];
      if (!value) throw new Error(`sprites runtime: the profile's credential ${name} reads ${ref.env}, which is not set.`);
      out[name] = value;
    }
    return out;
  };
  return {
    host: runSprite({
      ...tuning,
      base,
      // An empty token keeps the client from reading another one from the environment.
      token: token ?? "",
      http: defaultSpritesHttp(token ?? "", fetch, SPRITES_2_API_VERSION),
      sprite: profile.sprite,
      image: profile.image,
      size: profile.size,
      setup: profile.setup,
      state: profile.state,
      networkPolicy: profile.networkPolicy,
      ...(profile.credentials ? { credentials } : {}),
    }),
    dir: spriteCloneDir,
    ...(profile.repo ? { repo: profile.repo } : {}),
    ...(profile.gitToken ? { gitToken: profile.gitToken } : {}),
    ...(profile.env ? { env: profile.env } : {}),
  };
}

/** The runtime `--on sprites` names. Construction does nothing; the profile is resolved on the first call. */
export function createSpritesOpRuntime(opts: Partial<Omit<MachinePerRunRuntimeOptions, "name" | "resolve">> & { tuning?: SpritesRunTuning } = {}): OpRuntimeProvider {
  const { tuning, ...rest } = opts;
  return createMachinePerRunRuntime({
    ...rest,
    name: "sprites",
    resolve: ({ profile, config, env }) => spritesRunTarget(resolveSpritesProfile(config, profile), env, tuning),
  });
}
