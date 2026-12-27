/** The Forgejo repo lock held across the jobs of one run: taken by the gate job, let go by the record job. Run by a real shell against a temp remote. */

import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { forgejoRepoLockLines, forgejoRepoUnlockLines, REPO_LOCK_REF } from "./repo-lock";

let clone: string;
let remote: string;

const sh = (cwd: string, lines: string[], run: string) =>
  spawnSync("sh", ["-e", "-c", lines.join("\n")], { cwd, encoding: "utf-8", env: { ...process.env, GITHUB_RUN_ID: run, CHANT_LOCK_POLL: "0", GIT_CONFIG_NOSYSTEM: "1" } });
const lease = (): string => spawnSync("git", ["--git-dir", remote, "log", "-1", "--format=%s", REPO_LOCK_REF], { encoding: "utf-8" }).stdout.trim();

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "chant-repo-lock-"));
  remote = join(dir, "remote.git");
  clone = join(dir, "clone");
  spawnSync("git", ["init", "-q", "--bare", remote]);
  spawnSync("git", ["clone", "-q", remote, clone]);
});

const gate = [...forgejoRepoLockLines({ keepIf: "kept" }), "trap chant_unlock EXIT"];

describe("the lock an apply before merge holds from its gate to its record", () => {
  test("a gate that decided leaves it held, its run takes it again, and the record job lets go", () => {
    writeFileSync(join(clone, "kept"), "");
    expect(sh(clone, gate, "41").status).toBe(0);
    expect(lease()).toMatch(/^run 41 \d+$/);
    // Another attempt of the run is not made to wait for the first.
    expect(sh(clone, gate, "41").status).toBe(0);
    // The record job of another run leaves it.
    expect(sh(clone, forgejoRepoUnlockLines(), "42").status).toBe(0);
    expect(lease()).toMatch(/^run 41 /);
    expect(sh(clone, forgejoRepoUnlockLines(), "41").status).toBe(0);
    expect(lease()).toBe("");
    expect(sh(clone, forgejoRepoUnlockLines(), "41").status).toBe(0);
  });

  test("a gate that refused lets go", () => {
    expect(sh(clone, [...gate, "exit 3"], "41").status).toBe(3);
    expect(lease()).toBe("");
  });
});
