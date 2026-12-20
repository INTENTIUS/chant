/**
 * Links between resources over a plan, for the hand-written rules that relate
 * several resources (#5679): which resources an attribute such as
 * `server_id` names.
 *
 * A known value names the resources whose known `id` it equals (case
 * ignored, as Azure resource ids are). A value known only after apply is
 * followed through the plan's `configuration`: a reference to
 * `<type>.<name>` (with `.id`, an index or neither) names every instance of
 * that block in the same module. Anything else (a variable, a module output,
 * a data source, a function of several) cannot be followed.
 *
 * Like `../plan-policy.ts`, this module imports only that module and
 * `../described/plan`, so a plan rule built on it bundles into the sandboxed
 * policy child.
 */

import { configurationOf } from "../described/plan";
import type { ResourceChange, TerraformPlan } from "../plan-policy";

/** What an attribute names: resources in the plan, nothing (absent, or outside the plan), or why it cannot be told. */
export type PlanLink = { kind: "to"; targets: ResourceChange[] } | { kind: "none" } | { kind: "unresolved"; why: string };

function afterOf(r: ResourceChange): Record<string, unknown> {
  const a = (r.raw.change as Record<string, unknown> | undefined)?.after;
  return a && typeof a === "object" ? (a as Record<string, unknown>) : {};
}

/** The configuration expression at a dotted path, stepping into the first block of a nested block list. */
function expressionAt(expressions: Record<string, unknown> | undefined, path: readonly (string | number)[]): unknown {
  let at: unknown = expressions;
  for (const step of path) {
    if (typeof step === "number") {
      at = Array.isArray(at) ? at[step] ?? at[0] : at;
      continue;
    }
    if (Array.isArray(at)) at = at[0];
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[step];
  }
  return at;
}

function knownAt(r: ResourceChange, path: readonly (string | number)[]): { known: boolean; value: unknown } {
  if (!r.isKnown(path)) return { known: false, value: undefined };
  let at: unknown = afterOf(r);
  for (const s of path) at = at !== null && typeof at === "object" ? (at as Record<string | number, unknown>)[s] : undefined;
  return { known: true, value: at };
}

/**
 * What `from`'s attribute at `path` names among the plan's resources of
 * `targetType`. `path` steps into nested blocks by index
 * (`["ip_configuration", 0, "subnet_id"]`).
 */
export function planLink(plan: TerraformPlan, from: ResourceChange, path: readonly (string | number)[], targetType: string): PlanLink {
  const targets = plan.resources(targetType);
  const v = knownAt(from, path);
  if (v.known) {
    if (v.value === null || v.value === undefined || v.value === "") return { kind: "none" };
    if (typeof v.value !== "string") return { kind: "unresolved", why: `\`${path.join(".")}\` is not a string` };
    const want = v.value.toLowerCase();
    const hit = targets.filter((t) => {
      const id = knownAt(t, ["id"]);
      return id.known && typeof id.value === "string" && id.value.toLowerCase() === want;
    });
    if (hit.length > 0) return { kind: "to", targets: hit };
    // A known id that no known target id equals: a target created in this plan has an unknown id, so it could still be one of them.
    const pending = targets.filter((t) => !knownAt(t, ["id"]).known);
    return pending.length > 0 ? { kind: "unresolved", why: `\`${path.join(".")}\` is an id that may be one created by this plan` } : { kind: "none" };
  }
  const e = expressionAt(configurationOf(plan, from), path);
  const refs = e && typeof e === "object" && Array.isArray((e as Record<string, unknown>).references) ? ((e as Record<string, unknown>).references as unknown[]).map(String) : [];
  const names = new Set<string>();
  let other = false;
  for (const ref of refs) {
    const m = new RegExp(`^${targetType}\\.([A-Za-z_][\\w-]*)(?:\\[[^\\]]*\\])?(?:\\.id)?$`).exec(ref);
    if (m) names.add(m[1]!);
    else other = true;
  }
  if (names.size === 1 && !other) {
    const [name] = [...names];
    const hit = targets.filter((t) => t.name === name && t.moduleAddress === from.moduleAddress);
    return hit.length > 0 ? { kind: "to", targets: hit } : { kind: "none" };
  }
  const shown = refs.length > 0 ? refs[0] : "an expression the configuration does not show";
  return { kind: "unresolved", why: `\`${path.join(".")}\` is known only after apply and comes from ${shown}` };
}

/** The number of blocks in a nested block list in `after`, counting those known only after apply. */
export function blockCount(r: ResourceChange, name: string): number | undefined {
  const change = r.raw.change as Record<string, unknown> | undefined;
  const after = (change?.after as Record<string, unknown> | undefined)?.[name];
  const marks = (change?.after_unknown as Record<string, unknown> | undefined)?.[name];
  if (marks === true) return undefined;
  return Math.max(Array.isArray(after) ? after.length : 0, Array.isArray(marks) ? marks.length : 0);
}
