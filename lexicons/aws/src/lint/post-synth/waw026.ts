/**
 * WAW026: SQS Queue Not Encrypted
 *
 * Flags SQS queues without SqsManagedSseEnabled or KmsMasterKeyId.
 *
 * The condition is the rule description `sqsQueueEncrypted`
 * (packages/core/src/rule-description/aws/sqs-queue-encrypted.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqsQueueEncrypted } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkSqsEncryption = cloudFormationCheck(sqsQueueEncrypted, "WAW026");

export const waw026: PostSynthCheck = {
  id: "WAW026",
  description: "SQS queue is not encrypted — enable SqsManagedSseEnabled or set KmsMasterKeyId",
  check: checkSqsEncryption,
};
