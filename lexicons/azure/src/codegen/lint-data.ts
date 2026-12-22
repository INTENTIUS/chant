import { lintDataJson } from "@intentius/chant/codegen/lint-data";

/** `generated/lint-data.json`: the part of `lexicon-azure.json` the checks read, the types that deploy outside a resource group (AZR030), and each type's apiVersion and tagging for the serializer. `../lint/browser.ts` hands it to an audit in a page. */
export const azureLintData = (lexiconJson: string): string =>
  lintDataJson(lexiconJson, ["kind", "resourceType", "deployScopes", "apiVersion", "tagging"], (e) => e.kind === "resource");
