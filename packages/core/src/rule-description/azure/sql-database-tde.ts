/**
 * An Azure SQL database with Transparent Data Encryption turned off: TF309
 * (Terraform, azure set), a port of AZR019. azurerm states TDE as one
 * attribute, `transparent_data_encryption_enabled` on `azurerm_mssql_database`,
 * default `true`, so only an explicit `false` fails, as AZR019 fails only a
 * `transparentDataEncryption` child that is `Disabled`.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/mssql_database#transparent_data_encryption_enabled
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

export const sqlDatabaseTde = describeRule({
  key: "azure/sql-database-tde",
  cloud: "azure",
  types: { tde: "bool" },
  require: { not: { attr: "tde", op: "is_false" } },
  faces: {
    terraform: {
      id: "TF309",
      description: "Azure SQL database with Transparent Data Encryption off",
      level: "warning",
      resources: [{ type: "azurerm_mssql_database", attrs: { tde: "transparent_data_encryption_enabled" }, defaults: { tde: true }, computed: ["tde"] }],
      message: "sets `transparent_data_encryption_enabled = false`, so the database, its backups and logs are not encrypted at rest. Remove it (the default is `true`).",
      notDetermined: "TF309 does not evaluate expressions, so it cannot tell whether Transparent Data Encryption is on.",
      plan: {
        message: "plans `transparent_data_encryption_enabled = false`, so the database, its backups and logs are not encrypted at rest. Remove it (the default is `true`).",
        notDetermined: "so TF309 cannot tell whether Transparent Data Encryption is on. Make the value known at plan time.",
      },
      set: "azure",
      ports: ["AZR019"],
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Azure SQL database with Transparent Data Encryption off",
        remediation: "Remove `transparent_data_encryption_enabled = false` from the `azurerm_mssql_database`.",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
