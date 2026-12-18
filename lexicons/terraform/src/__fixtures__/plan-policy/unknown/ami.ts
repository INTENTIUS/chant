import { deny, policy } from "@intentius/chant-lexicon-terraform/plan-policy";

// Reads `ami` without asking whether the plan knows it.
export const approvedAmi = policy((plan) =>
  plan.creates("aws_instance")
    .filter((r) => !String(r.after.ami).startsWith("ami-0approved"))
    .map((r) => deny(`${r.address} uses an unapproved AMI`, r)),
);
