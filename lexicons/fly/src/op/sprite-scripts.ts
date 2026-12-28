/**
 * The bash that keeps an op run on a Sprite: what ./run-sprite.ts runs there.
 *
 * On Sprites 2 a command is ended 30 seconds after the last client goes away,
 * so a run is not a command of the API's. {@link LAUNCH} starts it as a
 * process in a session of its own and returns, and every later question
 * ({@link LIST}, {@link READ}, {@link STOP}) is a short command that reads the
 * files the run keeps:
 *
 * ```
 * ~/.chant-op/lock             held (flock) by the run's supervisor for as long as it lives
 * ~/.chant-op/live             the key of the run that holds the lock, or `reserved:<key>`
 * ~/.chant-op/setup            the digest of the profile's setup that was run last
 * ~/.chant-op/runs/<key>/run   the run's identity, as JSON
 * ~/.chant-op/runs/<key>/out   everything the run printed
 * ~/.chant-op/runs/<key>/exit  its exit code, once it ended
 * ```
 *
 * The lock goes when the supervisor does, however it ends, so a run with
 * neither an exit code nor the lock was lost with the Sprite's processes.
 *
 * A background process does not keep a Sprite awake, so the supervisor
 * ({@link SUPERVISE}) holds a keep-awake lease and renews it, from inside the
 * Sprite and with no token.
 *
 * Each script and the values it works on arrive on stdin: a command's words
 * and environment are part of the request's URL, which is no place for a
 * token, and has a length limit.
 */

import { HELD_FD_ENV, holdEnvToFd } from "@intentius/chant/op/host";

/** A lease, and how often it is renewed. Fly's longest is an hour; a shorter one ends sooner after a supervisor that was killed. */
export const LEASE = "15m";
export const LEASE_RENEW_S = 240;
/** The lease a run leaves behind, in place of the rest of its last one. */
const LEASE_END = "30s";
/** Seconds between a stop and the kill. More than core's MACHINE_STOP_GRACE_S. */
export const KILL_AFTER_S = 75;
/** Seconds a start holds the Sprite while it restores it or changes its network policy. */
export const RESERVE_S = 300;
/** Seconds {@link READ} waits for something to read. */
export const READ_WAIT_S = 20;

/** The line a script answers with, apart from anything a login shell prints. */
export const ANSWER = "chant-op:";
/** The last item of {@link LAUNCH}'s stdin: without it the environment was cut short. */
export const STDIN_END = "chant-op-end";

/** What every command runs: read the script off stdin, then run it with the rest of stdin. A login shell, as Fly's own `command` exec is, for the tools its profile puts on the path. */
export const BOOT = ["bash", "-lc", `IFS= read -r -d '' s && eval "$s"`, "chant"] as const;

const HEAD = [
  "umask 077; D=~/.chant-op",
  `say() { printf '%s%s\\n' '${ANSWER}' "$*"; }`,
].join("\n");

/** Set `live` to what holds the lock, or to nothing. A shared lock, so two readers do not see each other. */
const PROBE = [
  "probe() {",
  "  live=; [ -e \"$D/lock\" ] || return 0",
  "  exec 8<\"$D/lock\"; flock -n -s 8 || live=$(cat \"$D/live\" 2>/dev/null); exec 8<&-",
  "}",
  // The lock was looked at first: a run that no longer held it has written its exit code, or never will.
  "state_of() {",
  "  if [ ! -s \"$D/runs/$1/run\" ]; then state=gone",
  "  elif [ -s \"$D/runs/$1/exit\" ]; then state=\"exit $(cat \"$D/runs/$1/exit\")\"",
  "  elif [ \"$live\" = \"$1\" ]; then state=running; else state=lost; fi",
  "}",
].join("\n");

/** End this key's own reservation. Only while something holds the lock: after a restart the holder's pid is another process's. */
const YIELD = "yield() { probe; if [ \"$live\" = \"reserved:$1\" ]; then kill \"$(cat \"$D/holder\")\" 2>/dev/null; fi; }";

