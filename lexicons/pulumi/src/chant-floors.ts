/**
 * The floors of the pulumi lexicon's parts: for each part a product may
 * feature-detect on, the first release of `@intentius/chant-lexicon-pulumi`
 * that has it. Each package has its own version (#5138), so these are
 * versions of the pulumi lexicon, not of chant core. chant core's floor table
 * (`@intentius/chant/floor-table`) lists them beside core's with the package
 * each belongs to, and `chant dev dead-guards` reads them against a product's
 * pin on the lexicon.
 *
 * Only this file is read for the table (`scripts/floor-table.ts`). A floor
 * that names the next release imports `NEXT_RELEASE`, and the entries that
 * serve a part re-export its floor by name from `./index`. Here
 * `NEXT_RELEASE` names the next pulumi lexicon release, not core's: this
 * package's prepack builds with each such floor written as the lexicon
 * release that ships it (`scripts/release-floors.ts --lexicon pulumi --pack`).
 */
import { NEXT_RELEASE } from "@intentius/chant/release-floors";

/**
 * The first pulumi lexicon release with a `referenceCatalog` (`./reference-catalog`): how the aws, gcp, azure and kubernetes providers' resources name each other by ARN, id and name, and the inputs and outputs a stack export's nodes carry for it to read (#5330).
 */
export const PULUMI_REFERENCE_CATALOG_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release with `pulumiCostHold` (`./cost-hold`) and a `planJson` on `pulumi-up`'s artifact: the preview JSON a wave's cost hold hands a user-named command as `{planJson}` (#5341).
 */
export const PULUMI_COST_HOLD_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release with the preview depth of `describeResources` (`CHANT_PULUMI_OBSERVE=preview`, `./preview-observation`): `pulumi preview --json` (or plunge's) marks each node with its planned operation in the terraform plan observation's attribute names, a stack with no export gets its nodes from the preview marked `planned`, and `rootReads["pulumi.members.<member>"]` says why a preview did not answer (#5332).
 */
export const PULUMI_PREVIEW_OBSERVATION_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release whose `classifyDisruption` classifies a
 * planned update from a preview's steps (in place, replace, destroy), with
 * `pulumiDisruptionQueries` for a preview in hand, and whose `healthTargets`
 * reads a stack's covered resources through the aws, azure and gcp health
 * reads with ids from its export (#5338).
 */
export const PULUMI_HEALTH_DISRUPTION_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release whose `classifyDisruption` also answers from the plan attributes the preview depth writes on a node (`planActions`, `planReplacePaths`), so `chant lifecycle plan` reads an in-place, replace or destroy verdict for a member observed with `CHANT_PULUMI_OBSERVE=preview` (#5378).
 */
export const PULUMI_PREVIEW_DISRUPTION_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release whose `pulumi-up` reports its `StackReference` reads through `graphReads` (`./pulumi-up`), so `chant graph --components` and `chant workspace graph` draw an edge from a stack to each stack it reads, naming the output, and a node marked external for a stack nothing applies (#5331).
 */
export const PULUMI_STACK_REFERENCE_GRAPH_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release that puts `facts.ownershipRows` on a plunge member's nodes (#5402): each record's `meta.engineGraph.gaps` entry as `gaps` read `graph`, and any `ownershipRows` plunge prints on a node. It needs `@intentius/chant` at `ENGINE_OWNERSHIP_ROWS_FLOOR` or later.
 */
export const PULUMI_OWNERSHIP_ROWS_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release whose nodes carry `component` (`IRNode.component`), the node of the component resource that registered them, from the stack export's `parent` URNs and the preview's step states, so a graph reader draws a component as a box around its children and nested components nest (#5403).
 */
export const PULUMI_COMPONENT_GROUPS_FLOOR = NEXT_RELEASE;

/**
 * The first pulumi lexicon release with `./browser`: `readPulumiMemberGraph` reads a pulumi member over a caller's read-only file system, with no Node import, and `memoryFs` (behold issue 1319).
 */
export const PULUMI_BROWSER_ENTRY_FLOOR = NEXT_RELEASE;
