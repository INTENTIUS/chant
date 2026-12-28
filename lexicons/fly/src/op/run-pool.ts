/**
 * Stopped Fly Machines that op runs take turns on, in place of a machine made
 * for each run. ./run-machines.ts calls this when the profile has a `pool`.
 *
 * - **A claim** is the Machines API's lease on a Machine, plus an update that
 *   writes the run into its metadata. Everything the claim does to the Machine
 *   carries the lease's nonce, so of two clients one is refused. The update
 *   also names the version it replaces. The lease ends once the Machine has
 *   started; from then on the metadata says whose it is.
 * - **Each claim is a new version** of the Machine, so its image and size are
 *   the profile's, and its events are of this run alone. A Machine in another
 *   region, or one Fly cannot resize where it is, is destroyed and made again.
 * - **Credentials** go to the started Machine on an exec's standard input, as
 *   on a machine made for one run. Fly keeps each earlier config readable, so
 *   none of them ever holds a credential.
 * - **Giving it back** is an update to a config without the run.
 *   A Machine whose client died keeps the run until it is given back by the
 *   op's next run, or claimed {@link RECLAIM_AFTER_MS} after the run ended.
 * - **One run of an op at a time** holds across the pool: after its claim is
 *   written a run looks for others of its name. See `alone`.
 */

import { RunMachineExistsError, runIdentityOf, runMachineName, runMetadata, type RunMachine, type RunMachineExit, type RunMachineSpec } from "@intentius/chant/op/host";
import { LEASE_NONCE_HEADER, releaseLease, type FlyHttp } from "./activities/fly-apply";
import { ApiError, ENDED_STATES, exitFromEvents, GONE_STATES, pauseFor, transient, type LiveMachine, type MachineEvent } from "./run-machine-api";

/** Marks a pool's Machine in its metadata; the value is the names' prefix. */
export const POOL_KEY = "chant/pool";
/** The `RunMachineSpec.name` of the run a pool Machine is claimed for. */
const RUN_NAME_KEY = "chant/run-name";
/** How long a claim may take. The lease expires by itself when its client dies. */
const LEASE_TTL_S = 180;
/** How long one step of a claim may take. Three of them fit in the lease. */
const STEP_MS = 50_000;
/** How long an ended run's Machine is left for the client that is still reading its exit code. */
export const RECLAIM_AFTER_MS = 120_000;
/** How long a run waits for a Machine of a full pool. */
export const POOL_WAIT_MS = 3_600_000;

/** What a profile's `pool` resolves to. */
export interface FlyPoolOptions {
  size: number;
  /** What a run does when every Machine is taken: wait for one, or start a machine of its own. Default `wait`. */
  whenFull?: "wait" | "machine";
  /** The profile's name, part of the Machines' names. */
  profile: string;
}

/**
 * The names of a profile's pool Machines: `<prefix>-pool-<i>`, from 1. A name
 * is the end of its Machine's OIDC subject, `<org>:<app>:<name>`. `repo` is
 * the repository as the machine clones it: the profile's `repo`, else `origin`
 * as an https URL.
 */
export function flyPoolMachineNames(pool: Pick<FlyPoolOptions, "size" | "profile">, repo: string): string[] {
  const prefix = runMachineName(repo, pool.profile);
  return Array.from({ length: pool.size }, (_, i) => `${prefix}-pool-${i + 1}`);
}

export const isPooled = (m: LiveMachine): boolean => metadataOf(m)?.[POOL_KEY] !== undefined;
const metadataOf = (m: LiveMachine) => m.config?.metadata ?? m.incomplete_config?.metadata;

/**
 * How the run on a pool Machine ended, from the events of the Machine's
 * newest version. `"unstarted"` while it is claimed and not started, or idle.
 */
