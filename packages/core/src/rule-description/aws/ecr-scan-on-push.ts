/**
 * An ECR repository that does not scan images on push: WAW053
 * (CloudFormation) and TF208 (Terraform, aws set).
 *
 * The repository setting "is being deprecated, in favor of specifying the
 * image scanning configuration at the registry level". In CloudFormation a
 * repository is not judged when the same template has an
 * `AWS::ECR::RegistryScanningConfiguration` with a scan-on-push or continuous
 * rule whose filter is `*`, which matches every repository; a narrower filter
 * is not matched against the repository's name, so it does not exempt
 * (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ecr-repository.html
 * https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-scanning-filters.html
 *
 * The Terraform face states the same gate over an
 * `aws_ecr_registry_scanning_configuration` (`rule.scan_frequency`,
 * `rule.repository_filter.filter`). A registry's scanning configuration covers
 * one account and Region, so the Terraform lexicon relates one to a
 * repository of the same root on the same provider configuration and Region
 * (#5692):
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ecr_repository#image_scanning_configuration
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ecr_registry_scanning_configuration
 */
import { describeRule, type Condition } from "../../rule-description";
import { AWS_SEC } from "../authorities";

/** A registry scanning rule that scans every repository on push or continuously. */
const scansEveryRepository: Condition = {
  some: "registryScanning",
  where: {
    some: "rules",
    where: {
      all: [
        { attr: "frequency", op: "within", value: ["SCAN_ON_PUSH", "CONTINUOUS_SCAN"] },
        { some: "filters", where: { attr: "filter", op: "equals", value: "*" } },
      ],
    },
  },
};

/** A registry's scanning rules, as each format writes them. */
const RULES = {
  cloudformation: { list: "Rules", attrs: { frequency: "ScanFrequency", filters: { list: "RepositoryFilters", attrs: { filter: "Filter" } } } },
  terraform: { list: "rule", attrs: { frequency: "scan_frequency", filters: { list: "repository_filter", attrs: { filter: "filter" } } } },
};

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
      resources: [
        {
          type: "AWS::ECR::Repository",
          attrs: {
            scanOnPush: "ImageScanningConfiguration.ScanOnPush",
            registryScanning: { related: ["AWS::ECR::RegistryScanningConfiguration"], attrs: { rules: RULES.cloudformation } },
          },
          when: { not: scansEveryRepository },
        },
      ],
      unknown: "pass",
      message: 'ECR repository "{name}" does not have ImageScanningConfiguration.ScanOnPush: true, and no registry scanning rule in the template covers every repository — pushed images aren\'t scanned for vulnerabilities',
    },
    terraform: {
      id: "TF208",
      description: "ECR repository does not scan images on push",
      level: "error",
      resources: [
        {
          type: "aws_ecr_repository",
          attrs: {
            scanOnPush: "image_scanning_configuration.scan_on_push",
            registryScanning: { related: ["aws_ecr_registry_scanning_configuration"], attrs: { rules: RULES.terraform } },
          },
        },
      ],
      when: { not: scansEveryRepository },
      message:
        'does not set `image_scanning_configuration { scan_on_push = true }`, and no `aws_ecr_registry_scanning_configuration` for its Region scans every repository (filter `"*"`), so pushed images are not scanned for vulnerabilities. Set it, or scan at the registry level.',
      notDetermined: "TF208 does not evaluate expressions, so it cannot tell whether this repository's images are scanned on push.",
      plan: {
        message:
          'plans a repository without `image_scanning_configuration { scan_on_push = true }`, and no `aws_ecr_registry_scanning_configuration` for its Region scans every repository (filter `"*"`), so pushed images are not scanned. Set it, or scan at the registry level.',
        notDetermined: "so TF208 cannot tell whether the repository's images are scanned on push. Make the value known at plan time.",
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
