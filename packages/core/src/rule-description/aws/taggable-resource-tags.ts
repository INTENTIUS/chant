/**
 * A taggable resource with no tags: WAW017 (CloudFormation).
 *
 * Which types are taggable, and the property each keeps its tags in (`Tags`,
 * `UserPoolTags`), is the aws lexicon's generated schema data, so the face
 * declares no resource types: the rule file passes one shape per taggable type
 * to `cloudFormationCheck`, each mapping `tags` to that type's property. Only
 * the key's presence counts: an expression or an empty value is a tag.
 */
import { describeRule } from "../../rule-description";

export const taggableResourceTags = describeRule({
  key: "aws/taggable-resource-tags",
  cloud: "aws",
  require: { attr: "tags", op: "exists" },
  faces: {
    cloudformation: {
      id: "WAW017",
      description: "Missing tags on taggable resource — suggests adding tags for cost allocation and compliance",
      level: "warning",
      resources: [],
      unknown: "pass",
      message: 'Resource "{name}" ({type}) supports tagging but has no Tags — consider adding tags for cost allocation and compliance',
    },
  },
});
