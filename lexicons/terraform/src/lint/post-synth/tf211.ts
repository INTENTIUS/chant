/**
 * TF211: S3 bucket has no bucket policy that denies requests without TLS.
 * The Terraform port of WAW042, in the `aws` rule set (#5679).
 *
 * Each `aws_s3_bucket` is joined to the `aws_s3_bucket_policy` blocks of its
 * root whose `bucket` names it: a reference to `aws_s3_bucket.<name>.id` or
 * `.bucket` in the policy's own module, or a literal equal to the bucket's
 * literal `bucket` name. The deprecated inline `policy` argument on the
 * bucket counts too. A bucket passes when one of those documents is TLS-only
 * as `../../described/s3-tls-policy.ts` defines it.
 *
 * Reading a document: `policy` as a literal `jsonencode({...})` or a heredoc
 * without interpolation, or `data.aws_iam_policy_document.<name>.json` naming
 * a document declared in the same module, whose `statement` blocks are read
 * as literals. Anything else (a variable, a local, `file()`, a template) is
 * not determined.
 *
 * What it reports per bucket:
 * - a proved TLS-only policy: nothing;
 * - no policy names the bucket, and nothing in the root could: an `error`;
 * - otherwise one `info` diagnostic starting `Not determined:`. That covers a
 *   named policy the rule cannot read, a policy in the root whose `bucket`
 *   the rule cannot resolve (it may name this bucket), and a module call in
 *   the bucket's module that is passed the bucket (it may attach a policy).
 *
 * Arguments: aws_s3_bucket_policy `bucket` and `policy`, both required
 * (https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_policy).
 * The plan policy `TF211` is in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`; the catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on.
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { DATA_TYPE, MODULE_TYPE, RESOURCE_TYPE, scopeOfKey, type BlockBody } from "../../hcl/portable/parse";
import { attr } from "../../hcl/value";
import { hasUnknownKeys, isUnknown, readJsonencode } from "../../hcl/jsonencode";
import { allOf, anyOf, tlsDocument, type Leaves, type Tls } from "../../described/s3-tls-policy";
import { blocksOfType, nestedBodies, type TerraformBlock } from "./blocks";
import { finding, notDetermined } from "./flat-attributes";

const ID = "TF211";
const TAIL = "TF211 does not evaluate expressions, so it cannot tell whether the bucket refuses requests without TLS.";

const SOURCE_LEAVES: Leaves = {
  isUnknown,
  reason: (v) => (isUnknown(v) ? v.reason : ""),
  hasUnknownKeys,
};

const unknown = (why: string): Tls => ({ kind: "unknown", why });

/** `aws_s3_bucket.<name>` from a whole-string reference to its `id` or `bucket`, with any index stripped. */
function bucketRef(body: BlockBody): { kind: "ref"; name: string } | { kind: "literal"; value: string } | { kind: "unresolved"; why: string } {
  const a = attr(body, "bucket");
  if (a.kind === "literal" && typeof a.value === "string") return { kind: "literal", value: a.value };
  if (a.kind === "reference") {
    const m = /^aws_s3_bucket\.([A-Za-z_][\w-]*)(?:\[[^\]]*\])?\.(?:id|bucket)$/.exec(a.refs?.[0]?.trim() ?? "");
    if (m) return { kind: "ref", name: m[1]! };
    return { kind: "unresolved", why: `its \`bucket\` is ${a.refs?.[0] ?? String(a.raw)}` };
  }
  return { kind: "unresolved", why: `its \`bucket\` is ${JSON.stringify(a.raw)}` };
}

const nameOf = (block: TerraformBlock): string => block.address.slice(block.address.indexOf(".") + 1);

/** A string from a data source block: a literal, or unknown. */
function hclString(v: unknown, what: string): { value: string } | Tls {
  if (typeof v !== "string") return unknown(`${what} is not a string`);
  if (v.includes("${")) return unknown(`${what} is an expression (${v})`);
  return { value: v };
}

