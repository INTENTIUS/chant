import { Composite, mergeDefaults } from "@intentius/chant/composite";
import { Job, Step, Workflow } from "../generated/index";
import { actionRef } from "../action-pins";

export interface DockerBuildProps {
  /** Image tag. Default: "${{ github.sha }}" */
  tag?: string;
  /** Dockerfile path. Default: "Dockerfile" */
  dockerfile?: string;
  /** Build context. Default: "." */
  context?: string;
  /** Container registry. Default: "ghcr.io" */
  registry?: string;
  /** Full image name. Default: "ghcr.io/${{ github.repository }}" */
  imageName?: string;
  /** Also tag as :latest. Default: true */
  tagLatest?: boolean;
  /** Extra docker build-args */
  buildArgs?: Record<string, string>;
  /** Push image after build. Default: true */
  push?: boolean;
  /** Multi-platform targets. e.g. ["linux/amd64", "linux/arm64"] */
  platforms?: string[];
  /** Runner label. Default: "ubuntu-latest" */
  runsOn?: string;
  defaults?: {
    job?: Partial<ConstructorParameters<typeof Job>[0]>;
    workflow?: Partial<ConstructorParameters<typeof Workflow>[0]>;
  };
}

export const DockerBuild = Composite((props: DockerBuildProps) => {
  const {
    tag = "${{ github.sha }}",
    dockerfile = "Dockerfile",
    context = ".",
    registry = "ghcr.io",
    imageName = "ghcr.io/${{ github.repository }}",
    tagLatest = true,
    buildArgs,
    push = true,
    platforms,
    runsOn = "ubuntu-latest",
    defaults,
  } = props;

  // ── Steps ──────────────────────────────────────────────────────────
  const checkout = new Step({ name: "Checkout", uses: actionRef("actions/checkout") });

  const login = new Step({
    name: "Log in to container registry",
    uses: actionRef("docker/login-action"),
    with: {
      registry,
      username: "${{ github.actor }}",
      password: "${{ secrets.GITHUB_TOKEN }}",
    },
  });

  const setupBuildx = new Step({
    name: "Set up Docker Buildx",
    uses: actionRef("docker/setup-buildx-action"),
  });

  // Build tags for metadata action
  const tags = [`${imageName}:${tag}`];
  if (tagLatest) {
    tags.push(`${imageName}:latest`);
  }

  const metadata = new Step({
    name: "Extract metadata",
    id: "meta",
    uses: actionRef("docker/metadata-action"),
    with: {
      images: imageName,
      tags: tags.join("\n"),
    },
  });

  const buildPushWith: Record<string, string> = {
    context,
    file: dockerfile,
    push: String(push),
    tags: "${{ steps.meta.outputs.tags }}",
    labels: "${{ steps.meta.outputs.labels }}",
  };

  if (platforms && platforms.length > 0) {
    buildPushWith.platforms = platforms.join(",");
  }

  if (buildArgs) {
    buildPushWith["build-args"] = Object.entries(buildArgs)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
  }

  const buildPush = new Step({
    name: "Build and push",
    uses: actionRef("docker/build-push-action"),
    with: buildPushWith,
  });

  const job = new Job(mergeDefaults({
    "runs-on": runsOn,
    steps: [checkout, login, setupBuildx, metadata, buildPush],
  }, defaults?.job));

  const workflow = new Workflow(mergeDefaults({
    name: "Docker Build",
    on: {
      push: { branches: ["main"] },
    },
    permissions: {
      contents: "read",
      packages: "write",
    },
  }, defaults?.workflow));

  return { workflow, job };
}, "DockerBuild");
