/**
 * WAW028: EBS Volume Not Encrypted
 *
 * Flags EBS volumes without Encrypted: true. The condition is the rule
 * description `ebsVolumeEncrypted` (packages/core/src/rule-description/aws/
 * ebs-volume-encrypted.ts), which also builds the Terraform rule TF036.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ebsVolumeEncrypted } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkEbsEncryption = cloudFormationCheck(ebsVolumeEncrypted, "WAW028");

export const waw028: PostSynthCheck = {
  id: "WAW028",
  description: "EBS volume is not encrypted — enable encryption at rest",
  check: checkEbsEncryption,
};
