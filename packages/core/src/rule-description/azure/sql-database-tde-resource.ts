/**
 * A SQL database with Transparent Data Encryption turned off: AZR019 (ARM).
 *
 * TDE is on for every new Azure SQL database, so a database with no
 * `Microsoft.Sql/servers/databases/transparentDataEncryption` child passes. It
 * fails when such a child by name (`<database>/...`) has `state` (or, in API
 * version 2014-04-01, `status`) `Disabled`, any case. A child whose name, or
 * the database's, is an expression may be the database's: when it says
 * `Disabled`, or its state is an expression, the database is not judged.
 *
 * TF309 (`sqlDatabaseTde`) judges the same condition in Terraform, where
 * azurerm states TDE as one attribute; a relation cannot have a Terraform
 * face, so the two are separate descriptions.
 *
 * https://learn.microsoft.com/en-us/azure/azure-sql/database/transparent-data-encryption-tde-overview
 * ("By default, TDE is enabled for all newly deployed databases in Azure SQL Database")
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.sql/servers/databases/transparentdataencryption
 * (`state`: `Disabled` or `Enabled`)
 */
import { describeRule } from "../../rule-description";

export const sqlDatabaseTdeResource = describeRule({
  key: "azure/sql-database-tde-resource",
  cloud: "azure",
  require: {
    none: "tde",
    where: {
      any: [
        { attr: "state", op: "equals_ignore_case", value: "Disabled" },
        { attr: "status", op: "equals_ignore_case", value: "Disabled" },
      ],
    },
  },
  faces: {
    arm: {
      id: "AZR019",
      description: "SQL database with Transparent Data Encryption disabled — keep TDE on to protect data at rest",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Sql/servers/databases",
          attrs: {
            tde: {
              related: ["Microsoft.Sql/servers/databases/transparentDataEncryption"],
              by: { child: true },
              attrs: { state: "properties.state", status: "properties.status" },
              expressionContainersAsAbsent: true,
            },
          },
        },
      ],
      unknown: "pass",
      message: 'SQL database "{name}" has Transparent Data Encryption disabled — set its transparentDataEncryption state to "Enabled", or remove the resource (TDE is on by default)',
    },
  },
});
