/**
 * Compiling one environment of a release, and building its artifacts once
 * (#4026, ws-104 question 5), against fixture projects in temp directories.
 */

import { describe, test, expect } from "vitest";
import { withTestDir } from "@intentius/chant-test-utils";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO } from "../workspace/__fixtures__/contract-repo";
import { CapabilityRegistry, type DeployContext } from "./capability";
import type { DriverComponent } from "./driver";
import {
  buildReleaseArtifacts,
  buildStepsOf,
  compileEnvironment,
  recordedInputRefs,
  ReleaseCompileError,
  releaseChildCommand,
  spawnTargetCompiler,
  templateRefs,
  withOnlyArchiveSteps,
} from "./release-compile";

const api: DriverComponent = {
  name: "api",
  dependsOn: ["db"],
  deploy: [
    { phase: "Build", steps: [{ kind: "docker-build", context: "api", into: "api.tar" }, { kind: "zip-package", source: "fn", into: "fn.zip" }] },
    { phase: "Publish", steps: [{ kind: "publish-image", from: "archive:api.tar", template: "not-a-template.json" }] },
    {
      phase: "Apply",
      steps: [
        { kind: "gate", gate: "prod" },
        { kind: "cfn-deploy", template: "dist/api.template.json", imageRef: "@Publish.digest" },
        { kind: "cfn-deploy", template: "archive:dist/edge.template.json" },
        { kind: "helm-upgrade", chart: "charts/api", values: ["values/base.yaml", "$env.VALUES"] },
        { kind: "kubectl-apply", manifest: "@Render.path" },
        { phase: "Nested", steps: [{ kind: "kubectl-apply", manifest: "k8s/api.yaml" }] },
      ],
    },
  ],
};

describe("templateRefs", () => {
  test("lists the literal paths in template, manifest and values of deploy steps, without build or publish steps", () => {
    expect(templateRefs(api).map((r) => [r.kind, r.field, r.path])).toEqual([
      ["cfn-deploy", "template", "dist/api.template.json"],
      ["cfn-deploy", "template", "dist/edge.template.json"],
      ["helm-upgrade", "values", "values/base.yaml"],
      ["kubectl-apply", "manifest", "k8s/api.yaml"],
    ]);
  });
});

describe("recordedInputRefs (#4155)", () => {
  test("adds each kind's own fields to the template fields: a chart; a missing one need not exist", () => {
    expect(recordedInputRefs(api).map((r) => [r.kind, r.field, r.path, r.required])).toEqual([
      ["cfn-deploy", "template", "dist/api.template.json", true],
      ["cfn-deploy", "template", "dist/edge.template.json", true],
      ["helm-upgrade", "values", "values/base.yaml", true],
      ["helm-upgrade", "chart", "charts/api", false],
      ["kubectl-apply", "manifest", "k8s/api.yaml", true],
    ]);
  });
});

describe("withOnlyArchiveSteps", () => {
  test("keeps the archive steps alone, drops gates and every other step, and the dependencies", () => {
    expect(withOnlyArchiveSteps(api)).toEqual({
      name: "api",
      dependsOn: [],
      deploy: [{ phase: "Build", steps: [{ kind: "docker-build", context: "api", into: "api.tar" }, { kind: "zip-package", source: "fn", into: "fn.zip" }] }],
    });
    expect(withOnlyArchiveSteps({ name: "x", deploy: [{ phase: "Apply", steps: [{ kind: "cfn-deploy", template: "t.json" }] }] })).toBeUndefined();
  });

  test("buildStepsOf lists the build-time steps in order", () => {
    expect(buildStepsOf(api).map((s) => s.kind)).toEqual(["docker-build", "zip-package"]);
  });
});

function project(dir: string): void {
  writeFileSync(
    join(dir, "api.component.ts"),
    `export const api = {
      name: "api",
      dependsOn: [],
      deploy: [
        { phase: "Build", steps: [{ kind: "docker-build", context: "svc", into: "api.tar" }] },
        { phase: "Publish", steps: [{ kind: "publish-image", from: "archive:api.tar" }] },
        { phase: "Apply", steps: [{ kind: "gate", gate: "go" }, { kind: "cfn-deploy", template: "dist/api.template.json", imageRef: "@Publish.digest" }] },
      ],
    };
    export const off = { name: "off", dependsOn: [], enabled: false, deploy: [{ phase: "Apply", steps: [{ kind: "cfn-deploy", template: "dist/missing.json" }] }] };
    `,
  );
  mkdirSync(join(dir, "svc"), { recursive: true });
  writeFileSync(join(dir, "svc", "Dockerfile"), "FROM scratch\n");
}

