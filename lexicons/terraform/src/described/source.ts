/**
 * The Terraform source face of a rule description (#5679): a post-synth check
 * over the parsed `.tf` files, interpreted from the description at run time.
 *
 * It reads each `resource` block of the face's types in entity order, the
 * way TF033-TF037 do, through `attr()` (`../hcl/value.ts`): a literal is a
 * value, `null` or a missing key is absent, and a whole-string `${...}` or a
 * template is an expression this face does not evaluate. An expression reads
 * as unknown, and the verdict follows Kleene logic, so one literal that
 * settles the rule still settles it (`publicly_accessible = false` passes
 * whatever else holds).
 *
 * What it reports:
 *
 * - a proved failure: the face's `level`, message `"<address>" <message>`;
 * - an unknown verdict: one `info` diagnostic, `Not determined: "<address>"
 *   <why>. <tail>`, as #2284 fixed for TF030-TF037. A rule never turns a
 *   value it could not read into a warning or an error.
 *
 * Absence: a shape's `defaults` give the provider default; a shape's `absent`
 * entry makes absence not determined (account state, a computed default); a
 * hook given here can read a relation to another block (TF036's
 * `aws_ebs_encryption_by_default`).
 *
 * Relations: a shape's relation (`{ related, attrs }`), which only the face's
 * `when` reads, lists the blocks the `related` hook returns for the subject,
 * each read through `attrs`. A block the hook says may relate counts only
 * where it would change the answer, and then as unknown. A value read in a
 * related block that is not determined names that block.
 *
 * Values Terraform converts from text are converted as Terraform does, by
 * the description's `types`: `"true"` is a bool, `"5"` a number. A literal of
 * another type is not determined, not a finding.
 *
 * It lives outside `lint/post-synth/` because it exports no check, and its
 * text must not carry a rule id the docs scanner would read as a rule.
 */

import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import {
  judge,
  messageArgs,
  renderMessage,
  subjectsOf,
  terraformFaceOf,
  withDefault,
  type AttrMap,
  type AttrType,
  type ListRead,
  type Read,
  type RuleDescription,
  type Scope,
  type TerraformShape,
} from "@intentius/chant/rule-description";
import { RESOURCE_TYPE, type BlockBody } from "../hcl/portable/parse";
import { attr } from "../hcl/value";
import { blocksOfType, nestedBodies, type TerraformBlock } from "../lint/post-synth/blocks";
import { finding, notDetermined } from "../lint/post-synth/flat-attributes";

/** Per-rule reading a description cannot state: a relation to another block. */
export interface SourceHooks {
  /**
   * Read an absent attribute. Return a value to settle it, an unknown to
   * report it not determined with your own reason, or `undefined` to fall
   * back to the shape's `absent` entry or default.
   */
  absent?(attr: string, block: TerraformBlock, ctx: PostSynthContext): Read | undefined;
  /**
   * The resource blocks of `types` a relation of the shape lists for `block`:
   * those that relate, and `maybe` those that may (a Region from a variable).
   * A description whose Terraform shape has a relation needs it.
   */
  related?(types: string[], block: TerraformBlock, ctx: PostSynthContext): { blocks: TerraformBlock[]; maybe?: TerraformBlock[] };
}

/** Expression roots that name an input or a computed value, not a managed object (as `flat-attributes.ts` reads them). */
const VALUE_ROOTS = new Set(["var", "local", "module", "each", "count", "path", "terraform", "self"]);
const OBJECT_ATTRIBUTE = /^(?:data\.)?([a-z][a-z0-9_]*)\.[A-Za-z_][\w-]*(?:\[[^\]]*\])?(?:\.[A-Za-z_][\w-]*|\[[^\]]*\])+$/;
const SPANS = /\$\{(?:[^{}]|\{[^{}]*\})*\}/g;

function expressionRead(name: string, a: ReturnType<typeof attr>): Read {
  const raw = String(a.raw);
  if (a.kind === "template") {
    return { kind: "unknown", why: `\`${name}\` is a template string ("${raw}")`, present: raw.replace(SPANS, "").length > 0 };
  }
  const expr = (a.refs?.[0] ?? "").trim();
  const m = OBJECT_ATTRIBUTE.exec(expr);
  return { kind: "unknown", why: `\`${name}\` is an expression (${a.refs?.[0] ?? raw})`, present: Boolean(m && !VALUE_ROOTS.has(m[1])) };
}

