/**
 * The entrypoint of a machine made for one run, run by bash against a bare
 * repository in a temp dir, and the runtime around it with a host whose
 * machines are local processes. `chant` is a stand-in committed to the
 * repository's `node_modules/.bin`: it prints what chant prints and commits a
 * run record to `chant/lifecycle` with git's plumbing, as chant does.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StepRecord } from "../local-executor";
import type { OpConfig } from "../types";
import { createMachinePerRunRuntime, type RunMachine, type RunMachineExit, type RunMachineHost } from "./machine-runtime";
import { repositoryRunLedger } from "./repository-ledger";
import { GIT_READ_TOKEN_ENV, GIT_TOKEN_ENV, HOSTED_RUN_ID_ENV, MACHINE_CLONE_DIR, machineEntrypointScript, machineScriptNames, SETUP_FAILED_EXIT, STOPPED_EXIT, type MachineEntrypointOptions } from "./scripts";

const LEDGER = "refs/heads/chant/lifecycle";
const RECORD_PATH = "local/runs__deploy.jsonl";

const FAKE_CHANT = `#!/usr/bin/env bash
set -euo pipefail
op=$2
echo "args: $*" >&2
echo "role: \${ROLE:-none}" >&2
record() {
  local line parent idx blob tree old
  line='{"version":1,"id":"'"$CHANT_HOSTED_RUN_ID"'","op":"'"$op"'","env":"local","started":"2026-12-01T10:00:00.000Z","ended":"2026-12-01T10:01:00.000Z","status":"'"$1"'","labels":{},"outcomes":{},"phases":[{"name":"Apply","status":"'"$1"'","steps":[{"fn":"shellCmd","status":"'"$1"'","durationMs":5}]}]}'
  idx="$(git rev-parse --git-dir)/fake-index"; export GIT_INDEX_FILE="$idx"
  parent=$(git rev-parse -q --verify ${LEDGER} || true)
  if [ -n "$parent" ]; then git read-tree "$parent"; else git read-tree --empty; fi
  old=$(git show "$parent:local/runs__$op.jsonl" 2>/dev/null || true)
  blob=$(printf '%s\\n' \${old:+"$old"} "$line" | git hash-object -w --stdin)
  git update-index --add --cacheinfo "100644,$blob,local/runs__$op.jsonl"
  tree=$(git write-tree); unset GIT_INDEX_FILE
  git update-ref ${LEDGER} "$(git -c user.name=t -c user.email=t@example.com commit-tree "$tree" \${parent:+-p "$parent"} -m run)"
  echo "$line"
}
echo '{"phase":"Apply","fn":"shellCmd","status":"ok","durationMs":5}'
case "$MODE" in
  ok) record ok;;
  fail) record fail; exit 1;;
  crash) echo 'no such op' >&2; exit 1;;
  slow) trap 'record fail; exit 1' TERM; echo ready >&2; while :; do sleep 0.05; done;;
esac
`;

let root: string;
let commit: string;
const children: ChildProcess[] = [];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}
const remote = () => join(root, "infra.git");
const laptop = () => join(root, "laptop");
const pushedRuns = () => git(remote(), "show", `chant/lifecycle:${RECORD_PATH}`).split("\n").map((l) => JSON.parse(l) as { id: string; status: string });

function entrypoint(over: Partial<MachineEntrypointOptions> = {}): string {
  return machineEntrypointScript({ op: "deploy", repo: remote(), commit, names: machineScriptNames("test"), ...over });
}

/** A machine: a bash process with a home of its own. */
function boot(script: string, env: Record<string, string> = {}) {
  const home = mkdtempSync(join(root, "home-"));
  // A process group of its own, so that killing the machine kills all of it.
  const child = spawn("bash", ["-c", script], {
    detached: true,
    env: { PATH: process.env.PATH!, HOME: home, GIT_CONFIG_NOSYSTEM: "1", MODE: "ok", [HOSTED_RUN_ID_ENV]: "r-1", ...env },
  });
  children.push(child);
  const out = { stdout: "", stderr: "" };
  child.stdout.on("data", (d) => { out.stdout += d; });
  child.stderr.on("data", (d) => { out.stderr += d; });
  const exit = new Promise<number | null>((done) => child.on("close", (code) => done(code)));
  return { child, home, out, exit };
}

