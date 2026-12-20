/**
 * A Cloud SQL authorized network open to the internet: WGC105 (Config
 * Connector) and TF401 (Terraform, gcp set). Each entry of the authorized
 * networks list is judged on its own, one finding per open entry.
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const sqlAuthorizedNetworkOpen = describeRule({
  key: "gcp/sql-authorized-network-open",
  cloud: "gcp",
  types: { value: "string" },
  each: "networks",
  require: { attr: "value", op: "not_equals", value: "0.0.0.0/0" },
  faces: {
    kcc: {
      id: "WGC105",
      description: "Cloud SQL instance with public 0.0.0.0/0 in authorizedNetworks",
      level: "warning",
      resources: [{ type: "SQLInstance", attrs: { networks: { list: "settings.ipConfiguration.authorizedNetworks", attrs: { value: "value" } } } }],
      unknown: "pass",
      message: 'SQLInstance "{name}" allows connections from 0.0.0.0/0 — this exposes the database to the public internet',
    },
    terraform: {
      id: "TF401",
      description: "Cloud SQL authorized network is 0.0.0.0/0",
      level: "warning",
      resources: [
        {
          type: "google_sql_database_instance",
          attrs: { networks: { list: "settings.ip_configuration.authorized_networks", attrs: { value: "value" } } },
        },
      ],
      message: "authorized network {index} is `0.0.0.0/0`, so the instance accepts connections from the whole internet. Restrict it to the sources that need it.",
      notDetermined: "TF401 does not evaluate expressions, so it cannot tell whether the instance is open to the internet.",
      plan: {
        message: "plans authorized network {index} as `0.0.0.0/0`, so the instance accepts connections from the whole internet. Restrict it to the sources that need it.",
        notDetermined: "so TF401 cannot tell whether the instance is open to the internet. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Cloud SQL authorized network allows any address",
        remediation: "Restrict `settings.ip_configuration.authorized_networks` to known sources, or reach the instance through private IP or the Cloud SQL Auth Proxy.",
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
