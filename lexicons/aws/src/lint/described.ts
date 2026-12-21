/**
 * The CloudFormation face of a rule description (#5679): the check a
 * description gives the aws lexicon, interpreted at run time.
 *
 * It runs the loop every hand-written WAW rule ran: each output parsed as a
 * CloudFormation template (`parseCFTemplate`), each resource in template
 * order, its `Properties` (or `{}`) as the root the face's paths read from.
 * An intrinsic (`Ref`, `Fn::*`) is an expression the rule does not evaluate;
 * the face's `unknown` says whether it passes or fails. A value refers to a
 * resource when a `Ref` or `Fn::GetAtt` anywhere in it names the resource's
 * logical id (`findResourceRefs`); the `Outputs` section is one entry of type
 * `output`, so a relation over every resource counts an output that names one.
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
import {
  faceOf,
  OUTPUTS_TYPE,
  runTemplateOutputs,
  validate,
  type RuleDescription,
  type Shape,
  type TemplateOutput,
  type TemplateReader,
  type TemplateResource,
} from "@intentius/chant/rule-description";
import { findResourceRefs, isFullTierEnv, isIntrinsic, parseCFTemplate, type CFResource } from "./post-synth/cf-refs";

function* cloudFormationOutputs(ctx: PostSynthContext): Generator<TemplateOutput> {
  for (const [name, output] of ctx.outputs) {
    const template = parseCFTemplate(output);
    if (!template?.Resources) continue;
    const resources: TemplateResource[] = Object.entries(template.Resources).map(([logicalId, resource]) => {
      // A resource that is not an object (a malformed template) has no type and no properties.
      const r = resource !== null && typeof resource === "object" ? resource : ({} as CFResource);
      return { type: r.Type, name: logicalId, root: r.Properties ?? {}, document: r };
    });
    if (template.Outputs !== undefined) resources.push({ type: OUTPUTS_TYPE, name: "Outputs", root: template.Outputs, subject: false });
    yield { name, resources, text: typeof output === "string" ? output : output.primary };
  }
}

/** CloudFormation references: a `Ref` or `Fn::GetAtt` naming the logical id. */
export const cloudFormationReader: TemplateReader = {
  isExpression: isIntrinsic,
  refersTo(value, target, unique) {
    const refs = findResourceRefs(value);
    return refs.has(target.name) && (!unique || refs.size === 1);
  },
  child() {
    throw new Error("rule description: CloudFormation has no child resources");
  },
  references: (value) => [...findResourceRefs(value)],
};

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
    return runTemplateOutputs(d, face, cloudFormationOutputs(ctx), cloudFormationReader).map((f) => ({ ...f, ...(full ? { severity: face.fullTierLevel! } : {}), lexicon: "aws" }));
  };
}
