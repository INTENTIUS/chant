/**
 * The ARM face of a rule description (#5679): the check a description gives
 * the azure lexicon, interpreted at run time.
 *
 * It runs the loop every hand-written AZR rule ran: each output parsed as an
 * ARM template (`parseArmTemplate`), each top-level resource in order, the
 * resource object as the root the face's paths read from (`properties.x`,
 * `identity.type`). A bracket expression (`[parameters('x')]`) is an
 * expression the rule does not evaluate; the face's `unknown` says whether it
 * passes or fails.
 *
 * A value refers to a resource when it holds a resource id of that type and
 * name: a `resourceId(...)` call (or `subscriptionResourceId`,
 * `tenantResourceId`, `managementGroupResourceId`, `extensionResourceId`), a
 * `reference('name')`, a literal id (`/.../providers/<type>/<name>`), or the
 * name itself. Types and names compare without case, as ARM does. An id that
 * is an expression the reader does not resolve, such as
 * `[parameters('subnetId')]`, or that names the resource by an expression,
 * leaves the relation open for that resource. A resource is a child of another
 * when its name is the parent's name, `/`, and more; when either name is an
 * expression, that is open too.
 *
 * The subnets a virtual network declares inline (`properties.subnets`) are
 * resources of type `Microsoft.Network/virtualNetworks/subnets` named
 * `<network>/<subnet>`, which relations see and no rule judges, unless the
 * template also declares that subnet as a resource. The `outputs` section is
 * one entry of type `output`.
 *
 * It lives outside `post-synth/` because it exports no check.
 */

import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import {
  faceOf,
  OUTPUTS_TYPE,
  runTemplateOutputs,
  type RuleDescription,
  type TemplateOutput,
  type TemplateReader,
  type TemplateResource,
} from "@intentius/chant/rule-description";
import { isBracketExpression, parseArmTemplate, type ArmResource } from "./post-synth/arm-refs";

function* armOutputs(ctx: PostSynthContext): Generator<TemplateOutput> {
  for (const [key, output] of ctx.outputs) {
    const template = parseArmTemplate(output);
    if (!template?.resources || !Array.isArray(template.resources)) continue;
    const resources: TemplateResource[] = template.resources.map((resource: ArmResource) => {
      // A resource that is not an object (a malformed template) has no type and no name.
      const r = resource !== null && typeof resource === "object" ? resource : ({} as ArmResource);
      const name = typeof r.name === "string" ? r.name : String(r.name);
      return { type: r.type, name, root: r };
    });
    resources.push(...inlineSubnets(resources));
    if (template.outputs !== undefined) resources.push({ type: OUTPUTS_TYPE, name: "outputs", root: template.outputs, subject: false });
    yield { name: key, resources, text: typeof output === "string" ? output : output.primary };
  }
}

const SUBNET = "Microsoft.Network/virtualNetworks/subnets";

/** The inline subnets of the template's virtual networks that it does not also declare as resources. */
function inlineSubnets(resources: TemplateResource[]): TemplateResource[] {
  const declared = new Set(resources.filter((r) => same(r.type, SUBNET)).map((r) => r.name.toLowerCase()));
  const out: TemplateResource[] = [];
  for (const vnet of resources) {
    if (!same(vnet.type, "Microsoft.Network/virtualNetworks") || isBracketExpression(vnet.name)) continue;
    const subnets = (vnet.root as { properties?: { subnets?: unknown } }).properties?.subnets;
    if (!Array.isArray(subnets)) continue;
    for (const sub of subnets) {
      const subName = sub !== null && typeof sub === "object" ? (sub as { name?: unknown }).name : undefined;
      if (typeof subName !== "string" || isBracketExpression(subName)) continue;
      const name = `${vnet.name}/${subName}`;
      if (declared.has(name.toLowerCase())) continue;
      declared.add(name.toLowerCase());
      out.push({ type: SUBNET, name, root: sub, subject: false });
    }
  }
  return out;
}

function same(a: unknown, b: string): boolean {
  return typeof a === "string" && a.toLowerCase() === b.toLowerCase();
}

/** An argument of an ARM function call: a quoted literal, or an expression as written. */
type Arg = { literal: string } | { expr: string };

/** A resource id found in a value: its type when it states one, and its name segments. */
interface Ref {
  type?: string;
  name: Arg[];
}

const ID_CALL = /\b(resourceId|subscriptionResourceId|tenantResourceId|managementGroupResourceId|extensionResourceId|reference)\s*\(/gi;

/** The arguments of the call whose `(` is at `open`, split at top-level commas. */
function callArgs(text: string, open: number): Arg[] {
  const args: Arg[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "'") {
      // An ARM string literal; '' is an escaped quote.
      for (i++; i < text.length; i++) {
        if (text[i] !== "'") continue;
        if (text[i + 1] !== "'") break;
        i++;
      }
      continue;
    }
    if (c === "(" || c === "[") depth++;
    else if ((c === ")" || c === "]") && depth > 0) depth--;
    else if ((c === "," || c === ")") && depth === 0) {
      const a = text.slice(start, i).trim();
      if (a !== "") args.push(/^'(.*)'$/s.test(a) ? { literal: a.slice(1, -1).replace(/''/g, "'") } : { expr: a });
      start = i + 1;
      if (c === ")") break;
    }
  }
  return args;
}

