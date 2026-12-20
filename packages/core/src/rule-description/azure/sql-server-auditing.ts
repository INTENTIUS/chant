/**
 * A SQL server with no auditing settings: AZR018 (ARM).
 *
 * A `Microsoft.Sql/servers` passes when some
 * `Microsoft.Sql/servers/auditingSettings` is its child by name
 * (`<server>/...`). The settings' own `state` is not read (#5681).
 */
import { describeRule } from "../../rule-description";

export const sqlServerAuditing = describeRule({
  key: "azure/sql-server-auditing",
  cloud: "azure",
  require: { some: "auditingSettings" },
  faces: {
    arm: {
      id: "AZR018",
      description: "SQL Server missing auditing — enable auditing for compliance and threat detection",
      level: "warning",
      resources: [
        { type: "Microsoft.Sql/servers", attrs: { auditingSettings: { related: ["Microsoft.Sql/servers/auditingSettings"], by: { child: true }, attrs: {} } } },
      ],
      unknown: "pass",
      message: 'SQL Server "{name}" does not have auditing configured — add a Microsoft.Sql/servers/auditingSettings resource',
    },
  },
});
