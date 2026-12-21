/**
 * WAW054: ECR Tag Mutability Not Immutable
 *
 * Flags ECR repositories without ImageTagMutability: IMMUTABLE, or
 * IMMUTABLE_WITH_EXCLUSION with no filter of only `*` — mutable tags
 * let a previously deployed/scanned/signed tag (e.g. "prod") silently point at
 * different image content later.
 *
 * The condition is the rule description `ecrTagImmutability`
 * (packages/core/src/rule-description/aws/ecr-tag-immutability.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ecrTagImmutability } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkEcrTagImmutability = cloudFormationCheck(ecrTagImmutability, "WAW054");

export const waw054: PostSynthCheck = {
  id: "WAW054",
  description: "ECR repository does not have immutable image tags",
  check: checkEcrTagImmutability,
};
