// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

describeLexiconAudit({
  lexicon: "terraform",
  files: () => ({
    ...fixtureFiles("lexicons/terraform/src/lint/post-synth/fixtures", "roots"),
    ...fixtureFiles("lexicons/terraform/src/checkov/__fixtures__", "checkov"),
    // Every rule set on, as a project's config turns them on.
    "chant.config.json": JSON.stringify({ lint: { presets: { terraform: "all+aws+azure+gcp+checkov" } } }),
  }),
  finds: ["TF001", "TF014", "TF016", "TF208"],
});
