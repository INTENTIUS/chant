/**
 * Package pins as a rollout's engine: what a stack's project names, the edit
 * of its manifests, and the lock file's update.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import type { PinEngine } from "@intentius/chant/rollout";
import { packageConsumers, relock, type PackageConsumer, type PinExec } from "./index";
import { editPackagePin, namesPackage, type PackageKind } from "./manifest";

/** Runs a package manager with `env`, by its name on the PATH. */
export function spawnPinExec(env: NodeJS.ProcessEnv = process.env): PinExec {
  return (argv, cwd) => {
    try {
      return { status: 0, output: execFileSync(argv[0]!, argv.slice(1), { cwd, env, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (e) {
      const x = e as { status?: number | null; stdout?: string; stderr?: string; message: string };
      return { status: x.status ?? null, output: `${x.stdout ?? ""}\n${x.stderr || x.message}` };
    }
  };
}

/**
 * The engine of a Pulumi rollout. A root is a project's directory, and the
 * package is named as its language does, or by its source or key in
 * `Pulumi.yaml`.
 */
export function pulumiPins(options: { exec?: PinExec } = {}): PinEngine {
  const exec = options.exec ?? spawnPinExec();
  const uses = (dir: string, root: string, name: string): PackageConsumer[] => packageConsumers(dir, [root]).filter((c) => namesPackage(c.kind, c, name));
  return {
    async find(dir, root, subject) {
      return uses(dir, root, subject.name).map((c) => ({ version: c.version, ...(c.version === null ? { reason: `${c.file}: ${c.unpinned}` } : {}) }));
    },
    async edit(dir, root, move) {
      const edits = new Map<string, string>();
      for (const file of new Set(uses(dir, root, move.name).map((c) => c.file))) {
        const got = editPackagePin(readFileSync(join(dir, file), "utf-8"), file, move.name, move.to);
        if (got.outcome === "refused") return { refused: `${file}: ${got.reason}` };
        if (got.outcome === "moved") edits.set(file, got.text);
      }
      return { edits };
    },
    async relock(dir, root, move) {
      const files: string[] = [];
      for (const kind of new Set<PackageKind>(uses(dir, root, move.name).map((c) => c.kind))) {
        const { file } = relock(join(dir, root), kind, exec, { root: dir });
        if (file === undefined) continue;
        files.push(relative(dir, file).split(sep).join("/"));
        // `go mod tidy` may move the modules the new version requires.
        if (kind === "go") files.push(posix.join(root, "go.mod"));
      }
      return files;
    },
    tip(root, reason, to) {
      if (!/is not one exact version|names no version/.test(reason)) return undefined;
      return { rule: "rollout-exact-pin", message: `${root}: ${reason}. Pin one version, such as ${to}, so a rollout can move it and the diff shows which projects it moves.` };
    },
  };
}
