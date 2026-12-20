/**
 * TF407: a Google Cloud grant to `allUsers` or `allAuthenticatedUsers`. The
 * Terraform port of WGC102, in the `gcp` rule set (#5679), written by hand:
 * the members sit in many resource types, in lists, in ACL strings and in
 * policy JSON held as a string.
 *
 * This module holds what both faces share (the resources read, what makes a
 * member public) and the plan face. The source face is
 * `../lint/post-synth/tf407.ts`. WGC102 greps the serialized YAML for the two
 * words; TF407 reads the member values themselves.
 *
 * Resources read, and where their members are:
 *
 * - every `google_*_iam_member` (`member`) and `google_*_iam_binding`
 *   (`members`). The provider's IAM resources share one schema per family;
 *   all 214 member and 213 binding resources document `member/members`, and
 *   `google_project_iam_member_remove` (which removes a member) does not end
 *   in `_iam_member`. https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/google_project_iam
 * - every `google_*_iam_policy` (`policy_data`, the policy as JSON:
 *   `bindings[].members[]`), and on source the `google_iam_policy` data
 *   source (`binding { members }`) that usually builds it.
 *   https://registry.terraform.io/providers/hashicorp/google/latest/docs/data-sources/iam_policy
 * - Cloud Storage ACLs: `entity` on `google_storage_bucket_access_control`,
 *   `google_storage_object_access_control` and
 *   `google_storage_default_object_access_control`; `role_entity`
 *   (`ROLE:entity`) on `google_storage_bucket_acl`, `google_storage_object_acl`
 *   and `google_storage_default_object_acl`.
 *   https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/storage_bucket_access_control
 *   https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/storage_bucket_acl
 * - BigQuery dataset access: `special_group` and `iam_member` on
 *   `google_bigquery_dataset_access` and in each `access` block of
 *   `google_bigquery_dataset`.
 *   https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/bigquery_dataset_access
 *
 * Like `../plan-policy.ts`, this module imports only `@intentius/chant`
 * subpaths and that module, so the plan rule bundles into the sandboxed
 * policy child.
 */

import type { PlanPolicy } from "@intentius/chant/plan-policy";
import { GCP_SEC } from "@intentius/chant/rule-description/authorities";
import { policy, warn, type PathStep, type PlanFinding, type ResourceChange, type TerraformPlan } from "../plan-policy";
import type { HandWrittenSetRule } from "../lint/rule-sets";
import { configurationOf, configuredIn, type Configured } from "../described/plan";

export const PUBLIC_IAM: HandWrittenSetRule = {
  id: "TF407",
  set: "gcp",
  description: "Google Cloud grant to allUsers or allAuthenticatedUsers",
  level: "warning",
  ports: ["WGC102"],
  catalog: {
    tier: "merge-worthy",
    category: "security",
    title: "Google Cloud grant to allUsers or allAuthenticatedUsers",
    remediation:
      "Grant the role, ACL or dataset access to the principals that need it, not to `allUsers` or `allAuthenticatedUsers`. A grant that is public on purpose (a public website bucket) keeps a `# chant-ignore-block: TF407` above the block.",
    authority: [GCP_SEC],
    relation: "extends",
  },
};

/** The two members that make a grant public. */
export const PUBLIC_MEMBERS: readonly string[] = ["allUsers", "allAuthenticatedUsers"];

export function isPublic(member: string): boolean {
  return PUBLIC_MEMBERS.includes(member.trim());
}

/** A template whose literal text could still spell a public member. */
export function couldSpellPublic(literalText: string): boolean {
  return PUBLIC_MEMBERS.some((m) => m.includes(literalText));
}

/** How a resource holds its members. */
export type Field =
  /** A string that is one member. */
  | { kind: "one"; path: string }
  /** A list of members. */
  | { kind: "many"; path: string }
  /** A list of `ROLE:entity` strings. */
  | { kind: "role-entity"; path: string }
  /** A policy as a JSON string, `bindings[].members[]`. */
  | { kind: "policy"; path: string }
  /** Repeated blocks, each with string members. */
  | { kind: "blocks"; path: string; members: string[] };

const STORAGE_ENTITY = new Set(["google_storage_bucket_access_control", "google_storage_object_access_control", "google_storage_default_object_access_control"]);
const STORAGE_ACL = new Set(["google_storage_bucket_acl", "google_storage_object_acl", "google_storage_default_object_acl"]);

/** The fields of a managed resource type that hold members, or `undefined` when TF407 does not read the type. */
export function fieldsOf(type: string): Field[] | undefined {
  if (/^google_[a-z0-9_]+_iam_member$/.test(type)) return [{ kind: "one", path: "member" }];
  if (/^google_[a-z0-9_]+_iam_binding$/.test(type)) return [{ kind: "many", path: "members" }];
  if (/^google_[a-z0-9_]+_iam_policy$/.test(type)) return [{ kind: "policy", path: "policy_data" }];
  if (STORAGE_ENTITY.has(type)) return [{ kind: "one", path: "entity" }];
  if (STORAGE_ACL.has(type)) return [{ kind: "role-entity", path: "role_entity" }];
  if (type === "google_bigquery_dataset_access") return [{ kind: "one", path: "special_group" }, { kind: "one", path: "iam_member" }];
  if (type === "google_bigquery_dataset") return [{ kind: "blocks", path: "access", members: ["special_group", "iam_member"] }];
  return undefined;
}

/** The entity of a `ROLE:entity` string: everything after the first colon. */
export function entityOf(roleEntity: string): string {
  const i = roleEntity.indexOf(":");
  return i === -1 ? roleEntity : roleEntity.slice(i + 1);
}

