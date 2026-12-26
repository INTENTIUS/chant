/**
 * `@intentius/chant-lexicon-pulumi/product` (chant#5711): the Pulumi types a
 * CI product built on chant imports, beside core's
 * `@intentius/chant/product/api`. A name ending in `Module` is the part of one
 * or more entry points a product calls.
 *
 * Types only: this file has no value at run time.
 */

export type { PlungeAdoptStatus, PlungeAdoptView } from "./adopt";
export type { PulumiStackReference } from "./stack-references";
export type { PulumiPolicyPack } from "./run";
export type {
  PulumiStackActionOptions,
  PulumiStackActionResult,
  PulumiStackOpCommon,
  PulumiStackOpOutcome,
} from "./stack-ops";

/** `gatedStackAction`, from the lexicon's root. */
export type GatedStackAction = typeof import("./stack-ops").gatedStackAction;

/** The StackReference reader (the lexicon's root) and the export reads (`run`). */
export type StackReferenceModule = Pick<typeof import("./index"), "pulumiStackReferences" | "readMemberExport" | "stackReferenceOwner"> &
  Pick<typeof import("./run"), "memberExportOf">;

/** What a product calls to preview an adoption: `run`, and the parser on the lexicon's root. */
export type AdoptModule = Pick<typeof import("./run"), "defaultPlungeRunner" | "plungeAdoptArgs" | "pulumiRunFailure" | "runAllowedPlunge"> &
  Pick<typeof import("./index"), "parsePlungeAdoptView">;
