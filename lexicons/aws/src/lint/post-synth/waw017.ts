/**
 * WAW017: Missing Tags on Taggable Resource
 *
 * Flags taggable resources that have no Tags property set.
 * Encourages adding tags for cost allocation and compliance.
 *
 * The condition is the rule description `taggableResourceTags`
 * (packages/core/src/rule-description/aws/taggable-resource-tags.ts). The
 * taggable types, and the property each keeps its tags in, come from the
 * lexicon's generated data.
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { taggableResourceTags } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";
import { loadTaggableResources, tagPlacementFor } from "../../taggable";

/**
 * Core detection logic — exported for direct testing with synthetic data.
 */
export function checkMissingTags(
  ctx: PostSynthContext,
  taggable: Set<string>,
): PostSynthDiagnostic[] {
  const shapes = [...taggable].map((type) => ({ type, attrs: { tags: tagPlacementFor(type)?.property ?? "Tags" }, expressionContainersAsAbsent: true }));
  return cloudFormationCheck(taggableResourceTags, "WAW017", shapes)(ctx);
}

export const waw017: PostSynthCheck = {
  id: "WAW017",
  description: "Missing tags on taggable resource — suggests adding tags for cost allocation and compliance",

  check(ctx: PostSynthContext): PostSynthDiagnostic[] {
    return checkMissingTags(ctx, loadTaggableResources());
  },
};
