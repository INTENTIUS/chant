import { lintDataJson } from "@intentius/chant/codegen/lint-data";

/** `generated/lint-data.json`: the part of `lexicon-gitlab.json` the checks read, deprecated properties (WGL012). `../lint/browser.ts` hands it to an audit in a page. */
export const gitlabLintData = (lexiconJson: string): string =>
  lintDataJson(lexiconJson, ["resourceType", "deprecatedProperties"], (e) => (e.deprecatedProperties as unknown[] | undefined)?.length);
