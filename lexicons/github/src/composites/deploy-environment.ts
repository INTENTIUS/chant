import { Composite, mergeDefaults } from "@intentius/chant/composite";
import { Job, Step } from "../generated/index";
import { actionRef } from "../action-pins";

export interface DeployEnvironmentProps {
  /** Environment name. Required. */
  name: string;
  /** Deploy command(s). Required. */
  deployScript: string | string[];
  /** Cleanup command(s). Default: 'echo "Cleaning up..."' */
  cleanupScript?: string | string[];
  /** Environment URL */
  url?: string;
  /** Concurrency group. Default: "deploy-{name}" */
  concurrencyGroup?: string;
  /** Cancel in-progress deploys. Default: true */
  cancelInProgress?: boolean;
  /** Runner label. Default: "ubuntu-latest" */
  runsOn?: string;
  defaults?: {
    deployJob?: Partial<ConstructorParameters<typeof Job>[0]>;
    cleanupJob?: Partial<ConstructorParameters<typeof Job>[0]>;
  };
}

export const DeployEnvironment = Composite((props: DeployEnvironmentProps) => {
  const {
    name,
    deployScript,
    cleanupScript = 'echo "Cleaning up..."',
    url,
    concurrencyGroup,
    cancelInProgress = true,
    runsOn = "ubuntu-latest",
    defaults,
  } = props;

  const group = concurrencyGroup ?? `deploy-${name}`;
  const deployScriptArr = Array.isArray(deployScript) ? deployScript : [deployScript];
  const cleanupScriptArr = Array.isArray(cleanupScript) ? cleanupScript : [cleanupScript];

  // ── Deploy job ─────────────────────────────────────────────────────
  const deploySteps = [
    new Step({ name: "Checkout", uses: actionRef("actions/checkout") }),
    ...deployScriptArr.map(
      (cmd: string) => new Step({ name: "Deploy", run: cmd }),
    ),
  ];

  const environment: Record<string, string> = { name };
  if (url) {
    environment.url = url;
  }

  const deployJob = new Job(mergeDefaults({
    "runs-on": runsOn,
    environment,
    concurrency: {
      group,
      "cancel-in-progress": cancelInProgress,
    },
    steps: deploySteps,
  }, defaults?.deployJob));

  // ── Cleanup job ────────────────────────────────────────────────────
  const cleanupSteps = [
    new Step({ name: "Checkout", uses: actionRef("actions/checkout") }),
    ...cleanupScriptArr.map(
      (cmd: string) => new Step({ name: "Cleanup", run: cmd }),
    ),
  ];

  const cleanupJob = new Job(mergeDefaults({
    "runs-on": runsOn,
    environment: { name },
    steps: cleanupSteps,
  }, defaults?.cleanupJob));

  return { deployJob, cleanupJob };
}, "DeployEnvironment");