/** What one resource comes to: the public members found (with where), or why it could not be read. */
export interface Found {
  hits: string[];
  unknown: string[];
}

/** The public members of a parsed policy document's `bindings[].members[]`. */
export function policyMembers(doc: unknown, where: string, out: Found): void {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return;
  const bindings = (doc as Record<string, unknown>).bindings;
  if (!Array.isArray(bindings)) return;
  bindings.forEach((b, i) => {
    if (b === null || typeof b !== "object") return;
    const members = (b as Record<string, unknown>).members;
    if (!Array.isArray(members)) return;
    for (const m of members) if (typeof m === "string" && isPublic(m)) out.hits.push(`${where} binding ${i + 1} names \`${m.trim()}\``);
  });
}

// ── The plan face ───────────────────────────────────────────────────

function show(steps: readonly PathStep[]): string {
  return steps.map((s, i) => (typeof s === "number" ? `[${s}]` : i === 0 ? s : `.${s}`)).join("");
}

type PlanRead = { known: true; value: unknown } | { known: false; why: string };

function read(r: ResourceChange, steps: readonly PathStep[]): PlanRead {
  if (!r.isKnown(steps)) return { known: false, why: `\`${show(steps)}\` is known only after apply` };
  let at: unknown = (r.raw.change as Record<string, unknown> | undefined)?.after;
  for (const step of steps) {
    if (at === null || typeof at !== "object") return { known: true, value: undefined };
    at = (at as Record<string | number, unknown>)[step];
  }
  return { known: true, value: at };
}

/** The length of a list in `after`, counting elements known only after apply. */
function lengthOf(r: ResourceChange, steps: readonly PathStep[]): number {
  const change = r.raw.change as Record<string, unknown> | undefined;
  let after: unknown = change?.after;
  let marks: unknown = change?.after_unknown;
  for (const s of steps) {
    after = after !== null && typeof after === "object" ? (after as Record<string | number, unknown>)[s] : undefined;
    marks = marks !== null && typeof marks === "object" ? (marks as Record<string | number, unknown>)[s] : undefined;
  }
  return Math.max(Array.isArray(after) ? after.length : 0, Array.isArray(marks) ? marks.length : 0);
}

function planString(r: ResourceChange, steps: PathStep[], member: (v: string) => string, out: Found): void {
  const v = read(r, steps);
  if (!v.known) {
    out.unknown.push(v.why);
    return;
  }
  if (typeof v.value === "string" && isPublic(member(v.value))) out.hits.push(`\`${show(steps)}\` is \`${v.value.trim()}\``);
}

function planList(r: ResourceChange, path: string, member: (v: string) => string, out: Found): void {
  const steps: PathStep[] = [path];
  if (r.isKnown(steps)) {
    const v = read(r, steps);
    if (!v.known || !Array.isArray(v.value)) return;
    v.value.forEach((_, i) => planString(r, [path, i], member, out));
    return;
  }
  const n = lengthOf(r, steps);
  if (n === 0) {
    out.unknown.push(`\`${path}\` is known only after apply`);
    return;
  }
  for (let i = 0; i < n; i++) planString(r, [path, i], member, out);
}

/**
 * Read one resource's members over a plan. `configured` says whether the
 * configuration sets a path: `access` on `google_bigquery_dataset` is optional
 * and computed, so a plan shows it unknown when the configuration leaves it
 * unset, and the API then fills in the project's default access, which names
 * no public member.
 */
export function planFound(r: ResourceChange, fields: Field[], configured: Configured = () => undefined): Found {
  const out: Found = { hits: [], unknown: [] };
  for (const f of fields) {
    if (f.kind === "one") planString(r, [f.path], (v) => v, out);
    else if (f.kind === "many") planList(r, f.path, (v) => v, out);
    else if (f.kind === "role-entity") planList(r, f.path, entityOf, out);
    else if (f.kind === "policy") {
      const v = read(r, [f.path]);
      if (!v.known) out.unknown.push(v.why);
      else if (typeof v.value === "string" && v.value.trim() !== "") {
        try {
          policyMembers(JSON.parse(v.value), `\`${f.path}\``, out);
        } catch {
          out.unknown.push(`\`${f.path}\` does not parse as JSON`);
        }
      }
    } else {
      const v = read(r, [f.path]);
      const n = lengthOf(r, [f.path]);
      if (!v.known && n === 0) {
        if (configured(f.path) !== false) out.unknown.push(v.why);
        continue;
      }
      for (let i = 0; i < n; i++) for (const m of f.members) planString(r, [f.path, i, m], (x) => x, out);
    }
  }
  return out;
}

/** TF407 over a plan: the managed resources that exist after the plan applies. */
export const TF407: PlanPolicy<TerraformPlan> = policy("TF407", (plan) => {
  const out: PlanFinding[] = [];
  for (const r of plan.resources()) {
    const fields = fieldsOf(r.type);
    if (!fields) continue;
    const found = planFound(r, fields, configuredIn(configurationOf(plan, r)));
    if (found.hits.length > 0) {
      out.push(warn(`${r.address} plans a public grant: ${found.hits.join("; ")}. Grant it to the principals that need it.`, r));
    } else if (found.unknown.length > 0) {
      out.push(warn(`Not determined at plan time: ${r.address}: ${found.unknown.join("; ")}, so TF407 cannot tell whether the grant is public. Make the value known at plan time.`, r));
    }
  }
  return out;
});
