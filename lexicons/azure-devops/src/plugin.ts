import type { LexiconPlugin, InitTemplateSet } from "@intentius/chant/lexicon";
import type { CompletionContext, HoverContext } from "@intentius/chant/lsp/types";
import { createSkillsLoader } from "@intentius/chant/lexicon-plugin-helpers";
import { azureDevOpsSerializer } from "./serializer";
import { rules } from "./lint/rules";
import { postSynthChecks } from "./lint/post-synth";
import { azureDevOpsAuditCatalog } from "./lint/audit-catalog";
import { completions } from "./lsp/completions";
import { hover } from "./lsp/hover";
import { generateAzureDevOpsPipeline } from "./components/generate-pipeline";
import { generateAzureDevOpsOpPipeline } from "./components/generate-op-pipeline";
import { generateAzureDevOpsOpWavesPipeline } from "./components/generate-op-waves-pipeline";

/**
 * azure-devops lexicon plugin (#5350): an Azure Pipelines file declared as
 * data (`Pipeline`), and the generators behind `chant run --generate
 * azure-devops` and `chant build --components --generate azure-devops`.
 *
 * Its one kind is written by hand, so `generate` only writes the post-synth
 * barrel, and there is no upstream spec to validate against or measure
 * coverage of.
 */
export const azureDevOpsPlugin: LexiconPlugin = {
  name: "azure-devops",
  serializer: azureDevOpsSerializer,
  auditCatalog: () => azureDevOpsAuditCatalog,

  // The deploy and gated-wave pipelines of a component project.
  generateComponentPipeline: (components, options) => generateAzureDevOpsPipeline(components, options),
  // One pipeline file per scheduled Op.
  generateOpPipeline: (ops, options) => generateAzureDevOpsOpPipeline(ops, options),
  // An Op waves spec as one pipeline, a stage per wave.
  generateOpWavesPipeline: (spec, options) => generateAzureDevOpsOpWavesPipeline(spec, options),

  skills: createSkillsLoader(import.meta.url, [
    {
      file: "chant-azure-devops.md",
      name: "chant-azure-devops",
      description: "Generate Azure Pipelines files for Ops, Op waves and components with chant, and declare a pipeline as data",
      triggers: [
        { type: "context" as const, value: "azure-devops" },
        { type: "file-pattern" as const, value: "**/azure-pipelines*.yml" },
      ],
    },
  ]),

  async generate(): Promise<void> {
    const { generate } = await import("./codegen/generate");
    generate();
  },

  // Nothing upstream to check the hand-written kind against.
  async validate(): Promise<void> {},
  async coverage(): Promise<void> {},

  async package(options?: { verbose?: boolean; force?: boolean }): Promise<void> {
    const { packageLexicon } = await import("./codegen/package");
    const { writeBundleSpec } = await import("@intentius/chant/codegen/package");
    const { join, dirname } = await import("path");
    const { fileURLToPath } = await import("url");
    const { spec } = await packageLexicon(options);
    writeBundleSpec(spec, join(dirname(dirname(fileURLToPath(import.meta.url))), "dist"));
  },

  lintRules() {
    return rules;
  },

  postSynthChecks() {
    return postSynthChecks;
  },

  initTemplates(): InitTemplateSet {
    return {
      src: {
        "pipeline.ts": `import { Pipeline } from "@intentius/chant-lexicon-azure-devops";

export const nightly = new Pipeline({
  trigger: "none",
  pr: "none",
  schedules: [{ cron: "0 3 * * *", displayName: "nightly", branches: { include: ["main"] }, always: true }],
  pool: { vmImage: "ubuntu-latest" },
  steps: [{ checkout: "self", fetchDepth: 0 }, { script: "npm ci && npx chant run drift", displayName: "chant run drift" }],
});
`,
      },
    };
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
