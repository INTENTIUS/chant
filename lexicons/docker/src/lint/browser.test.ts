// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

describeLexiconAudit({
  lexicon: "docker",
  files: () => ({
    ...fixtureFiles("lexicons/docker/src/import/testdata", "compose"),
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-docker", "app"),
    "opt-in/Dockerfile": "FROM node:latest\nRUN npm install\nCMD node server.js\n",
    "chant.config.json": JSON.stringify({ lint: { rules: { DKRD021: "warning" } } }),
  }),
  finds: ["DKRD021"],
});