function hclList(v: unknown, what: string): Array<{ value: string } | Tls> {
  if (typeof v === "string") return [hclString(v, what)];
  if (!Array.isArray(v)) return [unknown(`${what} is not a list`)];
  return v.map((x) => hclString(x, what));
}

function listHolds(v: unknown, what: string, want: (s: string) => boolean): Tls {
  if (v === undefined) return { kind: "no" };
  return anyOf(hclList(v, what).map((x) => ("kind" in x ? x : want(x.value) ? { kind: "yes" } : { kind: "no" })));
}

/** One `statement` block of a `data "aws_iam_policy_document"`. */
function documentStatement(s: BlockBody, index: number): Tls {
  const at = `statement ${index}`;
  if (nestedBodies(s, "dynamic").length > 0) return unknown(`${at} has a \`dynamic\` block`);
  const effect = s.effect === undefined ? { value: "Allow" } : hclString(s.effect, `${at} effect`);
  const principals = nestedBodies(s, "principals");
  const conditions = nestedBodies(s, "condition");
  return allOf([
    "kind" in effect ? effect : effect.value === "Deny" ? { kind: "yes" } : { kind: "no" },
    anyOf(
      principals.map((p) => {
        const type = hclString(p.type, `${at} principals type`);
        if ("kind" in type) return type;
        if (type.value !== "*" && type.value !== "AWS") return { kind: "no" };
        return listHolds(p.identifiers, `${at} principals identifiers`, (x) => x === "*");
      }),
    ),
    listHolds(s.actions, `${at} actions`, (x) => x === "*" || x.toLowerCase() === "s3:*"),
    anyOf(
      conditions.map((c) => {
        const test = hclString(c.test, `${at} condition test`);
        const variable = hclString(c.variable, `${at} condition variable`);
        return allOf([
          "kind" in test ? test : test.value === "Bool" ? { kind: "yes" } : { kind: "no" },
          "kind" in variable ? variable : variable.value.toLowerCase() === "aws:securetransport" ? { kind: "yes" } : { kind: "no" },
          listHolds(c.values, `${at} condition values`, (x) => x.toLowerCase() === "false"),
        ]);
      }),
    ),
  ]);
}

/** A `data "aws_iam_policy_document"` block's verdict. */
function documentBlock(doc: TerraformBlock): Tls {
  const body = doc.body;
  if (nestedBodies(body, "dynamic").length > 0) return unknown(`\`${doc.address}\` has a \`dynamic\` block`);
  const found = anyOf(nestedBodies(body, "statement").map((s, i) => documentStatement(s, i + 1)));
  const merged = ["source_policy_documents", "override_policy_documents"].filter((k) => body[k] !== undefined);
  if (merged.length === 0) return found;
  // A statement here wins over a source document's; an override document can replace it or add one.
  if (found.kind === "yes" && !merged.includes("override_policy_documents")) return found;
  return unknown(`\`${doc.address}\` merges \`${merged.join("`, `")}\`, which the rule does not read`);
}

/** The verdict of one `policy` argument, read in the module `scope`. */
function policyValue(raw: unknown, scope: string, docs: Map<string, TerraformBlock>): Tls {
  if (raw === undefined || raw === null) return { kind: "no" };
  const encoded = readJsonencode(raw, { unknownLeaves: true });
  if (encoded.kind === "literal") return tlsDocument(encoded.value, SOURCE_LEAVES);
  if (encoded.kind === "not-determined") return unknown(`its jsonencode argument holds ${encoded.reason}`);
  if (typeof raw !== "string") return unknown("`policy` is not a string");
  if (!raw.includes("${")) {
    try {
      return tlsDocument(JSON.parse(raw), SOURCE_LEAVES);
    } catch {
      return unknown("`policy` is a string that is not valid JSON");
    }
  }
  const a = attr({ policy: raw }, "policy");
  const m = a.kind === "reference" ? /^data\.aws_iam_policy_document\.([A-Za-z_][\w-]*)\.(?:json|minified_json)$/.exec(a.refs?.[0]?.trim() ?? "") : null;
  if (m) {
    const doc = docs.get(`${scope}\u0000${m[1]}`);
    if (doc) return documentBlock(doc);
  }
  return unknown(`\`policy\` is ${a.kind === "reference" ? a.refs?.[0] : "a template"}, which the rule does not evaluate`);
}