/** Take the lock on fd 9, from this key's own reservation too, or answer who has it and leave. A reader's shared lock is waited out. */
const TAKE = [
  PROBE, YIELD,
  "take() {",
  "  command -v flock >/dev/null || { say missing flock; exit 0; }",
  "  mkdir -p \"$D/runs\"; exec 9>>\"$D/lock\"",
  "  if ! flock -n 9; then",
  "    yield \"$1\"",
  "    if ! flock -w 1 9; then",
  "      say busy; cat \"$D/runs/$(cat \"$D/live\")/run\" 2>/dev/null; exit 0",
  "    fi",
  "  fi",
  "}",
].join("\n");

/** Start `$@` in a session of its own, with nothing of this command's, so that it outlives it. */
const DETACH = [
  "detach() {",
  "  if command -v setsid >/dev/null; then setsid \"$@\" </dev/null >/dev/null 2>&1 &",
  "  else set -m; \"$@\" </dev/null >/dev/null 2>&1 & fi",
  "}",
].join("\n");

/**
 * The process that owns a run. `$1` is the run's directory, `$2` its
 * entrypoint, `$3` sprite-env. The run's environment comes on descriptor 6 and
 * goes on to the entrypoint on descriptor 9 ({@link runScriptOf}), so it is
 * never in this process's own, which an install script could read. On SIGTERM it passes the signal on and kills
 * the run {@link KILL_AFTER_S} seconds later. When the run has ended it kills
 * all the op left behind, as removing a machine would.
 */
export const SUPERVISE = [
  "me=$$ child= killer= held=$(cat <&6); exec 6<&-",
  "stop() {",
  "  again=1; [ -n \"$child\" ] || return 0; kill -TERM \"$child\" 2>/dev/null",
  `  [ -n "$killer" ] || { ( sleep ${KILL_AFTER_S}; printf 137 > "$dir/exit"; kill -KILL -- "-$me" ) 9>&- & killer=$!; }`,
  "}",
  "dir=$1; trap stop TERM INT",
  "bash -c \"$2\" </dev/null >>\"$dir/out\" 2>&1 9<<<\"$held\" & child=$!; held=",
  "printf %s \"$me\" > \"$dir/pid\"",
  `( while sleep ${LEASE_RENEW_S}; do kill -0 "$me" 2>/dev/null || exit 0; "$3" keep-awake --for ${LEASE}; done ) 9>&- &`,
  "while :; do again=; wait \"$child\"; code=$?; [ -n \"$again\" ] || break; done",
  `"$3" keep-awake --for ${LEASE_END} 9>&-`,
  "printf %s \"$code\" > \"$dir/exit.new\" && mv \"$dir/exit.new\" \"$dir/exit\"",
  "kill -KILL -- \"-$me\"",
].join("\n");

/**
 * Start a run. `$1` is its key, `$2` is `fresh` on a Sprite that was just
 * restored, whose run files are the checkpoint's. Stdin goes on with the
 * supervisor, the identity, the entrypoint, the environment as `NAME=value`,
 * and {@link STDIN_END}, each ended by a NUL.
 */
export const LAUNCH = [
  HEAD, TAKE, DETACH,
  "supervise= identity= script= whole=",
  "IFS= read -r -d '' supervise; IFS= read -r -d '' identity; IFS= read -r -d '' script",
  "names=(); while IFS= read -r -d '' item; do",
  `  if [ "$item" = '${STDIN_END}' ]; then whole=1; break; fi; names+=("$item")`,
  "done",
  "[ -n \"$whole\" ] || { say truncated; exit 0; }",
  "take \"$1\"",
  "sprite_env=$(command -v sprite-env || echo /.sprite/bin/sprite-env)",
  `if ! why=$("$sprite_env" keep-awake --for ${LEASE} 2>&1 9>&-); then say no-lease; printf '%s\\n' "$why" | tail -n 3; exit 0; fi`,
  "if [ \"$2\" = fresh ]; then rm -rf \"$D/runs\"; fi",
  "run=\"$D/runs/$1\"; mkdir -p \"$run\"; : > \"$run/out\"",
  "printf %s \"$1\" > \"$D/live\"; printf '%s\\n' \"$identity\" > \"$run/run\"",
  "held=; for item in \"${names[@]}\"; do printf -v value %q \"${item#*=}\"; held+=\"export ${item%%=*}=$value\"$'\\n'; done",
  "detach bash -c \"$supervise\" chant \"$run\" \"$script\" \"$sprite_env\" 6<<<\"$held\"",
  "say started",
].join("\n");

