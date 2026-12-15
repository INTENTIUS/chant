import type { HoverContext, HoverInfo } from "@intentius/chant/lsp/types";
import { LEXICON_ENTRIES, PIPELINE_PROPERTIES } from "../catalog";

/** azure-devops hover: the `Pipeline` class with its keys, and each key by name inside a file that declares one. */
export function hover(ctx: HoverContext): HoverInfo | undefined {
  const { word } = ctx;
  if (!word) return undefined;
  const entry = LEXICON_ENTRIES[word];
  if (entry) {
    const lines = [
      `**${word}**`,
      "",
      `Azure DevOps type: \`${entry.resourceType}\``,
      "",
      "*An Azure Pipelines file, written by `chant build` as the YAML Azure Pipelines reads.*",
      "",
      ...Object.entries(PIPELINE_PROPERTIES).map(([name, p]) => `- \`${name}?: ${p.type}\`: ${p.description}`),
    ];
    return { contents: lines.join("\n") };
  }
  const prop = PIPELINE_PROPERTIES[word];
  if (prop && /^\s*\w+\??\s*:/.test(ctx.lineText ?? "") && ctx.content.includes("Pipeline")) {
    return { contents: `**${word}** (optional): \`${prop.type}\`\n\n${prop.description}` };
  }
  return undefined;
}
