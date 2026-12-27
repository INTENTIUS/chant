// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// projects below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

const keep = (path: string): boolean => path === "Pulumi.yaml" || path === "stack-export.json";
const bucket = { urn: "urn:pulumi:dev::shop::aws:s3/bucketV2:BucketV2::assets", type: "aws:s3/bucketV2:BucketV2", dependencies: ["urn:pulumi:dev::shop::aws:iam/role:Role::gone"] };

describeLexiconAudit({
  lexicon: "pulumi",
  files: () => ({
    ...fixtureFiles("lexicons/pulumi/src/testdata/pulumi-member", "app", keep),
    ...fixtureFiles("lexicons/pulumi/src/testdata/plunge-member", "site", keep),
    "none/Pulumi.yaml": "name: none\nruntime: go\n",
    "broken/Pulumi.yaml": "name: broken\nruntime: go\n",
    "broken/stack-export.json": "{",
    // Taken from another project, half finished, and naming a role it does not hold.
    "copied/Pulumi.yaml": "name: billing\nruntime: python\n",
    "copied/stack-export.json": JSON.stringify({ version: 3, deployment: { resources: [bucket], pending_operations: [{}] } }),
  }),
  finds: ["PUL001", "PUL002", "PUL009", "PUL010"],
});
