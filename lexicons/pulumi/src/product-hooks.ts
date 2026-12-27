/**
 * The hooks a CI product relies on, for the pulumi lexicon (#5712): each is on
 * the plugin or in a module of this package, or refused with the Pulumi
 * concept that rules it out. `chant dev check-lexicon` holds the table to the
 * plugin.
 *
 * `prEnvTeardown` destroys with the environment variables of the job it runs
 * in, or the ones its caller passes to `reviewStackTeardown`
 * (`./review-stack.ts`), so the identity is the caller's choice.
 */
import type { ProductHooks } from "@intentius/chant/lexicon";

export const pulumiProductHooks: ProductHooks = {
  ciSetup: "implemented",
  checkSteps: "implemented",
  changedUnits: "implemented",
  prNoteDetail: "implemented",
  prEnvTemplate: "implemented",
  prEnvTeardown: "implemented",
  buildRoots: "implemented",
  graphMeta: "implemented",
  referenceCatalog: "implemented",
  workspaceStackReads: "implemented",
  describeResources: "implemented",
  readDrift: "implemented",
  classifyDisruption: "implemented",
  healthTargets: "implemented",
  ownershipChannel: {
    refused:
      "ownership is membership of a stack: the backend's state records which resources a program registered, and the engine puts no marker on the resource itself for a reader to look for",
  },
  ambientKinds: {
    refused:
      "a stack's state lists the resources its program registered, and Pulumi has no listing of what else the account holds, so no kind can be enumerated beyond the declaration",
  },
  observeAmbient: {
    refused:
      "a stack's state lists the resources its program registered, and Pulumi has no listing of what else the account holds, so an unmanaged resource cannot be read",
  },
  teardownOwned: {
    refused:
      "Pulumi destroys a stack as a whole from its state, with pulumi destroy, rather than resources found by an ownership marker. prEnvTeardown removes a review stack",
  },
  behaviourKinds: "implemented",
  predictBehaviour: "implemented",
  capabilityPack: "implemented",
  postSynthChecks: "implemented",
  auditCatalog: "implemented",
  auditEntities: "implemented",
  lintPresets: "implemented",
  detectTemplate: "implemented",
  commands: {
    refused:
      "pin rollout is the command here, and a Pulumi program pins its providers and packages in its language's manifest (package.json, requirements.txt, go.mod), which that ecosystem's own updater edits",
  },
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
