/**
 * The hand-written rules of the Terraform `azure` set (#5679): rules a rule
 * description cannot state. Each has a source check in
 * `../lint/post-synth/tfNNN.ts` and a plan policy exported from
 * `../plan-rules/azure.ts`.
 */
import type { HandWrittenSetRule } from "../lint/rule-sets";
import { NIC_NSG } from "./nic-nsg";
import { SQL_SERVER_AUDITING } from "./sql-server-auditing";

export const azureHandWritten: readonly HandWrittenSetRule[] = [SQL_SERVER_AUDITING, NIC_NSG];
