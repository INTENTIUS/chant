/**
 * `@intentius/chant-lexicon-terraform/lint/browser`: what `auditFolder`
 * (`@intentius/chant/audit/browser`) takes from this lexicon, with no Node
 * import. The members are the plugin's (`../plugin.ts`).
 *
 * The checks read the entities the HCL reader builds (`../hcl/portable/`), so
 * `auditFolder` needs `hcl2json`. Without it the report's `skipped` lists the
 * roots under `parser-not-installed`, as `chant audit` does when the parser is
 * not installed.
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import * as posixPath from "@intentius/chant/posix-path";
import { auditTerraformEntities } from "../hcl/portable/audit";
import { terraformSerializer } from "../serializer";
import { looksLikeTerraform, terraformChecks, terraformFullCatalog, terraformLintPresets } from "./lexicon-checks";

/** The error core reads as a missing HCL parser (`parserPackageOf` in `@intentius/chant/audit/audit-files`). */
class Hcl2JsonNotGiven extends Error {
  readonly parserPackage = "@cdktn/hcl2json";
}

export const terraformAuditLexicon: AuditLexicon = {
  name: "terraform",
  detectTemplate: looksLikeTerraform,
  postSynthChecks: terraformChecks,
  auditCatalog: terraformFullCatalog,
  lintPresets: terraformLintPresets,
  auditEntities: (content, input, { fs, hcl2json }) =>
    auditTerraformEntities(
      { fs, path: posixPath, hcl2json: () => (hcl2json ? Promise.resolve(hcl2json) : Promise.reject(new Hcl2JsonNotGiven("no HCL parser was given"))) },
      content,
      input,
    ),
  serializer: terraformSerializer,
};
