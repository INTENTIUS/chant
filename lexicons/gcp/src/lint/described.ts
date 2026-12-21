/**
 * The Config Connector face of a rule description (#5679): the check a
 * description gives the gcp lexicon, interpreted at run time.
 *
 * It runs the loop every hand-written WGC rule that reads `spec` ran: each
 * string output split into manifests (`parseGcpManifests`), each manifest in
 * order, matched on `kind`, skipped when it has no `spec` (unless the face
 * sets `requireSpec: false`), with `spec` as the root the face's paths read
 * from and `metadata.name` as the entity. Config Connector YAML has no
 * expression language, so nothing reads as unknown. A value refers to a
 * resource when a `{ name: ... }` mapping in it names the resource's
 * `metadata.name`. Relations range over every manifest of the output, judged
 * or not.
 *
 * It lives outside `post-synth/` because it exports no check.
 */

import type { PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { faceOf, runTemplateOutputs, type RuleDescription, type TemplateFace, type TemplateOutput, type TemplateReader, type TemplateResource } from "@intentius/chant/rule-description";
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

function configConnectorOutputs(ctx: PostSynthContext, face: TemplateFace, documents: ConfigConnectorOptions["documents"]): TemplateOutput[] {
  const out: TemplateOutput[] = [];
  for (const [name, output] of ctx.outputs) {
    if (typeof output !== "string") continue;
    const resources: TemplateResource[] = [];
    for (const manifest of documents === "as-written" ? asWritten(output) : parseGcpManifests(output)) {
      const spec = getSpec(manifest);
      const subject = typeof manifest.kind === "string" && (spec !== undefined || face.requireSpec === false);
      resources.push({ type: manifest.kind as string, name: getResourceName(manifest), root: spec ?? {}, document: manifest, subject });
    }
    out.push({ name, resources, text: output });
  }
  return out;
}

/** The names of Config Connector references (`{ name: ... }`) anywhere in a value. */
function referenceNames(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => referenceNames(v, out));
  else if (value !== null && typeof value === "object") {
    const name = (value as Record<string, unknown>).name;
    if (typeof name === "string") out.add(name);
    Object.values(value).forEach((v) => referenceNames(v, out));
  }
  return out;
}

/** Config Connector references: a `{ name: ... }` mapping naming the resource's `metadata.name`. Nothing is an expression. */
export const configConnectorReader: TemplateReader = {
  isExpression: () => false,
  refersTo(value, target, unique) {
    const names = referenceNames(value);
    return names.has(target.name) && (!unique || names.size === 1);
  },
  child() {
    throw new Error("rule description: Config Connector has no child resources");
  },
  references: (value) => [...referenceNames(value)],
};

/** The Config Connector check of `d`. `id` must be the face's id; a mismatch throws at module load. */
export function configConnectorCheck(d: RuleDescription, id: string, options: ConfigConnectorOptions = {}): (ctx: PostSynthContext) => PostSynthDiagnostic[] {
  const face = faceOf(d, "kcc", id);
  return (ctx) => runTemplateOutputs(d, face, configConnectorOutputs(ctx, face, options.documents), configConnectorReader).map((f) => ({ ...f, lexicon: "gcp" }));
}
