/**
 * The bash a hosted op run is made of (#5716): bring a clone to a commit, run
 * the op in it, and keep its `chant/lifecycle` branch and the repository's the
 * same. Every host runs the same scripts; {@link HostScriptNames} holds what
 * differs, which is names and words.
 *
 * The scripts need bash, git and Node on the machine, and coreutils'
 * `sha256sum` for a project with a `package-lock.json`.
 */

import { gzipSync } from "node:zlib";
import { GIT_READ_TOKEN_ENV } from "../../ci-handover";
import { FORGE_TOKEN_VARS } from "../../forge-token-vars";
import type { OpRunCommand, OpRunStartOptions } from "../runtime";

export { GIT_READ_TOKEN_ENV };

/** What one host calls things in the scripts it runs. */
export interface HostScriptNames {
  /** Where the clone is: an absolute path, or a path under the machine user's home. */
  dir: string;
  /** How a refusal names the runtime, such as `e2b runtime`. */
  runtime: string;
  /** What the runtime calls the machine, such as `sandbox`. */
  machine: string;
  /** What to do about a machine without git or Node, such as `use a template that has git and Node`. */
  imageHint: string;
  /** The file under `.git` that remembers which lockfile was installed. */
  lockFile: string;
  ledger: LedgerSyncNames;
}

/** The words and the scratch file of one host's {@link ledgerSyncFn}. */
export interface LedgerSyncNames {
  /** The scratch index file under the git directory a merge is built in. */
  indexFile: string;
  /** The merge commit's message. */
  mergeMessage: string;
  /** Printed on stderr after a merge. */
  merged: string;
  /** Printed on stderr after git's own message when the push fails. */
  pushFailed: string;
}

/** A word as one shell argument. */
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9._:@+=/,-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** An ssh remote as the https URL a machine can fetch with a token. Anything else is returned as it is. */
export function httpsRemote(url: string): string {
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(url);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  const ssh = /^ssh:\/\/(?:[\w.-]+@)?([\w.-]+)(?::\d+)?\/(.+)$/.exec(url);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  return url;
}

/** The repository's name, from its URL. */
export function repoName(url: string): string {
  const last = url.replace(/\/+$/, "").split(/[/:]/).pop() ?? "";
  return last.replace(/\.git$/, "") || "steward";
}

/** The clone's directory as a shell word. */
function dirWord(dir: string): string {
  return dir.startsWith("/") ? shellQuote(dir) : `"$HOME/${dir}"`;
}

/**
 * A bash function, `ledger_sync`, that leaves the clone's `chant/lifecycle`
 * branch and the repository's the same, run in the clone after a fetch.
 *
 * chant pushes the facts other checkouts have to see (a gate's pending fact,
 * an approval, a lease) as it writes them, but keeps each run record on the
 * local branch only. A clone on another machine therefore holds commits the
 * repository lacks, and the first approval pushed from anywhere else leaves
 * the two branches diverged; chant then refuses to read the ledger at all. So
 * a host reconciles them:
 *
 * - behind, or the same: nothing to do (chant fetches it itself);
 * - ahead: push;
 * - diverged: merge, then push. Every ledger file is append-only, so the
 *   merge keeps the repository's tree and adds, for each `.jsonl` file, the
 *   local lines it lacks after its own, and any file only the clone has. The
 *   merge commit has both tips as parents, so neither side loses a commit.
 *
 * A push that fails (the repository moved again in between, or there is no
 * token) is reported and the function still returns 0. After a push that
 * landed, `refs/remotes/origin/chant/lifecycle` contains the local branch.
 */
