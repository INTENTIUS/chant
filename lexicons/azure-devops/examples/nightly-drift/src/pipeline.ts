import { Pipeline } from "@intentius/chant-lexicon-azure-devops";

// A drift check runs because time passed, not because the code changed, so
// its schedule runs every night (always) and nothing else starts it.
export const nightly = { cron: "0 3 * * *", displayName: "nightly drift check", branches: { include: ["main"] }, always: true };

export const agent = { vmImage: "ubuntu-latest" };

export const steps = [
  { checkout: "self", fetchDepth: 0 },
  { task: "NodeTool@0", displayName: "Use Node 22", inputs: { versionSpec: "22.x" } },
  { script: "npm ci", displayName: "Install" },
  { script: "npx chant run drift", displayName: "chant run drift" },
];

const nightlyDrift = new Pipeline({
  header: "Nightly drift check: add this file as a pipeline in Azure DevOps.",
  trigger: "none",
  pr: "none",
  schedules: [nightly],
  pool: agent,
  steps,
});

export { nightlyDrift };
