/**
 * TF208: ECR repository does not scan images on push. The Terraform port of WAW053, in the `aws` rule set (#5679).
 *
 * Built from the rule description `ecrScanOnPush` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW053 and the
 * plan rule `TF208` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 *
 * As WAW053 does, a repository is not judged when an
 * `aws_ecr_registry_scanning_configuration` for its Region scans every
 * repository (#5692). This file adds the one reading a description cannot
 * state: which scanning configurations are for the repository's Region. A
 * registry is one per account and Region, so a configuration relates when it
 * is in the same root, on the same `provider` and with the same `region`, as
 * written. One whose `region` differs and is an expression may relate.
 */

import type { PostSynthCheck, PostSynthContext } from "@intentius/chant/lint/post-synth";
import { ecrScanOnPush } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";
import type { TerraformBlock } from "./blocks";
import { resourcesOfType } from "./flat-attributes";

const asWritten = (v: unknown): string => JSON.stringify(v ?? null);
const isExpression = (v: unknown): boolean => typeof v === "string" && v.includes("${");

/** The blocks of `types` on the same provider configuration and Region as `block`, and those that may be. */
function sameRegion(types: string[], block: TerraformBlock, ctx: PostSynthContext): { blocks: TerraformBlock[]; maybe: TerraformBlock[] } {
  const blocks: TerraformBlock[] = [];
  const maybe: TerraformBlock[] = [];
  for (const b of types.flatMap((t) => resourcesOfType(ctx, t))) {
    if (b.root !== block.root || asWritten(b.body.provider) !== asWritten(block.body.provider)) continue;
    if (asWritten(b.body.region) === asWritten(block.body.region)) blocks.push(b);
    else if (isExpression(b.body.region) || isExpression(block.body.region)) maybe.push(b);
  }
  return { blocks, maybe };
}

export const tf208: PostSynthCheck = {
  id: "TF208",
  description: "ECR repository does not scan images on push",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(ecrScanOnPush, "TF208", { related: sameRegion }),
};
