/**
 * Fly Machines as the host of op runs (#5717): the {@link RunMachineHost} the
 * runtime in ./runtime.ts is built on, over the Machines API client the
 * applier uses.
 *
 * - **Exit.** The machine's newest `exit` event has the exit code. The machine
 *   is not `auto_destroy`, so the event can still be read by a client that
 *   comes back later.
 * - **Output.** The Machines API has no log route, so the run writes its
 *   output to a file and the client reads the file's next bytes with `exec`.
 *   `exec` needs a running machine, so {@link wrapper} keeps it up after the
 *   run until the reader has everything, for {@link LINGER_S} at most.
 * - **Credentials.** A Machine's config can be read after the Machine is
 *   destroyed. So the git token is not in it: the machine waits, and the
 *   client passes the token on the standard input of an `exec`.
 * - **One run at a time.** Fly keeps machine names unique on a best-effort
 *   basis, so after a create the app's machines are listed, and of two with
 *   one name the later is destroyed. That takes well under the time the
 *   machine needs to boot and clone.
 *
 * With a `pool` a run takes a stopped machine instead (./run-pool.ts). A
 * machine's own metadata says whether it is one of a pool, so a profile
 * without a pool treats another profile's pool machines right.
 */

import { createHash } from "node:crypto";
import {
  MACHINE_STOP_GRACE_S,
  holdEnvToFd,
  runIdentityOf,
  RunMachineExistsError,
  runMetadata,
  SETUP_FAILED_EXIT,
  shellQuote,
  type RunMachine,
  type RunMachineExit,
  type RunMachineHost,
  type RunMachineSpec,
} from "@intentius/chant/op/host";
import { LEASE_NONCE_HEADER, listMachines, listVolumes, type FlyHttp } from "./activities/fly-apply";
import { ApiError, ENDED_STATES, exitFromEvents, GONE_STATES, pauseFor, transient, type LiveMachine, type MachineEvent } from "./run-machine-api";
import { flyPool, isPooled, pooledExit, type FlyPoolOptions, type PoolApi } from "./run-pool";

/** Where the entrypoint copies its output, on the machine. */
export const OUTPUT_FILE = "/tmp/chant-run.out";
/** Written when the run has ended, with its exit code. */
const ENDED_FILE = "/tmp/chant-run.ended";
/** Written by the reader when it has read everything. */
const READ_FILE = "/tmp/chant-run.read";
/** Where a run's volume is mounted. */
export const VOLUME_PATH = "/chant";
/** How long an ended run waits for its output to be read. */
export const LINGER_S = 15;
/** What Fly leaves between the stop signal and the kill. Fly takes at most 300. */
export const STOP_TIMEOUT_S = MACHINE_STOP_GRACE_S + LINGER_S + 15;
/** How long a request may take, and one that Fly answers when the machine has changed. An update of a machine just made took 56 seconds. */
const REQUEST_MS = 20_000;
const SLOW_REQUEST_MS = 120_000;
/** Bytes read per exec. Fly refuses an answer over a size it does not publish with 413; the reader then asks for less. */
const READ_BYTES = 48 * 1024;

/** Holds the pipe the credentials come in by, and goes once they have. */
const HAND_DIR = "/tmp/chant-run.hand";
/** Written when the machine has its credentials. */
const HANDED_FILE = "/tmp/chant-run.handed";
/** How long a machine waits for its credentials, and how long the client tries to hand them over. */
export const HAND_OVER_S = 120;

/**
 * Runs the entrypoint (`$1`), passes SIGTERM on, and waits for the reader
 * before it exits as the entrypoint did. Every variable but those of an
 * install and `open` goes on to the entrypoint by descriptor and stays in
 * neither this process's environment nor its open files. With `handed`, the
 * machine first waits for its credentials ({@link HAND_SCRIPT}), which join
 * them and are never on its disk.
 */
