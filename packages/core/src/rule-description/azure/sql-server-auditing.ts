/**
 * A SQL server with no auditing turned on: AZR018 (ARM).
 *
 * A `Microsoft.Sql/servers` passes when some
 * `Microsoft.Sql/servers/auditingSettings` that is its child by name
 * (`<server>/...`) has `state: "Enabled"` (any case). Settings with
 * `state: "Disabled"` do not count. A child whose name, or the server's, is
 * an expression may be the server's: when such settings have `Enabled` or an
 * expression for their state, the server is not judged.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.sql/servers/auditingsettings
 * (`state`: `Disabled` or `Enabled`, required)
 */
import { describeRule } from "../../rule-description";

export const sqlServerAuditing = describeRule({
  key: "azure/sql-server-auditing",
  cloud: "azure",
  require: { some: "auditingSettings", where: { attr: "state", op: "equals_ignore_case", value: "Enabled" } },
  faces: {
    arm: {
      id: "AZR018",
      description: "SQL Server missing auditing — enable auditing for compliance and threat detection",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Sql/servers",
          attrs: {
            auditingSettings: {
              related: ["Microsoft.Sql/servers/auditingSettings"],
              by: { child: true },
              attrs: { state: "properties.state" },
              expressionContainersAsAbsent: true,
            },
          },
        },
      ],
      unknown: "pass",
      message: 'SQL Server "{name}" does not have auditing enabled — add a Microsoft.Sql/servers/auditingSettings resource with state "Enabled"',
    },
  },
});
