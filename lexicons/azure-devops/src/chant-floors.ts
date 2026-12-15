/**
 * The floors of the azure-devops lexicon's parts: for each part a product
 * may feature-detect on, the first release of
 * `@intentius/chant-lexicon-azure-devops` that has it. chant core's floor
 * table (`@intentius/chant/floor-table`) lists them beside core's, with this
 * package's name. `NEXT_RELEASE` names the next azure-devops lexicon release,
 * resolved from this lexicon's own releases when it packs.
 */
import { NEXT_RELEASE } from "@intentius/chant/release-floors";

/** The first azure-devops lexicon release: `Pipeline` for an Azure Pipelines file, the generators behind `chant run --generate azure-devops` (one pipeline per Op, and an Op waves spec as a stage per wave) and `chant build --components --generate azure-devops` (the deploy and gated-wave pipelines, and the pull request loop), a product's pull request pipeline (`generateAzureDevOpsProductPipeline`), each job's OIDC token requested for a service connection and traded for its cloud identity, and the ADO rules (#5350). */
export const AZURE_DEVOPS_LEXICON_FLOOR = NEXT_RELEASE;
