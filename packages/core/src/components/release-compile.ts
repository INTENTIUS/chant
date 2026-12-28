/**
 * Compiling a release (#4026, ws-104 question 5): what one environment
 * compiles to, and the artifacts built once.
 *
 * A template is synthesized for one environment per invocation: `--env` sets
 * `CHANT_ENV` before the project is imported, and `*.component.ts` files are
 * imported with a plain `import()`, which caches the module. So each
 * environment is compiled in a child process of its own
 * ({@link spawnTargetCompiler}), running `chant release compile --env <env>`,
 * which calls {@link compileEnvironment} in that process and writes the
 * result as JSON to the file the parent names in
 * {@link RELEASE_COMPILE_RESULT_ENV} (#4764), so a module the project loads
 * that prints to stdout can't stand in for it. The artifacts are built in one more child, for the first
 * environment in which each component is enabled ({@link buildReleaseArtifacts}).
 *
 * What counts as a template is data, as the build and publish kinds are in
 * ./promote.ts: a literal path in a deploy step's `template`, `manifest` or
 * `values` field ({@link TEMPLATE_FIELDS}), read after the environment's build
 * command has run. A path with the `archive:` prefix names the file after it.
 *
 * Since #4155 a cut also records the other local paths a deploy step names
 * ({@link recordedInputRefs}: a Helm chart, a kustomize directory, a sync's
 * source tree, the fields `./deploy-inputs.ts` lists). A directory is
 * recorded file by file and named in the target's `trees`; a file that is not
 * UTF-8 is recorded as base64. Such a path that does not exist after the
 * build, as a chart named from a repository, is not recorded, and the
 * promote leaves it as written.
 *
 * Since #4542 a step whose capability answers `releaseInputs` has its files
 * recorded the same way: `terraform-apply` names a root by key, and the
 * terraform lexicon answers the root's directory, its local modules and its
 * var files ({@link stepReleaseInputs}). Each directory is named in `trees`.
 * A step whose files can't be deployed from a copy is printed and left out.
 *
 * A project with no components (#4046) is compiled the way `chant build --env
 * <env> -o <output>` builds it ({@link compileBuildOutput}): every file that
 * build writes is a template with `component: null`, and the target's params
 * are the build's `buildParams`. The files are kept in memory rather than read
 * back from disk, so a file an earlier build left behind is never recorded.
 */

import { spawn, spawnSync } from "node:child_process";
import { isUtf8 } from "node:buffer";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { loadChantConfig, resolveSourceDir, type ChantConfig } from "../config";
import { resolveFlaggedBuildParams } from "../flag-params";
import { discoverComponents } from "./discover";
import { withoutDisabled } from "./cli-support";
import { applyConfigDefaults } from "./config-defaults";
import { fanOutRegistry } from "./fan-out-support";
import { ARCHIVE_STEP_KINDS, BUILD_STEP_KINDS, PUBLISH_STEP_KINDS } from "./promote";
import { DriverRunFailure, runInterpretDriver, type DriverComponent, type DriverGate, type DriverPhase, type DriverStep } from "./driver";
import type { CapabilityRegistry, ReleaseInputs, ReleaseInputsUnbound } from "./capability";
import { memoryGateLedgerPort } from "../op/gate";
import type { ReleaseArtifact, ReleaseParam } from "../lifecycle/release-store";
import { RELEASE_DIGESTS_ENV } from "../lifecycle/release-images";
import { readMemberPipeline } from "../pipeline/read";

/** The deploy step fields whose literal file paths are a component's templates. */
export { TEMPLATE_FIELDS } from "./deploy-inputs";
import { componentForEnvironment } from "./step-environments";
import { DEPLOY_INPUT_FIELDS, directoryFiles, ignoredByGit, TEMPLATE_FIELDS, walkFiles } from "./deploy-inputs";

/** The prefix a step may write before an archive-relative template path. */
const ARCHIVE_PREFIX = "archive:";

/** One template a component's deploy reads, as the step names it. */
export interface TemplateRef {
  component: string;
  phase: string;
  kind: string;
  field: string;
  /** The value as written in the step. */
  value: string;
  /** The file it names, relative to the member's directory as written (the `archive:` prefix removed). */
  path: string;
}

/** A compiled template: its path and its bytes. */
export interface CompiledTemplate {
  component: string | null;
  path: string;
  /** The text, or the base64 of the bytes under `encoding: "base64"`. */
  content: string;
  encoding?: "base64";
}

