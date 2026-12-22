/**
 * TF027: a live root's `policy` block sets `undeclared_untagged = "delete"`
 * with no `scope` block inside it that names a service, type or region.
 *
 * The `undeclared_untagged` quadrant covers a live resource this estate never
 * marked and the configuration does not declare, a resource chant does not
 * own. `"delete"` there is account reconciliation: choudoufu compares the
 * configuration against everything the policy's `scope` block reaches and
 * removes what is not in it. Unscoped, that is an account-wide purge, which
 * chant never proposes and an Op it generates never does, so the unscoped
 * form is refused on any live root the project builds. A `scope` block inside
 * the `policy` block that names at least one `services`, `types` or `regions`
 * entry bounds the sweep, and choudoufu's `live-check` accepts it, so this
 * check does too (INTENTIUS/choudoufu#2478). A `scope` block beside the
 * `policy` block, one whose lists are empty or hold only empty strings, or a
 * second `scope` block in the policy (which choudoufu refuses to parse),
 * narrows nothing and does not count. Narrowing the estate's own ownership answer (`undeclared_tagged`,
 * which TF026 checks against `delete: "never"`) is the other setting to
 * reach for.
 *
 * `TerraformApplyOp` (`../../composites/terraform-apply-op.ts`) makes the
 * same refusal when it builds, but only for a project on a `chant.config.json`
 * whose root it can resolve synchronously (#2216): a `chant.config.ts` is
 * project-authored code that `resolveRootModeSync` will not evaluate, so the
 * composite reads the root as stock and never asks the policy question. This
 * check reads `props.mode` off the parsed HCL instead, which the build stamps
 * on every entity whatever the config file is written in, so it is the
 * refusal that actually fires. It also fires for a live root with no apply Op
 * at all, since the setting is a statement about the estate rather than about
 * one Op.
 *
 * One diagnostic per root, fired from the root's `Terraform::Live` entity,
 * the same entity TF024, TF025 and TF026 fire from.
 */

import type {
  PostSynthCheck,
  PostSynthContext,
  PostSynthDiagnostic,
} from "@intentius/chant/lint/post-synth";
import { isResourceDeclarable } from "@intentius/chant/declarable";
import { LIVE_TYPE, type BlockBody } from "../../hcl/portable/parse";
import { policyBlockOf } from "./tf026";

/**
 * Whether the policy block's own `scope` block names a service, type or
 * region. Fails closed where choudoufu would not accept the root at all or
 * would read it differently: two or more `scope` blocks are not scoped
 * (choudoufu refuses to parse a second one), and a list holding only empty
 * strings names nothing.
 */
function policyScopeIsSet(policy: BlockBody): boolean {
  const scopes = Array.isArray(policy["scope"]) ? (policy["scope"] as unknown[]) : [];
  if (scopes.length !== 1) return false;
  const s = scopes[0];
  if (typeof s !== "object" || s === null) return false;
  const lists = s as Record<string, unknown>;
  return ["services", "types", "regions"].some(
    (k) => Array.isArray(lists[k]) && (lists[k] as unknown[]).some((v) => typeof v === "string" && v !== ""),
  );
}

export const tf027: PostSynthCheck = {
  id: "TF027",
  description: "Live root's policy block sets undeclared_untagged = \"delete\" with no scope block naming a service, type or region, an unscoped purge of resources chant does not own",

  check(ctx: PostSynthContext): PostSynthDiagnostic[] {
    const diagnostics: PostSynthDiagnostic[] = [];
    const flagged = new Set<string>();

    for (const [name, entity] of ctx.entities) {
      if (entity.entityType !== LIVE_TYPE) continue;
      if (!isResourceDeclarable(entity)) continue;
      const props = entity.props as { root?: unknown; body?: unknown; mode?: unknown };
      if (props.mode !== "live") continue;
      const root = typeof props.root === "string" ? props.root : "";
      if (flagged.has(root)) continue;

      const body = (typeof props.body === "object" && props.body !== null ? props.body : {}) as BlockBody;
      const policy = policyBlockOf(body);
      if (!policy || policy["undeclared_untagged"] !== "delete") continue;
      if (policyScopeIsSet(policy)) continue;

      flagged.add(root);
      diagnostics.push({
        checkId: "TF027",
        severity: "error",
        message:
          `Root module "${root}"'s policy block sets undeclared_untagged = "delete" with no \`scope\` ` +
          "block inside the policy block that names a service, type or region, which is an unscoped " +
          "account-wide purge. chant never proposes deleting a resource it does not own, and neither " +
          "does an Op it generates. Add a scope block to the policy block (scope { services = [\"ec2\"] }), " +
          "or remove that setting, or narrow the estate's ownership answer (undeclared_tagged) instead of the account's.",
        entity: name,
        lexicon: "terraform",
      });
    }

    return diagnostics;
  },
};
