/**
 * WGC108: SQLInstance missing backup configuration
 *
 * The condition is the rule description `sqlBackupEnabled`
 * (packages/core/src/rule-description/gcp/sql-backup-enabled.ts), which also builds the Terraform rule TF404.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlBackupEnabled } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc108: PostSynthCheck = {
  id: "WGC108",
  description: "SQLInstance without backup configuration enabled",
  check: configConnectorCheck(sqlBackupEnabled, "WGC108"),
};