/** What one environment compiles to. */
export interface CompiledTarget {
  env: string;
  params: ReleaseParam[];
  /** The components enabled in this environment, by name. */
  components: string[];
  /** Each component's build-time steps, as declared for this environment, in composition order. */
  buildSteps: Record<string, unknown[]>;
  /**
   * Each component's publish steps (`PUBLISH_STEP_KINDS`), as declared for
   * this environment, in composition order (#4027). The cut's dry run shows
   * them as what each environment's deploy publishes. Absent from a compiler
   * that does not report them.
   */
  publishSteps?: Record<string, unknown[]>;
  /** For each component, the files its build steps read, relative to the member's directory. Used to tell whether an artifact's source changed. */
  buildInputs: Record<string, string[]>;
  /** For each component, the file that declares it, relative to the member's directory. */
  componentFiles: Record<string, string>;
  templates: CompiledTemplate[];
  /** The directories recorded file by file in `templates` (#4155). Absent from a compiler written before #4155. */
  trees?: Array<{ component: string | null; path: string }>;
}

/** Compiles a member for one environment, and builds its artifacts. The cut talks to a compiler only, so a test can hand it fixtures. */
export interface TargetCompiler {
  compile(env: string): Promise<CompiledTarget>;
  buildArtifacts(env: string, components: readonly string[]): Promise<ReleaseArtifact[]>;
}

function isGate(step: DriverStep | DriverGate | DriverPhase): step is DriverGate {
  return (step as { kind?: unknown }).kind === "gate";
}

function isPhase(step: DriverStep | DriverGate | DriverPhase): step is DriverPhase {
  return typeof (step as { phase?: unknown }).phase === "string" && Array.isArray((step as DriverPhase).steps);
}

/** Every step of a composition with the phase it sits in, nested phases included, in order. */
function stepsOf(phases: readonly DriverPhase[]): Array<{ phase: string; step: DriverStep }> {
  const out: Array<{ phase: string; step: DriverStep }> = [];
  const walk = (phase: DriverPhase): void => {
    for (const step of phase.steps) {
      if (isPhase(step)) walk(step);
      else if (!isGate(step)) out.push({ phase: phase.phase, step });
    }
  };
  phases.forEach(walk);
  return out;
}

const isLiteralPath = (v: unknown): v is string =>
  typeof v === "string" && v !== "" && !v.startsWith("@") && !v.startsWith("$");

/** The templates a component's deploy reads: literal paths in {@link TEMPLATE_FIELDS} of its steps other than build and publish steps. */
export function templateRefs(component: DriverComponent): TemplateRef[] {
  const out: TemplateRef[] = [];
  for (const { phase, step } of stepsOf(component.deploy)) {
    if (BUILD_STEP_KINDS.includes(step.kind) || PUBLISH_STEP_KINDS.includes(step.kind)) continue;
    for (const field of TEMPLATE_FIELDS) {
      const raw = step[field];
      const values = Array.isArray(raw) ? raw : [raw];
      for (const value of values) {
        if (!isLiteralPath(value)) continue;
        const path = value.startsWith(ARCHIVE_PREFIX) ? value.slice(ARCHIVE_PREFIX.length) : value;
        out.push({ component: component.name, phase, kind: step.kind, field, value, path });
      }
    }
  }
  return out;
}

/** A path a deploy step names that a cut records (#4155): a {@link TemplateRef}, and whether its field is a template field, which must exist. */
export interface RecordedInputRef extends TemplateRef {
  /** True for `template`, `manifest` and `values`, whose path must exist after the build. */
  required: boolean;
}

/** Every literal path a component's deploy names that a cut records: {@link templateRefs}, plus each kind's own fields in `DEPLOY_INPUT_FIELDS`. */
export function recordedInputRefs(component: DriverComponent): RecordedInputRef[] {
  const out: RecordedInputRef[] = [];
  for (const { phase, step } of stepsOf(component.deploy)) {
    if (BUILD_STEP_KINDS.includes(step.kind) || PUBLISH_STEP_KINDS.includes(step.kind)) continue;
    for (const field of recordedFields(step.kind)) {
      const raw = step[field];
      for (const value of Array.isArray(raw) ? raw : [raw]) {
        if (!isLiteralPath(value)) continue;
        const path = value.startsWith(ARCHIVE_PREFIX) ? value.slice(ARCHIVE_PREFIX.length) : value;
        out.push({ component: component.name, phase, kind: step.kind, field, value, path, required: TEMPLATE_FIELDS.includes(field) });
      }
    }
  }
  return out;
}

/** A step whose capability answered `releaseInputs` (#4542), with its answer. */
export interface StepReleaseInputs {
  phase: string;
  /** The step object as it sits in the composition, so a promote can find it again. */
  step: DriverStep;
  answer: ReleaseInputs | ReleaseInputsUnbound;
}

