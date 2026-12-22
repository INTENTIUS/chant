/**
 * TF407: Google Cloud grant to allUsers or allAuthenticatedUsers. The
 * Terraform port of WGC102, in the `gcp` rule set (#5679), written by hand.
 *
 * The resources read and the plan face are in `../../hand-written/public-iam.ts`.
 * This is the source face: it reads each member value as `.tf` source holds it.
 *
 * - A literal string is judged: `allUsers` or `allAuthenticatedUsers` (for an
 *   ACL, the entity after `ROLE:`) is a finding.
 * - An attribute of a managed resource or data source
 *   (`google_service_account.app.member`) is a principal the provider
 *   computes, never a public member, as TF031 reads ARNs.
 * - A template whose literal text cannot spell a public member
 *   (`"serviceAccount:${...}"`) is not public.
 * - Anything else (`var.`, `local.`, a function call, a `dynamic` block) is
 *   `Not determined`, at `info`.
 *
 * `policy_data` is read as TF031 reads a policy: a `jsonencode({...})`
 * literal, or literal JSON. A `policy_data` that is exactly
 * `data.google_iam_policy.<name>.policy_data` naming a document in the same
 * module is not reported again: the data source is judged where it is
 * declared.
 *
 * Off until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { DATA_TYPE, RESOURCE_TYPE, scopeOfKey, type BlockBody } from "../../hcl/portable/parse";
import { attr } from "../../hcl/value";
import { hasUnknownKeys, isUnknown, readJsonencode } from "../../hcl/jsonencode";
import { couldSpellPublic, entityOf, fieldsOf, isPublic, PUBLIC_IAM, type Field, type Found } from "../../hand-written/public-iam";
import { blocksOfType, nestedBodies, type TerraformBlock } from "./blocks";

const VALUE_ROOTS = new Set(["var", "local", "module", "each", "count", "path", "terraform", "self"]);
const OBJECT_ATTRIBUTE = /^(?:data\.)?([a-z][a-z0-9_]*)\.[A-Za-z_][\w-]*(?:\[[^\]]*\])?(?:\.[A-Za-z_][\w-]*|\[[^\]]*\])+$/;
const SPANS = /[$%]\{(?:[^{}]|\{[^{}]*\})*\}/g;
const POLICY_DATA = /^data\.google_iam_policy\.([A-Za-z_][\w-]*)\.policy_data$/;

/** Whether an expression TF407 does not evaluate could be a public member. */
function couldBePublic(expr: string): boolean {
  const e = expr.trim();
  if (e.startsWith('"') && e.endsWith('"') && e.length >= 2) return couldSpellPublic(e.slice(1, -1).replace(SPANS, ""));
  const m = OBJECT_ATTRIBUTE.exec(e);
  return !(m && !VALUE_ROOTS.has(m[1]!));
}