/** The resource ids an ARM expression holds. */
function refsInExpression(expr: string): Ref[] {
  const refs: Ref[] = [];
  for (const m of expr.matchAll(ID_CALL)) {
    const args = callArgs(expr, m.index! + m[0].length - 1);
    if (m[1]!.toLowerCase() === "reference") {
      const first = args[0];
      if (first && "literal" in first) refs.push(literalId(first.literal));
      continue;
    }
    // The type is the first literal shaped like a type; scope arguments (a subscription, a group, a parent id) come before it.
    const at = args.findIndex((a) => "literal" in a && /^[A-Za-z0-9.]+\/[A-Za-z0-9./]+$/.test(a.literal));
    if (at < 0) continue;
    refs.push({ type: (args[at] as { literal: string }).literal, name: args.slice(at + 1) });
  }
  return refs;
}

/** A literal id (`/.../providers/<ns>/<type>/<name>[/<type>/<name>]`) as its type and name, or a plain name. */
function literalId(text: string): Ref {
  const at = text.toLowerCase().lastIndexOf("/providers/");
  if (at < 0) return { name: [{ literal: text }] };
  const [ns, ...rest] = text.slice(at + "/providers/".length).split("/");
  const types = rest.filter((_, i) => i % 2 === 0);
  const names = rest.filter((_, i) => i % 2 === 1);
  if (!ns || names.length === 0 || names.length !== types.length) return { name: [{ literal: text }] };
  return { type: [ns, ...types].join("/"), name: [{ literal: names.join("/") }] };
}

/** Whether `ref` names `target`; `undefined` when an expression in the name, or the target's own name, leaves it open. */
function names(ref: Ref, target: TemplateResource): boolean | undefined {
  if (ref.type !== undefined && !same(target.type, ref.type)) return false;
  const literal = ref.name.every((a) => "literal" in a);
  if (isBracketExpression(target.name)) {
    // A target named by an expression is named by that same expression, and by nothing the reader can compare.
    const inner = target.name.slice(1, -1).replace(/\s+/g, "");
    const only = ref.name.length === 1 ? ref.name[0]! : undefined;
    if (only && "expr" in only && only.expr.replace(/\s+/g, "") === inner) return true;
    return undefined;
  }
  if (!literal) return undefined;
  return same(target.name, ref.name.map((a) => (a as { literal: string }).literal).join("/"));
}

/** A key that holds a resource id by ARM convention: `id`, or one ending in `Id`. */
const idKey = (key: string | undefined) => key === undefined || key === "id" || /Id$/.test(key);

function refersIn(value: unknown, target: TemplateResource, key: string | undefined): boolean | undefined {
  if (typeof value === "string") {
    if (isBracketExpression(value)) {
      const found = refsInExpression(value).map((r) => names(r, target));
      if (found.includes(true)) return true;
      // An id this reader does not resolve, such as `[parameters('subnetId')]`, may name it.
      if (found.includes(undefined) || (found.length === 0 && idKey(key))) return undefined;
      return false;
    }
    return idKey(key) ? names(literalId(value), target) : false;
  }
  if (value === null || typeof value !== "object") return false;
  let open = false;
  for (const [k, v] of Array.isArray(value) ? value.map((v) => [key, v] as const) : Object.entries(value)) {
    const r = refersIn(v, target, Array.isArray(value) ? k : (k as string));
    if (r === true) return true;
    if (r === undefined) open = true;
  }
  return open ? undefined : false;
}

/** ARM references: a value that holds the resource's id ({@link refsInExpression}, {@link literalId}). */
export const armReader: TemplateReader = {
  isExpression: isBracketExpression,
  refersTo(value, target, unique) {
    if (unique) throw new Error("rule description: ARM does not resolve a reference to one name only");
    return refersIn(value, target, undefined);
  },
  child(resource, parent) {
    if (isBracketExpression(resource.name) || isBracketExpression(parent.name)) return undefined;
    return resource.name.toLowerCase().startsWith(`${parent.name.toLowerCase()}/`);
  },
};

/** The ARM check of `d`. `id` must be the face's id; a mismatch throws at module load. */
export function armCheck(d: RuleDescription, id: string): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const face = faceOf(d, "arm", id);
  return (ctx) => runTemplateOutputs(d, face, armOutputs(ctx), armReader).map((f) => ({ ...f, lexicon: "azure" }));
}