/**
 * The steps of `component` whose capability answers `releaseInputs` (#4542),
 * build and publish steps left out. Paths are normalised to `/`-separated
 * and relative to `memberDir`; one that leaves it makes the step unbound,
 * since its copy could not sit under the member's directory. A throw is an
 * unbound answer naming the error.
 */
export async function stepReleaseInputs(component: DriverComponent, registry: CapabilityRegistry, memberDir: string): Promise<StepReleaseInputs[]> {
  const out: StepReleaseInputs[] = [];
  for (const { phase, step } of stepsOf(component.deploy)) {
    if (BUILD_STEP_KINDS.includes(step.kind) || PUBLISH_STEP_KINDS.includes(step.kind) || !registry.has(step.kind)) continue;
    const capability = registry.resolve(step.kind);
    if (!capability.releaseInputs) continue;
    const { kind: _kind, ...input } = step;
    let answer: ReleaseInputs | ReleaseInputsUnbound | null;
    try {
      answer = await capability.releaseInputs(input as never, { memberDir });
    } catch (err) {
      answer = { unbound: err instanceof Error ? err.message : String(err) };
    }
    if (answer === null) continue;
    if ("unbound" in answer) {
      out.push({ phase, step, answer });
      continue;
    }
    const norm = (p: string): string => relative(memberDir, resolve(memberDir, p)).split("\\").join("/") || ".";
    const paths = [...new Set(answer.paths.map(norm))].sort();
    const outside = paths.find((p) => p === ".." || p.startsWith("../") || isAbsolute(p));
    if (outside !== undefined) {
      out.push({ phase, step, answer: { unbound: `it reads "${outside}", outside the member's directory, so a recorded copy can't keep its place` } });
      continue;
    }
    out.push({ phase, step, answer: { field: answer.field, dir: norm(answer.dir), paths } });
  }
  return out;
}

/** The fields of a step of `kind` whose paths a cut records and a promote points at the recorded copy. */
export function recordedFields(kind: string): string[] {
  return [...TEMPLATE_FIELDS, ...(DEPLOY_INPUT_FIELDS[kind] ?? [])];
}

/** A file's bytes as a template: its text when it is UTF-8, else base64. */
export function templateOf(component: string | null, path: string, file: string): CompiledTemplate {
  const bytes = readFileSync(file);
  return isUtf8(bytes) ? { component, path, content: bytes.toString("utf-8") } : { component, path, content: bytes.toString("base64"), encoding: "base64" };
}

/** A component's build-time steps ({@link BUILD_STEP_KINDS}), each as declared, in composition order. */
export function buildStepsOf(component: DriverComponent): DriverStep[] {
  return stepsOf(component.deploy).map((s) => s.step).filter((s) => BUILD_STEP_KINDS.includes(s.kind));
}

/** A component's publish steps ({@link PUBLISH_STEP_KINDS}), each as declared, in composition order. */
export function publishStepsOf(component: DriverComponent): DriverStep[] {
  return stepsOf(component.deploy).map((s) => s.step).filter((s) => PUBLISH_STEP_KINDS.includes(s.kind));
}

/** The literal paths a component's archive steps read: `docker-build`'s `context` and `dockerfile`, `zip-package`'s `source`, `jvm-build`'s `path`. */
export function buildInputPaths(component: DriverComponent): string[] {
  const out: string[] = [];
  for (const step of buildStepsOf(component)) {
    if (step.kind === "docker-build") {
      if (isLiteralPath(step.context)) {
        out.push(step.context);
        out.push(isLiteralPath(step.dockerfile) ? `${step.context}/${step.dockerfile}` : `${step.context}/Dockerfile`);
      }
    } else if (step.kind === "zip-package" && isLiteralPath(step.source)) out.push(step.source);
    else if (step.kind === "jvm-build" && isLiteralPath(step.path)) out.push(step.path);
  }
  return [...new Set(out)];
}

/** A component's composition with only its archive steps ({@link ARCHIVE_STEP_KINDS}) left, gates and every other step taken out. */
export function withOnlyArchiveSteps(component: DriverComponent): DriverComponent | undefined {
  const keep = (phase: DriverPhase): DriverPhase | undefined => {
    const steps: DriverPhase["steps"] = [];
    for (const step of phase.steps) {
      if (isPhase(step)) {
        const nested = keep(step);
        if (nested) steps.push(nested);
      } else if (!isGate(step) && ARCHIVE_STEP_KINDS.includes(step.kind)) steps.push(step);
    }
    return steps.length > 0 ? { phase: phase.phase, steps } : undefined;
  };
  const deploy = component.deploy.map(keep).filter((p): p is DriverPhase => p !== undefined);
  return deploy.length > 0 ? { name: component.name, dependsOn: [], deploy } : undefined;
}