describe("compileEnvironment", () => {
  test("runs the build command with CHANT_ENV, then reads the templates the enabled components name", async () => {
    await withTestDir(async (dir) => {
      project(dir);
      const target = await compileEnvironment(
        { projectDir: dir, buildCommand: `mkdir -p dist && printf '{"env":"%s"}' "$CHANT_ENV" > dist/api.template.json` },
        "staging",
      );
      expect(target.env).toBe("staging");
      expect(target.components).toEqual(["api"]);
      expect(target.templates).toEqual([{ component: "api", path: "dist/api.template.json", content: `{"env":"staging"}` }]);
      expect(target.buildSteps).toEqual({ api: [{ kind: "docker-build", context: "svc", into: "api.tar" }] });
      expect(target.buildInputs).toEqual({ api: ["svc", "svc/Dockerfile"] });
      expect(target.componentFiles).toEqual({ api: "api.component.ts" });
    });
  });

  test("records a chart directory file by file and names it in trees; a file that is not UTF-8 as base64 (#4155)", async () => {
    await withTestDir(async (dir) => {
      writeFileSync(
        join(dir, "web.component.ts"),
        `export const web = { name: "web", dependsOn: [], deploy: [{ phase: "Deploy", steps: [
          { kind: "helm-upgrade", release: "web", chart: "chart" },
          { kind: "helm-upgrade", release: "remote", chart: "bitnami/nginx", repo: "https://charts.example" },
        ] }] };`,
      );
      mkdirSync(join(dir, "chart", "charts"), { recursive: true });
      writeFileSync(join(dir, "chart", "Chart.yaml"), "name: web\n");
      writeFileSync(join(dir, "chart", "charts", "dep.tgz"), Buffer.from([0x1f, 0x8b, 0xff, 0x00]));
      const target = await compileEnvironment({ projectDir: dir }, "prod");
      expect(target.trees).toEqual([{ component: "web", path: "chart" }]);
      expect(target.templates).toEqual([
        { component: "web", path: "chart/Chart.yaml", content: "name: web\n" },
        { component: "web", path: "chart/charts/dep.tgz", content: Buffer.from([0x1f, 0x8b, 0xff, 0x00]).toString("base64"), encoding: "base64" },
      ]);
    });
  });

  test("records the files of the environment's own entry in a step's environments (#5360)", async () => {
    await withTestDir(async (dir) => {
      writeFileSync(
        join(dir, "net.component.ts"),
        `export const net = { name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [
          { kind: "cfn-deploy", environments: { staging: { template: "dist/staging.json" }, prod: { template: "dist/prod.json" } } },
        ] }] };`,
      );
      mkdirSync(join(dir, "dist"), { recursive: true });
      writeFileSync(join(dir, "dist", "staging.json"), "{}\n");
      writeFileSync(join(dir, "dist", "prod.json"), `{"prod":true}\n`);
      expect((await compileEnvironment({ projectDir: dir }, "prod")).templates).toEqual([{ component: "net", path: "dist/prod.json", content: `{"prod":true}\n` }]);
    });
  });

  test("refuses when a template a deploy names does not exist after the build", async () => {
    await withTestDir(async (dir) => {
      project(dir);
      const err = await compileEnvironment({ projectDir: dir }, "dev").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ReleaseCompileError);
      expect((err as Error).message).toMatch(/reads template "dist\/api.template.json", and no such file exists after the build for "dev"/);
    });
  });

  test("refuses when the build command fails", async () => {
    await withTestDir(async (dir) => {
      project(dir);
      await expect(compileEnvironment({ projectDir: dir, buildCommand: "exit 3" }, "dev")).rejects.toThrow(/the build command for "dev" exited 3/);
    });
  });
});

describe("buildReleaseArtifacts", () => {
  test("runs only the archive steps, once, and names each image and asset with its digest", async () => {
    await withTestDir(async (dir) => {
      writeFileSync(
        join(dir, "api.component.ts"),
        `export const api = {
          name: "api",
          dependsOn: [],
          deploy: [
            { phase: "Build", steps: [{ kind: "docker-build", context: ".", into: "api.tar" }, { kind: "zip-package", source: "fn", into: "fn.zip" }] },
            { phase: "Apply", steps: [{ kind: "gate", gate: "go" }, { kind: "cfn-deploy", template: "t.json" }] },
          ],
        };`,
      );
      const ran: string[] = [];
      const registry = new CapabilityRegistry();
      registry.register({ kind: "docker-build", async run(ctx: DeployContext, input: { into: string }) { ran.push(`${ctx.env}:docker-build`); return { archivePath: input.into, digest: "sha256:img" }; } } as never);
      registry.register({ kind: "zip-package", async run(ctx: DeployContext, input: { into: string }) { ran.push(`${ctx.env}:zip-package`); return { archivePath: input.into, digest: "sha256:zip" }; } } as never);
      registry.register({ kind: "cfn-deploy", async run() { ran.push("cfn-deploy"); return {}; } } as never);
      const artifacts = await buildReleaseArtifacts({ projectDir: dir }, "dev", ["api"], registry);
      expect(ran).toEqual(["dev:docker-build", "dev:zip-package"]);
      expect(artifacts).toEqual([
        { component: "api", kind: "image", path: "api.tar", digest: "sha256:img" },
        { component: "api", kind: "asset", path: "fn.zip", digest: "sha256:zip" },
      ]);
    });
  });
});

