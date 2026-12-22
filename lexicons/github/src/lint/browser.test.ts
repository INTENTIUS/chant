// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

describeLexiconAudit({
  lexicon: "github",
  files: () => ({
    ...fixtureFiles(".github/workflows", ".github/workflows"),
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-repo"),
  }),
  finds: ["GHA021", "GHA033"],
});
