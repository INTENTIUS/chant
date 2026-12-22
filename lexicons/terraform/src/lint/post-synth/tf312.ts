/**
 * TF312: Azure SQL server without an auditing policy. The Terraform port of
 * AZR018, in the `azure` rule set (#5679), written by hand.
 *
 * The condition, the catalog entry and the plan face are in
 * `../../hand-written/sql-server-auditing.ts`. This is the source face: each
 * `azurerm_mssql_server` is matched with the
 * `azurerm_mssql_server_extended_auditing_policy` blocks of the same module
 * whose `server_id` names it (`azurerm_mssql_server.<name>.id`, or a literal
 * id ending in the server's literal `name`). A `server_id` from a variable, a
 * module or a data source cannot be followed, so a server with no policy of
 * its own is then `Not determined`.
 *
 * Off until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { scopeOfKey } from "../../hcl/portable/parse";
import { attr } from "../../hcl/value";
import { AUDIT, auditOf, SERVER, SQL_SERVER_AUDITING } from "../../hand-written/sql-server-auditing";
import { resourcesOfType } from "./flat-attributes";
import { linksTo, sourceLink } from "./links";

function enabledOf(body: Record<string, unknown>, address: string): boolean | string {
  const a = attr(body, "enabled");
  if (a.kind === "absent") return true;
  if (a.kind === "literal") {
    if (a.value === false || a.value === "false") return false;
    if (a.value === true || a.value === "true") return true;
    return `\`${address}\` \`enabled\` is not a bool`;
  }
  return `\`${address}\` \`enabled\` is an expression (${a.refs?.[0] ?? String(a.raw)})`;
}

export const tf312: PostSynthCheck = {
  id: "TF312",
  description: SQL_SERVER_AUDITING.description,
  auditOptIn: true,
  ruleSet: "azure",

  check(ctx: PostSynthContext): PostSynthDiagnostic[] {
    const out: PostSynthDiagnostic[] = [];
    const policies = resourcesOfType(ctx, AUDIT).map((p) => ({
      scope: scopeOfKey(p.key),
      address: p.address,
      link: sourceLink(p.body, "server_id", SERVER),
      enabled: enabledOf(p.body, p.address),
    }));
    for (const server of resourcesOfType(ctx, SERVER)) {
      const scope = scopeOfKey(server.key);
      const mine = policies.filter((p) => p.scope === scope);
      const linked = mine.filter((p) => linksTo(p.link, server)).map((p) => p.enabled);
      const unresolved = mine.flatMap((p) => (p.link.kind === "unresolved" ? [`the \`server_id\` of ${p.address}: ${p.link.why}`] : []));
      const a = auditOf(linked, unresolved);
      if (a.state === "off") {
        out.push({
          checkId: "TF312",
          severity: SQL_SERVER_AUDITING.level,
          message: `"${server.address}" has no server auditing: ${a.why}. Add an \`azurerm_mssql_server_extended_auditing_policy\` for it.`,
          entity: server.key,
          lexicon: "terraform",
        });
      } else if (a.state === "unknown") {
        out.push({
          checkId: "TF312",
          severity: "info",
          message: `Not determined: "${server.address}" ${a.why[0]}${a.why.length > 1 ? ` (and ${a.why.length - 1} more)` : ""}. TF312 does not evaluate expressions, so it cannot tell whether the server is audited.`,
          entity: server.key,
          lexicon: "terraform",
        });
      }
    }
    return out;
  },
};