describe("spawnTargetCompiler (#4764)", () => {
  const CHANT = [process.execPath, "--import", pathToFileURL(join(REPO, "node_modules", "tsx", "dist", "loader.mjs")).href, join(REPO, "packages", "core", "src", "cli", "main.ts")];

  /** A component file that, with `--json` on the command line, prints a JSON document of its own on load; with `exit`, it then exits 0, as terragucci's scripts/coverage-gaps.ts did. */
  function printingProject(dir: string, exit: boolean): void {
    writeFileSync(
      join(dir, "api.component.ts"),
      `if (process.argv.includes("--json")) {
        console.log(JSON.stringify({ gaps: [], total: 0 }));
        ${exit ? "process.exit(0);" : ""}
      }
      export const api = { name: "api", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "cfn-deploy", template: "api.template.json" }] }] };
      `,
    );
    writeFileSync(join(dir, "api.template.json"), `{"Resources":{}}`);
  }

  test("refuses by environment when a module the project loads prints JSON and exits, in place of the target", async () => {
    await withTestDir(async (dir) => {
      printingProject(dir, true);
      const err = await spawnTargetCompiler({ projectDir: dir }, CHANT).compile("staging").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ReleaseCompileError);
      expect((err as Error).message).toMatch(/compiling "staging" printed something that is not a target/);
    });
  }, 60_000);

  test("refuses by environment when the file the child writes is not a target", async () => {
    await withTestDir(async (dir) => {
      const child = [process.execPath, "-e", `require("node:fs").writeFileSync(process.env.CHANT_RELEASE_COMPILE_RESULT, JSON.stringify({ gaps: [] }))`];
      await expect(spawnTargetCompiler({ projectDir: dir }, child).compile("prod")).rejects.toThrow(/compiling "prod" printed something that is not a target: its env is undefined/);
    });
  });

  test("compiles the target when a module the project loads prints JSON and goes on", async () => {
    await withTestDir(async (dir) => {
      printingProject(dir, false);
      const target = await spawnTargetCompiler({ projectDir: dir }, CHANT).compile("staging");
      expect(target.env).toBe("staging");
      expect(target.components).toEqual(["api"]);
      expect(target.templates).toEqual([{ component: "api", path: "api.template.json", content: `{"Resources":{}}` }]);
    });
  }, 60_000);
});

