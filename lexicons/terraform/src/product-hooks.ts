/**
 * The hooks a CI product relies on, for the terraform lexicon (#5712): each is
 * on the plugin or in a module of this package, or refused with the Terraform
 * concept that rules it out. `chant dev check-lexicon` holds the table to the
 * plugin.
 *
 * Both refusals are about pull request environments, which this lexicon
 * builds in `./pr-env.ts` instead: a product passes `terraformPrEnvTeardown`
 * the checkout, the binary and the environment variables the destroy runs
 * with, so the identity is the caller's choice.
 */
import type { ProductHooks } from "@intentius/chant/lexicon";

export const terraformProductHooks: ProductHooks = {
  ciSetup: "implemented",
  checkSteps: "implemented",
  changedUnits: "implemented",
  prNoteDetail: "implemented",
  prEnvTemplate: {
    refused:
      "a Terraform root has no named stack a template could pick out. A copy of a root is the same configuration with a suffixed state key, so the template is a chant.config.ts environment and ./pr-env builds the copy",
  },
  prEnvTeardown: {
    refused:
      "terraform destroy needs the root's configuration at the commit it was applied from, and this hook is given a project directory alone. ./pr-env takes the checkout, the binary and the destroy's environment variables, and a product calls it with them",
  },
  buildRoots: "implemented",
  graphMeta: "implemented",
  referenceCatalog: "implemented",
  workspaceStackReads: "implemented",
  describeResources: "implemented",
  readDrift: "implemented",
  classifyDisruption: "implemented",
  healthTargets: "implemented",
  ownershipChannel: "implemented",
  ambientKinds: "implemented",
  observeAmbient: "implemented",
  teardownOwned: "implemented",
  behaviourKinds: "implemented",
  predictBehaviour: "implemented",
  capabilityPack: "implemented",
  postSynthChecks: "implemented",
  auditCatalog: "implemented",
  auditEntities: "implemented",
  lintPresets: "implemented",
  detectTemplate: "implemented",
  commands: "implemented",
  "./change-set": "implemented",
  "./plan-shape": "implemented",
  "./plan-policy": "implemented",
  "./cost-hold": "implemented",
  "./lock-rows": "implemented",
  "./exit-codes": "implemented",
  "./release-targets": "implemented",
  "./browser": "implemented",
  "./lint/browser": "implemented",
};
