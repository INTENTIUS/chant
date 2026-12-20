/**
 * The `gcp` set rules written by hand, with the chant rule each one ports
 * (#5679). `rule-sets.ts` builds their catalog entries and set membership from
 * this list. Each entry lives beside its verdict and plan face in
 * `../hand-written/`; the source checks are the `tf4NN.ts` post-synth checks,
 * and the plan policies are exported from `plan-rules/gcp`.
 */
import { PUBLIC_IAM } from "../hand-written/public-iam";
import type { SetRule } from "./rule-sets";

export const gcpSetRules: readonly SetRule[] = [PUBLIC_IAM];
