import type { AuditEntitiesInput, LexiconPlugin } from "@intentius/chant/lexicon";
import { terraformCheckSteps } from "./check-step";
import { terraformCiSetup } from "./ci-setup";
import { terraformBehaviourKinds } from "./behaviour/kinds";
import type { CompletionContext, HoverContext } from "@intentius/chant/lsp/types";
import type { Declarable } from "@intentius/chant/declarable";
import { createSkillsLoader } from "@intentius/chant/lexicon-plugin-helpers";
import { terraformSerializer } from "./serializer";
import { rules } from "./lint/rules";
import { looksLikeTerraform, terraformChecks, terraformFullCatalog, terraformLintPresets } from "./lint/lexicon-checks";
import { completions } from "./lsp/completions";
import { hover } from "./lsp/hover";
import { ownRoots, terraformConfigSchema, type TerraformConfig } from "./config";
import { renderTerraformRoots } from "./hcl/roots";
import { nodeHost } from "./hcl/node-host";
import { auditTerraformEntities } from "./hcl/portable/audit";
import { RESOURCE_TYPE } from "./hcl/parse";
import { TERRAFORM_STATE_OWNERSHIP_KEYS } from "./state-ownership";
import { terraformCommands } from "./commands";
import { terraformProductHooks } from "./product-hooks";
import { terraformCapabilityPack } from "./capabilities/adapter";
import { TERRAFORM_REFERENCE_CATALOG } from "./behaviour/reference-catalog";

const loadSkills = createSkillsLoader(import.meta.url, [
  {
    file: "chant-terraform.md",
    name: "chant-terraform",
    description:
      "Read an existing Terraform root module into chant's build and audit, and drive it with the init/plan/apply Ops",
  },
]);

/**
 * terraform lexicon plugin.
 *
 * There is no upstream schema to pin here: Terraform's resource surface lives
 * in provider registries, one schema per provider, and this lexicon reads the
 * HCL an estate already has rather than generating types for it. So `spec/`
 * and `codegen/` stay near-empty and there is no `upstreamPin`.
 */
/** The state locations of the roots `buildRoots` read in this process, for `graphMeta` (#5456). */
let lastStateLocations: readonly object[] | undefined;

