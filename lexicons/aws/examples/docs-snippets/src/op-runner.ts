import { CodeBuildOpRunner, Role_Policy } from "@intentius/chant-lexicon-aws";

export const opRunner = CodeBuildOpRunner({
  name: "acme-ops",
  timeoutMinutes: 120,
  secretArns: ["arn:aws:secretsmanager:eu-central-1:123456789012:secret:acme/git-token-*"],
  Policies: [
    new Role_Policy({
      PolicyName: "DeployStacks",
      PolicyDocument: {
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: ["cloudformation:*"], Resource: "arn:aws:cloudformation:eu-central-1:123456789012:stack/acme-*" }],
      },
    }),
  ],
});
