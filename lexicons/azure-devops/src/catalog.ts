/**
 * The one kind the azure-devops lexicon declares, described once.
 *
 * The LSP's completions and hover, the bundle's `dist/meta.json` and the
 * docs all read this table, so a property added to `Pipeline` is added here
 * and reaches all three.
 */

import type { LexiconEntry } from "@intentius/chant/lsp/lexicon-providers";

export const PIPELINE_TYPE = "AzureDevOps::Pipeline";

export interface PropertyDoc {
  type: string;
  required?: boolean;
  description: string;
}

/** `Pipeline`'s properties, in the order the file lists them. */
export const PIPELINE_PROPERTIES: Record<string, PropertyDoc> = {
  header: { type: "string", description: "Comment lines written above the pipeline, such as how to add it in Azure DevOps." },
  trigger: { type: "string | string[] | object", description: "The CI trigger: `none`, a list of branches, or `{ branches, paths, tags, batch }`. Absent, Azure Pipelines runs the pipeline on a push to any branch." },
  pr: { type: "string | string[] | object", description: "The PR trigger for GitHub and Bitbucket repositories. An Azure Repos repository starts PR runs from a branch policy's build validation instead." },
  schedules: { type: "object[]", description: "Scheduled triggers: `{ cron, displayName, branches: { include }, always, batch }`. The cron is in UTC, and without `always: true` a schedule runs only when the code changed since its last successful run." },
  variables: { type: "Record<string, string> | object[]", description: "Pipeline variables. A secret variable reaches a script only through a step's `env`." },
  pool: { type: "string | object", description: "The agent pool: `{ name, demands }` or `{ vmImage }`." },
  resources: { type: "object", description: "Repositories, pipelines and containers the pipeline uses." },
  stages: { type: "object[]", description: "The stages, each `{ stage, displayName, dependsOn, condition, jobs }`." },
  jobs: { type: "object[]", description: "The jobs of a pipeline with one stage: `job` or `deployment` entries." },
  steps: { type: "object[]", description: "The steps of a pipeline with one job." },
};

/** The registry the LSP and `dist/meta.json` read: one resource entry. */
export const LEXICON_ENTRIES: Record<string, LexiconEntry> = {
  Pipeline: {
    resourceType: PIPELINE_TYPE,
    kind: "resource",
    lexicon: "azure-devops",
    propertyConstraints: Object.fromEntries(
      Object.entries(PIPELINE_PROPERTIES).map(([name, p]) => [name, { type: p.type, required: p.required ?? false }]),
    ),
  },
};
