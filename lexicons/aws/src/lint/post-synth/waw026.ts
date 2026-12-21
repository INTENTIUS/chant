/**
 * WAW026: SQS Queue Not Encrypted
 *
 * Flags SQS queues that set SqsManagedSseEnabled: false with no KmsMasterKeyId.
 * A queue that sets neither is encrypted with SSE-SQS by default.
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
  description: "SQS queue turns server-side encryption off — remove SqsManagedSseEnabled: false or set KmsMasterKeyId",
  check: checkSqsEncryption,
};