/** How one environment is compiled: the build command, and the parameter inputs `chant build` takes. */
export interface CompileInputs {
  /** The member's directory. */
  projectDir: string;
  /** A shell command run in the member's directory before the templates are read, with `CHANT_ENV` set to the environment. */
  buildCommand?: string;
  /** `--param name=value` values, the same for every environment. */
  params?: Record<string, string>;
  /** `--params-file`, with `{env}` replaced by the environment's name. */
  paramsFile?: string;
  /** For a project with no components: the build root, relative to the member's directory. Defaults to `chant.config.ts` `sourceDir`, then the member's directory, as `chant lifecycle` resolves it. */
  src?: string;
  /** For a project with no components: the build's output file, relative to the member's directory, as `chant build -o` takes it. Defaults to {@link DEFAULT_BUILD_OUTPUT}. */
  output?: string;
  /** For a project with no components: build only this lexicon, as `chant build --lexicon` does. */
  lexicon?: string;
  /**
   * The release's label (#4168, decision 5), passed to every compile and
   * artifact build as `CHANT_RELEASE_LABEL`, so a version reaches the build
   * without a version-bump commit. A build parameter reads it by declaring
   * `env: "CHANT_RELEASE_LABEL"`, and a build step's own tool (cargo, npm)
   * reads the variable. Unset for a cut with no label.
   */
  releaseLabel?: string;
  /** The digests file of the images the cut built (#4657), passed to the build command as `CHANT_RELEASE_DIGESTS`. */
  releaseDigests?: string;
}

/** The variable a cut's label reaches the build through (#4168). */
export const RELEASE_LABEL_ENV = "CHANT_RELEASE_LABEL";

/**
 * Where a project with no components writes its build output when the cut
 * names no `-o`. YAML, since the k8s and helm serializers write YAML whatever
 * the extension, and a JSON output converts to it.
 */
export const DEFAULT_BUILD_OUTPUT = "dist/build.yaml";

/** Thrown when an environment can't be compiled. */
export class ReleaseCompileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReleaseCompileError";
  }
}

async function loadComponents(
  inputs: CompileInputs,
  env: string,
): Promise<{ config: ChantConfig; params: ReleaseParam[]; declared: number; components: Array<{ component: DriverComponent; file: string }> }> {
  const { config } = await loadChantConfig(inputs.projectDir).catch(() => ({ config: {} as ChantConfig }));
  // #4024: a workspace member's flag records back their parameters, so a flag's value is a param with source flag:<name>.
  const resolved = await resolveFlaggedBuildParams(inputs.projectDir, config.buildParams, {
    ...(inputs.params ? { cli: inputs.params } : {}),
    ...(inputs.paramsFile ? { paramsFile: inputs.paramsFile.replaceAll("{env}", env) } : {}),
  }, env);
  if (!resolved.success) throw new ReleaseCompileError(`build parameters for "${env}" did not resolve:\n${resolved.errors.join("\n")}`);
  const discovered = await discoverComponents(inputs.projectDir, { buildParams: resolved.provenance });
  if (discovered.errors.length > 0) throw new ReleaseCompileError(discovered.errors.map((e) => e.message).join("\n"));
  const all = [...discovered.components.values()];
  const plain = all.map(({ component }) => ({
    name: component.name,
    dependsOn: component.dependsOn,
    deploy: component.deploy as DriverPhase[],
    ...(component.rollback ? { rollback: component.rollback as DriverPhase[] } : {}),
  }));
  const enabled = withoutDisabled(all.map((d) => d.component), plain);
  const fileOf = new Map(all.map((d) => [d.component.name, d.filePath]));
  return {
    config,
    params: resolved.provenance.map(({ name, value, source }) => ({ name, value, source })),
    declared: all.length,
    // #5360: each step's inputs for this environment, so its target's files are the ones recorded.
    components: enabled.map((c) => ({ component: componentForEnvironment(applyConfigDefaults(c, config), env).component, file: fileOf.get(c.name)! })),
  };
}

/**
 * Compile the member for `env` in this process: run the build command, resolve
 * the build parameters, discover the components enabled under them, and read
 * the templates their deploys name. Call it once per process, with
 * `CHANT_ENV` already set to `env`, since component modules are cached.
 */
