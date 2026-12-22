import { lintDataJson } from "@intentius/chant/codegen/lint-data";

/** `generated/lint-data.json`: the part of `lexicon-aws.json` the checks read, deprecations and constraints (WAW016, EXT001) and tagging (the serializer and the tag checks). `../lint/browser.ts` hands it to an audit in a page. */
export const awsLintData = (lexiconJson: string): string =>
  lintDataJson(lexiconJson, ["kind", "resourceType", "deprecatedProperties", "inferredDeprecations", "constraints", "tagging"], (e) => e.kind === "resource" && ((e.deprecatedProperties as unknown[] | undefined)?.length || (e.constraints as unknown[] | undefined)?.length || (e.tagging as { taggable?: boolean } | undefined)?.taggable));
