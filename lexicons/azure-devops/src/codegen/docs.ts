/**
 * The azure-devops lexicon's docs. The overview and the serialization page
 * are here; the page of what each generator writes, and what it refuses, is
 * authored MDX under docs/pages/. writeDocsSite puts the pages in the main
 * docs site under docs/src/content/docs/lexicons/azure-devops/.
 */

import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { docsPipeline, writeDocsSite, type DocsConfig } from "@intentius/chant/codegen/docs";

const pkgDir = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const overview = `The **azure-devops** lexicon writes Azure Pipelines files. \`chant run --generate azure-devops\` writes one pipeline per Op and a stage per wave of an Op waves spec, and \`chant build --components --generate azure-devops\` writes a component project's deploy or gated-wave pipeline. Its one declarable kind, \`Pipeline\`, holds a pipeline file as data.

Install it with:

\`\`\`bash
npm install --save-dev @intentius/chant-lexicon-azure-devops
\`\`\`

## Quick Start

Generate a pipeline for each Op that declares a schedule, then add each file in \`.azure-pipelines/\` as a pipeline in Azure DevOps:

\`\`\`bash
npx chant run --generate azure-devops
\`\`\`

[Azure Pipelines](/chant/lexicons/azure-devops/pipelines/) lists what each generator writes, and what it refuses.

Declare a pipeline by hand:

\`\`\`typescript
import { Pipeline } from "@intentius/chant-lexicon-azure-devops";

export const nightly = new Pipeline({
  trigger: "none",
  pr: "none",
  schedules: [{ cron: "0 3 * * *", displayName: "nightly", branches: { include: ["main"] }, always: true }],
  pool: { vmImage: "ubuntu-latest" },
  steps: [{ checkout: "self", fetchDepth: 0 }, { script: "npx chant run drift", displayName: "chant run drift" }],
});
\`\`\``;

const outputFormat = `A build writes its one \`Pipeline\` as the YAML Azure Pipelines reads. The top-level keys come out in this order, whatever order they were declared in: \`trigger\`, \`pr\`, \`schedules\`, \`variables\`, \`pool\`, \`resources\`, \`stages\`, \`jobs\`, \`steps\`. Each value is written as declared. A \`header\` becomes comment lines above them.

ADO001 warns about a Pipeline with no \`trigger\`, which Azure Pipelines runs on a push to any branch. ADO101 warns about a schedule with no \`always\`, which Azure Pipelines skips when nothing changed since its last successful run.

## Applying

Commit the file and add it as a pipeline in Azure DevOps, once. Azure Pipelines reads it from the branch it runs on.`;

/** Generate the azure-devops lexicon's docs. */
export async function generateDocs(options?: { verbose?: boolean }): Promise<void> {
  const config: DocsConfig = {
    name: "azure-devops",
    displayName: "Azure DevOps",
    description: "Azure Pipelines files for Ops, Op waves and components, and a pipeline declared as data",
    distDir: join(pkgDir, "dist"),
    outDir: join(pkgDir, "docs"),
    srcDir: join(pkgDir, "src"),
    basePath: process.env.DOCS_BASE_PATH ?? "/chant/lexicons/azure-devops/",
    overview,
    outputFormat,
    serviceFromType: (type: string) => type.split("::")[1] ?? type,
  };
  const result = docsPipeline(config);
  writeDocsSite(config, result);
  if (options?.verbose) console.error(`Generated docs: ${result.stats.resources} resources, ${result.stats.rules} rules`);
}
