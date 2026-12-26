/**
 * `@intentius/chant/product/trust-policy` (#5715): what a CI product prints
 * for a person to give each cloud, so its roles accept the pipeline's jobs
 * and no other. chant's forge check compares the live clouds with the same
 * writer.
 *
 * A product that has a job's token calls `awsTrustPolicy`, `gcpCondition`
 * and `federatedCredential`. One that has the forge check's contract
 * (`pipelineContract`) calls `contractTrust` on it.
 */

export {
  awsTrustPolicy,
  contractTrust,
  federatedCredential,
  gcpCondition,
  issuerKey,
  type ContractTrust,
  type FederatedCredential,
  type TrustToken,
} from "../forge-check/trust-policy";
export { issuerOf, jobToken, type JobEvent, type JobToken } from "../forge-check/contract";
