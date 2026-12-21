/**
 * A Compute instance whose shielded VM configuration is missing or turns
 * vTPM or integrity monitoring off: WGC204 (Config Connector, `info`). No
 * Terraform face: `shielded_instance_config` is filled by the API when unset,
 * so neither a `.tf` file nor a plan shows an absent block reliably.
 *
 * The block must be there, and the two options the API turns on by default
 * (`enableVtpm`, `enableIntegrityMonitoring`) must not be off. A block that
 * leaves them out keeps the defaults and passes; one that sets either to
 * `false` fails, so a block with every option off is no longer a pass. Secure
 * boot is off by default and some images cannot use it, so it is not judged.
 *
 * Config Connector `ComputeInstance.spec.shieldedInstanceConfig`:
 * https://cloud.google.com/config-connector/docs/reference/resource-docs/compute/computeinstance
 * Defaults (vTPM and integrity monitoring enabled, secure boot disabled):
 * https://cloud.google.com/compute/docs/reference/rest/v1/instances (ShieldedInstanceConfig).
 */
import { describeRule } from "../../rule-description";

export const shieldedInstanceConfig = describeRule({
  key: "gcp/shielded-instance-config",
  cloud: "gcp",
  types: { vtpm: "bool", integrity: "bool" },
  require: {
    all: [
      { attr: "shielded", op: "truthy" },
      { attr: "vtpm", op: "is_true" },
      { attr: "integrity", op: "is_true" },
    ],
  },
  faces: {
    kcc: {
      id: "WGC204",
      description: "ComputeInstance without shielded VM configuration",
      level: "info",
      resources: [
        {
          type: "ComputeInstance",
          attrs: {
            shielded: "shieldedInstanceConfig",
            vtpm: "shieldedInstanceConfig.enableVtpm",
            integrity: "shieldedInstanceConfig.enableIntegrityMonitoring",
          },
          defaults: { vtpm: true, integrity: true },
        },
      ],
      unknown: "pass",
      message: (m) =>
        m.value("shielded") === undefined
          ? `ComputeInstance "${m.name}" has no shielded VM configuration — consider enabling secureboot, vtpm, and integrity monitoring`
          : `ComputeInstance "${m.name}" turns off vTPM or integrity monitoring in shieldedInstanceConfig — enable both`,
    },
  },
});
