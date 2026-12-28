/**
 * The pulumi lexicon's capability pack (#5712): what the AWS provider's
 * resources in a stack export are on the lexicon-neutral view, as data
 * (`./mapping.json`), so a capability such as `internet-reachable` answers
 * for a Pulumi member as it does for a CloudFormation or Terraform one.
 *
 * An export holds resolved values, so the edges come from the lexicon's
 * reference catalog: `vpcSecurityGroupIds` names a security group by its id.
 * A policy document is JSON text there, which core reads without an adapter.
 */
import type { CapabilityMapping, CapabilityPack } from "@intentius/chant/capabilities/view";
import { PULUMI_REFERENCE_CATALOG } from "../reference-catalog";
import mapping from "./mapping.json" with { type: "json" };

export const pulumiCapabilityPack: CapabilityPack = {
  mapping: mapping as CapabilityMapping,
  references: PULUMI_REFERENCE_CATALOG,
};