export function ledgerSyncFn(names: LedgerSyncNames): string {
  return [
    "ledger_sync() {",
    "  local L=refs/heads/chant/lifecycle R=refs/remotes/origin/chant/lifecycle",
    "  git rev-parse -q --verify \"$L\" >/dev/null || return 0",
    "  if git rev-parse -q --verify \"$R\" >/dev/null; then",
    "    git merge-base --is-ancestor \"$L\" \"$R\" && return 0",
    "    if ! git merge-base --is-ancestor \"$R\" \"$L\"; then",
    `      local idx; idx="$(git rev-parse --git-dir)/${names.indexFile}"`,
    "      GIT_INDEX_FILE=\"$idx\" git read-tree \"$R\"",
    "      local p lb rb blob",
    "      while IFS= read -r p; do",
    "        lb=$(git rev-parse -q --verify \"$L:$p\") || continue",
    "        rb=$(git rev-parse -q --verify \"$R:$p\") || rb=",
    "        if [ -z \"$rb\" ]; then blob=$lb",
    "        elif [[ \"$p\" == *.jsonl ]]; then",
    "          blob=$( { git cat-file blob \"$rb\"; git cat-file blob \"$lb\" | grep -vxF -f <(git cat-file blob \"$rb\") || true; } | git hash-object -w --stdin )",
    "        else continue; fi",
    "        GIT_INDEX_FILE=\"$idx\" git update-index --add --cacheinfo \"100644,$blob,$p\"",
    "      done < <(git diff --name-only \"$R\" \"$L\")",
    "      local tree merged",
    "      tree=$(GIT_INDEX_FILE=\"$idx\" git write-tree); rm -f \"$idx\"",
    `      merged=$(git -c user.name=chant -c user.email=chant@localhost commit-tree "$tree" -p "$R" -p "$L" -m '${names.mergeMessage}')`,
    "      git update-ref \"$L\" \"$merged\"",
    `      echo '${names.merged}' >&2`,
    "    fi",
    "  fi",
    `  local out; out=$(git push --quiet origin "$L:$L" 2>&1) || printf '%s\\n${names.pushFailed}\\n' "$out" >&2`,
    "}",
  ].join("\n");
}

/** After a checkout: drop what no commit holds, and install when the lockfile changed. */
const INSTALL_LINES = (names: HostScriptNames): string[] => [
  "git clean -fdq",
  "if [ -f package-lock.json ]; then",
  // `.git` is a file in a second worktree, so git says where its directory is.
  `  sum=$(sha256sum package-lock.json | cut -d' ' -f1); seen="$(git rev-parse --git-dir)/${names.lockFile}"`,
  `  if [ "$(cat "$seen" 2>/dev/null)" != "$sum" ] || [ ! -d node_modules ]; then`,
  '    npm ci --no-audit --no-fund --no-update-notifier --loglevel=error >&2 && echo "$sum" > "$seen"',
  "  fi",
  "elif [ -f package.json ] && [ ! -d node_modules ]; then",
  "  npm install --no-audit --no-fund --no-update-notifier --loglevel=error >&2",
  "fi",
];

/**
 * The script that brings the clone to `commit`: clone it the first time, fetch
 * every branch after that, reconcile the ledger branch ({@link ledgerSyncFn}),
 * check the commit out over whatever is there, and install dependencies when
 * the lockfile changed. Ignored files (`node_modules`, tool caches) are kept,
 * for a host whose disk outlives a run. The token, when there is one, reaches
 * git through a credential helper that reads `CHANT_GIT_TOKEN` from the
 * environment, so it is never written to the machine's disk.
 */
export function prepareScript(names: HostScriptNames, repo: string, commit: string, opts: { chant?: boolean } = {}): string {
  return [
    fetchScript(names, repo, commit),
    checkoutScript(names, commit),
    // A command line names its own binary, which may be the image's.
    ...(opts.chant === false ? [] : [chantInstalled(names)]),
  ].join("\n");
}

const chantInstalled = (names: HostScriptNames): string =>
  `test -x node_modules/.bin/chant || { echo '${names.runtime}: the project does not install chant (add @intentius/chant to its dependencies)' >&2; exit 2; }`;

const checkoutLine = (commit: string): string => `git checkout --quiet --force --detach ${commit}`;

/** Check `commit` out over whatever is there and install its dependencies, in the clone. */
function checkoutScript(names: HostScriptNames, commit: string): string {
  return [checkoutLine(commit), ...INSTALL_LINES(names)].join("\n");
}

/** The first half of {@link prepareScript}: the clone, every branch and the ledger, with nothing checked out or installed. */
function fetchScript(names: HostScriptNames, repo: string, commit: string): string {
  const dir = dirWord(names.dir);
  return [
    "set -euo pipefail",
    ledgerSyncFn(names.ledger),
    `command -v git >/dev/null || { echo '${names.runtime}: the ${names.machine} has no git; ${names.imageHint}' >&2; exit 2; }`,
    `command -v node >/dev/null || { echo '${names.runtime}: the ${names.machine} has no Node; ${names.imageHint}' >&2; exit 2; }`,
    `git config --global credential.helper '!f() { test "$1" = get && test -n "\${CHANT_GIT_TOKEN:-}" && echo username=x-access-token && echo "password=$CHANT_GIT_TOKEN"; }; f'`,
    `if [ ! -d ${dir}/.git ]; then git clone --quiet --no-checkout ${shellQuote(repo)} ${dir}; fi`,
    `cd ${dir}`,
    `git remote set-url origin ${shellQuote(repo)}`,
    "git fetch --quiet --prune origin '+refs/heads/*:refs/remotes/origin/*'",
    "ledger_sync",
    `git cat-file -e ${commit}^{commit} 2>/dev/null || { echo "${names.runtime}: commit ${commit} is not on ${repo}; push it first" >&2; exit 2; }`,
  ].join("\n");
}

