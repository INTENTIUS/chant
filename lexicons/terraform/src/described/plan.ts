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

function planScope(r: ResourceChange, base: At, attrs: AttrMap, shape: TerraformShape, element: boolean): Scope {
  return {
    read(name): Read {
      const where = attrs[name];
      if (typeof where !== "string") throw new Error(`rule description: "${name}" has no attribute path on ${shape.type}`);
      const w = walk(base, where);
      if (w.kind !== "at") return w;
      if (!r.isKnown(w.at.steps)) return { kind: "unknown", why: `\`${show(w.at.steps)}\` is known only after apply` };
      const emptyBlock = shape.blocks?.includes(name) === true && Array.isArray(w.at.after) && w.at.after.length === 0;
      if (w.at.after === null || w.at.after === undefined || emptyBlock) return element ? { kind: "absent" } : withDefault({ kind: "absent" }, shape.defaults, name);
      return { kind: "value", value: w.at.after };
    },
    list(name): ListRead {
      const where = attrs[name];
      if (where === undefined || typeof where === "string") throw new Error(`rule description: "${name}" is not a list on ${shape.type}`);
      if ("self" in where) return { kind: "elements", elements: [planScope(r, base, where.attrs, shape, true)] };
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
 * face's id; a mismatch throws at module load.
 */
export function terraformPlanRule(d: RuleDescription, id: string): PlanPolicy<TerraformPlan> {
  const face = terraformFaceOf(d, id);
  const level = face.level === "error" ? deny : warn;
  return policy(face.id, (plan) => {
    const out: PlanFinding[] = [];
    for (const shape of face.resources) {
      for (const r of plan.resources(shape.type)) {
        const { after, unknown } = rawChange(r);
        const scope = planScope(r, { steps: [], after, unknown }, shape.attrs, shape, false);
        const subjects = subjectsOf(d, scope);
        if (subjects.kind === "unknown") {
          out.push(level(`Not determined at plan time: ${r.address}: ${subjects.why}, ${face.plan.notDetermined}`, r));
          continue;
        }
        for (const s of subjects.subjects) {
          const v = judge(d, s.scope);
          if (v.state === "fail") out.push(level(`${r.address} ${renderMessage(face.plan.message, messageArgs(r.address, s.scope, s.index))}`, r));
          else if (v.state === "unknown") out.push(level(`Not determined at plan time: ${r.address}: ${v.why.join("; ")}, ${face.plan.notDetermined}`, r));
        }
      }
    }
    return out;
  });
}
