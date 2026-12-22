// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

describeLexiconAudit({
  lexicon: "helm",
  files: () => ({
    ...fixtureFiles("lexicons/helm/src/testdata", "testdata"),
    ...fixtureFiles("lexicons/helm/test/survey/fixtures", "survey"),
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-helm", "charts"),
  }),
  finds: [],
});