export const wrapper = (open: readonly string[], handed = false): string => [
  holdEnvToFd(open, 'chant "$1"'),
  "held=$(cat <&9); exec 9<&-",
  ...(handed
    ? [
        `mkdir -m 700 ${HAND_DIR} && mkfifo -m 600 ${HAND_DIR}/in && exec 8<>${HAND_DIR}/in`,
        `if IFS= read -r -t ${HAND_OVER_S} given <&8; then : > ${HANDED_FILE}; rm -rf ${HAND_DIR}; exec 8>&-; held+=$'\\n'$(printf %s "$given" | base64 -d); given=`,
        `else echo 'fly runtime: the credentials did not reach the machine within ${HAND_OVER_S} seconds, so nothing ran' >&2; exit ${SETUP_FAILED_EXIT}; fi`,
      ]
    : []),
  "child= ; trap 'again=1; [ -z \"$child\" ] || kill -TERM \"$child\" 2>/dev/null' TERM INT",
  'bash -c "$1" 9<<<"$held" & child=$!; held=',
  "while :; do again=; wait \"$child\"; code=$?; [ -n \"$again\" ] || break; done; child=",
  `printf %s "$code" > ${ENDED_FILE}`,
  `for _ in $(seq 1 ${LINGER_S * 5}); do [ ! -e ${READ_FILE} ] || break; sleep 0.2; done`,
  'exit "$code"',
].join("\n");

/**
 * Passes one line of standard input, the credentials, to the waiting
 * {@link wrapper}. Exits 0 once the machine has them, also when an earlier
 * call brought them. The line is in no argument, environment or file.
 */
export const HAND_SCRIPT = [
  `for _ in $(seq 1 50); do [ ! -e ${HANDED_FILE} ] || exit 0; [ ! -p ${HAND_DIR}/in ] || break; sleep 0.2; done`,
  "IFS= read -r line || true",
  `[ -n "$line" ] || { echo 'no standard input came with the exec' >&2; exit 1; }`,
  `printf '%s\\n' "$line" > ${HAND_DIR}/in || exit 1`,
  `for _ in $(seq 1 25); do [ ! -e ${HANDED_FILE} ] || exit 0; sleep 0.2; done; echo 'the machine did not take them' >&2; exit 1`,
].join("\n");

/** What {@link HAND_SCRIPT} reads: `export` lines in base64, on one line. */
export const handLine = (secrets: Record<string, string>): string =>
  `${Buffer.from(Object.entries(secrets).map(([name, value]) => `export ${name}=${shellQuote(value)}`).join("\n")).toString("base64")}\n`;

/** Prints `ended` or `running`, then the output's next bytes in base64. `$1` is the offset, `$2` the most to read. */
export const READ_SCRIPT = [
  // Looked at before the read: what an ended run wrote is all there.
  `state=running; [ ! -e ${ENDED_FILE} ] || state=ended`,
  `[ -e ${OUTPUT_FILE} ] || { echo "$state"; exit 0; }`,
  `if [ "$state" = ended ] && [ "$(wc -c < ${OUTPUT_FILE})" -le "$1" ]; then : > ${READ_FILE}; fi`,
  `echo "$state"; tail -c +"$(($1 + 1))" ${OUTPUT_FILE} | head -c "$2" | base64`,
].join("\n");

export { exitFromEvents };

export interface FlyRunMachinesOptions {
  /** The Machines API's base URL, without a trailing slash. */
  base: string;
  http: FlyHttp;
  app: string;
  image: string;
  guest: { cpu_kind: string; cpus: number; memory_mb: number };
  region?: string;
  volume?: { sizeGb: number };
  /** Wait between two reads of the output, and between two looks at a machine. Default 1500 ms. */
  pollMs?: number;
  /** How long one request may go without an answer. Default 20 seconds, and 2 minutes for a change to a machine. */
  requestMs?: number;
  /** How long requests may fail, or the machine's host be out of reach, before giving up. Default 10 minutes. */
  patienceMs?: number;
  /** How long to try to delete a volume its machine has just let go of. Default 60 seconds. */
  detachMs?: number;
  /** How long to try to hand a machine its credentials. Default {@link HAND_OVER_S} seconds. */
  handOverMs?: number;
  /** Take turns on these stopped machines in place of a machine per run. */
  pool?: FlyPoolOptions;
  /** How long an ended run's pool machine is left alone. Default 2 minutes. */
  reclaimAfterMs?: PoolApi["reclaimAfterMs"];
  /** How long a run waits for a machine of a full pool. Default 1 hour. */
  poolWaitMs?: number;
  /** Where a note goes, such as that a run waits for a machine. */
  note?: PoolApi["note"];
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 10);
/** A run's volume: `chant_<op>_<run>`, within Fly's 30 lowercase letters, digits and underscores. */
const volumePrefix = (machineName: string): string => `chant_${sha(machineName)}_`;
export const runVolumeName = (machineName: string, runId: string): string => `${volumePrefix(machineName)}${sha(runId)}`;

