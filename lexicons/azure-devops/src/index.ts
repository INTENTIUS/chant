// Plugin
export { azureDevOpsPlugin } from "./plugin";

// Serializer, and the pipeline text it writes, for a caller with plain pipeline data
export { azureDevOpsSerializer, emitPipelineYAML, PIPELINE_KEYS } from "./serializer";

// The one declarable kind: an Azure Pipelines file
export { Pipeline, type PipelineProps, type PipelineSchedule, type PipelineTrigger } from "./resources";

// The generators behind chant run --generate azure-devops and chant build --components --generate azure-devops (#5350)
export { generateAzureDevOpsPipeline } from "./components/generate-pipeline";
export { generateAzureDevOpsOpPipeline, adoOpFileName } from "./components/generate-op-pipeline";
export { generateAzureDevOpsOpWavesPipeline, buildAzureDevOpsOpWavesDoc } from "./components/generate-op-waves-pipeline";
export { generateAzureDevOpsProductPipeline, azurePrLoopDoc, type AzureDevOpsProductPipeline, type AzureDevOpsProductPipelineOptions } from "./components/generate-pr-pipeline";

// Cloud login with the pipeline's OIDC token, for a product's own job
export { adoTradeEnv, adoTradeLines, ADO_OIDC_REQUEST_VARS, OIDC_TOKEN_API_VERSION } from "./components/cloud-login";

// What the generators share
export { adoName, adoPool, DEFAULT_POOL } from "./components/ado-jobs";

// The first release with these parts
export { AZURE_DEVOPS_LEXICON_FLOOR } from "./chant-floors";