/** A pull request's head as GitHub, Forgejo and GitLab keep it: the one kind of ref {@link fetchChangeScript} fetches by name. */
const CHANGE_REF = /^refs\/(?:pull|merge-requests)\/[0-9]+\/head$/;

/**
 * {@link fetchScript} for a commit that has not merged. The clone is the
 * same and three things differ: the head is fetched by its pull request's
 * `ref`, since it may be on no branch; the ledger branch is only read, never
 * pushed; and a token to read the repository with, when there is one, is in
 * the shell variable `git_token` and reaches the two commands that fetch and
 * nothing after them. The install that follows runs the change's own scripts.
 */
function fetchChangeScript(names: HostScriptNames, repo: string, change: { commit: string; ref?: string }, missing = 2): string {
  if (!/^[0-9a-f]{40,64}$/.test(change.commit)) throw new Error(`${JSON.stringify(change.commit)} is not a commit sha`);
  if (change.ref !== undefined && !CHANGE_REF.test(change.ref)) throw new Error(`${JSON.stringify(change.ref)} is not the ref of a pull request's head`);
  const dir = dirWord(names.dir);
  const { commit, ref } = change;
  return [
    "set -euo pipefail",
    `command -v git >/dev/null || { echo '${names.runtime}: the ${names.machine} has no git; ${names.imageHint}' >&2; exit 2; }`,
    `command -v node >/dev/null || { echo '${names.runtime}: the ${names.machine} has no Node; ${names.imageHint}' >&2; exit 2; }`,
    `git config --global credential.helper '!f() { test "$1" = get && test -n "\${${GIT_READ_TOKEN_ENV}:-}" && echo username=x-access-token && echo "password=$${GIT_READ_TOKEN_ENV}"; }; f'`,
    `git_read() { if [ -n "$git_token" ]; then ${GIT_READ_TOKEN_ENV}="$git_token" git "$@"; else git "$@"; fi; }`,
    `if [ ! -d ${dir}/.git ]; then git_read clone --quiet --no-checkout ${shellQuote(repo)} ${dir}; fi`,
    `cd ${dir}`,
    `git remote set-url origin ${shellQuote(repo)}`,
    `git_read fetch --quiet --prune origin '+refs/heads/*:refs/remotes/origin/*'${ref ? ` '+${ref}:refs/remotes/chant/before-merge-head'` : ""}`,
    "git_token=",
    `git cat-file -e ${commit}^{commit} 2>/dev/null || { echo "${names.runtime}: commit ${commit} is not on ${repo}${ref ? ` at ${ref}` : ""}, so nothing is applied" >&2; exit ${missing}; }`,
  ].join("\n");
}

/** How the clone's subshell says that a pull request's ref no longer has the commit to run. No git command and no `beforeClone` ends with it. */
const HEAD_GONE_EXIT = 104;

/** The most characters an entrypoint that carries files holds: one argument of a Linux command line is at most 128 KiB. */
export const MACHINE_SCRIPT_LIMIT = 96 * 1024;

/**
 * Write `files` into the clone, each gzipped and in base64. A path is
 * relative, with no empty, `.` or `..` part and nothing under `.git`.
 */
export function writeFilesScript(files: Record<string, string>): string {
  return Object.entries(files).map(([path, text]) => {
    if (path.split("/").some((part) => !/^[A-Za-z0-9._-]+$/.test(part) || part === "." || part === ".." || part.toLowerCase() === ".git")) {
      throw new Error(`${JSON.stringify(path)} is not a path inside the clone`);
    }
    const at = path.lastIndexOf("/");
    const data = gzipSync(Buffer.from(text, "utf-8")).toString("base64");
    return `${at > 0 ? `mkdir -p ${shellQuote(path.slice(0, at))} && ` : ""}node -e 'process.stdout.write(require("zlib").gunzipSync(Buffer.from(process.argv[1],"base64")))' ${data} > ${shellQuote(path)}`;
  }).join("\n");
}