function hasExpression(v: unknown): boolean {
  if (typeof v === "string") return v.includes("${");
  if (Array.isArray(v)) return v.some(hasExpression);
  if (v && typeof v === "object") return Object.values(v as object).some(hasExpression);
  return false;
}

function convert(name: string, value: unknown, type: AttrType | undefined): Read {
  if (hasExpression(value)) return { kind: "unknown", why: `\`${name}\` holds an expression (${JSON.stringify(value)})`, present: true };
  if (type === "bool") {
    if (typeof value === "boolean") return { kind: "value", value };
    if (value === "true" || value === "false") return { kind: "value", value: value === "true" };
    return { kind: "unknown", why: `\`${name}\` is not a bool (${JSON.stringify(value)})`, present: true };
  }
  if (type === "number") {
    if (typeof value === "number") return { kind: "value", value };
    if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return { kind: "value", value: Number(value) };
    return { kind: "unknown", why: `\`${name}\` is not a number (${JSON.stringify(value)})`, present: true };
  }
  if (type === "string") {
    if (typeof value === "string") return { kind: "value", value };
    if (typeof value === "number" || typeof value === "boolean") return { kind: "value", value: String(value) };
    return { kind: "unknown", why: `\`${name}\` is not a string (${JSON.stringify(value)})`, present: true };
  }
  return { kind: "value", value };
}

/** Whether `body` declares `name` only through a `dynamic` block, whose entries are not evaluated. */
function fromDynamic(body: BlockBody, name: string): boolean {
  return nestedBodies(body, "dynamic").some((d) => d[name] !== undefined);
}

type Walk = { kind: "at"; value: unknown; parent: BlockBody } | Read;

/** Follow a dotted path through nested blocks. A single nested block may be an object or a one-element array. */
function walk(body: BlockBody, path: string): Walk {
  const steps = path.split(".");
  let at: BlockBody = body;
  for (let i = 0; i < steps.length; i++) {
    const name = steps.slice(0, i + 1).join(".");
    const a = attr(at, steps[i]!);
    if (a.kind === "absent") {
      if (fromDynamic(at, steps[i]!)) return { kind: "unknown", why: `\`${name}\` comes from a \`dynamic\` block` };
      return { kind: "absent" };
    }
    if (a.kind === "reference" || a.kind === "template") return expressionRead(name, a);
    if (i === steps.length - 1) return { kind: "at", value: a.value, parent: at };
    const v = a.value;
    if (Array.isArray(v)) {
      if (v.length === 0) return { kind: "absent" };
      if (v.length > 1) return { kind: "unknown", why: `\`${name}\` has ${v.length} blocks where one is expected` };
      if (typeof v[0] !== "object" || v[0] === null) return { kind: "unknown", why: `\`${name}\` is not a block` };
      at = v[0] as BlockBody;
    } else if (typeof v === "object" && v !== null) {
      at = v as BlockBody;
    } else {
      return { kind: "unknown", why: `\`${name}\` is not a block (${JSON.stringify(v)})` };
    }
  }
  return { kind: "absent" };
}

interface ScopeContext {
  d: RuleDescription;
  shape: TerraformShape;
  block: TerraformBlock;
  ctx: PostSynthContext;
  hooks: SourceHooks | undefined;
  /** Element scopes read element attribute names and take no shape-level absence handling. */
  element: boolean;
}

