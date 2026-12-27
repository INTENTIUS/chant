/**
 * A project a rollout runs in: a checkout of its default branch, which the
 * rollout may write, and the push of a wave's branch.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RolloutForge } from "./forge";

export interface RolloutCheckout {
  dir: string;
  base: string;
  /** The commit the default branch is at. */
  head: string;
  /** Commit `files` as they are in `dir` and push them to `branch`, replacing what a run that stopped halfway left there. */
  push(branch: string, files: readonly string[], message: string): void;
  cleanup(): void;
}

export interface CheckoutOptions {
  /** Clone this URL. Default: a worktree of `repo` at its remote's default branch. */
  cloneUrl?: string;
  /** A secret `cloneUrl` holds, kept out of every message. */
  token?: string;
  remote?: string;
  /** Who the commits are by. */
  identity?: { name: string; email: string };
  env?: NodeJS.ProcessEnv;
}

function git(dir: string, args: string[], o: CheckoutOptions): string {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], env: { ...(o.env ?? process.env), GIT_TERMINAL_PROMPT: "0" } }).trim();
  } catch (e) {
    const text = String((e as { stderr?: string }).stderr || (e as Error).message).trim();
    throw new Error(o.token ? text.split(o.token).join("***") : text);
  }
}

/** Check a project's default branch out in a directory of its own. The caller cleans it up. */
export async function openRolloutCheckout(repo: string, forge: Pick<RolloutForge, "defaultBranch">, options: CheckoutOptions = {}): Promise<RolloutCheckout> {
  const remote = options.remote ?? "origin";
  const base = await forge.defaultBranch();
  const work = mkdtempSync(join(tmpdir(), "chant-rollout-"));
  const dir = join(work, "repo");
  const dispose = () => {
    try {
      if (options.cloneUrl === undefined) git(repo, ["worktree", "remove", "--force", dir], options);
    } catch {
      // Its files go with the directory below, and git prunes the entry on its own.
    }
    rmSync(work, { recursive: true, force: true });
  };
  try {
    if (options.cloneUrl !== undefined) git(work, ["clone", "-q", "--depth", "1", "--branch", base, "--", options.cloneUrl, dir], options);
    else {
      git(repo, ["fetch", "-q", remote], options);
      git(repo, ["worktree", "add", "-q", "--detach", dir, `refs/remotes/${remote}/${base}`], options);
    }
    const head = git(dir, ["rev-parse", "HEAD"], options);
    const who = options.identity ?? { name: "chant rollout", email: "chant-rollout@localhost" };
    return {
      dir,
      base,
      head,
      push(branch, files, message) {
        git(dir, ["add", "--", ...files], options);
        git(dir, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", message], options);
        git(dir, ["push", "-q", "--force", options.cloneUrl !== undefined ? "origin" : remote, `HEAD:refs/heads/${branch}`], options);
      },
      cleanup: dispose,
    };
  } catch (e) {
    dispose();
    throw e;
  }
}