/** Fetch the repository's ledger branch into the clone's remote-tracking ref. */
const FETCH_LEDGER = "git fetch --quiet origin '+refs/heads/chant/lifecycle:refs/remotes/origin/chant/lifecycle' 2>/dev/null || true";

/** The run's record goes on top of the repository's ledger rather than on a branch of its own. */
const LEDGER_FROM_ORIGIN = [
  "if ! git rev-parse -q --verify refs/heads/chant/lifecycle >/dev/null && git rev-parse -q --verify refs/remotes/origin/chant/lifecycle >/dev/null; then",
  "  git update-ref refs/heads/chant/lifecycle refs/remotes/origin/chant/lifecycle",
  "fi",
];

/** The target branch's checkout beside the clone, when the commit is not on that branch. */
const targetDir = (names: HostScriptNames): string => dirWord(`${names.dir}-target`);
/** The commands an apply takes from the target branch's checkout rather than from the commit's. */
const targetBin = (names: HostScriptNames): string => dirWord(`${names.dir}-target-bin`);

/**
 * After a fetch, in the clone: check out the code a command's check runs
 * from. A commit on the target branch is that code. For any other, the
 * branch's tip goes beside the clone, and nothing of the commit is checked
 * out yet.
 */
function targetCheckoutScript(names: HostScriptNames, commit: string, target: string | undefined): string {
  const origin = (name: string): string => shellQuote(`refs/remotes/origin/${name}^{commit}`);
  return [
    // An earlier run's, on a machine that keeps its disk.
    `rm -rf ${targetDir(names)} ${targetBin(names)}; git worktree prune`,
    `tip=$(${target !== undefined ? `git rev-parse -q --verify ${origin(target)} || ` : ""}git rev-parse -q --verify ${origin("HEAD")}) || { echo '${names.runtime}: the repository has no default branch to check this run from' >&2; exit 2; }`,
    `if git merge-base --is-ancestor ${commit} "$tip"; then`,
    checkoutLine(commit),
    "else",
    `git worktree add --quiet --force --detach ${targetDir(names)} "$tip"`,
    "fi",
  ].join("\n");
}

/**
 * After the check: when the commit is not on the target branch, check it out
 * and install it in the clone, and keep each of `bins` as the check resolved
 * it, so that the commit cannot bring its own copy of the command.
 */
function changeAfterCheckScript(names: HostScriptNames, commit: string, bins: readonly string[]): string {
  const wrong = bins.find((b) => !/^[A-Za-z0-9._-]+$/.test(b));
  if (wrong !== undefined) throw new Error(`${JSON.stringify(wrong)} is not the name of a command`);
  return [
    `[ -d ${targetDir(names)} ] || exit 0`,
    `mkdir -p ${targetBin(names)}`,
    `cd ${targetDir(names)}`,
    `for name in ${bins.join(" ")}; do`,
    `  at=$(${BIN_ON_PATH}; command -v "$name") || continue`,
    `  printf '#!/bin/sh\\nexec "%s" "$@"\\n' "$at" > ${targetBin(names)}/"$name"; chmod 755 ${targetBin(names)}/"$name"`,
    "done",
    `cd ${dirWord(names.dir)}`,
    checkoutScript(names, commit),
    "write_files",
  ].join("\n");
}

/** After a run: fetch and reconcile the ledger branch, so the run's record reaches the repository. */
export function finishScript(names: HostScriptNames): string {
  return [
    "set -uo pipefail",
    ledgerSyncFn(names.ledger),
    `cd ${dirWord(names.dir)} || exit 0`,
    FETCH_LEDGER,
    "ledger_sync",
  ].join("\n");
}

/** What a run's command line is made from. */
export type RunCommandInput = Pick<OpRunStartOptions, "env" | "params" | "work" | "failOnDrift">;

