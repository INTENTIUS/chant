/**
 * Release mode run in process over a real engine (#5677): a project copied
 * into a temporary git repository with a bare remote beside it, a release
 * cut from its pushed commit, and that release promoted into each stage
 * through the stage's waves.
 *
 * A lexicon gives the project's files, its targets, and the two things that
 * differ per engine: the step that applies a target and a change made
 * outside chant, which moves a plan. The stages, their waves and the
 * component each run records under come from the lexicon's own
 * `./release-targets`, so the map is exercised with the promotion. State is
 * local to the directory, and nothing reaches a cloud.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { vi } from "vitest";
import type { ParsedArgs } from "@intentius/chant/cli/registry";
import type { LexiconPlugin } from "@intentius/chant/lexicon";
import { releaseTargetRun, wavesPerStage, type PipelineDeclaration, type ReleaseTargets } from "@intentius/chant/pipeline";

const REPO = join(import.meta.dirname, "..", "..", "..");
/** What a CI job sets that would change who acts or where a run came from. */
const CI_VARS = ["CI", "GITHUB_ACTIONS", "GITHUB_RUN_ID", "GITHUB_SHA", "GITHUB_ACTOR", "GITHUB_REPOSITORY", "GITHUB_TOKEN", "GITLAB_CI", "CI_PIPELINE_ID", "GITLAB_USER_LOGIN", "CHANT_ENV"];

export interface ReleaseModeProject {
  plugin: LexiconPlugin;
  /** The project's files, by path. `dir` is where they are written. */
  files: (dir: string) => Record<string, string>;
  /** The components a release carries, in dependency order: one wave each. */
  components: readonly string[];
  /** The lexicon's map of the project's targets. */
  map: ReleaseTargets;
  /** The step that applies a target, as the pipeline's `defaults.step`. */
  step: { kind: string } & Record<string, unknown>;
  /** What each run adds to the step, when the target alone does not say it. */
  input?: (target: string) => Record<string, unknown>;
  /** Files the engine writes beside the source, for `.gitignore`. */
  ignore?: readonly string[];
}

export const RELEASE_MODE_STAGES = ["dev", "prod"] as const;

export class ReleaseModeEstate {
  readonly dir: string;
  private readonly root: string;
  private readonly cwd = process.cwd();
  private readonly env = { ...process.env };
  private runs = 0;
  /** What the last command printed on stderr. */
  said = "";

  private constructor(private readonly project: ReleaseModeProject) {
    this.root = realpathSync(mkdtempSync(join(tmpdir(), "chant-release-mode-")));
    this.dir = join(this.root, "app");
  }

