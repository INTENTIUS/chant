/**
 * The Checkov release the `checkov` rule set is converted from (#5679). The
 * converter (`scripts/checkov/convert.ts`) and the fixture replay
 * (`scripts/checkov/replay.ts`) read this and nothing else for the version:
 * both refuse a source checkout at another version or commit unless told
 * `--allow-other-version`.
 *
 * `providers` are the Terraform provider versions the replay plans each
 * fixture with, so a re-run makes the same plan JSON.
 */
export const CHECKOV_PIN = {
  version: "3.4.15",
  commit: "cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50",
  repository: "https://github.com/bridgecrewio/checkov",
  /** Where the YAML policies live in the repository. */
  policies: "checkov/terraform/checks/graph_checks",
  /** Where each policy's fixture lives: `<fixtures>/<policy file name>/`. */
  fixtures: "tests/terraform/graph/checks/resources",
  providers: {
    aws: { source: "hashicorp/aws", version: "5.100.0" },
    azurerm: { source: "hashicorp/azurerm", version: "3.117.1" },
    google: { source: "hashicorp/google", version: "6.50.0" },
  },
} as const;

/** The URL of a file of the pinned release. */
export function checkovFileUrl(path: string): string {
  return `${CHECKOV_PIN.repository}/blob/${CHECKOV_PIN.version}/${path}`;
}