export async function compileEnvironment(inputs: CompileInputs, env: string): Promise<CompiledTarget> {
  if (inputs.buildCommand) {
    const run = spawnSync(inputs.buildCommand, {
      cwd: inputs.projectDir,
      shell: true,
      stdio: ["ignore", 2, 2],
      env: { ...process.env, CHANT_ENV: env, ...(inputs.releaseDigests ? { [RELEASE_DIGESTS_ENV]: inputs.releaseDigests } : {}) },
    });
    if (run.status !== 0) throw new ReleaseCompileError(`the build command for "${env}" exited ${run.status ?? "with a signal"}: ${inputs.buildCommand}`);
  }
  const { config, params, declared, components } = await loadComponents(inputs, env);
  if (declared === 0) return compileBuildOutput(inputs, env, config);
  const rel = (p: string): string => (isAbsolute(p) ? relative(inputs.projectDir, p) : p);
  const templates: CompiledTemplate[] = [];
  const trees: Array<{ component: string; path: string }> = [];
  const seen = new Set<string>();
  for (const { component } of components) {
    for (const ref of recordedInputRefs(component)) {
      const key = `${ref.component}\u0000${ref.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const file = resolve(inputs.projectDir, ref.path);
      if (!existsSync(file)) {
        if (!ref.required) continue;
        throw new ReleaseCompileError(
          `component "${ref.component}": its ${ref.kind} step in phase "${ref.phase}" reads ${ref.field} "${ref.value}", ` +
            `and no such file exists after the build for "${env}"`,
        );
      }
      if (statSync(file).isFile()) {
        templates.push(templateOf(ref.component, ref.path, file));
        continue;
      }
      // #4155: a directory, file by file. One git ignores is the build's output, recorded whole.
      const files = ignoredByGit(inputs.projectDir, ref.path) ? walkFiles(inputs.projectDir, ref.path) : directoryFiles(inputs.projectDir, ref.path);
      const dir = ref.path.replace(/\/+$/, "");
      for (const f of files) {
        const under = relative(resolve(inputs.projectDir, dir), resolve(inputs.projectDir, f)).split("\\").join("/");
        templates.push(templateOf(ref.component, `${dir}/${under}`, resolve(inputs.projectDir, f)));
      }
      trees.push({ component: ref.component, path: dir });
    }
  }
  // #4542: the files a capability names for a step that names them indirectly, as a terraform root by key.
  let registry: CapabilityRegistry | null | undefined;
  for (const { component } of components) {
    const candidates = stepsOf(component.deploy).some(({ step }) => !BUILD_STEP_KINDS.includes(step.kind) && !PUBLISH_STEP_KINDS.includes(step.kind));
    if (!candidates) continue;
    if (registry === undefined) {
      registry = await fanOutRegistry(inputs.projectDir, config).catch((err: unknown) => {
        console.error(`release compile: the capability plugins did not load, so no step's own files are recorded: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      });
    }
    if (registry === null) break;
    for (const { phase, step, answer } of await stepReleaseInputs(component, registry, inputs.projectDir)) {
      if ("unbound" in answer) {
        console.error(`release compile: component "${component.name}": its ${step.kind} step in phase "${phase}" is not recorded for "${env}": ${answer.unbound}`);
        continue;
      }
      for (const path of answer.paths) {
        const key = `${component.name}\u0000${path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const file = resolve(inputs.projectDir, path);
        if (!existsSync(file)) continue;
        if (statSync(file).isFile()) {
          templates.push(templateOf(component.name, path, file));
          continue;
        }
        for (const f of directoryFiles(inputs.projectDir, path)) {
          const under = relative(resolve(inputs.projectDir, path), resolve(inputs.projectDir, f)).split("\\").join("/");
          templates.push(templateOf(component.name, path === "." ? under : `${path}/${under}`, resolve(inputs.projectDir, f)));
        }
        trees.push({ component: component.name, path });
      }
    }
  }
  return {
    env,
    params,
    components: components.map((c) => c.component.name),
    buildSteps: Object.fromEntries(components.map(({ component }) => [component.name, buildStepsOf(component)])),
    publishSteps: Object.fromEntries(components.map(({ component }) => [component.name, publishStepsOf(component)])),
    buildInputs: Object.fromEntries(components.map(({ component }) => [component.name, buildInputPaths(component)])),
    componentFiles: Object.fromEntries(components.map(({ component, file }) => [component.name, rel(file)])),
    templates,
    trees,
  };
}

/**
 * Compile a project with no components for `env` (#4046, ws-104 question 5):
 * build it as `chant build <src> --env <env> -o <output>` would, and record
 * each file that build writes as a template with `component: null`, by its
 * path relative to the member's directory. The params are the build's own
 * `buildParams`. Nothing is written to disk.
 */
export async function compileBuildOutput(inputs: CompileInputs, env: string, config: ChantConfig): Promise<CompiledTarget> {
  if (!inputs.src && config.stacks && config.stacks.length > 0) {
    throw new ReleaseCompileError(
      `this project declares ${config.stacks.length} stack(s) in chant.config.ts and no component, and a release of a project with no components compiles one build root; ` +
        "name it with --src <dir>",
    );
  }
  const projectDir = resolve(inputs.projectDir);
  const root = resolveSourceDir(projectDir, config, inputs.src);
  const output = resolve(projectDir, inputs.output ?? DEFAULT_BUILD_OUTPUT);
  const rel = relative(projectDir, output);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new ReleaseCompileError(`the build output "${inputs.output}" is outside the member's directory; name a file inside it`);
  }
  // Loaded here: a project with components never needs the lexicon plugins in this process.
  const { loadPlugins, resolveProjectLexicons } = await import("../cli/plugins");
  const { buildCommand, printWarnings, resolveBuildFormat } = await import("../cli/commands/build");
  const plugins = await loadPlugins(await resolveProjectLexicons(projectDir, inputs.lexicon ? { lexicon: inputs.lexicon } : {}));
  const serializers = plugins.map((p) => p.serializer).filter((s) => !inputs.lexicon || s.name === inputs.lexicon);
  if (serializers.length === 0) {
    throw new ReleaseCompileError(
      inputs.lexicon ? `no serializer found for lexicon "${inputs.lexicon}"` : "this project has no component and no lexicon, so there is nothing to compile a release from",
    );
  }
  const files = new Map<string, string>();
  const result = await buildCommand({
    path: root,
    output,
    format: resolveBuildFormat(undefined, output).format,
    serializers,
    plugins,
    env,
    ...(inputs.params ? { params: inputs.params } : {}),
    ...(inputs.paramsFile ? { paramsFile: inputs.paramsFile.replaceAll("{env}", env) } : {}),
    writeFile: (path, content) => files.set(path, content),
  });
  printWarnings(result.warnings);
  if (!result.success) {
    throw new ReleaseCompileError(`the build for "${env}" failed:\n${result.errors.join("\n")}`);
  }
  if (result.fileCount === 0 && result.resourceCount === 0) {
    throw new ReleaseCompileError(`no source files were found under ${relative(projectDir, root) || "."}, so there is nothing to compile a release from`);
  }
  const templates: CompiledTemplate[] = [];
  for (const [path, content] of files) {
    const p = relative(projectDir, path);
    if (p.startsWith("..") || isAbsolute(p)) {
      throw new ReleaseCompileError(`the build for "${env}" writes ${path}, outside the member's directory, so the release can't record it`);
    }
    templates.push({ component: null, path: p.split("\\").join("/"), content });
  }
  templates.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    env,
    params: (result.buildParams ?? []).map(({ name, value, source }) => ({ name, value, source })),
    components: [],
    buildSteps: {},
    buildInputs: {},
    componentFiles: {},
    templates,
  };
}

/**
 * Build the artifacts of `names` once, for `env`: run each component's archive
 * steps, and nothing else, through the driver. `docker-build` gives an `image`
 * entry, `zip-package` and `jvm-build` an `asset` entry, each with the path it
 * wrote and its digest.
 */
export async function buildReleaseArtifacts(
  inputs: CompileInputs,
  env: string,
  names: readonly string[],
  registry?: CapabilityRegistry,
): Promise<ReleaseArtifact[]> {
  const { config, components } = await loadComponents(inputs, env);
  const wanted = new Set(names);
  const targets = components
    .filter(({ component }) => wanted.has(component.name))
    .map(({ component }) => withOnlyArchiveSteps(component))
    .filter((c): c is DriverComponent => c !== undefined);
  if (targets.length === 0) return [];
  const reg = registry ?? (await fanOutRegistry(inputs.projectDir, config));
  let run;
  try {
    run = await runInterpretDriver(targets, reg, { env, gates: memoryGateLedgerPort() });
  } catch (err) {
    if (err instanceof DriverRunFailure) {
      const failed = err.result.results.find((r) => r.status === "fail");
      const step = failed?.records.find((r) => r.status === "fail");
      throw new ReleaseCompileError(`building the artifacts of "${failed?.component ?? "?"}" failed${step?.error ? `: ${step.error}` : ""}`);
    }
    throw err;
  }
  const artifacts: ReleaseArtifact[] = [];
  for (const result of run.results) {
    for (const record of result.records) {
      if (record.status !== "ok" || !ARCHIVE_STEP_KINDS.includes(record.kind)) continue;
      const out = record.output as { archivePath?: unknown; digest?: unknown } | undefined;
      if (typeof out?.archivePath !== "string" || typeof out.digest !== "string") {
        throw new ReleaseCompileError(`component "${result.component}": its ${record.kind} step returned no archive path and digest`);
      }
      artifacts.push({ component: result.component, kind: record.kind === "docker-build" ? "image" : "asset", path: out.archivePath, digest: out.digest });
    }
  }
  return artifacts;
}

/**
 * The variable that names the file `chant release compile` writes its result
 * to (#4764). Without it the result goes to stdout, as it did before.
 */
export const RELEASE_COMPILE_RESULT_ENV = "CHANT_RELEASE_COMPILE_RESULT";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Why `value` is not the target `chant release compile --env <env>` writes, or undefined when it is one. */
export function notATarget(value: unknown, env: string): string | undefined {
  if (!isRecord(value)) return "it is not an object";
  if (value.env !== env) return `its env is ${JSON.stringify(value.env)}`;
  if (!Array.isArray(value.components) || !value.components.every((c) => typeof c === "string")) return "it has no components list";
  if (!Array.isArray(value.params)) return "it has no params list";
  if (!Array.isArray(value.templates)) return "it has no templates list";
  for (const field of ["buildSteps", "buildInputs", "componentFiles"]) if (!isRecord(value[field])) return `it has no ${field}`;
  return undefined;
}

/** How {@link spawnTargetCompiler} starts this chant. */
export function ownChantCommand(): string[] {
  const main = process.argv[1] ?? "";
  return [process.execPath, ...process.execArgv, main];
}

/** The command a release cut's chant children run as, and the one a spawn falls back to when the first is not on the PATH. */
export interface ReleaseChildCommand {
  command: readonly string[];
  fallback?: readonly string[];
}

/**
 * The command the release cut in member directory `projectDir` starts its
 * chant children with (#5474): the `release.bin` of the member's
 * `.chant/pipeline.ts` when it sets one, such as `["yodel", "chant"]`, so
 * a cut run as `yodel chant release cut` compiles as `yodel chant release
 * compile`; else `own`, this chant as it was started. Under a `release.bin`,
 * `own` is the fallback for a cut run where the product's bin is not on the
 * PATH, or, for a `npx --no-install <bin>`, neither there nor in
 * `node_modules/.bin`. A pipeline that does not fold names no bin.
 */
export function releaseChildCommand(projectDir: string, own: readonly string[] = ownChantCommand()): ReleaseChildCommand {
  const read = readMemberPipeline(projectDir);
  const bin = read.status === "folded" ? read.spec.release?.bin : undefined;
  return bin && bin.length > 0 ? { command: bin, fallback: own } : { command: own };
}

/** The words between npx and the bin it runs that keep it from installing one. */
const NPX_NO_INSTALL = ["--no-install", "--no", "--"];

/**
 * The bin a `npx --no-install <bin>` or `npm exec --no -- <bin>` command
 * runs. Undefined for any other command, and for one that may install or
 * takes another flag, which is left to npx.
 */
function npxBin(command: readonly string[]): string | undefined {
  const words = command[0] === "npx" ? command.slice(1) : command[0] === "npm" && command[1] === "exec" ? command.slice(2) : [];
  const at = words.findIndex((w) => !NPX_NO_INSTALL.includes(w));
  const bin = words[at];
  return at > 0 && words.slice(0, at).some((w) => w !== "--") && bin && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(bin) ? bin : undefined;
}

/**
 * Whether `bin` is installed where npx looks before it asks the registry:
 * `node_modules/.bin` in `cwd` or a directory above it, or the PATH, which
 * holds a global install.
 */
function binInstalled(bin: string, cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const names = process.platform === "win32" ? [bin, `${bin}.cmd`, `${bin}.exe`] : [bin];
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    dirs.push(join(dir, "node_modules", ".bin"));
    if (dirname(dir) === dir) break;
  }
  return dirs.some((dir) => names.some((name) => existsSync(join(dir, name))));
}

