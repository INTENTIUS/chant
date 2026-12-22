// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

describeLexiconAudit({
  lexicon: "fountain",
  files: () => ({
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-fountain"),
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-fountain-clean", "clean"),
  }),
  finds: ["FTN011"],
});
