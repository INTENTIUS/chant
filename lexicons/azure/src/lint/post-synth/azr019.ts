/**
 * AZR019: SQL database with Transparent Data Encryption (TDE) disabled
 *
 * Warns when a SQL database has a transparentDataEncryption child with state
 * Disabled. TDE is on by default for new databases, so a database with no
 * such child passes. TDE provides encryption at rest for the entire database,
 * backups, and transaction log files.
 * The condition is the rule description `sqlDatabaseTdeResource`
 * (packages/core/src/rule-description/azure/sql-database-tde-resource.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlDatabaseTdeResource } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr019: PostSynthCheck = {
  id: "AZR019",
  description: "SQL database with Transparent Data Encryption disabled — keep TDE on to protect data at rest",
  check: armCheck(sqlDatabaseTdeResource, "AZR019"),
};