const isNotFound = (err: unknown): boolean => (err as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

function runChild(
  command: readonly string[],
  args: readonly string[],
  cwd: string,
  env: string,
  releaseLabel?: string,
  releaseDigests?: string,
  resultFile?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const [bin, ...lead] = command;
    const childEnv: NodeJS.ProcessEnv = { ...process.env, CHANT_ENV: env };
    // A label never leaks in from the caller's shell: only the cut sets it. Nor do the digests (#4657).
    delete childEnv[RELEASE_LABEL_ENV];
    delete childEnv[RELEASE_DIGESTS_ENV];
    if (releaseLabel !== undefined) childEnv[RELEASE_LABEL_ENV] = releaseLabel;
    if (releaseDigests !== undefined) childEnv[RELEASE_DIGESTS_ENV] = releaseDigests;
    delete childEnv[RELEASE_COMPILE_RESULT_ENV];
    if (resultFile !== undefined) childEnv[RELEASE_COMPILE_RESULT_ENV] = resultFile;
    const child = spawn(bin, [...lead, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], env: childEnv });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => {
      err.push(c);
      process.stderr.write(c);
    });
    child.on("error", reject);
    child.on("close", (code) => resolvePromise({ code: code ?? 1, stdout: Buffer.concat(out).toString("utf-8"), stderr: Buffer.concat(err).toString("utf-8") }));
  });
}

