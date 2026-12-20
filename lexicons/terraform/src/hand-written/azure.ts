/**
 * The hand-written rules of the Terraform `azure` set (#5679): rules a rule
 * description cannot state. Each has a source check in
 * `../lint/post-synth/tfNNN.ts` and a plan policy exported from
 * `../plan-rules/azure.ts`.
 */
import type { HandWrittenSetRule } from "../lint/rule-sets";

export const azureHandWritten: readonly HandWrittenSetRule[] = [];
