import { Composite, withDefaults, mergeDefaults } from "@intentius/chant/composite";
import { Job, Step, Workflow } from "../generated/index";
import { actionRef } from "../action-pins";

export interface NodePipelineProps {
  /** Node.js version. Default: "22" */
  nodeVersion?: string;
  /** Package manager. Default: "npm" */
  packageManager?: "npm" | "pnpm" | "yarn" | "bun";
  /** Build script name. Default: "build" */
  buildScript?: string;
  /** Test script name. Default: "test" */
  testScript?: string;
  /** Override auto-detected install command */
  installCommand?: string;
  /** Build artifact paths. Default: ["dist/"] */
  buildArtifactPaths?: string[];
  /** Artifact name. Default: "build-output" */
  artifactName?: string;
  /** Artifact retention days. Default: 1 */
  artifactRetentionDays?: number;
  /** Runner label. Default: "ubuntu-latest" */
  runsOn?: string;
  defaults?: {
    buildJob?: Partial<ConstructorParameters<typeof Job>[0]>;
    testJob?: Partial<ConstructorParameters<typeof Job>[0]>;
    workflow?: Partial<ConstructorParameters<typeof Workflow>[0]>;
  };
}

const cacheConfig = {
  npm: {
    cache: "npm",
    installCmd: "npm ci",
    runPrefix: "npm run",
    setupAction: actionRef("actions/setup-node"),
  },
  pnpm: {
    cache: "pnpm",
    installCmd: "pnpm install --frozen-lockfile",
    runPrefix: "pnpm run",
    setupAction: actionRef("actions/setup-node"),
  },
  yarn: {
    cache: "yarn",
    installCmd: "yarn install --frozen-lockfile",
    runPrefix: "yarn",
    setupAction: actionRef("actions/setup-node"),
  },
  bun: {
    cache: undefined,
    installCmd: "bun install --frozen-lockfile",
    runPrefix: "bun run",
    setupAction: actionRef("oven-sh/setup-bun"),
  },
} as const;

export const NodePipeline = Composite((props: NodePipelineProps) => {
  const {
    nodeVersion = "22",
    packageManager = "npm",
    buildScript = "build",
    testScript = "test",
    installCommand,
    buildArtifactPaths = ["dist/"],
    artifactName = "build-output",
    artifactRetentionDays = 1,
    runsOn = "ubuntu-latest",
    defaults,
  } = props;

  const pm = cacheConfig[packageManager];
  const install = installCommand ?? pm.installCmd;
  const run = pm.runPrefix;

  const isBun = packageManager === "bun";

  // ── Build job steps ────────────────────────────────────────────────
  const buildCheckout = new Step({ name: "Checkout", uses: actionRef("actions/checkout") });

  const buildSetup = isBun
    ? new Step({ name: "Setup Bun", uses: actionRef("oven-sh/setup-bun") })
    : new Step({
        name: "Setup Node.js",
        uses: actionRef("actions/setup-node"),
        with: { "node-version": nodeVersion, cache: pm.cache },
      });

  const buildInstall = new Step({ name: "Install dependencies", run: install });

  const buildRun = new Step({ name: "Build", run: `${run} ${buildScript}` });

  const buildUpload = new Step({
    name: "Upload build artifacts",
    uses: actionRef("actions/upload-artifact"),
    with: {
      name: artifactName,
      path: buildArtifactPaths.join("\n"),
      "retention-days": String(artifactRetentionDays),
    },
  });

  const buildJob = new Job(mergeDefaults({
    "runs-on": runsOn,
    steps: [buildCheckout, buildSetup, buildInstall, buildRun, buildUpload],
  }, defaults?.buildJob));

  // ── Test job steps ─────────────────────────────────────────────────
  const testCheckout = new Step({ name: "Checkout", uses: actionRef("actions/checkout") });

  const testSetup = isBun
    ? new Step({ name: "Setup Bun", uses: actionRef("oven-sh/setup-bun") })
    : new Step({
        name: "Setup Node.js",
        uses: actionRef("actions/setup-node"),
        with: { "node-version": nodeVersion, cache: pm.cache },
      });

  const testInstall = new Step({ name: "Install dependencies", run: install });

  const testDownload = new Step({
    name: "Download build artifacts",
    uses: actionRef("actions/download-artifact"),
    with: { name: artifactName },
  });

  const testRun = new Step({ name: "Test", run: `${run} ${testScript}` });

  const testJob = new Job(mergeDefaults({
    "runs-on": runsOn,
    needs: ["build"],
    steps: [testCheckout, testSetup, testInstall, testDownload, testRun],
  }, defaults?.testJob));

  // ── Workflow ───────────────────────────────────────────────────────
  const workflow = new Workflow(mergeDefaults({
    name: "Node Pipeline",
    on: {
      push: { branches: ["main"] },
      pull_request: { branches: ["main"] },
    },
  }, defaults?.workflow));

  return { workflow, buildJob, testJob };
}, "NodePipeline");

/** NodePipeline preset for Bun projects. */
export const BunPipeline = withDefaults(NodePipeline, { packageManager: "bun" as const });

/** NodePipeline preset for pnpm projects. */
export const PnpmPipeline = withDefaults(NodePipeline, { packageManager: "pnpm" as const });

/** NodePipeline preset for Yarn projects. */
export const YarnPipeline = withDefaults(NodePipeline, { packageManager: "yarn" as const });
