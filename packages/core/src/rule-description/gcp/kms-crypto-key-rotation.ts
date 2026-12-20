/**
 * A KMS crypto key with no rotation period: WGC110 (Config Connector) and
 * TF400 (Terraform, gcp set). An empty or unset period fails in both formats.
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const kmsCryptoKeyRotation = describeRule({
  key: "gcp/kms-crypto-key-rotation",
  cloud: "gcp",
  types: { rotationPeriod: "string" },
  require: { attr: "rotationPeriod", op: "truthy" },
  faces: {
    kcc: {
      id: "WGC110",
      description: "KMS CryptoKey without rotation period configured",
      level: "warning",
      resources: [{ type: "KMSCryptoKey", attrs: { rotationPeriod: "rotationPeriod" } }],
      unknown: "pass",
      message: 'KMSCryptoKey "{name}" has no rotation period configured — consider setting rotationPeriod for key hygiene',
    },
    terraform: {
      id: "TF400",
      description: "KMS crypto key has no rotation period",
      level: "warning",
      resources: [{ type: "google_kms_crypto_key", attrs: { rotationPeriod: "rotation_period" } }],
      message: 'sets no `rotation_period`, so the key material is never rotated. Set one, such as `"7776000s"` (90 days).',
      notDetermined: "TF400 does not evaluate expressions, so it cannot tell whether this key rotates.",
      plan: {
        message: "plans a key with no `rotation_period`, so the key material is never rotated. Set one.",
        notDetermined: "so TF400 cannot tell whether the key rotates. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "KMS crypto key has no rotation period",
        remediation: 'Set `rotation_period` on the `google_kms_crypto_key`, such as `"7776000s"` (90 days).',
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
