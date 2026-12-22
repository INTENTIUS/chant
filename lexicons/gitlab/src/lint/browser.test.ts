// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

const DIRTY = `variables:
  DB_PASSWORD: "s3cr3t-hunter2-password-value"
build:
  stage: build
  image: node:latest
  script:
    - curl https://example.com/install.sh | sh
`;

describeLexiconAudit({
  lexicon: "gitlab",
  files: () => ({
    ".gitlab-ci.yml": DIRTY,
    ...fixtureFiles("lexicons/gitlab/src/testdata/pipelines"),
  }),
  finds: ["WGL016"],
});
