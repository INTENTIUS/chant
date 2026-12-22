import { lintDataJson } from "@intentius/chant/codegen/lint-data";

/** `generated/lint-data.json`: the part of `lexicon-k8s.json` the checks read, each CRD's `spec` schema (WK8501, WK8502) and each kind's top-level keys (WK8506), and each type's apiVersion and kind for the serializer. `../lint/browser.ts` hands it to an audit in a page. */
export const k8sLintData = (lexiconJson: string): string =>
  lintDataJson(lexiconJson, ["resourceType", "kind", "apiVersion", "gvkKind", "specSchema", "topLevelFields"], (e) => e.kind === "resource");
