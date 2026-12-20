/**
 * AZR019: SQL Server missing Transparent Data Encryption (TDE)
 *
 * Warns when a SQL Server database does not have TDE configured.
 * TDE provides encryption at rest for the entire database, backups,
 * and transaction log files.
 * The condition is the rule description `sqlDatabaseTdeResource`
 * (packages/core/src/rule-description/azure/sql-database-tde-resource.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlDatabaseTdeResource } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr019: PostSynthCheck = {
  id: "AZR019",
  description: "SQL Server database missing TDE — enable Transparent Data Encryption to protect data at rest",
  check: armCheck(sqlDatabaseTdeResource, "AZR019"),
};
