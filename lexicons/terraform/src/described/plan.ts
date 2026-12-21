/**
 * The Terraform plan face of a rule description (#5679): a plan policy,
 * interpreted from the description at run time, over the typed plan of
 * `../plan-policy.ts`.
 *
 * It judges the managed resources of the face's types that exist after the
 * plan applies (`plan.resources(type)`: created, updated, replaced or left
 * alone), in the face's shape order and then plan order.
 *
 * Every value is read after `r.isKnown(path)`. A value the plan knows only
 * after apply reads as unknown, and the verdict follows Kleene logic: a known
 * fact that settles the rule still settles it, and an unknown that decides the
 * answer fails at the rule's own level (`deny` for an `error` rule, `warn`
 * otherwise) with a message that starts `Not determined at plan time:`. A
 * rule that cannot see the value does not pass.
 *
 * An absent nested block is `[]` in a plan, as is a list attribute set to
 * `[]`, and nothing in a plan tells them apart. A shape lists the attributes
 * that are blocks in `blocks`; an empty list there reads as absent. An
 * attribute not listed keeps `[]` as its value. A path that passes through an
 * empty list is absent either way.
 *
 * Nested blocks are lists in a plan (`settings[0].ip_configuration[0]`): a
 * single nested block is stepped into at index 0, and a list attribute is
 * walked by index with its length taken from the raw plan, so a partly
 * unknown list still has its known elements judged.
 *
 * A shape's relation (`{ related, attrs }`), which only the face's `when`
 * reads, lists the resources the `related` hook returns for the subject, each
 * read from its own `after` through `attrs`. A resource the hook says may
 * relate counts only where it would change the answer, and then as unknown. A
 * value known only after apply in a related resource names that resource.
 *
 * Like `../plan-policy.ts`, this module imports only `@intentius/chant`
 * subpaths and that module, so a plan rule built from it bundles into the
 * sandboxed policy child.
 */

import type { PlanPolicy } from "@intentius/chant/plan-policy";
import {
  judge,
  messageArgs,
  renderMessage,
  subjectsOf,
  terraformFaceOf,
  withDefault,
  type AttrMap,
  type ListRead,
  type Read,
  type RuleDescription,
  type Scope,
  type TerraformShape,
} from "@intentius/chant/rule-description";
import { deny, policy, warn, type PathStep, type PlanFinding, type ResourceChange, type TerraformPlan } from "../plan-policy";

function show(steps: readonly PathStep[]): string {
  return steps.map((s, i) => (typeof s === "number" ? `[${s}]` : i === 0 ? s : `.${s}`)).join("");
}

function child(v: unknown, step: PathStep): unknown {
  if (v === null || typeof v !== "object") return undefined;
  return (v as Record<string | number, unknown>)[step];
}

/** A point in the plan: the steps to it, its `after` value and its `after_unknown` marks. */
interface At {
  steps: PathStep[];
  after: unknown;
  unknown: unknown;
}

type Walked = { kind: "at"; at: At } | Read;

function walk(from: At, path: string): Walked {
  const names = path.split(".");
  let at = from;
  for (let i = 0; i < names.length; i++) {
    if (at.unknown === true) return { kind: "unknown", why: `\`${show(at.steps)}\` is known only after apply` };
    at = { steps: [...at.steps, names[i]!], after: child(at.after, names[i]!), unknown: child(at.unknown, names[i]!) };
    if (i === names.length - 1) break;
    if (at.unknown === true) return { kind: "unknown", why: `\`${show(at.steps)}\` is known only after apply` };
    if (Array.isArray(at.after)) {
      if (at.after.length === 0) return { kind: "absent" };
      if (at.after.length > 1) return { kind: "unknown", why: `\`${show(at.steps)}\` has ${at.after.length} blocks where one is expected` };
      at = { steps: [...at.steps, 0], after: at.after[0], unknown: child(at.unknown, 0) };
    }
    if (at.after === null || at.after === undefined) return { kind: "absent" };
  }
  return { kind: "at", at };
}

/**
 * Whether the configuration sets an expression at a dotted path: `undefined`
 * when the plan carries no configuration for the resource. `object` is set
 * when that expression refers to one managed resource or data source only
 * (`google_kms_crypto_key.k.id`): a value the provider computes, which is
 * never empty, as the source face reads such a reference.
 */
export type Configured = (path: string) => boolean | "object" | undefined;

const VALUE_ROOTS = new Set(["var", "local", "module", "each", "count", "path", "terraform", "self"]);