export function pooledExit(state: string, events: readonly MachineEvent[] = []): RunMachineExit | "unknown" | "unstarted" | undefined {
  if (GONE_STATES.has(state)) return exitFromEvents(state, events);
  if (!ENDED_STATES.has(state) && state !== "created" && state !== "replacing") return undefined;
  // An update starts the version's events with a `launch`; older ones are of another run.
  const launch = events.findIndex((e) => e.type === "launch");
  const mine = launch < 0 ? events : events.slice(0, launch + 1);
  if (launch >= 0 && !mine.some((e) => e.type === "start")) return "unstarted";
  return exitFromEvents(state === "failed" ? state : "stopped", mine);
}

type End = RunMachineExit | "unknown" | "unstarted" | undefined;

/** What the pool uses of ./run-machines.ts. */
export interface PoolApi {
  ctx: { base: string };
  http: FlyHttp;
  app: string;
  appUrl: string;
  region?: string;
  pollMs: number;
  /** Test tuning. */
  reclaimAfterMs?: number;
  waitMs?: number;
  note(line: string): void;
  get(id: string): Promise<LiveMachine | undefined>;
  live(): Promise<LiveMachine[]>;
  endOf(m: LiveMachine): Promise<End>;
  destroy(id: string, nonce?: string): Promise<void>;
  refusal(what: string, status: number, text: string): Error;
  config(spec: RunMachineSpec): Record<string, unknown>;
  /** The config a Machine rests with, which ends at once if someone starts it. */
  idleConfig(live?: LiveMachine["config"]): Record<string, unknown>;
  /** Give a machine that was just started its run's credentials, which are in none of its configs. */
  handOver(id: string, secrets: Record<string, string>): Promise<void>;
  /** Start a machine for this run alone. */
  startOwn(spec: RunMachineSpec): Promise<RunMachine>;
}

