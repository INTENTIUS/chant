import { inspect } from "node:util";
import { policy } from "@intentius/chant-lexicon-terraform/plan-policy";

// Prints each created resource's attributes both ways a policy might while
// debugging: util.inspect, and console.log (which goes to stderr in the sandbox).
export default policy((plan) => {
  for (const r of plan.creates("aws_instance")) {
    process.stderr.write(`inspect ${r.address} ${inspect(r.after, { breakLength: Infinity })}\n`);
    console.log("log", r.address, r.after);
  }
  return [];
});
