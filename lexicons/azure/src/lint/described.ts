/**
 * The ARM face of a rule description (#5679): the check a description gives
 * the azure lexicon, interpreted at run time.
 *
 * It runs the loop every hand-written AZR rule ran: each output parsed as an
 * ARM template (`parseArmTemplate`), each top-level resource in order, the
 * resource object as the root the face's paths read from (`properties.x`,
 * `identity.type`). A bracket expression (`[parameters('x')]`) is an
 * expression the rule does not evaluate; the face's `unknown` says whether it
 * passes or fails.
 *
 * It lives outside `post-synth/` because it exports no check.
 */

import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { faceOf, runTemplateFace, type RuleDescription, type TemplateResource } from "@intentius/chant/rule-description";
import { isBracketExpression, parseArmTemplate } from "./post-synth/arm-refs";

function* armResources(ctx: PostSynthContext): Generator<TemplateResource> {
  for (const [, output] of ctx.outputs) {
    const template = parseArmTemplate(output);
    if (!template?.resources || !Array.isArray(template.resources)) continue;
    for (const resource of template.resources) {
      const name = typeof resource.name === "string" ? resource.name : String(resource.name);
      yield { type: resource.type, name, root: resource };
    }
  }
}

/** The ARM check of `d`. `id` must be the face's id; a mismatch throws at module load. */
export function armCheck(d: RuleDescription, id: string): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const face = faceOf(d, "arm", id);
  return (ctx) => runTemplateFace(d, face, armResources(ctx), isBracketExpression).map((f) => ({ ...f, lexicon: "azure" }));
}
