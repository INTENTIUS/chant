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
import { parseYAML } from "@intentius/chant/yaml";
import { getResourceName, getSpec, parseGcpManifests, type GcpManifest } from "./post-synth/gcp-helpers";

/** How {@link configConnectorCheck} reads an output's documents. */
export interface ConfigConnectorOptions {
  /**
   * `"trimmed"` (the default): each document between `---` lines is trimmed
   * and parsed, and one that does not parse, or is not a mapping, is skipped
   * (`parseGcpManifests`). `"as-written"`: each non-blank document is parsed
   * as it stands, untrimmed, and one that does not parse stops the check with
   * the parser's error. WGC101 has always read its documents this way.
   */
  documents?: "trimmed" | "as-written";
}

function* asWritten(output: string): Generator<GcpManifest> {
  for (const text of output.split(/^---\s*$/m)) {
    if (text.trim().length === 0) continue;
    const doc = parseYAML(text) as unknown;
    if (doc) yield doc as GcpManifest;
  }
}

function* configConnectorResources(ctx: PostSynthContext, face: TemplateFace, documents: ConfigConnectorOptions["documents"]): Generator<TemplateResource> {
  for (const [, output] of ctx.outputs) {
    if (typeof output !== "string") continue;
    for (const manifest of documents === "as-written" ? asWritten(output) : parseGcpManifests(output)) {
      if (typeof manifest.kind !== "string") continue;
      const spec = getSpec(manifest);
      if (!spec && face.requireSpec !== false) continue;
      yield { type: manifest.kind, name: getResourceName(manifest), root: spec ?? {} };
    }
  }
}

const NO_EXPRESSIONS = (): boolean => false;

/** The Config Connector check of `d`. `id` must be the face's id; a mismatch throws at module load. */
export function configConnectorCheck(d: RuleDescription, id: string, options: ConfigConnectorOptions = {}): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const face = faceOf(d, "kcc", id);
  return (ctx) =>
    runTemplateFace(d, face, configConnectorResources(ctx, face, options.documents), NO_EXPRESSIONS).map((f) => ({ ...f, lexicon: "gcp" }));
}
