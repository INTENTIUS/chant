import type { CompletionContext, CompletionItem } from "@intentius/chant/lsp/types";
import { LexiconIndex, lexiconCompletions } from "@intentius/chant/lsp/lexicon-providers";
import { LEXICON_ENTRIES } from "../catalog";

const index = new LexiconIndex(LEXICON_ENTRIES);

/** azure-devops completions: `Pipeline` after `new`, and its keys inside the object passed to it. */
export function completions(ctx: CompletionContext): CompletionItem[] {
  return lexiconCompletions(ctx, index, "Azure Pipelines file");
}
