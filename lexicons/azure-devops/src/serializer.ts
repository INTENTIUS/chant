/**
 * The azure-devops serializer: a build's one `Pipeline` as the YAML file
 * Azure Pipelines reads.
 *
 * The top-level keys come out in the order Microsoft's schema lists them,
 * whatever order they were declared in, and each value as declared. The
 * header's lines are written as comments above them. The text comes from
 * {@link emitPipelineYAML}, the same emitter the generators use, so a
 * declared pipeline and a generated one with the same data are the same
 * bytes.
 */

import type { Declarable } from "@intentius/chant/declarable";
import type { Serializer } from "@intentius/chant/serializer";
import { emitYAML } from "@intentius/chant/yaml";
import { pipelineProps, type PipelineProps } from "./resources";

/** The top-level keys, in the order they are written. */
export const PIPELINE_KEYS = ["trigger", "pr", "schedules", "variables", "pool", "resources", "stages", "jobs", "steps"] as const;

/** Comment lines from a header: each line kept as written, `# ` put before one that is not a comment. */
export function commentLines(header: string): string {
  return header
    .replace(/\n+$/, "")
    .split("\n")
    .map((l) => (l.startsWith("#") ? l : l === "" ? "#" : `# ${l}`))
    .join("\n");
}

/** A pipeline document as YAML: the header's comment lines and a blank line, then the keys in {@link PIPELINE_KEYS} order. */
export function emitPipelineYAML(doc: Omit<PipelineProps, "header">, header?: string): string {
  const body: Record<string, unknown> = {};
  for (const key of PIPELINE_KEYS) {
    const v = (doc as Record<string, unknown>)[key];
    if (v !== undefined) body[key] = v;
  }
  const yaml = Object.keys(body).length > 0 ? emitYAML(body, 0).replace(/^\n/, "").trimEnd() : "{}";
  return header !== undefined && header !== "" ? `${commentLines(header)}\n\n${yaml}\n` : `${yaml}\n`;
}

export const azureDevOpsSerializer: Serializer = {
  name: "azure-devops",
  rulePrefix: "ADO",
  serialize(entities: Map<string, Declarable>): string {
    const pipelines = [...entities].map(([name, e]) => [name, pipelineProps(e)] as const).filter((p): p is readonly [string, PipelineProps] => p[1] !== undefined);
    if (pipelines.length === 0) return "{}\n";
    if (pipelines.length > 1) {
      throw new Error(`azure-devops: a build writes one pipeline file, and ${pipelines.map(([n]) => n).join(", ")} each declare one; build each from its own directory`);
    }
    const { header, ...doc } = pipelines[0]![1];
    return emitPipelineYAML(doc, header);
  },
};
