/**
 * TF312: an Azure SQL server with no server auditing policy. The Terraform
 * port of AZR018, in the `azure` rule set (#5679), written by hand: in
 * azurerm the auditing policy is a separate resource,
 * `azurerm_mssql_server_extended_auditing_policy`, that names its server in
 * `server_id`, so the rule is a join.
 *
 * AZR018 matches an `auditingSettings` child by name and never reads its
 * state. TF312 follows `server_id` to the server and reads `enabled`
 * (default `true`): a server whose only policies set `enabled = false` fails.
 * The database-level `azurerm_mssql_database_extended_auditing_policy` is a
 * different scope and does not count, as it does not for AZR018.
 *
 * This module holds the catalog entry and the plan face; the source face is
 * `../lint/post-synth/tf312.ts`.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/mssql_server_extended_auditing_policy
 */

import type { PlanPolicy } from "@intentius/chant/plan-policy";
import { AZ_SEC } from "@intentius/chant/rule-description/authorities";
import { policy, warn, type PlanFinding, type TerraformPlan } from "../plan-policy";
import type { HandWrittenSetRule } from "../lint/rule-sets";
import { planLink } from "./links";

export const SQL_SERVER_AUDITING: HandWrittenSetRule = {
  id: "TF312",
  set: "azure",
  description: "Azure SQL server without an auditing policy",
  level: "warning",
  ports: ["AZR018"],
  catalog: {
    tier: "report-only",
    category: "security",
    title: "Azure SQL server without an auditing policy",
    remediation: "Add an `azurerm_mssql_server_extended_auditing_policy` whose `server_id` is the server's `id`, with `enabled` left at `true`.",
    authority: [AZ_SEC],
    relation: "extends",
  },
};

export const SERVER = "azurerm_mssql_server";
export const AUDIT = "azurerm_mssql_server_extended_auditing_policy";

/** How the policies that may name a server leave it. */
export type Audit = { state: "audited" } | { state: "off"; why: string } | { state: "unknown"; why: string[] };

/**
 * Combine the policies of one server. `linked` are the policies that name it,
 * with their `enabled` (true, false, or why unknown); `unresolved` are why
 * other policies could not be followed.
 */
export function auditOf(linked: Array<boolean | string>, unresolved: string[]): Audit {
  if (linked.includes(true)) return { state: "audited" };
  const unknown = [...linked.filter((e): e is string => typeof e === "string"), ...unresolved];
  if (unknown.length > 0) return { state: "unknown", why: unknown };
  return linked.length > 0 ? { state: "off", why: "its auditing policy sets `enabled = false`" } : { state: "off", why: "no `azurerm_mssql_server_extended_auditing_policy` names it in `server_id`" };
}

/** TF312 over a plan: the servers that exist after the plan applies. */
export const TF312: PlanPolicy<TerraformPlan> = policy("TF312", (plan) => {
  const out: PlanFinding[] = [];
  const policies = plan.resources(AUDIT).map((p) => {
    const link = planLink(plan, p, ["server_id"], SERVER);
    let enabled: boolean | string = true;
    if (!p.isKnown(["enabled"])) enabled = `\`${p.address}\` \`enabled\` is known only after apply`;
    else {
      const v = (p.raw.change as { after?: Record<string, unknown> } | undefined)?.after?.enabled;
      enabled = v !== false;
    }
    return { p, link, enabled };
  });
  for (const server of plan.resources(SERVER)) {
    const linked = policies.filter((x) => x.link.kind === "to" && x.link.targets.includes(server)).map((x) => x.enabled);
    const unresolved = policies.flatMap((x) => (x.link.kind === "unresolved" ? [`the \`server_id\` of ${x.p.address}: ${x.link.why}`] : []));
    const a = auditOf(linked, unresolved);
    if (a.state === "off") out.push(warn(`${server.address} plans a SQL server with no server auditing: ${a.why}. Add an auditing policy for it.`, server));
    else if (a.state === "unknown") out.push(warn(`Not determined at plan time: ${server.address}: ${a.why.join("; ")}, so TF312 cannot tell whether the server is audited. Make the value known at plan time.`, server));
  }
  return out;
});
