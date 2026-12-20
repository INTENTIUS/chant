/**
 * The source checks of the `checkov` rule set (#5679): one post-synth check
 * per converted Checkov rule that ships, built from its rule description.
 * Off until a person turns the set on (`lint.presets.terraform: "checkov"`).
 * The plan side is `@intentius/chant-lexicon-terraform/plan-rules/checkov`.
 *
 * They are kept out of `lint/post-synth/`, whose files are one hand-written
 * rule each, and joined to the barrel by the plugin's `postSynthChecks()`.
 */
import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { terraformSourceCheck } from "../described/source";
import { checkovRules } from "./index";

export const checkovChecks: PostSynthCheck[] = checkovRules.map((r) => {
  const face = r.description.faces.terraform!;
  return {
    id: face.id,
    description: face.description,
    auditOptIn: true,
    ruleSet: "checkov",
    check: terraformSourceCheck(r.description, face.id),
  };
});