/** Whether a configuration expression is references to one managed resource or data source and nothing else. */
function objectReference(e: unknown): boolean {
  if (e === null || typeof e !== "object" || Array.isArray(e)) return false;
  const x = e as Record<string, unknown>;
  if ("constant_value" in x || !Array.isArray(x.references) || x.references.length === 0) return false;
  const roots = new Set(
    x.references.map((ref) => {
      const parts = String(ref).replace(/\[[^\]]*\]/g, "").split(".");
      return parts[0] === "data" ? parts.slice(0, 3).join(".") : parts.slice(0, 2).join(".");
    }),
  );
  if (roots.size !== 1) return false;
  const [root] = [...roots];
  return root!.split(".").length >= 2 && !VALUE_ROOTS.has(root!.split(".")[0]!);
}

/** The `expressions` of a managed resource's block in the plan's `configuration`, found by module path and `type.name`. */
export function configurationOf(plan: TerraformPlan, r: ResourceChange): Record<string, unknown> | undefined {
  const config = (plan.raw as Record<string, unknown>).configuration as Record<string, unknown> | undefined;
  let mod = config?.root_module as Record<string, unknown> | undefined;
  for (const m of r.moduleAddress.matchAll(/module\.([^.[]+)/g)) {
    const calls = mod?.module_calls as Record<string, { module?: Record<string, unknown> }> | undefined;
    mod = calls?.[m[1]!]?.module;
  }
  const resources = mod?.resources;
  if (!Array.isArray(resources)) return undefined;
  const block = resources.find((x) => x && typeof x === "object" && (x as Record<string, unknown>).address === `${r.type}.${r.name}` && (x as Record<string, unknown>).mode !== "data") as Record<string, unknown> | undefined;
  const e = block?.expressions;
  return e && typeof e === "object" ? (e as Record<string, unknown>) : block ? {} : undefined;
}

/** A {@link Configured} over a resource's configuration expressions; a nested block is a list of expression maps. */
export function configuredIn(expressions: Record<string, unknown> | undefined): Configured {
  return (path) => {
    if (!expressions) return undefined;
    let at: unknown = expressions;
    for (const step of path.split(".")) {
      if (Array.isArray(at)) {
        if (at.length === 0) return false;
        at = at[0];
      }
      if (at === null || typeof at !== "object") return false;
      at = (at as Record<string, unknown>)[step];
      if (at === undefined) return false;
    }
    return objectReference(at) ? "object" : true;
  };
}

/** Per-rule reading a description cannot state in a plan. */
export interface PlanHooks {
  /**
   * The resources of `types` a relation of the shape lists for `r`: those
   * that relate, and `maybe` those that may (a Region known only after apply).
   * A description whose Terraform shape has a relation needs it.
   */
  related?(types: string[], r: ResourceChange, plan: TerraformPlan): { resources: ResourceChange[]; maybe?: ResourceChange[] };
}

interface Related {
  plan: TerraformPlan;
  hooks: PlanHooks | undefined;
}

/** A related resource's scope: what it cannot settle names the resource. */
function labelled(scope: Scope, address: string): Scope {
  return {
    read(name) {
      const r = scope.read(name);
      return r.kind === "unknown" ? { ...r, why: `in ${address}, ${r.why}` } : r;
    },
    list(name) {
      const l = scope.list(name);
      if (l.kind === "unknown") return { ...l, why: `in ${address}, ${l.why}` };
      const elements = l.elements.map((e) => labelled(e, address));
      return l.maybe ? { kind: "elements", elements, maybe: l.maybe.map((e) => labelled(e, address)) } : { kind: "elements", elements };
    },
  };
}

function planScope(r: ResourceChange, base: At, attrs: AttrMap, shape: TerraformShape, element: boolean, configured: Configured = () => undefined, rel?: Related): Scope {
  // An unknown value: unset in the configuration (an optional, computed attribute) reads as absent; a reference to a managed object is present.
  const unsetComputed = (name: string, where: string): Read | undefined => {
    if (element) return undefined;
    const c = configured(where);
    if (c === false && shape.computed?.includes(name)) return withDefault({ kind: "absent" }, shape.defaults, name);
    return undefined;
  };
  const present = (where: string, read: Read, name: string): Read => {
    if (element || read.kind !== "unknown" || configured(where) !== "object") return read;
    const excludes = shape.referenceExcludes?.[name];
    return excludes ? { ...read, present: true, excludes } : { ...read, present: true };
  };
  return {
    read(name): Read {
      const where = attrs[name];
      if (typeof where !== "string") throw new Error(`rule description: "${name}" has no attribute path on ${shape.type}`);
      const w = walk(base, where);
      if (w.kind === "unknown") return unsetComputed(name, where) ?? present(where, w, name);
      if (w.kind !== "at") return w;
      if (!r.isKnown(w.at.steps)) return unsetComputed(name, where) ?? present(where, { kind: "unknown", why: `\`${show(w.at.steps)}\` is known only after apply` }, name);
      const emptyBlock = shape.blocks?.includes(name) === true && Array.isArray(w.at.after) && w.at.after.length === 0;
      if (w.at.after === null || w.at.after === undefined || emptyBlock) return element ? { kind: "absent" } : withDefault({ kind: "absent" }, shape.defaults, name);
      return { kind: "value", value: w.at.after };
    },
    list(name): ListRead {
      const where = attrs[name];
      if (where === undefined || typeof where === "string") throw new Error(`rule description: "${name}" is not a list on ${shape.type}`);
      if ("self" in where) return { kind: "elements", elements: [planScope(r, base, where.attrs, shape, true)] };
      if ("related" in where && Array.isArray(where.related) && rel?.hooks?.related) {
        const found = rel.hooks.related(where.related, r, rel.plan);
        const scope = (x: ResourceChange) => labelled(planScope(x, { steps: [], ...rawChange(x) }, where.attrs, shape, true), x.address);
        const elements = found.resources.map(scope);
        return found.maybe?.length ? { kind: "elements", elements, maybe: found.maybe.map(scope) } : { kind: "elements", elements };
      }
      if (!("list" in where)) throw new Error(`rule description: "${name}" is a relation, which the plan face reads only with a related hook`);
      const w = walk(base, where.list);
      if (w.kind === "absent") return { kind: "elements", elements: [] };
      if (w.kind === "unknown") return { kind: "unknown", why: w.why };
      if (w.kind === "value") return { kind: "elements", elements: [] };
      if (w.at.unknown === true) return { kind: "unknown", why: `\`${show(w.at.steps)}\` is known only after apply` };
      const after = Array.isArray(w.at.after) ? w.at.after : [];
      const marks = Array.isArray(w.at.unknown) ? w.at.unknown : [];
      const length = Math.max(after.length, marks.length);
      const elements: Scope[] = [];
      for (let i = 0; i < length; i++) {
        elements.push(planScope(r, { steps: [...w.at.steps, i], after: after[i], unknown: marks[i] }, where.attrs, shape, true));
      }
      return { kind: "elements", elements };
    },
  };
}

function rawChange(r: ResourceChange): { after: unknown; unknown: unknown } {
  const change = r.raw.change as Record<string, unknown> | undefined;
  return { after: change?.after ?? {}, unknown: change?.after_unknown ?? {} };
}

/**
 * The plan policy of `d`'s Terraform face, named by its id. `id` must be the
 * face's id; a mismatch throws at module load. Hooks read what the
 * description cannot state: which resources relate to the subject.
 */
export function terraformPlanRule(d: RuleDescription, id: string, hooks?: PlanHooks): PlanPolicy<TerraformPlan> {
  const face = terraformFaceOf(d, id);
  const level = face.level === "error" ? deny : warn;
  if (face.resources.some((s) => Object.values(s.attrs).some((p) => typeof p !== "string" && "related" in p)) && !hooks?.related) {
    throw new Error(`rule description ${d.key}: ${id} has a relation, so its plan rule needs a related hook`);
  }
  return policy(face.id, (plan) => {
    const out: PlanFinding[] = [];
    for (const shape of face.resources) {
      for (const r of plan.resources(shape.type)) {
        const { after, unknown } = rawChange(r);
        const scope = planScope(r, { steps: [], after, unknown }, shape.attrs, shape, false, configuredIn(configurationOf(plan, r)), { plan, hooks });
        const subjects = subjectsOf(d, scope);
        if (subjects.kind === "unknown") {
          out.push(level(`Not determined at plan time: ${r.address}: ${subjects.why}, ${face.plan.notDetermined}`, r));
          continue;
        }
        for (const s of subjects.subjects) {
          const v = judge(d, s.scope, face.when);
          if (v.state === "fail") out.push(level(`${r.address} ${renderMessage(face.plan.message, messageArgs(r.address, s.scope, s.index))}`, r));
          else if (v.state === "unknown") out.push(level(`Not determined at plan time: ${r.address}: ${v.why.join("; ")}, ${face.plan.notDetermined}`, r));
        }
      }
    }
    return out;
  });
}
