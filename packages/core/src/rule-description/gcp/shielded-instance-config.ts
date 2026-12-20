/**
 * A Compute instance with no shielded VM block: WGC204 (Config Connector,
 * `info`). Presence only: any truthy block passes, even one with every
 * option off. No Terraform face: `shielded_instance_config` is filled by the
 * API when unset, so neither a `.tf` file nor a plan shows an absent block
 * reliably.
 */
import { describeRule } from "../../rule-description";

export const shieldedInstanceConfig = describeRule({
  key: "gcp/shielded-instance-config",
  cloud: "gcp",
  require: { attr: "shielded", op: "truthy" },
  faces: {
    kcc: {
      id: "WGC204",
      description: "ComputeInstance without shielded VM configuration",
      level: "info",
      resources: [{ type: "ComputeInstance", attrs: { shielded: "shieldedInstanceConfig" } }],
      unknown: "pass",
      message: 'ComputeInstance "{name}" has no shielded VM configuration — consider enabling secureboot, vtpm, and integrity monitoring',
    },
  },
});
