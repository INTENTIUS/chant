import { deny, policy } from "@intentius/chant-lexicon-pulumi/plan-policy";

export const inTheVpc = policy((preview) => preview.replaces("aws:ec2/securityGroup:SecurityGroup").filter((r) => r.after.vpcId !== "vpc-1").map((r) => deny("not in vpc-1", r)));
