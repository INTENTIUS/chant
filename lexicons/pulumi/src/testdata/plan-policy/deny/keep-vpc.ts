import { deny, policy } from "@intentius/chant-lexicon-pulumi/plan-policy";

export default policy((preview) => preview.replaces("aws:ec2/vpc:Vpc").map((r) => deny(`${r.name} is replaced: ${r.before.cidrBlock} to ${r.after.cidrBlock}`, r)));
