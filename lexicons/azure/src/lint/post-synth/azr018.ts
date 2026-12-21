/**
 * AZR018: SQL Server missing auditing
 *
 * Warns when a SQL Server has no auditingSettings child with state Enabled.
 * Azure SQL auditing tracks database events and writes them
 * to an audit log, helping meet compliance requirements.
 * The condition is the rule description `sqlServerAuditing`
 * (packages/core/src/rule-description/azure/sql-server-auditing.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlServerAuditing } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr018: PostSynthCheck = {
  id: "AZR018",
  description: "SQL Server missing auditing — enable auditing for compliance and threat detection",
  check: armCheck(sqlServerAuditing, "AZR018"),
};