export const terraformPlugin: LexiconPlugin = {
  behaviourKinds: terraformBehaviourKinds,
  name: "terraform",
  capabilityPack: terraformCapabilityPack,
  // Each hook a CI product relies on, here or refused with the Terraform concept that rules it out (#5712).
  productHooks: terraformProductHooks,
  // Keyed by provider type (#2360); see its module doc for which nodes it reads (#4535).
  referenceCatalog: TERRAFORM_REFERENCE_CATALOG,
  serializer: terraformSerializer,
  configSchema: terraformConfigSchema,

  // #4550: the engine install lines for the pull request pipeline's default image.
  ciSetup(ctx: { dir: string }): string[] {
    return terraformCiSetup(ctx);
  },

  // #5712: init without a backend and validate, per terraform or choudoufu member in chant's check stage.
  checkSteps() {
    return terraformCheckSteps();
  },

  // #5712: plan tips (a rename without a moved block, a replacement forced by a name) as a note section per member.
  async prNoteDetail(input) {
    if (input.stage !== "plan") return undefined;
    const [{ terraformTipsDetail }, { activeProductWords }] = await Promise.all([import("./plan-tips"), import("@intentius/chant/ci-product-words")]);
    return terraformTipsDetail({ member: input.member, changeSet: input.changeSet, noun: activeProductWords().noun[0] });
  },

  // #5712: terraform_remote_state and terraform_estate_outputs reads between members, for `chant workspace graph`; see ./workspace-stack-reads.ts.
  async workspaceStackReads(ctx) {
    const { terraformWorkspaceStackReads } = await import("./workspace-stack-reads");
    return terraformWorkspaceStackReads(ctx);
  },

  // ── Required lifecycle methods ────────────────────────────────

  async generate(options?: { verbose?: boolean }): Promise<void> {
    const { generate } = await import("./codegen/generate");
    await generate(options);
  },

  async validate(_options?: { verbose?: boolean }): Promise<void> {
    const { validate } = await import("./validate");
    const { printValidationResult } = await import("@intentius/chant/codegen/validate");
    const result = await validate();
    printValidationResult(result);
  },

  async coverage(_options?: { verbose?: boolean; minOverall?: number }): Promise<void> {
    // No upstream spec to measure against. See the note on the plugin.
    console.error("Coverage analysis not applicable: this lexicon generates no types from an upstream spec");
  },

  async package(options?: { verbose?: boolean; force?: boolean }): Promise<void> {
    const { packageLexicon } = await import("./codegen/package");
    const { writeBundleSpec } = await import("@intentius/chant/codegen/package");
    const { join, dirname } = await import("path");
    const { fileURLToPath } = await import("url");

    const { spec, stats } = await packageLexicon(options);
    const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)));
    writeBundleSpec(spec, join(pkgDir, "dist"));

    console.error(`Packaged ${stats.resources} resources, ${stats.ruleCount} rules, ${stats.skillCount} skills`);
  },

  // ── Optional extensions ────────────────────────────────────

  /**
   * The ownership channel is per mode, and the channel declared here names
   * the stock one, because a project's roots are stock unless it opts into
   * choudoufu.
   *
   * On a stock root the channel is the state file, not a tag or a label
   * (#2087): every address `terraform show -json` returns is `owned` and
   * everything else is `unknown`. On a live root (#2104) it is choudoufu's
   * two marker tags, `./live-ownership.ts`'s `TERRAFORM_LIVE_MARKER_KEYS`,
   * and the verdicts come from `live-plan -json`'s own sections. Both
   * readings resolve a real verdict on this path, which is what declaring
   * `describeResources` here claims and what the conformance suite checks,
   * for both modes. See `./describe-resources.ts` and
   * `docs/pages/observation.mdx`.
   */
  ownershipChannel: {
    keys: TERRAFORM_STATE_OWNERSHIP_KEYS,
    reads: ["describeResources"],
  },

  async describeResources(options) {
    const { describeResources } = await import("./describe-resources");
    return describeResources(options);
  },

  /**
   * Each root's drift, as drift-record stream lines (behold#995): a stock
   * root through its state or a plan, a live root through `live-plan` (and a
   * plan), one resource through `live-plan -resource`. `chant workspace
   * drift` reaches it through `chant lifecycle drift` in a member's reader
   * project. See `./drift-read.ts`.
   */
  /**
   * What applying a planned update costs, from the plan's own actions
   * (#5338): in place, a replacement created first, or a delete first. It
   * answers for a root read at the plan depth, whose blocks carry
   * `planActions`; any other read leaves the update `unknown`. See
   * `./disruption.ts`.
   */
  async classifyDisruption(options) {
    const { classifyTerraformDisruption } = await import("./disruption");
    return classifyTerraformDisruption(options);
  },

  /**
   * Health for a root's resources through the provider lexicons (#5338):
   * each covered type mapped to its provider's health type, with the id from
   * the root's state. See `./health-targets.ts`.
   */
  async healthTargets(options) {
    const { terraformHealthTargets } = await import("./health-targets");
    return terraformHealthTargets(options);
  },

  async readDrift(options) {
    const { readTerraformDrift } = await import("./drift-read");
    return readTerraformDrift(options);
  },

  /**
   * The prediction, for whichever estate `options.from` names (#2495). The
   * producer is `predictTerraformBehaviour` and this is its second caller, not
   * a second producer: the contract's options are read as its own and handed
   * over, and it runs with the real reads and core's engine front. What that
   * reading has to put back, for a declared graph and for a live one, is on
   * `terraformPredictOptionsFrom`.
   */
  async predictBehaviour(options) {
    const { predictTerraformBehaviour, terraformPredictOptionsFrom } = await import("./behaviour");
    return predictTerraformBehaviour(await terraformPredictOptionsFrom(options));
  },

  /**
   * The kinds a live root can enumerate beyond its declaration (#1278,
   * #2104). Empty on a project with no live root, because `live-ls` is the
   * only estate-wide read this lexicon has and a stock root has none: a state
   * file knows what it created and nothing else.
   */
  ambientKinds() {
    return [RESOURCE_TYPE];
  },

  async observeAmbient(options) {
    const { observeAmbient } = await import("./describe-resources");
    return observeAmbient(options);
  },

  async teardownOwned(options) {
    const { teardownOwned } = await import("./describe-resources");
    return teardownOwned(options);
  },

  /**
   * Each entry in `terraform.roots` is a root module directory that parses at
   * build time into one entity per HCL block. The render lives in
   * `./hcl/roots.ts`; this member only reads the namespace and hands over the
   * project root, which is what relative `dir` paths resolve against.
   */
  async buildRoots(ctx): Promise<{ entities: Map<string, Declarable>; warnings: string[] }> {
    const namespace = (ctx.config as { terraform?: TerraformConfig }).terraform;
    // A `signalOnly` root (#4484) feeds change detection only, so it builds no entities here.
    const roots = ownRoots(namespace?.roots);
    lastStateLocations = undefined;
    if (Object.keys(roots).length === 0) return { entities: new Map(), warnings: [] };
    // Where each root's state lives (#5456), published by graphMeta below.
    const { terraformStateLocations } = await import("./state-locations");
    lastStateLocations = terraformStateLocations(ctx.projectRoot, roots, { binary: namespace?.binary });
    return renderTerraformRoots({
      projectRoot: ctx.projectRoot,
      roots,
      binary: namespace?.binary,
      callModuleType: namespace?.callModuleType,
      moduleRoot: namespace?.moduleRoot,
    });
  },

  /** Where each root's state lives, for `chant workspace state` (#5456). */
  graphMeta() {
    return lastStateLocations ? { stateLocations: lastStateLocations } : undefined;
  },

  /** `chant terraform pin-rollout` (#3189). */
  commands() {
    return terraformCommands;
  },

  /**
   * The `terraform.roots` a change touched (#3183): a changed file in the
   * root's directory, in a local module it calls, or one of its var files.
   * See `./changed-roots.ts`. Every root counts, a `signalOnly` one too
   * (#4484): that is what it is declared for.
   */
  async changedUnits(ctx) {
    const tf = (ctx.config as { terraform?: TerraformConfig }).terraform;
    const roots = tf?.roots ?? {};
    if (Object.keys(roots).length === 0) return [];
    const { changedRoots } = await import("./changed-roots");
    return changedRoots(ctx.projectRoot, roots, ctx.changedFiles, tf?.binary);
  },

  lintRules() {
    return rules;
  },

  /**
   * The generated barrel of checks, each wrapped so a finding inside a
   * descended child module names the call chain that reached it (#2112). See
   * `./lint/post-synth/scope.ts`. The `checkov` set's checks, built from
   * the converted Checkov rules (`./checkov/checks.ts`), join it.
   */
  postSynthChecks() {
    return terraformChecks();
  },

  /**
   * The hand-written catalog plus the rule-set rules' entries, which are built
   * from their rule descriptions (`./lint/rule-sets.ts`, #5679).
   */
  auditCatalog() {
    return terraformFullCatalog();
  },

  /**
   * `recommended`/`all` (chant #2113), the tflint-ruleset-terraform shape:
   * `recommended` is every `merge-worthy` TF rule (a correctness/security
   * finding worth reporting by default), `all` adds the `report-only` ones
   * (hygiene the family grows into as #2109/#2110/#2112 land). Derived from
   * `terraformAuditCatalog` rather than a hand-kept id list, so a rule that
   * lands in a later, parallel issue is picked up automatically the moment
   * its catalog entry ships, with no second list to fall out of sync.
   */
  lintPresets() {
    return terraformLintPresets();
  },

  /**
   * Parse-to-graph for `chant audit` (#1567, #2085, #2217). `content` is the
   * `# file: <name>`-joined bundle discovery builds for one discovered root
   * module (`classifyTerraform`, `packages/core/src/audit/discover.ts`), and
   * `input` says where that bundle came from.
   *
   * The scope is named after the input's path (`auditRootName`), so two roots
   * in one repository are two roots here as well: they no longer collide in
   * the merged entity map the all-files pass reads, which is what used to
   * produce a finding keyed `<root>/<address>#2` against the file
   * `(cross-file)` that neither directory deserved.
   *
   * When the audit walked a local filesystem, `input.dir` is the root
   * module's directory and the parse descends its local `module` calls
   * exactly as `buildRoots()` does, through the same `descendModules`
   * (`../hcl/descend.ts`): a child module's entities are keyed
   * `<root>/module.<name>/<address>` and carry the caller chain, so TF014 and
   * TF015 fire here with the same `Callers:` line they print on a build, and
   * the root-only rules (TF001 to TF003) still see only the root's own
   * blocks. `input.baseDir` is the audited directory, which bounds the
   * descent the way the project root bounds it on a build. Discovery drops a
   * directory another one calls as a local module, so no module is audited
   * twice.
   *
   * With no `input.dir` (a fetched repository; a caller parsing a bare
   * string) the bundle is parsed alone, and the two child-module rules have
   * no child to report on, since nothing named one.
   *
   * The descent's own refusals (a registry source, a source outside the
   * audited tree, a cycle) are warnings on a build; this hook returns
   * entities only, so on the audit path they are dropped rather than printed.
   *
   * Malformed HCL yields an empty map. The one error it lets through is a
   * missing HCL parser (an error carrying `parserPackage`): returning an empty
   * map for that would read as a clean directory, so `chant audit` catches it
   * and reports the directories it could not read (#5083).
   */
  async auditEntities(content: string, input?: AuditEntitiesInput): Promise<Map<string, Declarable>> {
    return auditTerraformEntities(nodeHost, content, input);
  },

  /**
   * No `mcpTools()` and no `mcpResources()`, deliberately (#2220). Both were
   * declared returning `[]` behind a TODO, which passed the two tier-2
   * "registers <method>" checks on a member that contributed nothing. Neither
   * of the two shapes every other lexicon uses has anything to serve here:
   * `createDiffTool` diffs one build's serializer output against the last,
   * and this serializer writes nothing (`src/serializer.ts` is a deliberate
   * no-op, the `.tf` files are the artifact); `createCatalogResource` serves
   * the generated resource registry, and this lexicon generates none
   * (`src/codegen/generate.ts` writes `{}` on purpose). So the members are
   * removed rather than faked, and `chant dev check-lexicon` reports two
   * tier-2 gaps that are real.
   */
  skills: loadSkills,

  /**
   * `.tf` (and Terraform's own JSON syntax, `.tf.json`) recognised by content
   * rather than by which directory a file sits in (#2220).
   *
   * Two input shapes, because the two callers hand over different things.
   * `chant import` (`packages/core/src/cli/commands/import.ts`) `JSON.parse`s
   * the file first, so it arrives as an object; the audit's content detection
   * (`packages/core/src/audit/discover.ts`) hands azure its raw string, and a
   * `.tf` file is not JSON at all, so the raw string form is the one that
   * matters for HCL. Anything else reads as false.
   *
   * The object form is exact rather than heuristic: Terraform's JSON syntax
   * admits only the top-level names in `TF_JSON_BLOCK_TYPES`, so a
   * document is `.tf.json` when every key is one of them and at least one is
   * present. That refuses a Kubernetes manifest, a CloudFormation template and
   * a Compose file without having to name any of them.
   *
   * Discovery still classifies Terraform by the directory bundle
   * (`classifyTerraform`), because a root module is a directory of files that
   * has to be parsed together and one `.tf` on its own is not an audit input.
   * This makes the per-file question answerable for the callers that ask it
   * one file at a time.
   */
  detectTemplate(data: unknown) {
    return looksLikeTerraform(data);
  },

  completionProvider(ctx: CompletionContext) {
    return completions(ctx);
  },

  hoverProvider(ctx: HoverContext) {
    return hover(ctx);
  },

  async docs(options?) {
    const { generateDocs } = await import("./codegen/docs");
    return generateDocs(options);
  },
};
