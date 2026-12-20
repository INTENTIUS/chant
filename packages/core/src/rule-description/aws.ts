/**
 * The aws rule descriptions (#5679). `@intentius/chant/rule-description/aws`.
 * Add a moved rule's description here; the terraform lexicon builds its
 * `aws` rule set from every description in {@link awsRules} that has a
 * Terraform face in that set.
 */
import type { RuleDescription } from "../rule-description";
import { ebsVolumeEncrypted } from "./aws/ebs-volume-encrypted";
import { kmsKeyRotation } from "./aws/kms-key-rotation";
import { rdsPubliclyAccessible } from "./aws/rds-publicly-accessible";

export { ebsVolumeEncrypted, kmsKeyRotation, rdsPubliclyAccessible };

export const awsRules: readonly RuleDescription[] = [ebsVolumeEncrypted, rdsPubliclyAccessible, kmsKeyRotation];