  /** The project committed and pushed, with every check of the commit recorded as passed. */
  static create(project: ReleaseModeProject, promote: PipelineDeclaration["promote"]): ReleaseModeEstate {
    if (project.map.problems.length > 0) throw new Error(project.map.problems.join("; "));
    const e = new ReleaseModeEstate(project);
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(e.root, "app.git")]);
    execFileSync("git", ["init", "-q", "-b", "main", e.dir]);
    e.git("config", "user.email", "ci@example.test");
    e.git("config", "user.name", "ci");
    e.git("remote", "add", "origin", join(e.root, "app.git"));
    for (const [path, text] of Object.entries(project.files(e.dir))) e.write(path, text);
    symlinkSync(join(REPO, "node_modules"), join(e.dir, "node_modules"));
    e.write(".gitignore", ["node_modules", ".chant/op-waves/", ...(project.ignore ?? []), ""].join("\n"));
    e.write(".chant/pipeline.ts", e.pipeline(promote));
    e.commit("the estate");
    for (const key of CI_VARS) delete process.env[key];
    process.chdir(e.dir);
    return e;
  }

  dispose(): void {
    process.chdir(this.cwd);
    for (const key of Object.keys(process.env)) if (!(key in this.env)) delete process.env[key];
    Object.assign(process.env, this.env);
    rmSync(this.root, { recursive: true, force: true });
  }

  git(...args: string[]): string {
    return execFileSync("git", args, { cwd: this.dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  }

  write(path: string, text: string): void {
    mkdirSync(dirname(join(this.dir, path)), { recursive: true });
    writeFileSync(join(this.dir, path), text);
  }

  /** A merge to main, with its checks passed. */
  commit(message: string): void {
    this.git("add", ".");
    this.git("commit", "-q", "-m", message);
    this.git("push", "-q", "origin", "main");
    this.git("fetch", "-q", "origin");
    this.git("tag", `ci/green/${this.git("rev-parse", "HEAD")}`);
  }

  /** The pipeline a product writes: each stage's waves are the first stage's, over its own targets. */
  private pipeline(promote: PipelineDeclaration["promote"]): string {
    const { project } = this;
    const [first] = RELEASE_MODE_STAGES;
    const waves = project.components.map((component) => ({ name: component, runs: [{ target: project.map.components.find((c) => c.component === component)!.byEnvironment[first]! }] }));
    const move = releaseTargetRun(project.map, { moveFrom: first });
    const perStage = wavesPerStage({
      stages: RELEASE_MODE_STAGES,
      waves,
      empty: "keep",
      run: (run, stage) => {
        const there = move(run, stage);
        return there && project.input ? { ...there, input: project.input(there.target) } : there;
      },
    });
    const declaration = {
      name: "estate",
      defaults: { op: "estate", step: project.step },
      promote,
      stages: RELEASE_MODE_STAGES.map((name) => ({ name, gate: { policy: name === first ? "never" : "always" }, waves: perStage[name].map((w) => ({ ...w, gate: "never" })) })),
    };
    return `import { pipeline } from "@intentius/chant/pipeline";\n\nexport default pipeline(${JSON.stringify(declaration, null, 2)});\n`;
  }

  private async handle(run: (ctx: never) => Promise<number>, args: Partial<ParsedArgs>): Promise<number> {
    const lines: string[] = [];
    const spies = [vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" "))), vi.spyOn(console, "log").mockImplementation(() => {})];
    try {
      const base = { command: "", path: ".", format: "", fix: false, watch: false, verbose: false, help: false, live: false, runId: `run-${++this.runs}`, actor: "ci" };
      const { plugin } = this.project;
      return await run({ args: { ...base, ...args } as ParsedArgs, plugins: [plugin], serializers: [plugin.serializer] } as never);
    } finally {
      for (const s of spies) s.mockRestore();
      this.said = stripVTControlCharacters(lines.join("\n"));
    }
  }

  /** `chant release cut <label> --yes`, as a process: the cut compiles each environment in a child of the CLI it runs in. */
  cut(label: string): void {
    const loader = pathToFileURL(join(REPO, "node_modules", "tsx", "dist", "loader.mjs")).href;
    execFileSync(process.execPath, ["--import", loader, join(REPO, "packages", "core", "src", "cli", "main.ts"), "release", "cut", label, "--yes"], { cwd: this.dir, stdio: "pipe" });
  }

  /** `chant components promote --to <stage> --release <label>`. */
  async promote(stage: string, release: string): Promise<number> {
    const { runComponentsPromote } = await import("@intentius/chant/cli/handlers/promote");
    return this.handle(runComponentsPromote, { command: "components", path: "promote", migrateTo: stage, release });
  }

  /** Runs the `chant approve` line the last command printed, as a reviewer. */
  async approve(): Promise<boolean> {
    const line = /chant approve (\S+) (\S+)([^\n]*)/.exec(this.said);
    if (!line) throw new Error(`no approve line in: ${this.said}`);
    const flag = (name: string): string | undefined => new RegExp(`--${name} (\\S+)`).exec(line[3]!)?.[1];
    const { recordGateApproval } = await import("@intentius/chant/cli/handlers/approve");
    const plan = flag("plan");
    const environment = flag("env");
    return (await recordGateApproval(line[1]!, line[2]!, { actor: "github:alice", ...(plan ? { plan } : {}), ...(environment ? { environment } : {}) })).ok;
  }
}
