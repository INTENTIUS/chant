/**
 * WAW025: SNS Topic Not Encrypted
 *
 * Flags SNS topics without KmsMasterKeyId.
 *
 * The condition is the rule description `snsTopicEncrypted`
 * (packages/core/src/rule-description/aws/sns-topic-encrypted.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { snsTopicEncrypted } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkSnsEncryption = cloudFormationCheck(snsTopicEncrypted, "WAW025");

export const waw025: PostSynthCheck = {
  id: "WAW025",
  description: "SNS topic is not encrypted — add KmsMasterKeyId for encryption at rest",
  check: checkSnsEncryption,
};
