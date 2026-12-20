/**
 * An ECR repository that does not scan images on push: WAW053
 * (CloudFormation) and TF208 (Terraform, aws set). Registry-level scanning
 * (`aws_ecr_registry_scanning_configuration`) can scan without this setting;
 * the rule does not read it:
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ecr_repository#image_scanning_configuration
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const ecrScanOnPush = describeRule({
  key: "aws/ecr-scan-on-push",
  cloud: "aws",
  types: { scanOnPush: "bool" },
  require: { attr: "scanOnPush", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW053",
      description: "ECR repository does not scan images on push",
      level: "error",
      resources: [{ type: "AWS::ECR::Repository", attrs: { scanOnPush: "ImageScanningConfiguration.ScanOnPush" } }],
      unknown: "pass",
      message: 'ECR repository "{name}" does not have ImageScanningConfiguration.ScanOnPush: true — pushed images aren\'t scanned for vulnerabilities',
    },
    terraform: {
      id: "TF208",
      description: "ECR repository does not scan images on push",
      level: "error",
      resources: [{ type: "aws_ecr_repository", attrs: { scanOnPush: "image_scanning_configuration.scan_on_push" } }],
      message: "does not set `image_scanning_configuration { scan_on_push = true }`, so pushed images are not scanned for vulnerabilities. Set it, or scan at the registry level.",
      notDetermined: "TF208 does not evaluate expressions, so it cannot tell whether this repository scans on push.",
      plan: {
        message: "plans a repository without `image_scanning_configuration { scan_on_push = true }`, so pushed images are not scanned. Set it, or scan at the registry level.",
        notDetermined: "so TF208 cannot tell whether the repository scans on push. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "ECR repository does not scan images on push",
        remediation: "Add `image_scanning_configuration { scan_on_push = true }`, or turn on registry-level scanning.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