function sourceScope(body: BlockBody, attrs: AttrMap, c: ScopeContext): Scope {
  return {
    read(name): Read {
      const where = attrs[name];
      if (typeof where !== "string") throw new Error(`rule description ${c.d.key}: "${name}" has no attribute path on ${c.shape.type}`);
      const w = walk(body, where);
      if (w.kind === "at") return convert(where, w.value, c.d.types?.[name]);
      if (w.kind === "unknown" && w.present && !c.element && c.shape.referenceExcludes?.[name]) return { ...w, excludes: c.shape.referenceExcludes[name] };
      if (w.kind !== "absent") return w;
      if (!c.element) {
        const hooked = c.hooks?.absent?.(name, c.block, c.ctx);
        if (hooked) return hooked;
        const spec = c.shape.absent?.[name];
        if (spec) return { kind: "unknown", why: spec.why, ...(spec.tail !== undefined ? { tail: spec.tail } : {}) };
        return withDefault(w, c.shape.defaults, name);
      }
      return w;
    },
    list(name): ListRead {
      const where = attrs[name];
      if (where === undefined || typeof where === "string") throw new Error(`rule description ${c.d.key}: "${name}" is not a list on ${c.shape.type}`);
      if ("self" in where) return { kind: "elements", elements: [sourceScope(body, where.attrs, { ...c, element: true })] };
      if ("related" in where && Array.isArray(where.related) && c.hooks?.related) {
        const r = c.hooks.related(where.related, c.block, c.ctx);
        const scope = (b: TerraformBlock) => labelled(sourceScope(b.body, where.attrs, { ...c, block: b, element: true }), b.address);
        const elements = r.blocks.map(scope);
        return r.maybe?.length ? { kind: "elements", elements, maybe: r.maybe.map(scope) } : { kind: "elements", elements };
      }
      if (!("list" in where)) throw new Error(`rule description ${c.d.key}: "${name}" is a relation, which the source face reads only with a related hook`);
      const w = walk(body, where.list);
      if (w.kind === "absent") return { kind: "elements", elements: [] };
      if (w.kind === "unknown") return { kind: "unknown", why: w.why };
      if (w.kind === "value") return { kind: "elements", elements: [] };
      const last = where.list.split(".").pop()!;
      if (fromDynamic(w.parent, last)) return { kind: "unknown", why: `entries of \`${where.list}\` come from a \`dynamic\` block` };
      const items = Array.isArray(w.value) ? w.value : [w.value];
      const elements: Scope[] = [];
      for (const [i, item] of items.entries()) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
          return { kind: "unknown", why: `entry ${i + 1} of \`${where.list}\` is \`${typeof item === "string" ? item : JSON.stringify(item)}\`` };
        }
        elements.push(sourceScope(item as BlockBody, where.attrs, { ...c, element: true }));
      }
      return { kind: "elements", elements };
    },
  };
}

/** A related block's scope: what it cannot settle names the block. */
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

/** Whether a shape has a relation. */
export function hasRelation(attrs: AttrMap): boolean {
  return Object.values(attrs).some((p) => typeof p !== "string" && "related" in p);
}

/** The type of a resource block, from its address. */
function typeOf(block: TerraformBlock): string {
  return block.address.slice(0, block.address.indexOf("."));
}

/**
 * The Terraform source check of `d`. `id` must be the face's id; a mismatch
 * throws at module load. Hooks read what the description cannot state.
 */
export function terraformSourceCheck(d: RuleDescription, id: string, hooks?: SourceHooks): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const face = terraformFaceOf(d, id);
  const byType = new Map(face.resources.map((s) => [s.type, s]));
  if (face.resources.some((s) => hasRelation(s.attrs)) && !hooks?.related) throw new Error(`rule description ${d.key}: ${id} has a relation, so its source check needs a related hook`);
  return (ctx) => {
    const out: PostSynthDiagnostic[] = [];
    for (const block of blocksOfType(ctx, RESOURCE_TYPE)) {
      const shape = byType.get(typeOf(block));
      if (!shape) continue;
      const c: ScopeContext = { d, shape, block, ctx, hooks, element: false };
      const scope = sourceScope(block.body, shape.attrs, c);
      const subjects = subjectsOf(d, scope);
      if (subjects.kind === "unknown") {
        out.push(notDetermined(face.id, block, subjects.why, subjects.tail ?? face.notDetermined));
        continue;
      }
      for (const s of subjects.subjects) {
        const v = judge(d, s.scope, face.when);
        if (v.state === "fail") {
          out.push(finding(face.id, face.level, block, renderMessage(face.message, messageArgs(block.address, s.scope, s.index))));
        } else if (v.state === "unknown") {
          out.push(notDetermined(face.id, block, v.why.join("; "), v.tail ?? face.notDetermined));
        }
      }
    }
    return out;
  };
}