/**
 * The compiler the CLI uses: each environment in a child process of this same
 * chant (`chant release compile --env <env> --json`), started as `command`
 * names it ({@link releaseChildCommand} for a cut), with `CHANT_ENV` set to
 * that environment before anything imports the project. The child writes its
 * result to a file this process names (#4764), and the result is checked for
 * the target's shape, so a project module that prints JSON on load, or prints
 * it and exits, is refused by the environment's name.
 */
export function spawnTargetCompiler(inputs: CompileInputs, command: readonly string[] | ReleaseChildCommand = ownChantCommand()): TargetCompiler {
  const { command: first, fallback } = Array.isArray(command) ? { command: command as readonly string[], fallback: undefined } : (command as ReleaseChildCommand);
  // #5474: a product's bin that is not on the PATH runs this chant instead, once, and says so.
  let using = first;
  // npx itself is found when the bin it names is not, and it would ask the registry for that name, so the bin is looked up here.
  const viaNpx = fallback ? npxBin(first) : undefined;
  if (fallback && viaNpx !== undefined && !binInstalled(viaNpx, inputs.projectDir)) {
    process.stderr.write(`release.bin ${first.join(" ")} is not installed; compiling with ${fallback.join(" ")}\n`);
    using = fallback;
  }
  const spawnChild = async (args: string[], env: string, resultFile: string) => {
    const once = () => runChild(using, args, inputs.projectDir, env, inputs.releaseLabel, inputs.releaseDigests, resultFile);
    try {
      return await once();
    } catch (err) {
      if (!fallback || using === fallback || !isNotFound(err)) throw err;
      process.stderr.write(`release.bin ${first.join(" ")} is not on the PATH; compiling with ${fallback.join(" ")}\n`);
      using = fallback;
      return once();
    }
  };
  const common = (): string[] => {
    const args: string[] = [];
    if (inputs.src) args.push("--src", inputs.src);
    if (inputs.output) args.push("--output", inputs.output);
    if (inputs.lexicon) args.push("--lexicon", inputs.lexicon);
    for (const [k, v] of Object.entries(inputs.params ?? {})) args.push("--param", `${k}=${v}`);
    if (inputs.paramsFile) args.push("--params-file", inputs.paramsFile);
    return args;
  };
  const call = async (env: string, extra: string[], what: string, check: (value: unknown) => string | undefined): Promise<unknown> => {
    const dir = mkdtempSync(join(tmpdir(), "chant-release-compile-"));
    const resultFile = join(dir, "result.json");
    try {
      const run = await spawnChild(["release", "compile", "--env", env, ...common(), ...extra, "--json"], env, resultFile);
      if (run.code !== 0) throw new ReleaseCompileError(`compiling "${env}" failed (exit ${run.code})`);
      const printed = run.stdout.trim();
      const stdoutNote = printed === "" ? "" : `; its stdout began: ${printed.length > 200 ? `${printed.slice(0, 200)}...` : printed}`;
      if (!existsSync(resultFile)) {
        throw new ReleaseCompileError(
          `compiling "${env}" ${printed === "" ? `exited 0 without writing ${what}` : `printed something that is not ${what} and exited 0 without writing one`}; ` +
            `a module the project loads may have exited on load (for a project with no components, set sourceDir or --src to the build root)${stdoutNote}`,
        );
      }
      let value: unknown;
      try {
        value = JSON.parse(readFileSync(resultFile, "utf-8"));
      } catch {
        throw new ReleaseCompileError(`compiling "${env}" wrote something that is not JSON`);
      }
      const why = check(value);
      if (why !== undefined) throw new ReleaseCompileError(`compiling "${env}" printed something that is not ${what}: ${why}${stdoutNote}`);
      return value;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return {
    async compile(env) {
      return (await call(env, inputs.buildCommand ? ["--build", inputs.buildCommand] : [], "a target", (v) => notATarget(v, env))) as CompiledTarget;
    },
    async buildArtifacts(env, components) {
      const result = await call(env, ["--artifacts", "--component", components.join(",")], "a list of artifacts", (v) =>
        isRecord(v) && Array.isArray(v.artifacts) ? undefined : "it has no artifacts list",
      );
      return (result as { artifacts: ReleaseArtifact[] }).artifacts;
    },
  };
}
