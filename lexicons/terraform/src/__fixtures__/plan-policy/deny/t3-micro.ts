import { deny, policy } from "@intentius/chant-lexicon-terraform/plan-policy";

export default policy((plan) =>
  plan.creates("aws_instance")
    .filter((r) => r.after.instance_type !== "t3.micro")
    .map((r) => deny(`${r.address} must be t3.micro`)),
);
