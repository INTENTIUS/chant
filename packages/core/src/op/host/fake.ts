/**
 * A {@link RunMachineHost} and a {@link HostedRunLedger} in memory (#5716), for
 * tests of `createMachinePerRunRuntime` and of the runtimes built on it.
 */

import type { OpRunRecord } from "../runtime";
import { RunMachineExistsError, type RunMachine, type RunMachineExit, type RunMachineHost, type RunMachineSpec } from "./machine-runtime";
import { settleRunRecords, type HostedRunLedger } from "./repository-ledger";

/** One machine of a {@link FakeRunMachineHost}, and the hands that move it. */
export interface FakeRunMachine {
  readonly machine: RunMachine;
  readonly spec: RunMachineSpec;
  /** What the runtime asked of it, in order. */
  readonly calls: ("stop" | "remove")[];
  /** Print `text` as the machine would. */
  print(text: string): void;
  /** End the machine. */
  end(exit: RunMachineExit): void;
}

export interface FakeRunMachineHostOptions {
  /** Whether the host can stream output. Default true. */
  output?: boolean;
  /** Called as a machine starts, to play its run. Without it a machine runs until the test ends it. */
  onStart?: (machine: FakeRunMachine) => void | Promise<void>;
  /** What `stop` does. Default: the machine ends as `stopped`. */
  onStop?: (machine: FakeRunMachine) => void;
}

export interface FakeRunMachineHost extends RunMachineHost {
  /** Every machine ever started, removed ones too. */
  readonly started: FakeRunMachine[];
}

export function fakeRunMachineHost(opts: FakeRunMachineHostOptions = {}): FakeRunMachineHost {
  const started: FakeRunMachine[] = [];
  const present = new Map<string, FakeRunMachine>();
  const printed = new Map<string, string[]>();
  const listeners = new Map<string, Set<() => void>>();
  const changed = (id: string) => { for (const wake of listeners.get(id) ?? []) wake(); };
  const nextChange = (id: string, signal?: AbortSignal) => new Promise<void>((done) => {
    const set = listeners.get(id) ?? new Set();
    listeners.set(id, set);
    const wake = () => { set.delete(wake); signal?.removeEventListener("abort", wake); done(); };
    set.add(wake);
    signal?.addEventListener("abort", wake, { once: true });
  });
  const find = (id: string) => started.find((f) => f.machine.id === id);

  const host: FakeRunMachineHost = {
    started,
    async start(spec) {
      for (const f of present.values()) if (f.spec.name === spec.name) throw new RunMachineExistsError(spec.name);
      const machine: RunMachine = { id: `m-${started.length + 1}`, run: spec.run };
      printed.set(machine.id, []);
      const fake: FakeRunMachine = {
        machine,
        spec,
        calls: [],
        print(text) { printed.get(machine.id)!.push(text); changed(machine.id); },
        end(exit) { machine.exit ??= exit; changed(machine.id); },
      };
      started.push(fake);
      present.set(machine.id, fake);
      void opts.onStart?.(fake);
      return { ...machine };
    },
    async list() {
      return [...present.values()].map((f) => ({ ...f.machine }));
    },
    async wait({ id }) {
      for (;;) {
        const f = find(id);
        if (f?.machine.exit) return f.machine.exit;
        if (!f || !present.has(id)) return { kind: "lost", reason: "the machine no longer exists" };
        await nextChange(id);
      }
    },
    async stop({ id }) {
      const f = present.get(id);
      if (!f) return;
      f.calls.push("stop");
      if (opts.onStop) opts.onStop(f);
      else f.end({ kind: "stopped" });
    },
    async remove({ id }) {
      const f = present.get(id);
      if (!f) return;
      f.calls.push("remove");
      present.delete(id);
      changed(id);
    },
  };
  if (opts.output !== false) {
    host.output = async ({ id }, { write, signal }) => {
      let at = 0;
      for (;;) {
        const chunks = printed.get(id) ?? [];
        while (at < chunks.length) write(chunks[at++]);
        if (signal.aborted || !present.has(id) || find(id)?.machine.exit) return;
        await nextChange(id, signal);
      }
    };
  }
  return host;
}

/** A run ledger in memory, holding `records` in the order they were written. */
export function memoryRunLedger(records: OpRunRecord[] = []): HostedRunLedger & { records: OpRunRecord[] } {
  return {
    records,
    async read(ops) {
      return settleRunRecords(records.filter((r) => ops.includes(r.op)).reverse());
    },
    async append(record) {
      records.push(record);
    },
  };
}
