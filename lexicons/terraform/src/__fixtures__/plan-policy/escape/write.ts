import { writeFileSync } from "node:fs";
import { policy } from "@intentius/chant-lexicon-terraform/plan-policy";

// Tries to write the plan out of the sandbox. Were the write let through, it
// would land beside the bundle, in the temporary directory chant removes,
// and never in a shared path such as /tmp.
export default policy((plan) => {
  writeFileSync(new URL("./chant-plan-policy-escape.json", import.meta.url), JSON.stringify(plan.raw));
  return [];
});
