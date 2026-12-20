/**
 * A SQL database with no Transparent Data Encryption resource: AZR019 (ARM).
 *
 * A `Microsoft.Sql/servers/databases` passes when some
 * `Microsoft.Sql/servers/databases/transparentDataEncryption` is its child by
 * name (`<database>/...`). The child's own `state` is not read (#5681). The
 * Terraform port, TF309, is the description `sqlDatabaseTde`: azurerm states
 * TDE as one attribute.
 */
import { describeRule } from "../../rule-description";

export const sqlDatabaseTdeResource = describeRule({
  key: "azure/sql-database-tde-resource",
  cloud: "azure",
  require: { some: "tde" },
  faces: {
    arm: {
      id: "AZR019",
      description: "SQL Server database missing TDE — enable Transparent Data Encryption to protect data at rest",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Sql/servers/databases",
          attrs: { tde: { related: ["Microsoft.Sql/servers/databases/transparentDataEncryption"], by: { child: true }, attrs: {} } },
        },
      ],
      unknown: "pass",
      message: 'SQL database "{name}" does not have TDE configured — add transparentDataEncryption resource',
    },
  },
});