/** The command line one run is, relative to the clone: chant running the op on the machine itself, with JSON on stdout. */
export function runCommand(op: string, opts: RunCommandInput): string {
  const words = ["chant", "run", op];
  if (opts.env) words.push("--env", opts.env);
  for (const [name, value] of Object.entries(opts.params ?? {})) {
    words.push("--param", `${name}=${typeof value === "string" ? value : JSON.stringify(value)}`);
  }
  if (opts.work?.item) words.push("--work", opts.work.item);
  if (opts.work?.holder) words.push("--holder", opts.work.holder);
  if (opts.failOnDrift) words.push("--fail-on-drift");
  words.push("--on", "local", "--json", "--progress-json");
  return `node_modules/.bin/${words.map(shellQuote).join(" ")}`;
}

/** The project's bins on the path, as `npx` has them: activities such as `lifecycleSnapshot` call `chant` by name. */
const BIN_ON_PATH = 'export PATH="$PWD/node_modules/.bin:$PATH"';

/** The run, in the clone. `exec` so the process the host lists is chant itself. */
export function runScript(names: Pick<HostScriptNames, "dir">, op: string, opts: RunCommandInput): string {
  return `cd ${dirWord(names.dir)} && ${BIN_ON_PATH} && exec ${runCommand(op, opts)}`;
}

/**
 * The script that prints every run record the clone's ledger holds for `ops`
 * (all of them when empty), one JSON line each, from every environment
 * directory on `chant/lifecycle`. Root-level ledgers only: a workspace
 * member's runs (`_members/<m>/...`) are not read.
 */
export function ledgerScript(names: Pick<HostScriptNames, "dir">, ops: string[]): string {
  const pattern = ops.length === 0 ? "runs__*.jsonl" : ops.map((op) => `runs__${op}.jsonl`).join(" ");
  return [
    `cd ${dirWord(names.dir)} 2>/dev/null || exit 0`,
    "git rev-parse --verify --quiet chant/lifecycle >/dev/null || exit 0",
    "git ls-tree -r --name-only chant/lifecycle | while read -r path; do",
    "  case \"$path\" in _*) continue;; */*/*) continue;; esac",
    "  base=${path##*/}",
    `  for p in ${pattern}; do case "$base" in $p) git show "chant/lifecycle:$path"; echo;; esac; done`,
    "done",
  ].join("\n");
}

/** Seconds a stopped run is given to end on SIGTERM before it is killed, on a host that signals the process itself. */
export const STOP_GRACE_S = 10;

/** SIGTERM `pid`, wait for it to go, and exit non-zero if it is still there after the grace period. */
export function stopScript(pid: number): string {
  const p = Math.trunc(pid);
  return `kill -TERM ${p} 2>/dev/null || exit 0; for i in $(seq 1 ${STOP_GRACE_S * 2}); do kill -0 ${p} 2>/dev/null || exit 0; sleep 0.5; done; exit 1`;
}

// ── A machine per run ─────────────────────────────────────────────────────

/**
 * The environment variable an entrypoint names its run by. `chant run` takes
 * it as the run record's id and removes it from its environment, so an op
 * that runs chant again does not pass it on.
 */
export const HOSTED_RUN_ID_ENV = "CHANT_HOSTED_RUN_ID";

/** The variable a command's check runs with: `<run id>:<commit>`. The command then checks and does nothing else. */
export const HOSTED_CHECK_ENV = "CHANT_HOSTED_CHECK";

/**
 * The file chant's check writes `<run id>:<commit>` to when it passes. The
 * machine applies nothing without it, so a product's own command that ends
 * with 0 before chant checked anything lets no apply through.
 */
export const HOSTED_CHECK_ANSWER_ENV = "CHANT_HOSTED_CHECK_ANSWER";

/** The environment variable the git credential helper reads the token from. */
export const GIT_TOKEN_ENV = "CHANT_GIT_TOKEN";

/**
 * The variables a dependency install runs with, as bash patterns. `NODE_*` and
 * `NPM_*` include the names npm's own registry tokens go by
 * (`NODE_AUTH_TOKEN`, `NPM_TOKEN`), which an install from a private registry
 * needs.
 */
export const INSTALL_ENV = [
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "SHLVL", "PWD", "OLDPWD", "_", "HOSTNAME", "TERM", "TZ", "LANG", "LANGUAGE", "LC_*", "TMPDIR", "CI", "LD_LIBRARY_PATH",
  "SHELLOPTS", "BASHOPTS", "NODE_*", "NPM_*", "npm_*", "COREPACK_*", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR", HOSTED_RUN_ID_ENV,
] as const;

/** The variable that says {@link holdEnvToFd} has run: the descriptor that has the rest of the environment. */
export const HELD_FD_ENV = "CHANT_HELD_FD";

