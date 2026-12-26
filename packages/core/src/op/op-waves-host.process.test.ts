/**
 * An op wave applied on an op runtime from end to end on this computer: the
 * forge's jobs in one clone, and a "machine" that is a bash process running
 * the runtime's own entrypoint, with a home, a clone and a chant CLI process
 * of its own. The repository between them is a bare one in a temp dir.
 */
import { afterEach, beforeEach, expect, test } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createMachinePerRunRuntime, type RunMachine, type RunMachineExit, type RunMachineHost } from "./host/machine-runtime";
import { runOpWave } from "./op-waves-run";
import type { OpWavesSpec } from "./op-waves";

const MAIN = resolve(import.meta.dirname, "..", "cli", "main.ts");
const TSX = resolve(import.meta.dirname, "..", "..", "..", "..", "node_modules", ".bin", "tsx");

const spec: OpWavesSpec = {
  name: "tf-apply",
  op: "tf-apply",
  base: "HEAD",
  plan: ["./tool", "plan", "{target}", "{plan}"],
  apply: ["./tool", "apply", "{target}", "{plan}"],
  waves: [{ name: "prod", runs: [{ target: "a" }, { target: "b" }], gate: "never", runtime: { name: "test" } }],
};

/** Plans a digest from the environment for `b`, and writes what it applied and as whom. */
const TOOL = `#!/usr/bin/env bash
set -eu
if [ "$1" = plan ]; then
  n=1; if [ "$2" = b ]; then n=\${PLAN_B:-2}; fi
  echo "{\\"planDigest\\":\\"sha256:$(printf "$n%.0s" $(seq 64))\\"}" > "$3"
else
  echo "$2 as \${ROLE:-nobody}" >> "$APPLIED"
fi
`;

let root: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "op-wave-process-"));
  execFileSync("git", ["init", "--quiet", "--bare", "infra.git"], { cwd: root });
  execFileSync("git", ["clone", "--quiet", join(root, "infra.git"), "forge"], { cwd: root, stdio: "pipe" });
  const forge = join(root, "forge");
  git(forge, "config", "user.name", "t");
  git(forge, "config", "user.email", "t@example.com");
  mkdirSync(join(forge, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(forge, "waves.json"), JSON.stringify(spec));
  writeFileSync(join(forge, "tool"), TOOL);
  writeFileSync(join(forge, "node_modules", ".bin", "chant"), `#!/usr/bin/env bash\nexec '${TSX}' '${MAIN}' "$@"\n`);
  for (const file of ["tool", "node_modules/.bin/chant"]) chmodSync(join(forge, file), 0o755);
  git(forge, "add", "-f", "waves.json", "tool", "node_modules/.bin/chant");
  git(forge, "commit", "--quiet", "-m", "project");
  git(forge, "push", "--quiet", "origin", "HEAD:refs/heads/main");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A host whose machines are bash processes, each with a home of its own and `env` as its profile gives it. */
function processHost(env: Record<string, string>): RunMachineHost {
  const machines = new Map<string, { m: RunMachine; exit: Promise<RunMachineExit>; out: string[]; child: ReturnType<typeof spawn> }>();
  return {
    async start(s) {
      const child = spawn(s.command[0]!, s.command.slice(1), {
        env: { PATH: process.env.PATH!, HOME: mkdtempSync(join(root, "home-")), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "m", GIT_AUTHOR_EMAIL: "m@example.com", GIT_COMMITTER_NAME: "m", GIT_COMMITTER_EMAIL: "m@example.com", ...s.env, ...s.secretEnv, ...env },
      });
      const out: string[] = [];
      child.stdout!.on("data", (d) => void out.push(String(d)));
      child.stderr!.on("data", (d) => void out.push(String(d)));
      const exit = new Promise<RunMachineExit>((done) => child.on("close", (code) => done({ kind: "exited", exitCode: code ?? 1 })));
      const m: RunMachine = { id: `m-${machines.size}`, run: s.run };
      machines.set(m.id, { m, exit, out, child });
      return m;
    },
    list: async () => [...machines.values()].map(({ m }) => m),
    wait: ({ id }) => machines.get(id)!.exit,
    output: async ({ id }, { write }) => {
      const { exit, out } = machines.get(id)!;
      await exit;
      write(out.join(""));
    },
    stop: async ({ id }) => void machines.get(id)?.child.kill("SIGTERM"),
    remove: async ({ id }) => void machines.delete(id),
  };
}

/** The forge's deciding job, then its applying job on a machine with `env`. */
async function wave(env: Record<string, string>) {
  const forge = join(root, "forge");
  const applied = join(root, "applied");
  writeFileSync(applied, "");
  const log: string[] = [];
  const host = processHost({ APPLIED: applied, ...env });
  const provider = createMachinePerRunRuntime({ name: "test", cwd: forge, config: {} as never, env: {}, resolve: () => ({ host }), stderr: (c) => void log.push(c) });
  const job = { spec, specFile: "waves.json", wave: 1, cwd: forge, log: (l: string) => void log.push(l) };
  const decided = await runOpWave({ ...job, decide: true });
  expect(decided.exitCode, log.join("\n")).toBe(0);
  const result = await runOpWave({ ...job, share: 1, host: { provider } });
  const records = git(join(root, "infra.git"), "show", "chant/lifecycle:local/runs__tf-apply.jsonl").split("\n").map((l) => JSON.parse(l) as { wave: { job: string; exitCode: number } });
  return { result, log: log.join("\n"), applied: readFileSync(applied, "utf-8").trim().split("\n"), records };
}

test("the machine applies the decided plans as itself, and its record reaches the repository once", async () => {
  const { result, log, applied, records } = await wave({ ROLE: "apply" });
  expect(result, log).toMatchObject({ exitCode: 0, applied: ["a", "b"], failed: [], moved: [] });
  expect(applied).toEqual(["a as apply", "b as apply"]);
  expect(records.map((r) => [r.wave.job, r.wave.exitCode])).toEqual([["decide", 0], ["share", 0]]);
}, 120_000);

test("a plan that differs on the machine is refused there", async () => {
  const { result, log, applied, records } = await wave({ ROLE: "apply", PLAN_B: "7" });
  expect(result, log).toMatchObject({ exitCode: 4, applied: ["a"], moved: ["b"] });
  expect(applied).toEqual(["a as apply"]);
  expect(records.map((r) => [r.wave.job, r.wave.exitCode])).toEqual([["decide", 0], ["share", 4]]);
}, 120_000);