export function flyRunMachines(opts: FlyRunMachinesOptions): RunMachineHost {
  const { base, app } = opts;
  const ctx = { base };
  /** Fly can leave a request without an answer. A change waits for the image of a machine just made, and `wait` is held for a minute. */
  const http: FlyHttp = async (method, url, body, headers, signal) => {
    if (signal) return opts.http(method, url, body, headers, signal);
    const [path] = url.split("?");
    const ms = method === "DELETE" || /\/(machines(\/[^/]+)?|wait|stop)$/.test(path) && (method === "POST" || path.endsWith("/wait")) ? SLOW_REQUEST_MS : opts.requestMs ?? REQUEST_MS;
    const limit = AbortSignal.timeout(ms);
    try {
      return await opts.http(method, url, body, headers, limit);
    } catch (err) {
      throw limit.aborted ? new Error(`Fly did not answer ${method} ${path.slice(base.length)} within ${ms / 1000} seconds`) : err;
    }
  };
  const pollMs = opts.pollMs ?? 1_500;
  const patienceMs = opts.patienceMs ?? 600_000;
  const appUrl = `${base}/v1/apps/${encodeURIComponent(app)}`;
  const machineUrl = (id: string) => `${appUrl}/machines/${encodeURIComponent(id)}`;

  const get = async (id: string): Promise<LiveMachine | undefined> => {
    const res = await http("GET", machineUrl(id));
    if (res.status === 404) return undefined;
    if (res.status >= 300) throw new ApiError(`reading machine ${id}`, res.status, res.text);
    return JSON.parse(res.text) as LiveMachine;
  };

  /** A machine carries its five newest events; the exit may be further back. `"unstarted"` is of a pool machine only. */
  const exitOf = async (m: LiveMachine): Promise<RunMachineExit | "unknown" | "unstarted" | undefined> => {
    const read = isPooled(m) ? pooledExit : exitFromEvents;
    const exit = read(m.state, m.events);
    if (exit !== "unknown") return exit;
    const res = await http("GET", `${machineUrl(m.id)}/events?limit=50`);
    if (res.status >= 300) return "unknown";
    const events = JSON.parse(res.text) as MachineEvent[] | { events?: MachineEvent[] };
    return read(m.state, Array.isArray(events) ? events : events.events);
  };

  const NO_EXIT: RunMachineExit = { kind: "lost", reason: "it is stopped and Fly has no exit event for it" };
  const identity = (m: LiveMachine) => runIdentityOf(m.config?.metadata ?? m.incomplete_config?.metadata);
  const live = async (): Promise<LiveMachine[]> => ((await listMachines(ctx, app, http)) as LiveMachine[]).filter((m) => !GONE_STATES.has(m.state));

  const destroy = async (id: string, nonce?: string): Promise<void> => {
    const res = await http("DELETE", `${machineUrl(id)}?force=true`, undefined, nonce ? { [LEASE_NONCE_HEADER]: nonce } : undefined);
    if (res.status >= 300 && res.status !== 404) throw new ApiError(`destroying machine ${id}`, res.status, res.text);
  };

  /** Delete the volumes `wanted` picks, retrying while a machine that is going away still holds one. */
  const deleteVolumes = async (wanted: (v: { name: string; attached: boolean }) => boolean): Promise<void> => {
    const deadline = Date.now() + (opts.detachMs ?? 60_000);
    const mine = (await listVolumes(ctx, app, http)).filter(
      (v) => wanted({ name: v.name, attached: Boolean(v.attached_machine_id) }) && !/destroy/.test(v.state ?? ""),
    );
    for (const v of mine) {
      for (;;) {
        const res = await http("DELETE", `${appUrl}/volumes/${encodeURIComponent(v.id)}`);
        if (res.status < 300 || res.status === 404) break;
        if (Date.now() >= deadline) throw new ApiError(`deleting volume ${v.id}`, res.status, res.text);
        await pauseFor(pollMs);
      }
    }
  };

  const refusal = (what: string, status: number, text: string): Error => status === 404
    ? new Error(`fly runtime: there is no app "${app}", or the API token cannot see it. \`fly apps create ${app}\` makes it.`)
    : new ApiError(what, status, text);

  const createVolume = async (spec: RunMachineSpec): Promise<{ id: string; region?: string } | undefined> => {
    if (!opts.volume) return undefined;
    const res = await http("POST", `${appUrl}/volumes`, {
      name: runVolumeName(spec.name, spec.run.runId),
      size_gb: opts.volume.sizeGb,
      ...(opts.region ? { region: opts.region } : {}),
      auto_backup_enabled: false,
      require_unique_zone: false,
      compute: opts.guest,
    });
    if (res.status >= 300) throw refusal(`creating a volume in app ${app}`, res.status, res.text);
    return JSON.parse(res.text) as { id: string; region?: string };
  };

  const restingConfig = {
    restart: { policy: "no" },
    stop_config: { signal: "SIGTERM", timeout: `${STOP_TIMEOUT_S}s` },
  };
  /** A run's config, on a machine of its own and on a pool's. Fly keeps every version of it readable, so it has no credentials: see `handOver`. */
  const runConfig = (spec: RunMachineSpec) => ({
    image: opts.image,
    guest: opts.guest,
    init: { exec: ["bash", "-c", wrapper(Object.keys(spec.env), Object.keys(spec.secretEnv).length > 0), "chant", spec.command[spec.command.length - 1]] },
    env: spec.env,
    metadata: runMetadata(spec.run),
    ...restingConfig,
  });

  /** Whether a machine that refused an exec has ended. A pool machine can still read as stopped for a moment after its start. */
  const hasEnded = async (m: LiveMachine): Promise<boolean> => {
    if (!ENDED_STATES.has(m.state) || !isPooled(m)) return ENDED_STATES.has(m.state);
    const exit = await exitOf(m);
    return exit !== undefined && exit !== "unstarted";
  };

  /** Give the machine its credentials once it runs. A machine that ended first has its own reason, which `wait` reports. */
  const handOver = async (id: string, secrets: Record<string, string>): Promise<void> => {
    const deadline = Date.now() + (opts.handOverMs ?? HAND_OVER_S * 1000);
    for (;;) {
      const res = await http("POST", `${machineUrl(id)}/exec`, { command: ["bash", "-c", HAND_SCRIPT], stdin: handLine(secrets), timeout: 20 })
        .catch((err: unknown) => ({ status: 0, text: String(err) }));
      let why = res.text;
      if (res.status === 200) {
        const answer = JSON.parse(res.text) as { exit_code?: number; stderr?: string };
        if (!answer.exit_code) return;
        why = `exit ${answer.exit_code}: ${(answer.stderr ?? "").trim()}`;
      } else if (res.status === 412 || res.status === 404) {
        // Not running: still starting, or ended.
        const m = await get(id).catch(() => null);
        if (m === undefined || (m && (await hasEnded(m)))) return;
      } else if (res.status !== 0 && !transient(res.status)) {
        throw new ApiError(`handing machine ${id} its credentials`, res.status, res.text);
      }
      if (Date.now() >= deadline) throw new Error(`fly runtime: machine ${id} did not get its credentials: ${why.slice(0, 500)}`);
      await pauseFor(pollMs);
    }
  };

  const host: RunMachineHost = {
    async start(spec) {
      const same = async () => (await live()).filter((m) => m.name === spec.name);
      const isOurs = (m: LiveMachine) => identity(m)?.runId === spec.run.runId;
      /** Undo a start that did not come to a run. The reason it did not is the error to show. */
      const undo = async (id?: string) => {
        if (id) await destroy(id).catch(() => {});
        if (opts.volume) await deleteVolumes((v) => v.name === runVolumeName(spec.name, spec.run.runId)).catch(() => {});
      };

      const volume = await createVolume(spec);
      const region = volume?.region ?? opts.region;
      let ours: LiveMachine | undefined;
      try {
        const res = await http("POST", `${appUrl}/machines`, {
          name: spec.name,
          ...(region ? { region } : {}),
          config: {
            ...runConfig(spec),
            ...(volume ? { mounts: [{ volume: volume.id, path: VOLUME_PATH }] } : {}),
          },
        });
        if (res.status >= 300) throw refusal(`starting a machine in app ${app}`, res.status, res.text);
        ours = JSON.parse(res.text) as LiveMachine;
      } catch (err) {
        // Fly may have refused the name, or made the machine and lost the answer.
        const there = await same().catch(() => [] as LiveMachine[]);
        ours = there.find(isOurs);
        if (!ours) {
          await undo();
          throw there.length > 0 ? new RunMachineExistsError(spec.name) : err;
        }
      }

      const id = ours.id;
      let others: LiveMachine[];
      try {
        others = await same();
      } catch (err) {
        await undo(id);
        throw err;
      }
      const at = (m: LiveMachine) => `${m.created_at ?? ""} ${m.id}`;
      const mine = others.find((m) => m.id === id) ?? ours;
      if (others.some((m) => m.id !== id && !ENDED_STATES.has(m.state) && at(m) < at(mine))) {
        await undo(id);
        throw new RunMachineExistsError(spec.name);
      }
      if (Object.keys(spec.secretEnv).length > 0) {
        try {
          await handOver(id, spec.secretEnv);
        } catch (err) {
          await undo(id);
          throw err;
        }
      }
      // Volumes of earlier runs whose client died before it had a machine.
      if (opts.volume) {
        const own = runVolumeName(spec.name, spec.run.runId);
        await deleteVolumes((v) => v.name.startsWith(volumePrefix(spec.name)) && v.name !== own && !v.attached).catch(() => {});
      }
      return { id, run: spec.run };
    },

    async list() {
      const out: RunMachine[] = [];
      for (const m of await live()) {
        const run = identity(m);
        if (!run) continue;
        const exit = await exitOf(m);
        if (isPooled(m)) pool.members.add(m.id);
        if (exit === "unstarted") {
          // Claimed: about to start, unless the client that claimed it died before it could.
          if (await pool.isLeased(m.id)) out.push({ id: m.id, run });
          continue;
        }
        out.push({ id: m.id, run, ...(exit ? { exit: exit === "unknown" ? NO_EXIT : exit } : {}) });
      }
      return out;
    },

    async wait({ id, run }) {
      let failingSince: number | undefined;
      let unreachableSince: number | undefined;
      let unknown = 0;
      for (;;) {
        const asked = Date.now();
        try {
          // Fly holds this for up to a minute. Whatever it answers, the machine itself has the truth.
          await http("GET", `${machineUrl(id)}/wait?state=stopped&state=failed&state=destroyed&timeout=60`);
          const m = await get(id);
          failingSince = undefined;
          if (!m) return { kind: "lost", reason: "the machine no longer exists" };
          if (pool.members.has(id) && identity(m)?.runId !== run.runId) return { kind: "lost", reason: "the pool machine has been given to another run" };
          const exit = await exitOf(m);
          if (exit === "unknown" || exit === "unstarted") {
            // The event can come a moment after the state.
            if (++unknown >= 5) return NO_EXIT;
          } else if (exit) return exit;
          if (m.host_status === "unreachable") {
            unreachableSince ??= Date.now();
            if (Date.now() - unreachableSince >= patienceMs) return { kind: "lost", reason: "Fly cannot reach the machine's host" };
          } else unreachableSince = undefined;
        } catch (err) {
          if (err instanceof ApiError && !transient(err.status)) throw err;
          failingSince ??= Date.now();
          if (Date.now() - failingSince >= patienceMs) throw err;
        }
        // The held request was the pause, unless it came straight back.
        if (Date.now() - asked < pollMs) await pauseFor(pollMs);
      }
    },

    async output({ id }, { write, signal }) {
      const decoder = new TextDecoder();
      let offset = 0;
      let most = READ_BYTES;
      let pause = pollMs;
      while (!signal.aborted) {
        const res = await http("POST", `${machineUrl(id)}/exec`, {
          command: ["bash", "-c", READ_SCRIPT, "chant", String(offset), String(most)],
          timeout: 20,
        }, undefined, signal).catch((err: unknown) => ({ status: 0, text: String(err) }));
        if (signal.aborted) return;
        if (res.status === 200) {
          const answer = JSON.parse(res.text) as { exit_code?: number; stdout?: string; stderr?: string };
          if (answer.exit_code) throw new Error(`reading the output file exited ${answer.exit_code}: ${(answer.stderr ?? "").trim()}`);
          const [state, ...rest] = (answer.stdout ?? "").split("\n");
          const bytes = Buffer.from(rest.join(""), "base64");
          offset += bytes.length;
          if (bytes.length > 0) write(decoder.decode(bytes, { stream: true }));
          else if (state === "ended") return;
          pause = pollMs;
          // More is waiting, or the ended run is waiting to be told its last bytes were read.
          if (bytes.length > 0 && (state === "ended" || bytes.length === most)) continue;
        } else if (res.status === 413) {
          if (most <= 1024) throw new ApiError("reading the output", res.status, res.text);
          most = Math.floor(most / 2);
          continue;
        } else if (res.status === 412 || res.status === 404) {
          // Not running: still starting, or ended.
          const m = await get(id).catch(() => null);
          if (m === undefined || (m && ENDED_STATES.has(m.state))) return;
        } else if (res.status === 0 || transient(res.status)) {
          pause = Math.min(pause * 2, 15_000);
        } else {
          throw new ApiError("reading the output", res.status, res.text);
        }
        await pauseFor(pause, signal);
      }
    },

    async stop({ id }) {
      // A machine that is still booting refuses the stop.
      const deadline = Date.now() + 60_000;
      for (;;) {
        const res = await http("POST", `${machineUrl(id)}/stop`, { signal: "SIGTERM", timeout: `${STOP_TIMEOUT_S}s` });
        if (res.status < 300 || res.status === 404) return;
        const m = await get(id);
        // A pool machine can be claimed and not started yet. Its claim refuses the stop.
        const claimed = m !== undefined && isPooled(m) && (await exitOf(m)) === "unstarted";
        if (!m || (ENDED_STATES.has(m.state) && !claimed) || m.state === "stopping") return;
        if (Date.now() >= deadline) throw new ApiError(`stopping machine ${id}`, res.status, res.text);
        await pauseFor(pollMs);
      }
    },

    async remove({ id, run }) {
      if (pool.members.has(id)) return pool.remove({ id, run });
      const suffix = `_${sha(run.runId)}`;
      await destroy(id);
      await deleteVolumes((v) => v.name.startsWith("chant_") && v.name.endsWith(suffix));
    },
  };

  const pool = flyPool({
    ctx, http, app, appUrl, pollMs, get, live, destroy, refusal,
    endOf: exitOf,
    region: opts.region,
    reclaimAfterMs: opts.reclaimAfterMs,
    waitMs: opts.poolWaitMs,
    note: opts.note ?? (() => {}),
    config: runConfig,
    handOver,
    idleConfig: (from) => ({ image: from?.image ?? opts.image, guest: from?.guest ?? opts.guest, init: { exec: ["bash", "-c", "exit 0"] }, ...restingConfig }),
    startOwn: host.start,
  });
  const { pool: settings } = opts;
  return settings ? { ...host, start: (spec) => pool.start(settings, spec) } : host;
}