/**
 * The first line of a `bash -c` script that takes everything but
 * {@link INSTALL_ENV} and `open` out of its process's environment, which is
 * readable for as long as the process runs: the script starts again without
 * those variables, with them on descriptor 9 as `export` lines and
 * {@link HELD_FD_ENV} set. `args` are the script's own arguments, `$0` first.
 * A host that wraps the entrypoint starts its wrapper with it and gives the
 * entrypoint the same descriptor.
 */
export function holdEnvToFd(open: readonly string[] = [], args = ""): string {
  const wrong = open.find((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
  if (wrong !== undefined) throw new Error(`${JSON.stringify(wrong)} is not the name of an environment variable`);
  // A role's or a token's variables wait, even when a profile sets them in the open.
  const seen = open.filter((name) => !/^(AWS_ROLE_|AWS_WEB_IDENTITY_|AWS_CONTAINER_|GOOGLE_APPLICATION_CREDENTIALS$|AZURE_|ARM_)/.test(name) && name !== GIT_TOKEN_ENV && !(FORGE_TOKEN_VARS as readonly string[]).includes(name));
  return `if [ -z "\${${HELD_FD_ENV}:-}" ]; then held= drop=(); while IFS= read -r name; do case "$name" in ${[...INSTALL_ENV, ...seen].join("|")}) ;; *) printf -v value %q "\${!name}"; held+="export $name=$value"$'\\n'; drop+=(-u "$name");; esac; done < <(compgen -e); `
    + `exec 9<<<"$held"; exec env \${drop[@]+"\${drop[@]}"} ${HELD_FD_ENV}=9 bash -c "$BASH_EXECUTION_STRING"${args ? ` ${args}` : ""}; fi`;
}

/** What the entrypoint exits with when the run never started: the preamble, the clone or the install failed. */
export const SETUP_FAILED_EXIT = 125;

/** What the entrypoint exits with when it was stopped before the run started. */
export const STOPPED_EXIT = 143;

/**
 * Seconds a host should leave between asking a machine to stop and killing
 * it: chant ends the op's children and writes the run record, then the
 * entrypoint pushes it.
 */
export const MACHINE_STOP_GRACE_S = 60;

/** Where a machine made for one run keeps its clone, under its user's home. */
export const MACHINE_CLONE_DIR = "chant-run";

export interface MachineEntrypointOptions extends RunCommandInput {
  op: string;
  /** The repository, as a URL the machine can fetch. */
  repo: string;
  /** The commit to run, a full SHA. */
  commit: string;
  names: HostScriptNames;
  /** A command line run in place of `chant run <op>`, with the files it reads. */
  command?: Pick<OpRunCommand, "line" | "files" | "change" | "check">;
  /**
   * Bash run before the clone, in the subshell that clones, for what git needs
   * to reach the repository. Its exports reach git and go no further.
   */
  beforeClone?: string;
  /**
   * Bash run when the dependencies are installed and the check has passed, in
   * the entrypoint's own shell under `set -euo pipefail`: what it exports,
   * the op sees. A host fetches its identity token here. A failure ends the
   * machine with {@link SETUP_FAILED_EXIT}. A stop is noticed when the
   * preamble's running command returns.
   */
  preamble?: string;
  /** The variables stored in the open, which the install sees too. Every other one beyond {@link INSTALL_ENV} it does not. */
  openEnv?: readonly string[];
  /**
   * A file on the machine that also gets everything the entrypoint prints,
   * stdout and stderr in one, for a host that reads output by running a
   * command in the machine. The parent directory must exist.
   */
  outputFile?: string;
}

/** The {@link HostScriptNames} of a machine made for one run. */
export function machineScriptNames(runtime: string, dir: string = MACHINE_CLONE_DIR): HostScriptNames {
  return {
    dir,
    runtime: `${runtime} runtime`,
    machine: "machine",
    imageHint: "use an image that has bash, git and Node",
    lockFile: "chant-host-lock",
    ledger: {
      indexFile: "chant-host-merge-index",
      mergeMessage: `${runtime} run: merge local run records with the repository ledger`,
      merged: `${runtime}: merged the run ledger with the repository one`,
      pushFailed: `${runtime}: pushing the run ledger failed`,
    },
  };
}

/**
 * The whole life of a machine made for one run, as one bash script: clone the
 * repository at the commit, install its dependencies, run the preamble, run
 * the op, push the ledger and exit as chant exited. The machine does all of
 * it, so a client that goes away loses nothing.
 *
 * - The install and the check run without the machine's credentials: the
 *   variables beyond {@link INSTALL_ENV} and `openEnv` are in no process's
 *   environment until both are done, except those of the git commands that
 *   clone, and the preamble has not run. A process the install leaves behind, or a
 *   file it changes, is still there when they arrive.
 * - Reads {@link HOSTED_RUN_ID_ENV}, {@link GIT_TOKEN_ENV} (optional) and
 *   `HOME` (`/tmp` when it is unset or cannot be written).
 * - Prints chant's `--progress-json` lines and then the run record on stdout,
 *   one JSON object each, and everything else on stderr.
 * - Exits with chant's own code (0 done, 3 gated or waiting, 1 failed),
 *   {@link SETUP_FAILED_EXIT} when the run never started, or
 *   {@link STOPPED_EXIT} when it was stopped before it started.
 * - On SIGTERM or SIGINT it sends chant SIGTERM, waits for it to record the
 *   run, and still pushes the ledger. As a container's first process it has
 *   to do this itself: the kernel gives that process no default signal
 *   action.
 *
 * The ledger push is tried five times, since no later run on this machine
 * would try again. If none lands, the record is still on stdout and the
 * script says so.
 *
 * With `command.change` the commit has not merged. The machine then pushes
 * nothing, its record is the one it prints, and the token for the clone
 * ({@link GIT_READ_TOKEN_ENV}) is gone before the install runs the change's
 * first script.
 *
 * With `command.check` the line runs first as a check, from the target
 * branch's checkout, before anything of a commit off that branch is checked
 * out or installed. Its exit 3 or 4 is the machine's, and its 0 counts with
 * chant's answer in {@link HOSTED_CHECK_ANSWER_ENV} alone. A pull request's ref
 * that no longer has the commit is a head that moved, so that exits 4 too.
 */
export function machineEntrypointScript(o: MachineEntrypointOptions): string {
  const dir = dirWord(o.names.dir);
  const change = o.command?.change;
  const check = o.command?.check;
  const commit = change?.commit ?? o.commit;
  const files = o.command?.files ? writeFilesScript(o.command.files) : "";
  /** Run `lines` in a subshell a stop reaches, and end the machine when it fails. */
  const setUp = (...lines: string[]): string[] => ["(", ...lines, ") & child=$!", "await_child", '[ "$child_code" -eq 0 ] && [ -z "$stopped" ] || exit 1'];
  const headGone = check !== undefined && change?.ref !== undefined;
  const clone = setUp(
    'eval "$held_env"',
    ...(change ? [`git_token=\${${GIT_READ_TOKEN_ENV}:-}; unset ${GIT_READ_TOKEN_ENV}`] : []),
    ...(o.beforeClone ? [o.beforeClone] : []),
    change ? fetchChangeScript(o.names, o.repo, change, headGone ? HEAD_GONE_EXIT : undefined) : fetchScript(o.names, o.repo, commit),
    ...LEDGER_FROM_ORIGIN,
    check ? targetCheckoutScript(o.names, commit, check.target) : checkoutLine(commit),
  );
  if (headGone) clone.splice(-1, 0, `if [ "$child_code" -eq ${HEAD_GONE_EXIT} ] && [ -z "$stopped" ]; then setup=; exit 4; fi`);
  return [
    holdEnvToFd(o.openEnv),
    `held_env=$(cat <&9); exec 9<&-; unset ${HELD_FD_ENV}`,
    "set -euo pipefail",
    'if [ -z "${HOME:-}" ] || [ ! -w "$HOME" ]; then export HOME=/tmp; fi',
    "stopped= child= tee_pid= setup=1",
    ...(o.outputFile
      ? [`exec 3>&1 4>&2; exec > >(tee -a ${shellQuote(o.outputFile)} >&3) 2>&1; tee_pid=$!`]
      : []),
    // Every exit goes through here, so a failure before the run has its own code and tee writes its last lines.
    "leave() {",
    "  local code=$?; trap - EXIT; trap '' TERM INT",
    `  if [ -n "$setup" ]; then if [ -n "$stopped" ]; then code=${STOPPED_EXIT}; else code=${SETUP_FAILED_EXIT}; fi; fi`,
    // Bounded: a process the op left behind can hold tee's input open.
    '  if [ -n "$tee_pid" ]; then exec >&3 2>&4; for _ in $(seq 1 50); do kill -0 "$tee_pid" 2>/dev/null || break; sleep 0.1; done; fi',
    '  exit "$code"',
    "}",
    "trap leave EXIT",
    "trap 'stopped=1; interrupted=1; if [ -n \"$child\" ]; then kill -TERM \"$child\" 2>/dev/null || true; fi' TERM INT",
    // `wait` returns early for a trapped signal, so wait again until the child itself has ended. 127 is a child already reaped.
    "await_child() {",
    "  local c; child_code=127",
    // A stop that arrived before `child` was set reached nobody.
    '  if [ -n "$stopped" ]; then kill -TERM "$child" 2>/dev/null || true; fi',
    "  while :; do",
    "    interrupted=; c=0; wait \"$child\" || c=$?",
    "    [ \"$c\" -eq 127 ] || child_code=$c",
    "    [ -n \"$interrupted\" ] || break",
    "  done",
    "  child=",
    "}",
    "write_files() {",
    files || ":",
    "}",
    // The one step before the op that has the credentials. It runs git and `beforeClone`, and nothing of the repository's.
    ...clone,
    ...(change ? [`held_env=$(grep -v '^export ${GIT_READ_TOKEN_ENV}=' <<<"$held_env" || true)`] : []),
    ...(check
      ? [
          ...setUp(`if [ -d ${targetDir(o.names)} ]; then cd ${targetDir(o.names)}; else cd ${dir}; fi`, ...INSTALL_LINES(o.names), "write_files"),
          `checked=${dir}; if [ -d ${targetDir(o.names)} ]; then checked=${targetDir(o.names)}; fi`,
          "check_answer=$(mktemp)",
          `( cd "$checked"; ${BIN_ON_PATH}; exec env -u ${HOSTED_RUN_ID_ENV} ${HOSTED_CHECK_ENV}="$${HOSTED_RUN_ID_ENV}:${commit}" ${HOSTED_CHECK_ANSWER_ENV}="$check_answer" GIT_TERMINAL_PROMPT=0 ${o.command!.line} ) & child=$!`,
          "await_child",
          '[ -z "$stopped" ] || exit 1',
          'case "$child_code" in 0) ;; 3|4) setup=; exit "$child_code";; *) exit 1;; esac',
          `if [ "$(cat "$check_answer")" != "$${HOSTED_RUN_ID_ENV}:${commit}" ]; then echo '${o.names.runtime}: the check ended with 0 and chant did not make it, so this machine applies nothing; the command has to pass its line to chant while ${HOSTED_CHECK_ENV} is set' >&2; exit 1; fi`,
          ...setUp("set -euo pipefail", changeAfterCheckScript(o.names, commit, check.bins ?? ["chant"])),
        ]
      : setUp(`cd ${dir}`, ...INSTALL_LINES(o.names), ...(o.command ? [] : [chantInstalled(o.names)]), "write_files")),
    'eval "$held_env"; held_env=',
    ...(o.preamble ? [o.preamble] : []),
    '[ -z "$stopped" ] || exit 1',
    `cd ${dir}`,
    "setup=",
    "set +e",
    `( ${BIN_ON_PATH}; ${check ? `if [ -d ${targetBin(o.names)} ]; then export PATH=${targetBin(o.names)}:"$PATH"; fi; ` : ""}exec ${o.command ? o.command.line : runCommand(o.op, o)} ) & child=$!`,
    "await_child",
    // The run record of an unmerged commit is the line it printed: the forge's record job writes the ledger.
    ...(change ? ['exit "$child_code"'] : [
    ledgerSyncFn(o.names.ledger),
    "landed() {",
    "  git rev-parse -q --verify refs/heads/chant/lifecycle >/dev/null || return 0",
    "  git merge-base --is-ancestor refs/heads/chant/lifecycle refs/remotes/origin/chant/lifecycle 2>/dev/null",
    "}",
    "for try in 1 2 3 4 5; do",
    `  ${FETCH_LEDGER}`,
    "  ledger_sync",
    "  landed && break",
    `  if [ "$try" = 5 ]; then echo '${o.names.runtime}: the run record did not reach chant/lifecycle on the repository' >&2; else sleep "$try"; fi`,
    "done",
    'exit "$child_code"',
    ]),
  ].join("\n");
}
