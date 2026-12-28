/**
 * Pulumi lexicon plugin (#4453).
 *
 * The lexicon declares no resource types, so `generate`, `validate` and
 * `coverage` have nothing to do, and `package` writes a bundle with an empty
 * registry (`./codegen/package.ts`). What it does carry:
 *
 * - the `pulumi` workspace member kind (`workspace-kinds.json`), moved here
 *   from the terraform lexicon, whose graph block reads a member through
 *   {@link pulumiPlugin}'s `buildRoots` (`./workspace-member.ts`);
 * - the change-set adapter over `pulumi preview --json` (`./change-set.ts`);
 * - the drift adapter over `pulumi refresh --preview-only --json`
 *   (`./drift-record.ts`);
 * - the runner that calls those commands and no other (`./run.ts`);
 * - the stack outputs `member-outputs` feeds into chant parameters
 *   (`./stack-outputs.ts`, `./member-outputs.ts`, #4455), contributed
 *   through {@link pulumiCapabilityPlugin} (`./capability-plugin.ts`);
 * - `readDrift`, which `chant workspace drift --member <pulumi member>`
 *   reaches through `chant lifecycle drift` in the member's reader project
 *   (`./drift-read.ts`);
 * - `describeResources`, engine facts for a member on plunge from `plunge
 *   graph --json` (`./describe-resources.ts`, #4529), and a plunge member's
 *   checked-in `engine-graph.json` in the member read (`./engine-graph.ts`);
 * - a `referenceCatalog` (`./reference-catalog.ts`, #5330): ARN, id and name
 *   references among the aws, gcp, azure and kubernetes providers' resources,
 *   read by `chant workspace graph`'s catalog pass;
 * - the checks a pulumi surface admits (#4468): PUL101 over `pulumi.member`
 *   in source, PUL001 and PUL002 over the member read (`./lint/`);
 * - completion and hover over `Pulumi.yaml`, a stack's `Pulumi.<stack>.yaml`,
 *   the workspace member entry and `pulumi.member` (`./lsp/`);
 * - its docs section (`./codegen/docs.ts`, `docs/pages/`);
 * - audit metadata for PUL001 and PUL002 (`./lint/audit-catalog.ts`), the
 *   `chant-pulumi` skill (`./skills/`), and the `PulumiWatchOp` composite
 *   over the `pulumiPreview` and `pulumiDrift` activities (`./composites/`,
 *   `./op/`), following the terraform lexicon (#4494);
 * - the tier-2 contract's remainder (#4510): PUL003 to PUL015 over the
 *   member's export, two more skills, `detectTemplate` for a stack export or
 *   a `Pulumi.yaml`, and three `chant init` templates (`./init-templates.ts`);
 * - review stacks in a pull request's environment (#4609): `prEnvTemplate`
 *   takes a `<project>/<stack>` template, and `prEnvTeardown` removes the
 *   environment's `pr-<n>` stacks (`./review-stack.ts`);
 * - `classifyDisruption` from a preview's steps (`./disruption.ts`) and
 *   `healthTargets`, health through the provider lexicons with ids from the
 *   stack's export (`./health-targets.ts`), #5338;
 * - `behaviourKinds` and `predictBehaviour` (`./behaviour-kinds.ts`) and a
 *   `capabilityPack` (`./capabilities/`) over the AWS provider's resources;
 * - `productHooks` (`./product-hooks.ts`), which says for each hook a CI
 *   product relies on that it is here, or the Pulumi concept that rules it
 *   out (#5712).
 */
import { pulumiCheckSteps } from "./check-step";
import { pulumiCiSetup } from "./ci-setup";
import * as fs from "node:fs";
import * as path from "node:path";
import type { InitTemplateSet, LexiconPlugin } from "@intentius/chant/lexicon";
import type { CompletionContext, HoverContext } from "@intentius/chant/lsp/types";
import { createSkillsLoader } from "@intentius/chant/lexicon-plugin-helpers";
import { pulumiConfigSchema, type PulumiConfig } from "./config";
import { pulumiSerializer } from "./serializer";
import { lastMemberReport, setLastMemberRead, setLastMemberReport } from "./member-report";
import { rules } from "./lint/rules";
import { postSynthChecks } from "./lint/post-synth";
import { auditPulumiEntities } from "./lint/audit-member";
import { looksLikePulumi, pulumiLintPresets } from "./lint/lexicon-checks";
import { pulumiAuditCatalog } from "./lint/audit-catalog";
import { completions } from "./lsp/completions";
import { hover } from "./lsp/hover";
import { pulumiInitTemplates } from "./init-templates";
import { pulumiTemplateStack, reviewStackTeardown } from "./review-stack";
import { PULUMI_REFERENCE_CATALOG } from "./reference-catalog";
import { pulumiBehaviourKinds } from "./behaviour-kinds";
import { pulumiCapabilityPack } from "./capabilities/pack";
import { pulumiProductHooks } from "./product-hooks";

