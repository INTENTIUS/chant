// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit } from "../../../../test/audit-browser-harness";

const DIRTY = `name: CI
on:
  push:
permissions: write-all
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: acme/deploy@v1
      - run: echo hi
`;

describeLexiconAudit({
  lexicon: "forgejo",
  files: () => ({
    ".forgejo/workflows/ci.yml": DIRTY,
  }),
  finds: ["GHA033"],
});
