/**
 * The Config Connector face of a rule description (#5679): the check a
 * description gives the gcp lexicon, interpreted at run time.
 *
 * It runs the loop every hand-written WGC rule that reads `spec` ran: each
 * string output split into manifests (`parseGcpManifests`), each manifest in
 * order, matched on `kind`, skipped when it has no `spec` (unless the face
 * sets `requireSpec: false`), with `spec` as the root the face's paths read
 * from and `metadata.name` as the entity. Config Connector YAML has no
 * expression language, so nothing reads as unknown.
 *
 * It lives outside `post-synth/` because it exports no check.
 */

import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { faceOf, runTemplateFace, type RuleDescription, type TemplateFace, type TemplateResource } from "@intentius/chant/rule-description";
import { getResourceName, getSpec, parseGcpManifests } from "./post-synth/gcp-helpers";

function* configConnectorResources(ctx: PostSynthContext, face: TemplateFace): Generator<TemplateResource> {
  for (const [, output] of ctx.outputs) {
    if (typeof output !== "string") continue;
    for (const manifest of parseGcpManifests(output)) {
      if (typeof manifest.kind !== "string") continue;
      const spec = getSpec(manifest);
      if (!spec && face.requireSpec !== false) continue;
      yield { type: manifest.kind, name: getResourceName(manifest), root: spec ?? {} };
    }
  }
}

const NO_EXPRESSIONS = (): boolean => false;

/** The Config Connector check of `d`. `id` must be the face's id; a mismatch throws at module load. */
export function configConnectorCheck(d: RuleDescription, id: string): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const face = faceOf(d, "kcc", id);
  return (ctx) => runTemplateFace(d, face, configConnectorResources(ctx, face), NO_EXPRESSIONS).map((f) => ({ ...f, lexicon: "gcp" }));
}