const loadSkills = createSkillsLoader(import.meta.url, [
  {
    file: "chant-pulumi.md",
    name: "chant-pulumi",
    description:
      "Add a Pulumi program to a chant workspace as a member, read its preview into the change set and its refresh as drift, and watch it with PulumiWatchOp",
  },
  {
    file: "chant-pulumi-stack-export.md",
    name: "chant-pulumi-stack-export",
    description:
      "Keep a Pulumi member's checked-in stack-export.json current and clean, and fix what PUL001 to PUL015 report about it",
  },
  {
    file: "chant-pulumi-plunge.md",
    name: "chant-pulumi-plunge",
    description:
      "Read a Pulumi member that runs on plunge (a plunge backend URL or engine plunge), with plunge preview, plunge stack output and plunge drift",
  },
]);

export const pulumiPlugin: LexiconPlugin = {
  name: "pulumi",
  // How a stack's resources name each other, for chant's catalog pass over a declared graph (#5330); see its module doc.
  referenceCatalog: PULUMI_REFERENCE_CATALOG,
  // The AWS provider's resources for a behaviour engine and for capability rules (#5712).
  behaviourKinds: pulumiBehaviourKinds,
  capabilityPack: pulumiCapabilityPack,
  productHooks: pulumiProductHooks,
  serializer: pulumiSerializer,
  configSchema: pulumiConfigSchema,

  // #4550: the engine install lines for the pull request pipeline's default image.
  ciSetup(ctx: { dir: string }): string[] {
    return pulumiCiSetup(ctx);
  },

  // #4609: a ci.prEnvironment.template of the form <project>/<stack> names a Pulumi stack, so it needs no chant.config.ts environment.
  prEnvTemplate(template: string): string | undefined {
    return pulumiTemplateStack(template) ? `the Pulumi stack ${template}` : undefined;
  },

  // #4609: pr-env down and the sweep destroy and remove each review stack the environment's record names (./review-stack.ts).
  prEnvTeardown(ctx: { cwd: string }) {
    return reviewStackTeardown({ cwd: ctx.cwd });
  },

  // #4633: pulumi install, each stack's config against the project's schema, and pulumi about --json, per pulumi member in chant's check stage.
  checkSteps() {
    return pulumiCheckSteps();
  },

  // #4634: preview tips (rename without aliases, a replace forced by a name, what may register at up) as a note section per member.
  async prNoteDetail(input) {
    if (input.stage !== "plan") return undefined;
    const [{ pulumiTipsDetail }, { activeProductWords }] = await Promise.all([import("./preview-tips"), import("@intentius/chant/ci-product-words")]);
    const words = activeProductWords();
    return pulumiTipsDetail({ member: input.member, changeSet: input.changeSet, words: { product: words.product, noun: words.noun } });
  },

  // StackReference reads between pulumi members, for `chant workspace graph` (#5331); see ./workspace-stack-reads.ts.
  async workspaceStackReads(ctx) {
    const { pulumiWorkspaceStackReads } = await import("./workspace-stack-reads");
    return pulumiWorkspaceStackReads(ctx);
  },

  // A pulumi workspace member's reader project (#3179): its stack export from
  // the index store, else the checked-in one, never the program. See ./workspace-member.ts. `chant workspace
  // graph` writes `dir` absolute; a project that writes the namespace itself
  // can write it relative to the project root (#4468).
  async buildRoots(ctx) {
    setLastMemberReport(undefined);
    setLastMemberRead(undefined);
    const configured = (ctx.config as { pulumi?: PulumiConfig }).pulumi?.member;
    if (!configured) return { entities: new Map() };
    const member =
      ctx.projectRoot && !path.isAbsolute(configured.dir) ? { ...configured, dir: path.resolve(ctx.projectRoot, configured.dir) } : configured;
    // The export the last apply through chant wrote to the index store
    // (#4546), else the checked-in stack-export.json.
    const { readStoredPulumiExport } = await import("./stack-export-snapshot");
    const fromStore = await readStoredPulumiExport({ dir: member.dir, ...(member.stack ? { stack: member.stack } : {}) });
    const [{ readPulumiMember }, { pulumiMemberFacts }] = await Promise.all([import("./workspace-member"), import("./member-read")]);
    const read = readPulumiMember({ member, ...(fromStore ? { stored: { doc: fromStore.doc, where: fromStore.where, key: fromStore.key } } : {}) });
    setLastMemberReport(read.report);
    setLastMemberRead({
      dir: member.dir,
      label: member.label ?? path.basename(member.dir),
      ...pulumiMemberFacts({ fs, path }, member, process.env),
      ...(member.engine ? { engine: member.engine } : {}),
      ...(member.stack ? { stack: member.stack } : {}),
      ...(read.doc !== undefined ? { doc: read.doc } : {}),
    });
    return { entities: read.entities, warnings: read.warnings };
  },

  /**
   * The stacks a change touched (#3183, INTENTIUS/plywood#22): a changed
   * `Pulumi.<stack>.yaml` is that stack, any other file of a project is every
   * stack with a config beside its `Pulumi.yaml`. Named as a `pulumi-up`
   * step's deploy unit, so `chant components pr-plan` and `fan-out --base`
   * select the components that update them. See ./changed-units.ts.
   */
  async changedUnits(ctx) {
    const { pulumiChangedUnits } = await import("./changed-units");
    return pulumiChangedUnits(ctx.projectRoot, ctx.changedFiles);
  },

  graphMeta() {
    const report = lastMemberReport();
    return report ? { pulumiMember: report } : undefined;
  },

  /**
   * Engine facts for a member on plunge (#4529): one `plunge graph --json
   * --stack <stack>`, each node's facts on `ResourceMetadata.facts`, and
   * `ownership: "unknown"` on every resource, so nothing decides from it. A
   * stock member runs nothing and is not-observed. See
   * `./describe-resources.ts`.
   */
  async describeResources(options) {
    const { describePulumiResources } = await import("./describe-resources");
    return describePulumiResources(options);
  },

  /**
   * What applying a planned update costs, from a preview's steps (#5338). A
   * query carries the steps as `previewSteps` or a preview node's `planActions`; `pulumiDisruptionQueries`
   * builds them from `pulumi preview --json`. See `./disruption.ts`.
   */
  async classifyDisruption(options) {
    const { classifyPulumiDisruption } = await import("./disruption");
    return classifyPulumiDisruption(options);
  },

  /**
   * Health for a stack's resources through the provider lexicons (#5338):
   * each covered type mapped to its provider's health type, with the id from
   * the stack's export. See `./health-targets.ts`.
   */
  async healthTargets(options) {
    const { pulumiHealthTargets } = await import("./health-targets");
    return pulumiHealthTargets(options);
  },

  /** A prediction over the stack export's resources, through core's engine client and this lexicon's rows (#5712). */
  async predictBehaviour(options) {
    const { createBehaviourPredict } = await import("@intentius/chant/behaviour-predict");
    return createBehaviourPredict({ kinds: [pulumiBehaviourKinds] })(options);
  },

  /**
   * The member's drift, as drift-record stream lines (#4455): `pulumi
   * refresh --preview-only --target` per resource, or `plunge drift
   * --resource --stream` for a member on plunge. See `./drift-read.ts`.
   */
  async readDrift(options) {
    const { readPulumiDrift } = await import("./drift-read");
    return readPulumiDrift(options);
  },

  lintRules() {
    return rules;
  },

  postSynthChecks() {
    return postSynthChecks;
  },

  auditCatalog() {
    return pulumiAuditCatalog;
  },

  // `lint: { presets: { pulumi: "recommended" } }` runs the merge-worthy checks and not the report-only ones; "all" is every check (#5712).
  lintPresets: pulumiLintPresets,

  // A Pulumi.yaml and the stack-export.json beside it, read as a build reads a member, for `chant audit` (#5712).
  auditEntities: auditPulumiEntities,

  /**
   * No `mcpTools()` and no `mcpResources()`, deliberately, as in the
   * terraform lexicon (#2220, #4494). The two shapes other lexicons serve
   * have nothing to serve here: `createDiffTool` diffs one build's serializer
   * output against the last, and this serializer writes `{}` on every build
   * (`./serializer.ts`); `createCatalogResource` serves the generated
   * resource registry, and this lexicon generates none. A member's preview
   * and drift already reach MCP through core's workspace tools, so the two
   * tier-2 "registers" checks stay honest gaps rather than stubs.
   */
  skills: loadSkills,

  // A `pulumi stack export` or a `Pulumi.yaml`, by content (#4510); see ./lint/lexicon-checks.ts.
  detectTemplate: looksLikePulumi,

  /**
   * `chant init --lexicon pulumi [--template <name>]` (#4510): a project that
   * reads one Pulumi member, by default; `watch`, the same project with a
   * `PulumiWatchOp`; and `plunge`, the watch for a member on plunge. See
   * `./init-templates.ts`.
   */
  initTemplates(template?: string): InitTemplateSet {
    if (template === "watch") return pulumiInitTemplates.watch;
    if (template === "plunge") return pulumiInitTemplates.plunge;
    return pulumiInitTemplates.member;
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

  // No declarable kinds, so no upstream spec to generate from, check against or measure.
  async generate(): Promise<void> {},
  async validate(): Promise<void> {},
  async coverage(): Promise<void> {},

  /** The bundle with `dist/manifest.json` (#4468); see `./codegen/package.ts`. */
  async package(options?: { verbose?: boolean; force?: boolean }): Promise<void> {
    const { packageLexicon } = await import("./codegen/package");
    const { writeBundleSpec } = await import("@intentius/chant/codegen/package");
    const { join, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");

    const { spec, stats } = await packageLexicon(options);
    const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)));
    writeBundleSpec(spec, join(pkgDir, "dist"));

    console.error(`Packaged ${stats.resources} resources, ${stats.ruleCount} rules, ${stats.skillCount} skills`);
  },
};
