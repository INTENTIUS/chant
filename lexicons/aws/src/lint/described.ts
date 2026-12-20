/**
 * The CloudFormation face of a rule description (#5679): the check a
 * description gives the aws lexicon, interpreted at run time.
 *
 * It runs the loop every hand-written WAW rule ran: each output parsed as a
 * CloudFormation template (`parseCFTemplate`), each resource in template
 * order, its `Properties` (or `{}`) as the root the face's paths read from.
 * An intrinsic (`Ref`, `Fn::*`) is an expression the rule does not evaluate;
 * the face's `unknown` says whether it passes or fails.
 *
 * A rule file keeps its literal `id` and `description` (the docs scanner and
 * the generated barrel read them) and the named function its test imports:
 *
 * ```ts
 * export const checkEbsEncryption = cloudFormationCheck(ebsVolumeEncrypted, "WAW028");
 * export const waw028: PostSynthCheck = { id: "WAW028", description: "...", check: checkEbsEncryption };
 * ```
 *
 * It lives outside `post-synth/` because it exports no check.
 */

import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { faceOf, runTemplateFace, validate, type RuleDescription, type Shape, type TemplateResource } from "@intentius/chant/rule-description";
import { isFullTierEnv, isIntrinsic, parseCFTemplate } from "./post-synth/cf-refs";

function* cloudFormationResources(ctx: PostSynthContext): Generator<TemplateResource> {
  for (const [, output] of ctx.outputs) {
    const template = parseCFTemplate(output);
    if (!template?.Resources) continue;
    for (const [logicalId, resource] of Object.entries(template.Resources)) {
      yield { type: resource.Type, name: logicalId, root: resource.Properties ?? {} };
    }
  }
}

/**
 * The CloudFormation check of `d`. `id` must be the face's id; a mismatch
 * throws at module load.
 *
 * `resources` replaces the face's resource shapes, for a rule whose types come
 * from the lexicon's own data (every taggable type, each with its own tag
 * property). A face with `fullTierLevel` reports at that level when the
 * build's environment is the full/production tier (`isFullTierEnv`).
 */
export function cloudFormationCheck(d: RuleDescription, id: string, resources?: Shape[]): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const declared = faceOf(d, "cloudformation", id);
  const face = resources ? { ...declared, resources } : declared;
  if (resources) validate({ ...d, faces: { ...d.faces, cloudformation: face } });
  return (ctx) => {
    const full = face.fullTierLevel !== undefined && isFullTierEnv(ctx.env);
    return runTemplateFace(d, face, cloudFormationResources(ctx), isIntrinsic).map((f) => ({ ...f, ...(full ? { severity: face.fullTierLevel! } : {}), lexicon: "aws" }));
  };
}