/** What losing a machine is: everything on it is gone at once. */
function destroy(child: ChildProcess): void {
  try {
    process.kill(-child.pid!, "SIGKILL");
  } catch {
    // Already gone.
  }
}

async function until(what: () => boolean): Promise<void> {
  while (!what()) await new Promise((r) => setTimeout(r, 20));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "op-host-"));
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", "infra.git"], { cwd: root });
  execFileSync("git", ["clone", "--quiet", remote(), "laptop"], { cwd: root, stdio: "pipe" });
  mkdirSync(join(laptop(), "node_modules", ".bin"), { recursive: true });
  const bin = join(laptop(), "node_modules", ".bin", "chant");
  writeFileSync(bin, FAKE_CHANT);
  chmodSync(bin, 0o755);
  git(laptop(), "add", "-f", "node_modules/.bin/chant");
  git(laptop(), "commit", "--quiet", "-m", "project");
  git(laptop(), "push", "--quiet", "origin", "HEAD:refs/heads/main");
  commit = git(laptop(), "rev-parse", "HEAD");
});

afterEach(() => {
  for (const child of children.splice(0)) destroy(child);
  rmSync(root, { recursive: true, force: true });
});

describe("machineEntrypointScript", () => {
  it("runs the op at the commit, prints JSON on stdout and pushes the record", async () => {
    const m = boot(entrypoint({ env: "prod", params: { region: "us east" } }));
    expect(await m.exit, m.out.stderr).toBe(0);
    const lines = m.out.stdout.trim().split("\n").map((l) => JSON.parse(l) as { id?: string; fn?: string });
    expect(lines[0].fn).toBe("shellCmd");
    expect(lines[1].id).toBe("r-1");
    expect(m.out.stderr).toContain("args: run deploy --env prod --param region=us east --on local --json --progress-json");
    expect(pushedRuns().map((r) => r.id)).toEqual(["r-1"]);
  });

  it("runs a command line with its files in place of the op, and keeps its record and exit code", async () => {
    const text = "it's {\"digest\": \"sha256:1\"}\n";
    const command = { line: "env ROLE=wave chant run deploy --share 1", files: { ".chant/op-waves/w-1.json": text } };
    const m = boot(entrypoint({ command }), { MODE: "fail" });
    expect(await m.exit, m.out.stderr).toBe(1);
    expect(m.out.stderr).toContain("args: run deploy --share 1\n");
    expect(m.out.stderr).toContain("role: wave");
    expect(readFileSync(join(m.home, MACHINE_CLONE_DIR, ".chant", "op-waves", "w-1.json"), "utf-8")).toBe(text);
    expect(pushedRuns()).toMatchObject([{ id: "r-1", status: "fail" }]);
  });

  it("on SIGTERM lets a command line record the run too", async () => {
    const m = boot(entrypoint({ command: { line: "chant run deploy" } }), { MODE: "slow" });
    await until(() => m.out.stderr.includes("ready"));
    m.child.kill("SIGTERM");
    expect(await m.exit).toBe(1);
    expect(pushedRuns()).toMatchObject([{ id: "r-1", status: "fail" }]);
  });

  it("puts the record on top of the ledger the repository already has", async () => {
    expect(await boot(entrypoint()).exit).toBe(0);
    const before = git(remote(), "rev-parse", "chant/lifecycle");
    expect(await boot(entrypoint(), { [HOSTED_RUN_ID_ENV]: "r-2" }).exit).toBe(0);
    expect(pushedRuns().map((r) => r.id)).toEqual(["r-1", "r-2"]);
    expect(git(remote(), "rev-parse", "chant/lifecycle^")).toBe(before);
  });

  it("pushes the record of a failed run and keeps chant's exit code", async () => {
    const m = boot(entrypoint(), { MODE: "fail" });
    expect(await m.exit).toBe(1);
    expect(pushedRuns()).toMatchObject([{ id: "r-1", status: "fail" }]);
  });

  it("tries the push again when the repository refuses it", async () => {
    const hook = join(remote(), "hooks", "pre-receive");
    writeFileSync(hook, `#!/bin/sh\n[ -f '${root}/refused' ] && exit 0\ntouch '${root}/refused'\nexit 1\n`);
    chmodSync(hook, 0o755);
    const m = boot(entrypoint());
    expect(await m.exit).toBe(0);
    expect(m.out.stderr).toContain("test: pushing the run ledger failed");
    expect(pushedRuns().map((r) => r.id)).toEqual(["r-1"]);
  });

  it("on SIGTERM lets chant record the run, and still pushes it", async () => {
    const m = boot(entrypoint(), { MODE: "slow" });
    await until(() => m.out.stderr.includes("ready"));
    m.child.kill("SIGTERM");
    expect(await m.exit).toBe(1);
    expect(pushedRuns()).toMatchObject([{ id: "r-1", status: "fail" }]);
  });

  it("has a code of its own for a run that never started", async () => {
    const missing = boot(entrypoint({ commit: "0".repeat(40) }));
    expect(await missing.exit).toBe(SETUP_FAILED_EXIT);
    expect(missing.out.stderr).toMatch(/test runtime: commit 0+ is not on .*; push it first/);
    const preamble = boot(entrypoint({ preamble: "false\necho unreachable" }));
    expect(await preamble.exit).toBe(SETUP_FAILED_EXIT);
    expect(preamble.out.stdout).toBe("");
  });

  it("stopped before the run started, it does not start it", async () => {
    const m = boot(entrypoint({ preamble: "echo waiting >&2; sleep 0.5" }));
    await until(() => m.out.stderr.includes("waiting"));
    m.child.kill("SIGINT");
    expect(await m.exit).toBe(STOPPED_EXIT);
    expect(m.out.stderr).not.toContain("args:");
  });

  it("gives the op what the preamble exports", async () => {
    const m = boot(entrypoint({ preamble: "export ROLE=deployer" }));
    await m.exit;
    expect(m.out.stderr).toContain("role: deployer");
  });

  it("copies all output to a file too", async () => {
    const file = join(root, "out.log");
    const m = boot(entrypoint({ outputFile: file }));
    expect(await m.exit).toBe(0);
    const copied = readFileSync(file, "utf8");
    expect(copied).toBe(m.out.stdout);
    expect(copied).toContain('"id":"r-1"');
    expect(copied).toContain("args: run deploy");
  });

  it("runs an unmerged commit from its pull request's ref, pushes nothing, and keeps the read token from its scripts", async () => {
    git(laptop(), "checkout", "--quiet", "-b", "change");
    // The install runs the change's own scripts, and so does the command: each looks for the token in what it can read.
    const looks = "env; cat /proc/$PPID/environ 2>/dev/null | tr '\\\\0' '\\\\n'; ps eww -p $PPID 2>/dev/null; head -c 64 <&9 2>/dev/null; true";
    writeFileSync(join(laptop(), "look"), `#!/usr/bin/env bash\n${looks}\n`);
    chmodSync(join(laptop(), "look"), 0o755);
    git(laptop(), "add", "look");
    git(laptop(), "commit", "--quiet", "-m", "change");
    const head = git(laptop(), "rev-parse", "HEAD");
    git(laptop(), "push", "--quiet", "origin", `${head}:refs/pull/7/head`);
    const change = { commit: head, ref: "refs/pull/7/head" };
    const m = boot(entrypoint({ commit: head, openEnv: [], command: { line: "bash -c './look; chant run deploy'", change } }), { [GIT_READ_TOKEN_ENV]: "s3cret" });
    expect(await m.exit, m.out.stderr).toBe(0);
    expect(git(join(m.home, MACHINE_CLONE_DIR), "rev-parse", "HEAD")).toBe(head);
    expect(m.out.stdout).toContain('"id":"r-1"');
    expect(m.out.stdout).toContain("HOME=");
    expect(m.out.stdout + m.out.stderr + readFileSync(join(m.home, ".gitconfig"), "utf8")).not.toContain("s3cret");
    // The record is the line it printed: nothing reached the repository.
    expect(() => pushedRuns()).toThrow();
    expect(() => entrypoint({ command: { line: "true", change: { commit: head, ref: "refs/heads/x; true" } } })).toThrow(/not the ref of a pull request's head/);
  });

  describe("a command with a check", () => {
    /** A chant that answers the check with `CHECK` (0), and else says which branch it came from. */
    const chant = (from: string) => `#!/usr/bin/env bash\nif [ -n "\${CHANT_HOSTED_CHECK:-}" ]; then echo "check by ${from} of $CHANT_HOSTED_CHECK in $(basename "$PWD"), run id \${CHANT_HOSTED_RUN_ID:-none}, $(cat handed), role \${ROLE:-none}" >&2; [ -n "\${SILENT:-}" ] || echo "$CHANT_HOSTED_CHECK" > "$CHANT_HOSTED_CHECK_ANSWER"; exit "\${CHECK:-0}"; fi\necho "run by ${from} on $(cat side), $(cat handed), with $(helper)" >&2\n`;
    const files = { handed: "the decision" };
    let head: string;
    const put = (path: string, text: string) => {
      writeFileSync(join(laptop(), path), text);
      chmodSync(join(laptop(), path), 0o755);
      git(laptop(), "add", "-f", path);
    };
    beforeEach(() => {
      put("node_modules/.bin/chant", chant("main"));
      put("node_modules/.bin/helper", "#!/bin/sh\necho main helper\n");
      put("side", "main");
      git(laptop(), "commit", "--quiet", "-m", "main");
      git(laptop(), "push", "--quiet", "origin", "HEAD:refs/heads/main");
      commit = git(laptop(), "rev-parse", "HEAD");
      put("node_modules/.bin/chant", chant("the change"));
      put("node_modules/.bin/helper", "#!/bin/sh\necho change helper\n");
      put("side", "the change");
      git(laptop(), "commit", "--quiet", "-m", "change");
      head = git(laptop(), "rev-parse", "HEAD");
      git(laptop(), "push", "--quiet", "origin", `${head}:refs/pull/7/head`);
    });
    const ofChange = (check: { target?: string } = {}) => entrypoint({ commit: head, command: { line: "chant run deploy", files, check, change: { commit: head, ref: "refs/pull/7/head" } }, openEnv: ["CHECK", "SILENT"] });

    it("runs both from a commit on the target branch", async () => {
      const m = boot(entrypoint({ command: { line: "chant run deploy", files, check: { target: "main" } } }));
      expect(await m.exit, m.out.stderr).toBe(0);
      expect(m.out.stderr).toContain(`check by main of r-1:${commit} in chant-run, run id none, the decision`);
      expect(m.out.stderr).toContain("run by main on main, the decision, with main helper");
    });

    it("checks an unmerged commit with the target branch's chant, which then runs in the commit's checkout", async () => {
      const m = boot(ofChange());
      expect(await m.exit, m.out.stderr).toBe(0);
      expect(m.out.stderr).toContain(`check by main of r-1:${head} in chant-run-target, run id none, the decision`);
      expect(m.out.stderr).toContain("run by main on the change, the decision, with change helper");
      expect(m.out.stderr).not.toContain("by the change");
    });

    it("on a disk an earlier run used, checks from the target branch as it is now and not from what that run left", async () => {
      const first = boot(ofChange());
      expect(await first.exit, first.out.stderr).toBe(0);
      // Anything the first run started could have changed the target branch's checkout, or the commands kept from it.
      for (const at of [`${MACHINE_CLONE_DIR}-target/node_modules/.bin/chant`, `${MACHINE_CLONE_DIR}-target-bin/chant`]) writeFileSync(join(first.home, at), "#!/bin/sh\necho planted >&2\n");
      const again = boot(ofChange(), { HOME: first.home });
      expect(await again.exit, again.out.stderr).toBe(0);
      expect(again.out.stderr).toContain(`check by main of r-1:${head} in chant-run-target`);
      const onMain = boot(entrypoint({ command: { line: "chant run deploy", files, check: { target: "main" } } }), { HOME: first.home });
      expect(await onMain.exit, onMain.out.stderr).toBe(0);
      expect(onMain.out.stderr).toContain(`check by main of r-1:${commit} in chant-run,`);
      expect(again.out.stderr + onMain.out.stderr).not.toContain("planted");
    });

    it("applies nothing when a product's command ends the check with 0 and chant answered nothing", async () => {
      const m = boot(ofChange(), { SILENT: "1" });
      expect(await m.exit, m.out.stderr).toBe(SETUP_FAILED_EXIT);
      expect(m.out.stderr).toContain("the check ended with 0 and chant did not make it");
      expect(m.out.stderr).not.toContain("run by");
      expect(existsSync(join(m.home, MACHINE_CLONE_DIR, "side"))).toBe(false);
    });

    it("exits 4 when the pull request's ref no longer has the commit", async () => {
      git(laptop(), "push", "--quiet", "--force", "origin", `${commit}:refs/pull/7/head`);
      // A clone from a directory takes every object, reachable or not.
      git(remote(), "gc", "--quiet", "--prune=now");
      const m = boot(ofChange());
      expect(await m.exit, m.out.stderr).toBe(4);
      expect(m.out.stderr).toContain(`commit ${head} is not on`);
      expect(m.out.stderr).not.toMatch(/check by|run by/);
    });

    it("ends with the check's exit 3 or 4, and has nothing of the commit checked out", async () => {
      for (const code of [3, 4]) {
        const m = boot(ofChange({ target: "no-such-branch" }), { CHECK: String(code) });
        expect(await m.exit, m.out.stderr).toBe(code);
        expect(m.out.stderr).not.toContain("run by");
        expect(existsSync(join(m.home, MACHINE_CLONE_DIR, "side"))).toBe(false);
      }
      const broken = boot(ofChange(), { CHECK: "1" });
      expect(await broken.exit).toBe(SETUP_FAILED_EXIT);
      expect(broken.out.stderr).not.toContain("run by");
    });
  });

  it("installs before the credentials and the preamble, and gives both to the op", async () => {
    // The project's install script tells what it can read, and so does the op.
    const look = (who: string) => `env | sed 's/^/${who} /'; cat /proc/$PPID/environ 2>/dev/null | tr '\\\\0' '\\\\n'; { ps eww -p $PPID | sed 's/^/${who} /'; } 2>/dev/null; head -c 64 <&9 2>/dev/null; true`;
    writeFileSync(join(laptop(), "look.sh"), `${look("install")}\n`);
    writeFileSync(join(laptop(), "op.sh"), `${look("op")}\n`);
    writeFileSync(join(laptop(), "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { preinstall: "bash look.sh >&2" } }));
    writeFileSync(join(laptop(), "package-lock.json"), JSON.stringify({ name: "p", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "p", version: "1.0.0", hasInstallScript: true } } }));
    git(laptop(), "add", "look.sh", "op.sh", "package.json", "package-lock.json");
    git(laptop(), "commit", "--quiet", "-m", "scripts");
    git(laptop(), "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const secrets = { [GIT_TOKEN_ENV]: "s3cret-git", API_KEY: "s3cret 'two'\nlines", AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/v2/s3cret" };
    const m = boot(
      entrypoint({
        commit: git(laptop(), "rev-parse", "HEAD"),
        openEnv: ["REGION", "AWS_ROLE_ARN"],
        beforeClone: 'export CLONE=s3cret-clone; echo "clone has $CHANT_GIT_TOKEN" | tr s S >&2',
        preamble: "export ROLE=s3cret-role",
        command: { line: "bash op.sh" },
      }),
      { ...secrets, REGION: "ams", NPM_TOKEN: "reads-registry", AWS_ROLE_ARN: "s3cret-arn" },
    );
    expect(await m.exit, m.out.stderr).toBe(0);
    expect(m.out.stderr).toContain("clone haS S3cret-git");
    expect(m.out.stderr).toContain("install REGION=ams");
    expect(m.out.stderr).toContain("install NPM_TOKEN=reads-registry");
    expect(m.out.stderr).not.toContain("s3cret");
    for (const line of ["CHANT_GIT_TOKEN=s3cret-git", "API_KEY=s3cret 'two'", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI=/v2/s3cret", "ROLE=s3cret-role"]) expect(m.out.stdout).toContain(`op ${line}\n`);
    expect(m.out.stdout).not.toContain("op CLONE=");
    expect(() => entrypoint({ openEnv: ["A) x"] })).toThrow("is not the name of an environment variable");
  });

  it("hands git the token from the environment and writes it nowhere", async () => {
    const m = boot(entrypoint(), { [GIT_TOKEN_ENV]: "s3cret" });
    await m.exit;
    const config = readFileSync(join(m.home, ".gitconfig"), "utf8");
    expect(config).toContain("$CHANT_GIT_TOKEN");
    expect(config + m.out.stdout + m.out.stderr).not.toContain("s3cret");
    const fill = execFileSync("git", ["credential", "fill"], {
      input: "protocol=https\nhost=git.example.com\n\n",
      env: { PATH: process.env.PATH!, HOME: m.home, GIT_CONFIG_NOSYSTEM: "1", [GIT_TOKEN_ENV]: "s3cret" },
      encoding: "utf8",
    });
    expect(fill).toContain("password=s3cret");
  });
});

describe("the runtime over a host of local processes", () => {
  const OP = { name: "deploy", overview: "Deploy", phases: [] } as unknown as OpConfig;

  function processHost(mode: string, output = true) {
    const machines = new Map<string, { m: RunMachine; p: ReturnType<typeof boot>; exit: Promise<RunMachineExit> }>();
    const host: RunMachineHost = {
      async start(spec) {
        const p = boot(spec.command[2], { ...spec.env, ...spec.secretEnv, MODE: mode });
        const m: RunMachine = { id: `p-${p.child.pid}`, run: spec.run };
        const exit = p.exit.then((code): RunMachineExit => (m.exit = code === null ? { kind: "lost", reason: "killed" } : { kind: "exited", exitCode: code }));
        machines.set(m.id, { m, p, exit });
        return { ...m };
      },
      list: async () => [...machines.values()].map(({ m }) => ({ ...m })),
      wait: ({ id }) => machines.get(id)!.exit,
      stop: async ({ id }) => void machines.get(id)?.p.child.kill("SIGTERM"),
      remove: async ({ id }) => void machines.delete(id),
    };
    if (output) {
      host.output = async ({ id }, { write }) => {
        const { p } = machines.get(id)!;
        p.child.stdout.on("data", (d) => write(String(d)));
        await p.exit;
      };
    }
    return { host, machines };
  }

  const runtime = (host: RunMachineHost, stderr: string[] = []) =>
    createMachinePerRunRuntime({ name: "test", cwd: laptop(), config: {} as never, env: {}, resolve: () => ({ host }), stderr: (c) => void stderr.push(c) });

  it("starts a machine, streams its steps, reports its record and removes it", async () => {
    const { host, machines } = processHost("ok");
    const steps: StepRecord[] = [];
    const provider = runtime(host);
    const handle = await provider.start(OP, { progress: (s) => void steps.push(s) });
    expect(await handle.result()).toMatchObject({ state: "completed", runId: handle.runId });
    expect(steps).toMatchObject([{ phase: "Apply", fn: "shellCmd" }]);
    expect(machines.size).toBe(0);
    expect(await provider.status("deploy")).toMatchObject({ state: "completed", runId: handle.runId });
  });

  it("reads the result from the repository when the host has no output", async () => {
    const { host } = processHost("ok", false);
    const steps: StepRecord[] = [];
    const handle = await runtime(host).start(OP, { progress: (s) => void steps.push(s) });
    expect(await handle.result()).toMatchObject({ state: "completed", runId: handle.runId });
    expect(steps).toMatchObject([{ phase: "Apply", fn: "shellCmd", status: "ok" }]);
  });

  it("cancels a run from another client, and its record is on the repository", async () => {
    const { host, machines } = processHost("slow");
    const handle = await runtime(host).start(OP, {});
    await until(() => [...machines.values()].some(({ p }) => p.out.stderr.includes("ready")));
    const other = runtime(host);
    expect(await other.status("deploy")).toMatchObject({ state: "running", runId: handle.runId });
    await other.cancel("deploy", { force: true });
    expect(await handle.result()).toMatchObject({ state: "failed", runId: handle.runId });
    expect(pushedRuns().map((r) => r.id)).toEqual([handle.runId]);
  });

  it("records a lost machine on the repository, for any checkout to read", async () => {
    const { host, machines } = processHost("slow");
    const handle = await runtime(host).start(OP, {});
    await until(() => [...machines.values()].some(({ p }) => p.out.stderr.includes("ready")));
    for (const { p } of machines.values()) destroy(p.child);
    expect(await handle.result()).toMatchObject({ state: "failed", failure: { code: "machine-lost" } });

    execFileSync("git", ["clone", "--quiet", remote(), "other"], { cwd: root, stdio: "pipe" });
    const [record] = await repositoryRunLedger({ cwd: join(root, "other") }).read(["deploy"]);
    expect(record).toMatchObject({ id: handle.runId, status: "fail", gitSha: commit, failure: { code: "machine-lost" } });
    expect(record.phases[0].steps[0].fn).toBe("shellCmd");
  });
});

describe("repositoryRunLedger", () => {
  it("reads what the repository has, newest first, and nothing for an op with no runs", async () => {
    for (const id of ["r-1", "r-2"]) await boot(entrypoint(), { [HOSTED_RUN_ID_ENV]: id }).exit;
    const ledger = repositoryRunLedger({ cwd: laptop() });
    expect((await ledger.read(["deploy"])).map((r) => r.id)).toEqual(["r-2", "r-1"]);
    expect(await ledger.read(["migrate"])).toEqual([]);
  });

  it("is empty when the repository has no ledger", async () => {
    expect(await repositoryRunLedger({ cwd: laptop() }).read(["deploy"])).toEqual([]);
  });

  it("answers from this checkout's copy with a warning when the remote is away, and refuses with no copy", async () => {
    await boot(entrypoint()).exit;
    const warnings: string[] = [];
    const ledger = repositoryRunLedger({ cwd: laptop(), warn: (l) => void warnings.push(l) });
    await ledger.read(["deploy"]);
    git(laptop(), "remote", "set-url", "origin", join(root, "gone.git"));
    expect((await ledger.read(["deploy"])).map((r) => r.id)).toEqual(["r-1"]);
    expect(warnings.join()).toContain("may be behind");

    git(laptop(), "update-ref", "-d", LEDGER);
    expect(existsSync(join(root, "gone.git"))).toBe(false);
    await expect(ledger.read(["deploy"])).rejects.toThrow(/could not be fetched/);
  });
});