/** Hold the Sprite for run `$1` while the client restores it or changes its policy, for {@link RESERVE_S} at most. */
export const RESERVE = [
  HEAD, TAKE, DETACH,
  "take \"$1\"; printf 'reserved:%s' \"$1\" > \"$D/live\"",
  `detach sleep ${RESERVE_S}; printf %s "$!" > "$D/holder"`,
  "say reserved",
].join("\n");

/** Give up the reservation of run `$1`. */
export const RELEASE = [HEAD, PROBE, YIELD, "yield \"$1\"; say released"].join("\n");

/** Each run the Sprite knows, as its state, a tab and its identity. */
export const LIST = [
  HEAD, PROBE,
  "probe; say runs",
  "for r in \"$D\"/runs/*/; do",
  "  [ -s \"$r/run\" ] || continue",
  "  key=$(basename \"$r\"); state_of \"$key\"; printf '%s\\t%s\\n' \"$state\" \"$(cat \"$r/run\")\"",
  "done",
].join("\n");

/**
 * Answer run `$1`'s state, then its output from byte `$2` on, `$3` bytes at
 * most, in base64. Waits up to `$4` half seconds for output or for the end.
 */
export const READ = [
  HEAD, PROBE,
  "out=\"$D/runs/$1/out\" n=0",
  "while :; do",
  // The state before the size: what an ended run wrote is all there.
  "  probe; state_of \"$1\"; size=0; [ ! -e \"$out\" ] || size=$(($(wc -c < \"$out\")))",
  "  if [ \"$state\" != running ] || [ \"$size\" -gt \"$2\" ] || [ \"$n\" -ge \"$4\" ]; then break; fi",
  "  n=$((n + 1)); sleep 0.5",
  "done",
  "say \"$state\"",
  "if [ \"$size\" -gt \"$2\" ]; then tail -c +\"$(($2 + 1))\" \"$out\" | head -c \"$3\" | base64; fi",
].join("\n");

/** Ask run `$1` to stop. A run that has only just been started has no pid yet. */
export const STOP = [
  HEAD, PROBE,
  "for _ in $(seq 1 50); do",
  "  probe; state_of \"$1\"; [ \"$state\" = running ] || break",
  "  if [ -s \"$D/runs/$1/pid\" ]; then kill -TERM \"$(cat \"$D/runs/$1/pid\")\"; break; fi",
  "  sleep 0.1",
  "done",
  "say \"$state\"",
].join("\n");

/** Forget run `$1`, unless it is going. */
export const FORGET = [
  HEAD, PROBE,
  "probe; state_of \"$1\"",
  "if [ \"$state\" != running ]; then rm -rf \"$D/runs/$1\"; fi",
  "say \"$state\"",
].join("\n");

/**
 * What the supervisor runs: the profile's setup and the entrypoint. The
 * environment is on descriptor 9. As on every machine runtime, what an install
 * does not need stays on that descriptor (core's `holdEnvToFd`) until the
 * entrypoint takes it, after the install; `open` is what the profile sets in
 * the open.
 */
export function runScriptOf(open: readonly string[], setup: string | undefined, entrypoint: string): string {
  return [
    `if [ -z "\${${HELD_FD_ENV}:-}" ]; then eval "$(cat <&9)"; exec 9<&-; fi`,
    holdEnvToFd(open),
    ...(setup ? [setup] : []),
    entrypoint,
  ].join("\n");
}

/** Run the profile's setup, unless it was the last one run here. It gets no descriptor that holds credentials. */
export function setupScript(quotedSetup: string, digest: string): string {
  return [
    `if [ "$(cat ~/.chant-op/setup 2>/dev/null)" != ${digest} ]; then`,
    "  echo 'sprites: running the profile setup' >&2",
    `  env -u ${HELD_FD_ENV} bash -euo pipefail -c ${quotedSetup} </dev/null >&2 9<&- || { echo 'sprites runtime: the profile setup failed' >&2; exit 125; }`,
    `  mkdir -p ~/.chant-op && echo ${digest} > ~/.chant-op/setup`,
    "fi",
  ].join("\n");
}
