/**
 * The check of a restore drill's arguments, apart from the activity in
 * `./restore-drill.ts`, which runs commands. `RestoreDrillOp` runs it when it
 * is built. `./restore-drill.ts` re-exports `drillProblems`.
 */

import { DRILL_STORE_KINDS } from "../../lifecycle/drill-record";
import type { RestoreDrillArgs } from "./restore-drill";
import type { DrillStoreSpec } from "./restore-drill-stores";

const SCRATCH = /^drill-[a-z0-9][a-z0-9-]{0,45}$/;
const STORE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** The identifiers in the source store a scratch name must not equal. */
export function sourceNames(spec: DrillStoreSpec): string[] {
  switch (spec.kind) {
    case "rds": return [spec.instance];
    case "aurora": return [spec.cluster];
    case "dynamodb": return [spec.table];
    case "s3": return [spec.bucket];
    case "velero": return [spec.namespace];
  }
}

/** Why the arguments cannot start a drill, checked before anything is created. */
export function drillProblems(args: RestoreDrillArgs, scratch: string): string[] {
  const out: string[] = [];
  const store = args.store as { kind?: unknown; name?: unknown };
  if (!store || typeof store !== "object") return ["store: name the store to drill"];
  if (!DRILL_STORE_KINDS.includes(store.kind as never)) out.push(`store.kind: ${JSON.stringify(store.kind)} is not one of ${DRILL_STORE_KINDS.join(", ")}`);
  if (typeof store.name !== "string" || !STORE_NAME.test(store.name)) out.push(`store.name: ${JSON.stringify(store.name)} must be a name of letters, digits, dot, dash and underscore`);
  if (!SCRATCH.test(scratch)) out.push(`scratch: ${JSON.stringify(scratch)} must start with "drill-" and use lowercase letters, digits and dashes, so a drill can never be pointed at a real store`);
  if (out.length === 0 && sourceNames(args.store).includes(scratch)) out.push(`scratch: ${JSON.stringify(scratch)} is the store itself`);
  const names = new Set<string>();
  for (const c of args.checks ?? []) {
    if (!c.name) out.push("checks: every check needs a name");
    else if (names.has(c.name)) out.push(`checks: two checks are named ${JSON.stringify(c.name)}`);
    names.add(c.name);
    const kind = (c as { kind?: unknown }).kind;
    if (kind !== "http" && kind !== "command") out.push(`checks: ${JSON.stringify((c as { name?: unknown }).name)} has kind ${JSON.stringify(kind)}, not http or command`);
  }
  return out;
}
