/**
 * The hand-written rules of the Terraform `gcp` set (#5679): rules a rule
 * description cannot state. Each has a source check in
 * `../lint/post-synth/tfNNN.ts` and a plan policy exported from
 * `../plan-rules/gcp.ts`.
 */
import type { HandWrittenSetRule } from "../lint/rule-sets";
import { PUBLIC_IAM } from "./public-iam";

export const gcpHandWritten: readonly HandWrittenSetRule[] = [PUBLIC_IAM];