describe("the release cut's compile child runs through the member's release.bin (#5474)", () => {
  /** A member's `.chant/pipeline.ts`, with `release` as given. */
  function pipelineFile(dir: string, release: string): void {
    mkdirSync(join(dir, ".chant"), { recursive: true });
    writeFileSync(
      join(dir, ".chant", "pipeline.ts"),
      `import { pipeline } from "@intentius/chant/pipeline";

export default pipeline({
  name: "shop",
  defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" }, runner: "ubuntu-latest" },
  stages: [{ name: "staging", waves: [{ name: "staging", runs: [{ target: "staging" }] }], gate: { policy: "never" } }],
  ${release}
});
`,
    );
  }

  /** A stand-in for a product's bin: records the words it was started with and writes the target for the env it was given. */
  function fakeBin(dir: string, name: string): { command: string[]; seen: () => string[] } {
    const script = join(dir, `${name}.cjs`);
    const seen = join(dir, `${name}.argv.json`);
    writeFileSync(
      script,
      `const fs = require("node:fs");
const argv = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(argv));
const env = argv[argv.indexOf("--env") + 1];
fs.writeFileSync(process.env.CHANT_RELEASE_COMPILE_RESULT, JSON.stringify({ env, components: [], params: [], templates: [], buildSteps: {}, buildInputs: {}, componentFiles: {} }));
`,
    );
    return { command: [process.execPath, script], seen: () => JSON.parse(readFileSync(seen, "utf-8")) as string[] };
  }

  test("a member with release.bin compiles through it, with chant as the fallback", async () => {
    await withTestDir(async (dir) => {
      const yodel = fakeBin(dir, "yodel");
      const own = fakeBin(dir, "own");
      pipelineFile(dir, `release: { bin: ${JSON.stringify([...yodel.command, "chant"])} },`);
      const command = releaseChildCommand(dir, own.command);
      expect(command).toEqual({ command: [...yodel.command, "chant"], fallback: own.command });
      const target = await spawnTargetCompiler({ projectDir: dir }, command).compile("pipeline-dev");
      expect(target.env).toBe("pipeline-dev");
      expect(yodel.seen()).toEqual(["chant", "release", "compile", "--env", "pipeline-dev", "--json"]);
      expect(existsSync(join(dir, "own.argv.json"))).toBe(false);
    });
  });

  test("a member without release.bin compiles through chant", async () => {
    await withTestDir(async (dir) => {
      const own = fakeBin(dir, "own");
      pipelineFile(dir, `release: { cut: true },`);
      expect(releaseChildCommand(dir, own.command)).toEqual({ command: own.command });
      const target = await spawnTargetCompiler({ projectDir: dir }, releaseChildCommand(dir, own.command)).compile("staging");
      expect(target.env).toBe("staging");
      expect(own.seen()).toEqual(["release", "compile", "--env", "staging", "--json"]);
    });
  });

  test("a member with no pipeline compiles through chant", async () => {
    await withTestDir(async (dir) => {
      expect(releaseChildCommand(dir, ["chant-own"])).toEqual({ command: ["chant-own"] });
    });
  });

  describe("a release.bin run by npx --no-install", () => {
    const BIN = "chant-npx-bin-probe";

    /** A directory with a stand-in npx, first on the PATH, that records that it ran and then runs the product's bin. */
    async function compiled(dir: string, o: { bin?: string[]; path?: string[] } = {}): Promise<{ npx: boolean; own: boolean }> {
      const own = fakeBin(dir, "own");
      const product = fakeBin(dir, "product");
      const npxDir = join(dir, "npx-dir");
      mkdirSync(npxDir, { recursive: true });
      writeFileSync(join(npxDir, "npx"), `#!/bin/sh\necho ran > '${join(dir, "npx.ran")}'\nwhile [ "$1" != "${BIN}" ]; do shift; done; shift\nexec '${process.execPath}' '${join(dir, "product.cjs")}' "$@"\n`, { mode: 0o755 });
      const member = join(dir, "packages", "shop");
      mkdirSync(member, { recursive: true });
      pipelineFile(member, `release: { bin: ${JSON.stringify(o.bin ?? ["npx", "--no-install", BIN])} },`);
      const was = process.env.PATH;
      process.env.PATH = [npxDir, ...(o.path ?? []), was].join(delimiter);
      try {
        const target = await spawnTargetCompiler({ projectDir: member }, releaseChildCommand(member, own.command)).compile("staging");
        expect(target.env).toBe("staging");
      } finally {
        process.env.PATH = was;
      }
      if (existsSync(join(dir, "npx.ran"))) expect(product.seen()).toEqual(["release", "compile", "--env", "staging", "--json"]);
      return { npx: existsSync(join(dir, "npx.ran")), own: existsSync(join(dir, "own.argv.json")) };
    }
    const install = (at: string): void => {
      mkdirSync(at, { recursive: true });
      writeFileSync(join(at, BIN), "#!/bin/sh\n", { mode: 0o755 });
    };

    test("runs it when node_modules/.bin holds the bin, above the member too", async () => {
      await withTestDir(async (dir) => {
        install(join(dir, "node_modules", ".bin"));
        expect(await compiled(dir)).toEqual({ npx: true, own: false });
      });
    });

    test("runs it when the bin is installed globally, on the PATH alone", async () => {
      await withTestDir(async (dir) => {
        install(join(dir, "global", "bin"));
        expect(await compiled(dir, { path: [join(dir, "global", "bin")] })).toEqual({ npx: true, own: false });
      });
    });

    test("falls back to chant when the bin is in neither place, and npx never starts", async () => {
      await withTestDir(async (dir) => {
        expect(await compiled(dir)).toEqual({ npx: false, own: true });
      });
    });

    test("a npx command with a flag chant does not read is left to npx", async () => {
      await withTestDir(async (dir) => {
        expect(await compiled(dir, { bin: ["npx", "--no-install", "--quiet", BIN] })).toEqual({ npx: true, own: false });
      });
    });
  });

  test("a release.bin that is not on the PATH falls back to chant", async () => {
    await withTestDir(async (dir) => {
      const own = fakeBin(dir, "own");
      pipelineFile(dir, `release: { bin: ["chant-5474-not-installed", "chant"] },`);
      const target = await spawnTargetCompiler({ projectDir: dir }, releaseChildCommand(dir, own.command)).compile("staging");
      expect(target.env).toBe("staging");
      expect(own.seen()).toEqual(["release", "compile", "--env", "staging", "--json"]);
    });
  });
});
