/**
 * The `azure` set rules written by hand, with the chant rule each one ports
 * (#5679). `rule-sets.ts` builds their catalog entries and set membership from
 * this list. Each entry lives beside its verdict and plan face in
 * `../hand-written/`; the source checks are the `tf3NN.ts` post-synth checks,
 * and the plan policies are exported from `plan-rules/azure`.
 */
import { NIC_NSG } from "../hand-written/nic-nsg";
import { SQL_SERVER_AUDITING } from "../hand-written/sql-server-auditing";
import type { SetRule } from "./rule-sets";

export const azureSetRules: readonly SetRule[] = [SQL_SERVER_AUDITING, NIC_NSG];
