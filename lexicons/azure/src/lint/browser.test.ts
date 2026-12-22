// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

/** A subscription-scope type in a resource-group template: AZR030 reads the packaged scopes. */
const SCOPED = JSON.stringify({
  $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
  contentVersion: "1.0.0.0",
  resources: [{ type: "Microsoft.Management/managementGroups", apiVersion: "2021-04-01", name: "mg", properties: {} }],
});

describeLexiconAudit({
  lexicon: "azure",
  files: () => ({
    ...fixtureFiles("lexicons/azure/testdata/quickstarts", "quickstarts"),
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-azure", "arm"),
    "scoped/template.json": SCOPED,
  }),
  finds: ["AZR030"],
});
