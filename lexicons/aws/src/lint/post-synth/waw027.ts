/**
 * WAW027: DynamoDB Missing Point-in-Time Recovery
 *
 * Flags DynamoDB tables without PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled.
 *
 * The condition is the rule description `dynamodbPointInTimeRecovery`
 * (packages/core/src/rule-description/aws/dynamodb-point-in-time-recovery.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { dynamodbPointInTimeRecovery } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkDynamoDbPitr = cloudFormationCheck(dynamodbPointInTimeRecovery, "WAW027");

export const waw027: PostSynthCheck = {
  id: "WAW027",
  description: "DynamoDB table does not have point-in-time recovery enabled",
  check: checkDynamoDbPitr,
};
