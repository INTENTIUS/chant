/**
 * A symmetric KMS key without automatic rotation: WAW043 (CloudFormation) and
 * TF201 (Terraform, aws set). Two attributes of one resource: the key spec
 * gates the rule (AWS rotates only symmetric encryption keys), rotation is
 * the requirement.
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const kmsKeyRotation = describeRule({
  key: "aws/kms-key-rotation",
  cloud: "aws",
  types: { rotation: "bool", keySpec: "string" },
  when: { any: [{ attr: "keySpec", op: "not_exists" }, { attr: "keySpec", op: "equals", value: "SYMMETRIC_DEFAULT" }] },
  require: { attr: "rotation", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW043",
      description: "KMS customer-managed key does not have automatic key rotation enabled",
      level: "warning",
      resources: [{ type: "AWS::KMS::Key", attrs: { keySpec: "KeySpec", rotation: "EnableKeyRotation" } }],
      unknown: "pass",
      message: 'KMS key "{name}" does not have EnableKeyRotation: true — enable automatic annual key rotation',
    },
    terraform: {
      id: "TF201",
      description: "Symmetric KMS key does not rotate",
      level: "warning",
      resources: [
        {
          type: "aws_kms_key",
          attrs: { keySpec: "customer_master_key_spec", rotation: "enable_key_rotation" },
          defaults: { keySpec: "SYMMETRIC_DEFAULT", rotation: false },
        },
      ],
      message: "is a symmetric key without `enable_key_rotation = true`. Set it, so AWS rotates the key material every year.",
      notDetermined: "TF201 does not evaluate expressions, so it cannot tell whether this key rotates.",
      plan: {
        message: "plans a symmetric key without `enable_key_rotation = true`. Set it, so AWS rotates the key material every year.",
        notDetermined: "so TF201 cannot tell whether the key rotates. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Symmetric KMS key does not rotate",
        remediation: "Set `enable_key_rotation = true` on a `SYMMETRIC_DEFAULT` key. Asymmetric and HMAC keys are exempt.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
