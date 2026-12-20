/**
 * WAW021: RDS Storage Not Encrypted
 *
 * Flags RDS instances and clusters without StorageEncrypted: true.
 *
 * The condition is the rule description `rdsStorageEncrypted`
 * (packages/core/src/rule-description/aws/rds-storage-encrypted.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsStorageEncrypted } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkRdsEncryption = cloudFormationCheck(rdsStorageEncrypted, "WAW021");

export const waw021: PostSynthCheck = {
  id: "WAW021",
  description: "RDS instance or cluster storage is not encrypted — enable encryption at rest",
  check: checkRdsEncryption,
};
