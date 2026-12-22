// The `lint/browser` entry holds this lexicon's checks with no Node import, and over the
// fixtures below a page's `auditFolder` gives the report `chant audit` gives.
import { describeLexiconAudit, fixtureFiles } from "../../../../test/audit-browser-harness";

/** A deprecated property (WAW016) and a constraint cfn-lint's extension schemas carry (EXT001): both read the packaged registry data. */
const EXTENSION = JSON.stringify({
  AWSTemplateFormatVersion: "2010-09-09",
  Resources: { Db: { Type: "AWS::RDS::DBInstance", Properties: { TdeCredentialArn: "arn:aws:iam::123456789012:x" } }, Fn: { Type: "AWS::Lambda::Function", Properties: { Role: "arn:aws:iam::123456789012:role/r", Code: { ZipFile: "x" } } } },
});

describeLexiconAudit({
  lexicon: "aws",
  files: () => ({
    ...fixtureFiles("lexicons/aws/src/testdata", "testdata"),
    ...fixtureFiles("packages/core/src/cli/commands/__fixtures__/audit-aws", "stacks"),
    "bad/extension.json": EXTENSION,
  }),
  finds: ["WAW016", "EXT001"],
});
