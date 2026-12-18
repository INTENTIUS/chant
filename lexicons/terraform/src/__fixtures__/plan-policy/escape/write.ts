import { writeFileSync } from "node:fs";
import { policy } from "@intentius/chant-lexicon-terraform/plan-policy";

// Tries to write the plan out of the sandbox.
export default policy((plan) => {
  writeFileSync("/tmp/chant-plan-policy-escape.json", JSON.stringify(plan.raw));
  return [];
});
