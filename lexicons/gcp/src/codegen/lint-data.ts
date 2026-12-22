import { lintDataJson } from "@intentius/chant/codegen/lint-data";

/** `generated/lint-data.json`: the part of `lexicon-gcp.json` the checks read, each kind's field schema, and each type's apiVersion and kind for the serializer. `../lint/browser.ts` hands it to an audit in a page. */
export const gcpLintData = (lexiconJson: string): string =>
  lintDataJson(lexiconJson, ["resourceType", "kind", "apiVersion", "gvkKind", "schema"], (e) => e.kind === "resource");
