/**
 * TF224: a service control policy is attached to nothing. The Terraform port
 * of WAW057, in the `aws` rule set (#5679).
 *
 * An `aws_organizations_policy` whose `type` is `SERVICE_CONTROL_POLICY` (the
 * default: "Defaults to `SERVICE_CONTROL_POLICY`") filters nothing until an
 * `aws_organizations_policy_attachment` names it by `policy_id`
 * (https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/organizations_policy_attachment).
 * In CloudFormation the targets are a property of the policy; in Terraform
 * they are separate resources, so the rule joins them across the root: an
 * attachment names a policy when its `policy_id` is a reference to
 * `aws_organizations_policy.<name>.id` in the attachment's own module.
 *
 * What it reports per service control policy:
 * - an attachment names it: nothing;
 * - nothing in the root names it, and nothing could: an `error`;
 * - otherwise one `info` diagnostic starting `Not determined:`: the policy's
 *   `type` is an expression, an attachment in the root has a `policy_id` the
 *   rule cannot resolve (it may name this policy), or a module call in the
 *   policy's module is passed the policy (it may attach it).
 *
 * An attachment in another root is not seen. The plan policy `TF224` is in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`; the catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on.
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { MODULE_TYPE, RESOURCE_TYPE, scopeOfKey } from "../../hcl/portable/parse";
import { attr } from "../../hcl/value";
import { blocksOfType } from "./blocks";
import { finding, notDetermined } from "./flat-attributes";

const ID = "TF224";
const TAIL = "TF224 does not evaluate expressions, so it cannot tell whether the policy is attached to a target.";

export function checkScpAttached(ctx: PostSynthContext): PostSynthDiagnostic[] {
  const out: PostSynthDiagnostic[] = [];
  const resources = blocksOfType(ctx, RESOURCE_TYPE);
  const policies = resources.filter((b) => b.address.startsWith("aws_organizations_policy."));
  const attachments = resources.filter((b) => b.address.startsWith("aws_organizations_policy_attachment."));
  const modules = blocksOfType(ctx, MODULE_TYPE);

  for (const p of policies) {
    const scope = scopeOfKey(p.key);
    const name = p.address.slice("aws_organizations_policy.".length);
    const doubts: string[] = [];
    const type = attr(p.body, "type");
    if (type.kind === "literal" && type.value !== "SERVICE_CONTROL_POLICY") continue;
    if (type.kind === "reference" || type.kind === "template") doubts.push(`its \`type\` is ${type.refs?.[0] ?? String(type.raw)}`);

    let attached = false;
    for (const a of attachments) {
      if (a.root !== p.root) continue;
      const id = attr(a.body, "policy_id");
      const m = id.kind === "reference" ? /^aws_organizations_policy\.([A-Za-z_][\w-]*)(?:\[[^\]]*\])?\.id$/.exec(id.refs?.[0]?.trim() ?? "") : null;
      if (m) {
        if (m[1] === name && scopeOfKey(a.key) === scope) attached = true;
        continue;
      }
      if (id.kind === "absent") continue;
      doubts.push(`\`${a.address}\` may name it (its \`policy_id\` is ${id.kind === "reference" ? id.refs?.[0] : JSON.stringify(id.raw)})`);
    }
    if (attached) continue;
    for (const m of modules) {
      if (m.root !== p.root || scopeOfKey(m.key) !== scope) continue;
      if (new RegExp(`\\baws_organizations_policy\\.${name}\\b`).test(JSON.stringify(m.body))) doubts.push(`\`${m.address}\` is passed the policy and may attach it`);
    }
    if (doubts.length > 0) {
      out.push(notDetermined(ID, p, `is attached by no \`aws_organizations_policy_attachment\` the rule can resolve: ${doubts.join("; ")}`, TAIL));
      continue;
    }
    out.push(
      finding(
        ID,
        "error",
        p,
        "is a service control policy that no `aws_organizations_policy_attachment` in this root attaches, so it filters nothing. Attach it to the organization root, an organizational unit or an account.",
      ),
    );
  }
  return out;
}

export const tf224: PostSynthCheck = {
  id: "TF224",
  description: "Service control policy is attached to nothing",
  auditOptIn: true,
  ruleSet: "aws",
  check: checkScpAttached,
};