export function flyPool(api: PoolApi) {
  const { http, app, appUrl, ctx, pollMs, get, live, endOf, destroy } = api;
  const machineUrl = (id: string) => `${appUrl}/machines/${encodeURIComponent(id)}`;
  const withNonce = (nonce: string) => ({ [LEASE_NONCE_HEADER]: nonce });
  const runIdOf = (m: LiveMachine) => runIdentityOf(metadataOf(m))?.runId;
  /** The ids this client has seen to be a pool's: those are given back, not destroyed. */
  const members = new Set<string>();

  /** Take the lease on a Machine, or `undefined` when another client has it or the Machine is gone. */
  const lease = async (id: string): Promise<string | undefined> => {
    const res = await http("POST", `${machineUrl(id)}/lease`, { ttl: LEASE_TTL_S, description: "chant op run" });
    if (res.status === 409 || res.status === 404) return undefined;
    if (res.status >= 300) throw new ApiError(`leasing machine ${id}`, res.status, res.text);
    const nonce = (JSON.parse(res.text) as { data?: { nonce?: string } }).data?.nonce;
    if (!nonce) throw new Error(`leasing machine ${id} returned no nonce`);
    return nonce;
  };
  const isLeased = async (id: string): Promise<boolean> => {
    const res = await http("GET", `${machineUrl(id)}/lease`);
    if (res.status === 404) return false;
    if (res.status >= 300) throw new ApiError(`reading the lease of machine ${id}`, res.status, res.text);
    return true;
  };

  /** Replace a resting Machine's config without starting it. */
  const update = (m: LiveMachine, config: Record<string, unknown>, nonce: string) =>
    http("POST", machineUrl(m.id), { config, skip_launch: true, current_version: m.instance_id }, withNonce(nonce));

  /** Take the run, its script and its environment off a Machine. One that cannot be updated is destroyed. */
  const giveBack = async (m: LiveMachine, nonce: string): Promise<void> => {
    const res = await update(m, { ...api.idleConfig(m.config), metadata: { [POOL_KEY]: metadataOf(m)![POOL_KEY] } }, nonce);
    if (res.status >= 300 && res.status !== 404) await destroy(m.id, nonce);
  };

  /** `free` can be claimed, `soon` is about to be, `busy` has a run or cannot be reached. */
  const use = async (m: LiveMachine): Promise<"free" | "soon" | "busy"> => {
    if (m.host_status === "unreachable") return "busy";
    // While an update is applied, reads show what it replaces: a run that is being taken off, or a machine at rest that is being claimed.
    if (m.state === "replacing") return runIdOf(m) ? "soon" : "busy";
    if (m.state === "stopping") return "soon";
    if (!ENDED_STATES.has(m.state) && m.state !== "created") return "busy";
    if (!runIdOf(m)) return "free";
    // Claimed by a client that is about to start it, whose lease then refuses ours, or by one that died.
    if ((await endOf(m)) === "unstarted") return "free";
    const ended = m.events?.find((e) => e.type === "exit")?.timestamp ?? Date.parse(m.updated_at ?? "");
    return Date.now() - ended < (api.reclaimAfterMs ?? RECLAIM_AFTER_MS) ? "soon" : "free";
  };

  /** The other machines going on, or claimed, for the runs named `spec.name`. */
  const rivals = async (spec: RunMachineSpec, id?: string): Promise<{ m: LiveMachine; started: boolean }[]> => {
    const out: { m: LiveMachine; started: boolean }[] = [];
    for (const m of await live()) {
      if (m.id === id || (isPooled(m) ? metadataOf(m)?.[RUN_NAME_KEY] : m.name) !== spec.name) continue;
      if (!isPooled(m)) {
        if (!ENDED_STATES.has(m.state)) out.push({ m, started: true });
        continue;
      }
      const end = await endOf(m);
      if (end === undefined) out.push({ m, started: true });
      if (end !== "unstarted") continue;
      if (await isLeased(m.id)) {
        out.push({ m, started: false });
        continue;
      }
      // The lease ended after the list was read: it has started, or its client died before it could.
      const now = await get(m.id);
      if (now && runIdOf(now) === runIdOf(m) && (await endOf(now)) === undefined) out.push({ m: now, started: true });
    }
    return out;
  };

  /**
   * Whether the claim on `mine` is the only one of its op. Both of two claims
   * are written before either looks, or the later one sees the earlier, so at
   * least one of them sees the other. One that sees a run that has started
   * gives up. Of two that have not, the one with the higher name gives up, and
   * the other waits for it to do so or to start.
   */
  const alone = async (spec: RunMachineSpec, mine: LiveMachine): Promise<boolean> => {
    const order = (m: LiveMachine) => `${m.name} ${m.id}`;
    const until = Date.now() + STEP_MS;
    for (;;) {
      const others = await rivals(spec, mine.id);
      if (others.length === 0) return true;
      if (others.some((o) => o.started || order(o.m) < order(mine)) || Date.now() >= until) return false;
      await pauseFor(pollMs);
    }
  };

  /** Fly can apply an update some seconds after it answers. Until then reads show the old version. */
  const promoted = async (id: string, version: string): Promise<LiveMachine> => {
    const until = Date.now() + STEP_MS;
    for (;;) {
      const m = await get(id).catch(() => null);
      if (m && m.instance_id === version && m.state !== "replacing") return m;
      if (m === undefined || Date.now() >= until) throw new Error(`fly runtime: machine ${id} did not take its update`);
      await pauseFor(pollMs);
    }
  };

  const boot = async (id: string, nonce: string): Promise<void> => {
    const until = Date.now() + STEP_MS;
    for (;;) {
      const res = await http("POST", `${machineUrl(id)}/start`, undefined, withNonce(nonce)).catch((err: unknown) => ({ status: 0, text: String(err) }));
      if (res.status >= 200 && res.status < 300) return;
      // The answer to an earlier start may have been lost.
      const m = await get(id).catch(() => undefined);
      if (m && (await endOf(m).catch(() => "unknown" as const)) !== "unstarted") return;
      // A Machine Fly has just made refuses a start for some seconds.
      const again = res.status === 0 || res.status === 412 || transient(res.status);
      if (!again || Date.now() >= until) throw new ApiError(`starting machine ${id}`, res.status, res.text);
      await pauseFor(pollMs);
    }
  };

  const regions = api.region?.split(",") ?? [];
  /** A region group such as `eu` names no single region, so a Machine is left where it is. */
  const misplaced = (m: LiveMachine): boolean =>
    m.region !== undefined && regions.length > 0 && regions.every((r) => /^[a-z]{3}$/.test(r) && r !== "any") && !regions.includes(m.region);

  /** Start the run on `id`. `"leased"` when another client is claiming it; `undefined` when one got there first, or the Machine had to go. */
  const claim = async (id: string, spec: RunMachineSpec): Promise<RunMachine | "leased" | undefined> => {
    const leasedAt = Date.now();
    const nonce = await lease(id);
    if (!nonce) return "leased";
    let taken: LiveMachine | undefined;
    try {
      const m = await get(id);
      if (!m || (await use(m)) !== "free") return undefined;
      if (misplaced(m)) {
        await destroy(id, nonce);
        return undefined;
      }
      const config = api.config(spec);
      const metadata = { ...runMetadata(spec.run), [RUN_NAME_KEY]: spec.name, [POOL_KEY]: metadataOf(m)![POOL_KEY] };
      const res = await update(m, { ...config, metadata }, nonce);
      if (res.status === 409) return undefined;
      if (res.status >= 300) {
        const resized = JSON.stringify(m.config?.guest) !== JSON.stringify(config.guest);
        if (!resized || transient(res.status)) throw api.refusal(`updating machine ${id}`, res.status, res.text);
        // Fly has no room to resize it where it is.
        await destroy(id, nonce);
        return undefined;
      }
      taken = JSON.parse(res.text) as LiveMachine;
      taken = await promoted(id, taken.instance_id);
      if (!(await alone(spec, taken))) throw new RunMachineExistsError(spec.name);
      // A client that slept through its lease may no longer have the Machine.
      if (Date.now() - leasedAt >= (LEASE_TTL_S - 10) * 1000) throw new Error(`fly runtime: claiming machine ${id} took too long; run again`);
      await boot(id, nonce);
      members.add(id);
      return { id, run: spec.run };
    } catch (err) {
      if (taken) await giveBack(taken, nonce).catch(() => {});
      throw err;
    } finally {
      await releaseLease(ctx, app, id, nonce, http);
    }
  };

  /** After the claim, whose lease may be shorter than this takes. A Machine that did not get its credentials is destroyed: it is up, waiting for them. */
  const handedOver = async (machine: RunMachine, spec: RunMachineSpec): Promise<RunMachine> => {
    if (Object.keys(spec.secretEnv).length === 0) return machine;
    try {
      await api.handOver(machine.id, spec.secretEnv);
    } catch (err) {
      await destroy(machine.id).catch(() => {});
      throw err;
    }
    return machine;
  };

  /** Make a Machine that is not started, to be claimed like any other. */
  const add = async (name: string, prefix: string): Promise<void> => {
    const res = await http("POST", `${appUrl}/machines`, {
      name,
      ...(api.region ? { region: api.region } : {}),
      skip_launch: true,
      config: { ...api.idleConfig(), metadata: { [POOL_KEY]: prefix } },
    });
    // Another client has just made it.
    if (res.status === 409) return pauseFor(pollMs);
    if (res.status >= 300) throw api.refusal(`making pool machine ${name} in app ${app}`, res.status, res.text);
    const made = JSON.parse(res.text) as LiveMachine;
    // Fly keeps names unique on a best-effort basis. Of two, the later goes, unless a run has it.
    const at = (m: LiveMachine) => `${m.created_at ?? ""} ${m.id}`;
    if (!(await live()).some((m) => m.name === name && m.id !== made.id && at(m) < at(made))) return;
    const nonce = await lease(made.id);
    if (!nonce) return;
    // Beside the start, not before it: Fly answers this once the new Machine's image is ready, half a minute later. Its lease keeps runs off it.
    void (async () => {
      try {
        const now = await get(made.id);
        if (now && !runIdOf(now)) await destroy(made.id, nonce);
      } finally {
        await releaseLease(ctx, app, made.id, nonce, http);
      }
    })().catch((err: unknown) => api.note(`destroying the spare pool machine ${made.id} failed: ${err instanceof Error ? err.message : String(err)}`));
  };

  return {
    members,
    isLeased,

    async start(pool: FlyPoolOptions, spec: RunMachineSpec): Promise<RunMachine> {
      const names = flyPoolMachineNames(pool, spec.run.repo);
      const prefix = names[0].slice(0, -"-pool-1".length);
      const asked = Date.now();
      let told = false;
      for (;;) {
        if (spec.signal?.aborted) throw new Error("fly runtime: cancelled while waiting for a pool machine");
        const all = await live();
        const uses: { m: LiveMachine; use: "free" | "soon" | "busy" }[] = [];
        for (const m of all) if (names.includes(m.name) && metadataOf(m)?.[POOL_KEY] === prefix) uses.push({ m, use: await use(m) });

        // One that was given back goes before one whose client died.
        const free = uses.filter((u) => u.use === "free").sort((a, b) => Number(Boolean(runIdOf(a.m))) - Number(Boolean(runIdOf(b.m))) || names.indexOf(a.m.name) - names.indexOf(b.m.name));
        for (const u of free) {
          const machine = await claim(u.m.id, spec);
          if (machine === "leased") u.use = "busy";
          else if (machine) return handedOver(machine, spec);
        }
        if ((await rivals(spec)).length > 0) throw new RunMachineExistsError(spec.name);

        // Waiting for one that is about to be free is shorter than making one.
        const soon = uses.some((u) => u.use !== "busy");
        if (!soon || Date.now() - asked >= STEP_MS) {
          const missing = names.find((name) => !all.some((m) => m.name === name));
          if (missing) {
            await add(missing, prefix);
            continue;
          }
          if (pool.whenFull === "machine") {
            const own = await api.startOwn(spec);
            if ((await rivals(spec, own.id)).length === 0) return own;
            await destroy(own.id);
            throw new RunMachineExistsError(spec.name);
          }
          const busy = () => uses.map(({ m }) => `${m.name}${m.host_status === "unreachable" ? " (its host is out of reach)" : runIdentityOf(metadataOf(m)) ? ` (${runIdentityOf(metadataOf(m))!.op})` : ""}`).join(", ");
          if (Date.now() - asked >= (api.waitMs ?? POOL_WAIT_MS)) throw new Error(`fly runtime: no pool machine came free. In use: ${busy()}.`);
          if (!told) api.note(`every pool machine is in use: ${busy()}. Waiting for one.`);
          told = true;
        }
        await pauseFor(soon ? pollMs : pollMs * 3, spec.signal);
      }
    },

    /** Give the Machine of an ended run back. Nothing happens when it has another run by now. */
    async remove({ id, run }: RunMachine): Promise<void> {
      const until = Date.now() + STEP_MS;
      for (;;) {
        const seen = await get(id);
        if (!seen || runIdOf(seen) !== run.runId) return;
        // Another client may be giving it back already; reads then show the old version for some seconds.
        const nonce = seen.state === "replacing" ? undefined : await lease(id);
        if (nonce) {
          try {
            const m = await get(id);
            if (!m || runIdOf(m) !== run.runId) return;
            // Still running as far as Fly can tell, or out of reach.
            if (!ENDED_STATES.has(m.state) || m.host_status === "unreachable") return await destroy(id, nonce);
            return await giveBack(m, nonce);
          } finally {
            await releaseLease(ctx, app, id, nonce, http);
          }
        }
        if (Date.now() >= until) throw new Error(`machine ${id} is leased by another client`);
        await pauseFor(pollMs);
      }
    },
  };
}
