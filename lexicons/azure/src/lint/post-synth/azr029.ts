/**
 * AZR029: Managed disk missing encryption
 *
 * Warns when a managed disk resource does not have encryption
 * configured. Encryption at rest protects data on managed disks
 * against unauthorized access.
 * The condition is the rule description `managedDiskEncryption` (packages/core/src/rule-description/
 * azure/managed-disk-encryption.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { managedDiskEncryption } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr029: PostSynthCheck = {
  id: "AZR029",
  description: "Managed disk missing encryption — enable encryption to protect data at rest",
  check: armCheck(managedDiskEncryption, "AZR029"),
};