/** One string as the parse holds it. */
function judgeString(raw: string, where: string, member: (v: string) => string, out: Found): void {
  const a = attr({ v: raw }, "v");
  if (a.kind === "literal") {
    if (isPublic(member(raw))) out.hits.push(`${where} is \`${raw.trim()}\``);
    return;
  }
  if (a.kind === "reference") {
    const expr = a.refs?.[0] ?? "";
    if (couldBePublic(expr)) out.unknown.push(`${where} is an expression (${expr})`);
    return;
  }
  // A template. For an ACL only the entity after the first colon counts, and it may be literal.
  const m = member(raw);
  if (!/[$%]\{/.test(m)) {
    if (isPublic(m)) out.hits.push(`${where} is \`${raw.trim()}\``);
    return;
  }
  if (couldSpellPublic(m.replace(SPANS, ""))) out.unknown.push(`${where} is a template ("${raw}")`);
}

function judgeValue(value: unknown, where: string, member: (v: string) => string, out: Found): void {
  if (typeof value === "string") judgeString(value, where, member, out);
  else if (value !== undefined && value !== null) out.unknown.push(`${where} is not a string (${JSON.stringify(value)})`);
}

function judgeList(body: BlockBody, name: string, member: (v: string) => string, out: Found, label = name): void {
  const a = attr(body, name);
  if (a.kind === "absent") return;
  if (a.kind === "reference" || a.kind === "template") {
    judgeString(String(a.raw), `\`${label}\``, (v) => v, out);
    return;
  }
  if (!Array.isArray(a.value)) {
    out.unknown.push(`\`${label}\` is not a list (${JSON.stringify(a.value)})`);
    return;
  }
  a.value.forEach((v, i) => judgeValue(v, `\`${label}[${i}]\``, member, out));
}

/** JSON members from jsonencode (unknown leaves) or JSON.parse. */
function jsonPolicy(doc: unknown, where: string, out: Found): void {
  if (isUnknown(doc)) {
    out.unknown.push(`${where} is ${doc.reason}`);
    return;
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return;
  const bindings = (doc as Record<string, unknown>).bindings;
  if (bindings === undefined) {
    if (hasUnknownKeys(doc)) out.unknown.push(`${where} has a key that is an expression`);
    return;
  }
  if (isUnknown(bindings)) {
    out.unknown.push(`${where} bindings is ${bindings.reason}`);
    return;
  }
  if (!Array.isArray(bindings)) return;
  bindings.forEach((b, i) => {
    const at = `${where} binding ${i + 1}`;
    if (isUnknown(b)) {
      out.unknown.push(`${at} is ${b.reason}`);
      return;
    }
    if (b === null || typeof b !== "object") return;
    const members = (b as Record<string, unknown>).members;
    if (isUnknown(members)) {
      if (couldBePublic(members.source)) out.unknown.push(`${at} members is ${members.reason}`);
      return;
    }
    if (!Array.isArray(members)) return;
    for (const m of members) {
      if (typeof m === "string" && isPublic(m)) out.hits.push(`${at} names \`${m.trim()}\``);
      else if (isUnknown(m) && couldBePublic(m.source)) out.unknown.push(`${at} has a member that is ${m.reason}`);
    }
  });
}

function judgePolicyData(body: BlockBody, name: string, documentDeclared: (n: string) => boolean, out: Found): void {
  const a = attr(body, name);
  if (a.kind === "absent") return;
  const where = `\`${name}\``;
  const encoded = readJsonencode(a.raw, { unknownLeaves: true });
  if (encoded.kind === "literal") return jsonPolicy(encoded.value, where, out);
  if (encoded.kind === "not-determined") {
    out.unknown.push(`${where} is a jsonencode() call whose argument holds ${encoded.reason}`);
    return;
  }
  if (a.kind === "reference") {
    const expr = a.refs?.[0] ?? "";
    const doc = POLICY_DATA.exec(expr);
    if (doc && documentDeclared(doc[1]!)) return;
    out.unknown.push(`${where} is an expression (${expr})`);
    return;
  }
  if (a.kind === "template") {
    out.unknown.push(`${where} is a template string with interpolations`);
    return;
  }
  if (typeof a.value !== "string") return;
  try {
    jsonPolicy(JSON.parse(a.value), where, out);
  } catch {
    out.unknown.push(`${where} is a literal string that does not parse as JSON`);
  }
}

function judgeField(body: BlockBody, f: Field, documentDeclared: (n: string) => boolean, out: Found): void {
  if (f.kind === "one") {
    const a = attr(body, f.path);
    if (a.kind !== "absent") judgeValue(a.raw, `\`${f.path}\``, (v) => v, out);
  } else if (f.kind === "many") judgeList(body, f.path, (v) => v, out);
  else if (f.kind === "role-entity") judgeList(body, f.path, entityOf, out);
  else if (f.kind === "policy") judgePolicyData(body, f.path, documentDeclared, out);
  else {
    nestedBodies(body, f.path).forEach((b, i) => {
      for (const m of f.members) {
        const a = attr(b, m);
        if (a.kind !== "absent") judgeValue(a.raw, `\`${f.path}[${i}].${m}\``, (v) => v, out);
      }
    });
    if (nestedBodies(body, "dynamic").some((d) => d[f.path] !== undefined)) out.unknown.push(`\`${f.path}\` blocks come from a \`dynamic\` block`);
  }
}

function report(block: TerraformBlock, found: Found, out: PostSynthDiagnostic[]): void {
  if (found.hits.length > 0) {
    out.push({
      checkId: "TF407",
      severity: PUBLIC_IAM.level,
      message: `"${block.address}" grants access to the public: ${found.hits.join("; ")}. Grant it to the principals that need it.`,
      entity: block.key,
      lexicon: "terraform",
    });
  } else if (found.unknown.length > 0) {
    const more = found.unknown.length > 1 ? ` (and ${found.unknown.length - 1} more)` : "";
    out.push({
      checkId: "TF407",
      severity: "info",
      message: `Not determined: "${block.address}" ${found.unknown[0]}${more}. TF407 does not evaluate expressions, so it cannot tell whether the grant is public.`,
      entity: block.key,
      lexicon: "terraform",
    });
  }
}

export const tf407: PostSynthCheck = {
  id: "TF407",
  description: PUBLIC_IAM.description,
  auditOptIn: true,
  ruleSet: "gcp",

  check(ctx: PostSynthContext): PostSynthDiagnostic[] {
    const out: PostSynthDiagnostic[] = [];
    const documents = blocksOfType(ctx, DATA_TYPE).filter((b) => b.address.startsWith("data.google_iam_policy."));
    const declared = new Set(documents.map((b) => `${scopeOfKey(b.key)}/${b.address}`));
    for (const block of blocksOfType(ctx, RESOURCE_TYPE)) {
      const fields = fieldsOf(block.address.slice(0, block.address.indexOf(".")));
      if (!fields) continue;
      const scope = scopeOfKey(block.key);
      const documentDeclared = (n: string): boolean => declared.has(`${scope}/data.google_iam_policy.${n}`);
      const found: Found = { hits: [], unknown: [] };
      for (const f of fields) judgeField(block.body, f, documentDeclared, found);
      report(block, found, out);
    }
    for (const block of documents) {
      const found: Found = { hits: [], unknown: [] };
      nestedBodies(block.body, "binding").forEach((b, i) => judgeList(b, "members", (v) => v, found, `binding[${i}].members`));
      if (nestedBodies(block.body, "dynamic").some((d) => d.binding !== undefined)) found.unknown.push("`binding` blocks come from a `dynamic` block");
      report(block, found, out);
    }
    return out;
  },
};
