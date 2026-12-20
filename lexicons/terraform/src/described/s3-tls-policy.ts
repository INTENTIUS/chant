/**
 * Whether an S3 bucket policy document denies requests that do not use TLS
 * (#5679, TF211). Shared by the source check (`../lint/post-synth/tf211.ts`)
 * and the plan policy (`../plan-rules/aws-hand-written.ts`).
 *
 * A document is TLS-only when one statement has `Effect: "Deny"`, a
 * `Principal` of everyone (`"*"` or `{"AWS": "*"}`), an `Action` covering every
 * S3 action (`"s3:*"` or `"*"`), and the condition
 * `{"Bool": {"aws:SecureTransport": "false"}}`. That is the statement AWS
 * documents for enforcing encryption in transit
 * (https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html).
 * Condition keys are compared without case, as IAM compares them. The
 * statement's `Resource` is not read.
 *
 * The document is JSON structure: parsed from a plan's string, or read from a
 * literal `jsonencode(...)` or heredoc on source, where a value the reader
 * could not see is a leaf `isUnknown` recognises. Every answer is
 * three-valued, and one statement that proves the deny settles it.
 *
 * Pure: no node imports, so the plan policy bundles into the sandbox.
 */

export type Tls = { kind: "yes" } | { kind: "no" } | { kind: "unknown"; why: string };

const YES: Tls = { kind: "yes" };
const NO: Tls = { kind: "no" };

/** All must hold: one `no` settles it, then any unknown. */
export function allOf(ts: Tls[]): Tls {
  if (ts.some((t) => t.kind === "no")) return NO;
  return ts.find((t) => t.kind === "unknown") ?? YES;
}

/** One must hold: one `yes` settles it, then any unknown. */
export function anyOf(ts: Tls[]): Tls {
  if (ts.some((t) => t.kind === "yes")) return YES;
  return ts.find((t) => t.kind === "unknown") ?? NO;
}

export interface Leaves {
  /** Whether a value is one the reader could not see. */
  isUnknown(v: unknown): boolean;
  /** Why, for a message. */
  reason(v: unknown): string;
  /** Whether an object dropped a member whose key is an expression. */
  hasUnknownKeys(v: unknown): boolean;
}

/** A plan's parsed JSON has no unknown leaves. */
export const KNOWN: Leaves = { isUnknown: () => false, reason: () => "", hasUnknownKeys: () => false };

const unknown = (why: string): Tls => ({ kind: "unknown", why });

function member(obj: Record<string, unknown>, key: string, L: Leaves, what: string): { value: unknown } | Tls {
  const hit = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
  if (hit !== undefined) return { value: obj[hit] };
  return L.hasUnknownKeys(obj) ? unknown(`${what} has a key that is an expression`) : NO;
}

/** `v` is `want`, or a list holding it. */
function holds(v: unknown, want: (s: unknown) => boolean, L: Leaves, what: string): Tls {
  if (L.isUnknown(v)) return unknown(`${what} is ${L.reason(v)}`);
  if (Array.isArray(v)) return anyOf(v.map((x) => holds(x, want, L, what)));
  return want(v) ? YES : NO;
}

function principalIsEveryone(p: unknown, L: Leaves): Tls {
  if (L.isUnknown(p)) return unknown(`Principal is ${L.reason(p)}`);
  if (p === "*") return YES;
  if (p && typeof p === "object" && !Array.isArray(p)) {
    const aws = member(p as Record<string, unknown>, "AWS", L, "Principal");
    if ("kind" in aws) return aws;
    return holds(aws.value, (s) => s === "*", L, "Principal.AWS");
  }
  return NO;
}

function secureTransportFalse(condition: unknown, L: Leaves): Tls {
  if (L.isUnknown(condition)) return unknown(`Condition is ${L.reason(condition)}`);
  if (!condition || typeof condition !== "object" || Array.isArray(condition)) return NO;
  const bool = member(condition as Record<string, unknown>, "Bool", L, "Condition");
  if ("kind" in bool) return bool;
  if (L.isUnknown(bool.value)) return unknown(`Condition.Bool is ${L.reason(bool.value)}`);
  if (!bool.value || typeof bool.value !== "object" || Array.isArray(bool.value)) return NO;
  const key = member(bool.value as Record<string, unknown>, "aws:SecureTransport", L, "Condition.Bool");
  if ("kind" in key) return key;
  return holds(key.value, (s) => s === false || (typeof s === "string" && s.toLowerCase() === "false"), L, "aws:SecureTransport");
}

/** One statement of a JSON policy document. */
export function tlsStatement(stmt: unknown, index: number, L: Leaves): Tls {
  const at = `statement ${index}`;
  if (L.isUnknown(stmt)) return unknown(`${at} is ${L.reason(stmt)}`);
  if (!stmt || typeof stmt !== "object" || Array.isArray(stmt)) return NO;
  const s = stmt as Record<string, unknown>;
  const field = (key: string): { value: unknown } | Tls => member(s, key, L, at);
  const effect = field("Effect");
  const principal = field("Principal");
  const action = field("Action");
  const condition = field("Condition");
  const tag = (t: Tls): Tls => (t.kind === "unknown" && !t.why.startsWith(at) ? unknown(`${at} ${t.why}`) : t);
  return allOf([
    "kind" in effect ? effect : tag(holds(effect.value, (v) => v === "Deny", L, "Effect")),
    "kind" in principal ? principal : tag(principalIsEveryone(principal.value, L)),
    "kind" in action ? action : tag(holds(action.value, (v) => v === "*" || (typeof v === "string" && v.toLowerCase() === "s3:*"), L, "Action")),
    "kind" in condition ? condition : tag(secureTransportFalse(condition.value, L)),
  ]);
}

/** A whole JSON policy document. */
export function tlsDocument(doc: unknown, L: Leaves): Tls {
  if (L.isUnknown(doc)) return unknown(`the policy is ${L.reason(doc)}`);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return NO;
  const st = member(doc as Record<string, unknown>, "Statement", L, "the policy");
  if ("kind" in st) return st;
  if (L.isUnknown(st.value)) return unknown(`Statement is ${L.reason(st.value)}`);
  const list = Array.isArray(st.value) ? st.value : [st.value];
  return anyOf(list.map((x, i) => tlsStatement(x, i + 1, L)));
}

/** A policy string from a plan. */
export function tlsPolicyString(text: unknown): Tls {
  if (typeof text !== "string" || text.trim() === "") return NO;
  try {
    return tlsDocument(JSON.parse(text), KNOWN);
  } catch {
    return unknown("the policy is not valid JSON");
  }
}
