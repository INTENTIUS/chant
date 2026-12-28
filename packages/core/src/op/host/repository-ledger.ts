/**
 * The run ledger as a client reads it for a run hosted elsewhere (#5716): the
 * repository's `chant/lifecycle` branch, fetched into this checkout and read
 * with the ledger's own readers. No machine is asked anything.
 */

import { fetchLifecycleStatus, listFilesInDir, listLedgerTrees, pushLifecycleRebasing, requireLifecycleLedger } from "../../lifecycle/git";
import { appendRunRecord, opOfRunLedgerFile, readRunLedger } from "../../lifecycle/run-ledger";
import { MACHINE_LOST, type OpRunRecord } from "../runtime";

/** The run records a hosting runtime answers from. */
export interface HostedRunLedger {
  /** The records of `ops`, newest first, from every environment. */
  read(ops: readonly string[]): Promise<OpRunRecord[]>;
  /** Append a record and push it. */
  append(record: OpRunRecord): Promise<void>;
}

export interface RepositoryRunLedgerOptions {
  /** The checkout. Its ledger remote (`origin`, or the one `CHANT_LIFECYCLE_REMOTE` names) is the repository. */
  cwd: string;
  /** Told, in one line, when the answer may be behind the repository's. */
  warn?: (line: string) => void;
}

/**
 * Newest first, one record per run id. A run this side recorded can turn out
 * to have pushed its own record; that one wins. This side's says in `failure`
 * what the host knew, and an op's own record has none.
 */
export function settleRunRecords(records: readonly OpRunRecord[]): OpRunRecord[] {
  const byId = new Map<string, OpRunRecord>();
  for (const record of records) {
    const key = `${record.op}\0${record.id}`;
    const held = byId.get(key);
    if (!held || held.failure?.code === MACHINE_LOST || (held.failure && !record.failure)) byId.set(key, record);
  }
  return [...byId.values()].sort((a, b) => b.started.localeCompare(a.started));
}

/**
 * The ledger on the repository, through the checkout at `cwd`.
 *
 * A read fetches the branch first. A remote that does not answer is a warning
 * when this checkout has a copy to answer from and an error when it has none,
 * the same rule a gate's read follows (`requireLifecycleLedger`).
 */
export function repositoryRunLedger(opts: RepositoryRunLedgerOptions): HostedRunLedger {
  const { cwd } = opts;
  return {
    async read(ops) {
      const fetched = await fetchLifecycleStatus({ cwd });
      if (fetched.status === "unreachable" || fetched.status === "diverged") {
        await requireLifecycleLedger({ cwd });
        if (fetched.status === "unreachable") {
          opts.warn?.(`could not fetch chant/lifecycle from "${fetched.remote}"; answering from this checkout's copy, which may be behind`);
        }
      }
      const wanted = new Set(ops);
      const records: OpRunRecord[] = [];
      for (const env of await listLedgerTrees({ cwd })) {
        // `_gates`, `_members` and the like are other stores, not environments.
        if (env.startsWith("_")) continue;
        for (const file of await listFilesInDir(env, { cwd })) {
          const op = opOfRunLedgerFile(file);
          if (op === null || !wanted.has(op)) continue;
          records.push(...(await readRunLedger(env, op, { cwd })).records.reverse());
        }
      }
      return settleRunRecords(records);
    },

    async append(record) {
      await appendRunRecord(record, { cwd });
      const { pushed, pushWarning } = await pushLifecycleRebasing({ cwd });
      if (!pushed) opts.warn?.(`the record of run ${record.id} is in this checkout only${pushWarning ? `: ${pushWarning}` : ""}`);
    },
  };
}
