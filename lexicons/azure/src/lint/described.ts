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
 * A text refers to a resource when it names it: `'name'` inside an expression
 * such as `resourceId(...)`, a trailing `/name`, or the name itself. A
 * resource is a child of another when its name is the parent's name, `/`, and
 * more. The `outputs` section is one entry of type `output`.
 *
 * It lives outside `post-synth/` because it exports no check.
 */

import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import {
  faceOf,
  OUTPUTS_TYPE,
  runTemplateOutputs,
  type RuleDescription,
  type TemplateOutput,
  type TemplateReader,
  type TemplateResource,
} from "@intentius/chant/rule-description";
import { isBracketExpression, parseArmTemplate, type ArmResource } from "./post-synth/arm-refs";

function* armOutputs(ctx: PostSynthContext): Generator<TemplateOutput> {
  for (const [key, output] of ctx.outputs) {
    const template = parseArmTemplate(output);
    if (!template?.resources || !Array.isArray(template.resources)) continue;
    const resources: TemplateResource[] = template.resources.map((resource: ArmResource) => {
      // A resource that is not an object (a malformed template) has no type and no name.
      const r = resource !== null && typeof resource === "object" ? resource : ({} as ArmResource);
      const name = typeof r.name === "string" ? r.name : String(r.name);
      return { type: r.type, name, root: r };
    });
    if (template.outputs !== undefined) resources.push({ type: OUTPUTS_TYPE, name: "outputs", root: template.outputs, subject: false });
    yield { name: key, resources, text: typeof output === "string" ? output : output.primary };
  }
}

/** ARM references: a text that names the resource. */
export const armReader: TemplateReader = {
  isExpression: isBracketExpression,
  refersTo(value, target, unique) {
    if (unique) throw new Error("rule description: ARM does not resolve a reference to one name only");
    if (typeof value !== "string") return false;
    return value.includes(`'${target.name}'`) || value.endsWith(`/${target.name}`) || value === target.name;
  },
  child(resource, parent) {
    return resource.name.startsWith(`${parent.name}/`);
  },
};

/** The ARM check of `d`. `id` must be the face's id; a mismatch throws at module load. */
export function armCheck(d: RuleDescription, id: string): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const face = faceOf(d, "arm", id);
  return (ctx) => runTemplateOutputs(d, face, armOutputs(ctx), armReader).map((f) => ({ ...f, lexicon: "azure" }));
}