export function checkS3TlsOnly(ctx: PostSynthContext): PostSynthDiagnostic[] {
  const out: PostSynthDiagnostic[] = [];
  const resources = blocksOfType(ctx, RESOURCE_TYPE);
  const buckets = resources.filter((b) => b.address.startsWith("aws_s3_bucket."));
  const policies = resources.filter((b) => b.address.startsWith("aws_s3_bucket_policy."));
  const docs = new Map(
    blocksOfType(ctx, DATA_TYPE)
      .filter((d) => d.address.startsWith("data.aws_iam_policy_document."))
      .map((d) => [`${scopeOfKey(d.key)}\u0000${d.address.slice("data.aws_iam_policy_document.".length)}`, d] as const),
  );
  const modules = blocksOfType(ctx, MODULE_TYPE);

  for (const bucket of buckets) {
    const scope = scopeOfKey(bucket.key);
    const name = nameOf(bucket);
    const literalName = attr(bucket.body, "bucket");
    const verdicts: Tls[] = [];
    if (bucket.body.policy !== undefined && bucket.body.policy !== null) {
      const v = policyValue(bucket.body.policy, scope, docs);
      verdicts.push(v.kind === "unknown" ? unknown(`its inline \`policy\`: ${v.why}`) : v);
    }
    const doubts: string[] = [];
    for (const p of policies) {
      if (p.root !== bucket.root) continue;
      const ref = bucketRef(p.body);
      const names =
        ref.kind === "ref"
          ? scopeOfKey(p.key) === scope && ref.name === name
          : ref.kind === "literal"
            ? literalName.kind === "literal" && literalName.value === ref.value
            : undefined;
      if (names === undefined) {
        doubts.push(`\`${p.address}\` may name it (${ref.kind === "unresolved" ? ref.why : ""})`);
        continue;
      }
      if (!names) continue;
      const v = policyValue(p.body.policy, scopeOfKey(p.key), docs);
      verdicts.push(v.kind === "unknown" ? unknown(`\`${p.address}\`: ${v.why}`) : v);
    }
    for (const m of modules) {
      if (m.root !== bucket.root || scopeOfKey(m.key) !== scope) continue;
      if (new RegExp(`\\baws_s3_bucket\\.${name}\\b`).test(JSON.stringify(m.body))) doubts.push(`\`${m.address}\` is passed the bucket and may attach a policy`);
    }
    const v = anyOf([...verdicts, ...doubts.map(unknown)]);
    if (v.kind === "yes") continue;
    if (v.kind === "unknown") {
      out.push(notDetermined(ID, bucket, `has no bucket policy the rule can read that refuses requests without TLS: ${v.why}`, TAIL));
      continue;
    }
    out.push(
      finding(
        ID,
        "error",
        bucket,
        verdicts.length === 0
          ? 'has no bucket policy, so it accepts requests over plain HTTP. Add an `aws_s3_bucket_policy` with a statement that denies `s3:*` to `"*"` when `aws:SecureTransport` is `false`.'
          : 'has a bucket policy with no statement that denies requests without TLS. Add one that denies `s3:*` to `"*"` when `aws:SecureTransport` is `false`.',
      ),
    );
  }
  return out;
}

export const tf211: PostSynthCheck = {
  id: "TF211",
  description: "S3 bucket has no policy that denies requests without TLS",
  auditOptIn: true,
  ruleSet: "aws",
  check: checkS3TlsOnly,
};
