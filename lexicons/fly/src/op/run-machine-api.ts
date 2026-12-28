/** What ./run-machines.ts and ./run-pool.ts share: a machine as the Machines API reads it, and how its run ended. */

import { SETUP_FAILED_EXIT, type RunMachineExit } from "@intentius/chant/op/host";
import type { FlapsMachine } from "./activities/fly-apply";

/** An `exit` event's detail. */
interface ExitEvent {
  exit_code?: number;
  oom_killed?: boolean;
  requested_stop?: boolean;
}

export interface MachineEvent {
  type?: string;
  status?: string;
  /** Unix milliseconds. */
  timestamp?: number;
  request?: { exit_event?: ExitEvent; MonitorEvent?: { exit_event?: ExitEvent }; [key: string]: unknown };
}

/** The Machines API's Machine, with what a run needs beyond the applier's view. */
export interface LiveMachine extends FlapsMachine {
  created_at?: string;
  events?: MachineEvent[];
  host_status?: string;
  /** In place of `config` when the machine's host cannot be reached. */
  incomplete_config?: FlapsMachine["config"];
}

/** States a machine with `restart.policy: "no"` does not leave on its own. */
export const ENDED_STATES = new Set(["stopped", "failed", "archived", "destroying", "destroyed"]);
export const GONE_STATES = new Set(["destroying", "destroyed"]);

/**
 * How a machine ended, from its state and events, newest first. `undefined`
 * while it has not, `"unknown"` when it is at rest and no event says why.
 */
export function exitFromEvents(state: string, events: readonly MachineEvent[] = []): RunMachineExit | "unknown" | undefined {
  if (!ENDED_STATES.has(state)) return undefined;
  const request = events.find((e) => e.type === "exit")?.request;
  const exit = request?.exit_event ?? request?.MonitorEvent?.exit_event;
  if (exit) {
    if (exit.oom_killed) return { kind: "exited", exitCode: exit.exit_code ?? 137, reason: "out of memory; give the profile a larger `size`" };
    if (exit.requested_stop) return GONE_STATES.has(state) ? { kind: "lost", reason: "it was destroyed" } : { kind: "stopped" };
    const code = exit.exit_code ?? 0;
    return code < 0 ? { kind: "lost", reason: `Fly reports exit code ${code}` } : { kind: "exited", exitCode: code };
  }
  if (GONE_STATES.has(state)) return { kind: "lost", reason: "it was destroyed" };
  // Never started: the image could not be pulled, or the machine did not boot.
  // The `launch` is the oldest event, so with it here no start is missing.
  const has = (type: string, status?: string) => events.some((e) => e.type === type && (!status || e.status === status));
  if (state === "failed" && has("launch") && !has("start", "started")) {
    return { kind: "exited", exitCode: SETUP_FAILED_EXIT, reason: "Fly could not start it; check the profile's `image`" };
  }
  return "unknown";
}

export class ApiError extends Error {
  constructor(what: string, readonly status: number, text: string) {
    super(`${what} failed (${status}): ${text.slice(0, 500)}`);
  }
}

/** Whether asking again can help. */
export const transient = (status: number): boolean => status === 408 || status === 429 || status >= 500;

export const pauseFor = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((done) => {
  if (signal?.aborted) return done();
  const wake = () => { clearTimeout(timer); signal?.removeEventListener("abort", wake); done(); };
  const timer = setTimeout(wake, ms);
  signal?.addEventListener("abort", wake, { once: true });
});
