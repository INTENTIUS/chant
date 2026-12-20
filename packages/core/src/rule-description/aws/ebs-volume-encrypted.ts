/**
 * An EBS volume that is not encrypted: WAW028 (CloudFormation) and TF036
 * (Terraform source and plan).
 *
 * The two formats answer absence differently. CloudFormation's WAW028 fires on
 * an unset `Encrypted`. Terraform's TF036 reports an unset `encrypted` as not
 * determined: it follows the Region's EBS encryption by default, which is
 * account state. TF036's source rule also settles absence when the volume
 * `depends_on` an enabled `aws_ebs_encryption_by_default` in the same module;
 * that relation is read by the face hook in
 * `lexicons/terraform/src/lint/post-synth/tf036.ts`, not here. TF036 is
 * outside the rule sets: it is in the terraform `recommended` preset with its
 * hand-written catalog entry.
 */
import { describeRule } from "../../rule-description";

export const ebsVolumeEncrypted = describeRule({
  key: "aws/ebs-volume-encrypted",
  cloud: "aws",
  types: { encrypted: "bool" },
  require: { attr: "encrypted", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW028",
      description: "EBS volume is not encrypted — enable encryption at rest",
      level: "warning",
      resources: [{ type: "AWS::EC2::Volume", attrs: { encrypted: "Encrypted" } }],
      unknown: "pass",
      message: 'EBS volume "{name}" does not have Encrypted: true — enable encryption at rest',
    },
    terraform: {
      id: "TF036",
      description: "EBS volume does not ask for encryption",
      level: "warning",
      resources: [
        {
          type: "aws_ebs_volume",
          attrs: { encrypted: "encrypted" },
          absent: {
            encrypted: {
              why: "does not set `encrypted`, so whether it is encrypted depends on the Region's EBS encryption by default, which is account state",
              tail: "Set `encrypted = true` to make the answer explicit, or add `depends_on` naming an enabled `aws_ebs_encryption_by_default`.",
            },
          },
        },
      ],
      message:
        "sets `encrypted = false`. With the Region's EBS encryption by default off, the volume is unencrypted; " +
        "with it on, AWS encrypts the volume anyway and, because `encrypted` forces replacement, Terraform " +
        "plans to replace it on every apply. Set `encrypted = true` (and `kms_key_id` for a customer managed " +
        "key), or remove the line.",
      notDetermined: "TF036 does not evaluate expressions, so it cannot tell whether this volume is encrypted.",
      plan: {
        message:
          "plans `encrypted = false`. With the Region's EBS encryption by default off, the volume is unencrypted; " +
          "with it on, AWS encrypts the volume anyway and, because `encrypted` forces replacement, Terraform plans to replace it on every apply. " +
          "Set `encrypted = true` (and `kms_key_id` for a customer managed key).",
        notDetermined:
          "so whether the volume is encrypted depends on the Region's EBS encryption by default, or on its snapshot. " +
          "Set `encrypted = true` to make the answer explicit.",
      },
    },
  },
});
