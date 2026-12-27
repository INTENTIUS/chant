/**
 * An engine's half of a template request. Core reads the catalog, checks the
 * request and opens the pull request (./request.ts); the engine reads an
 * app's root and renders the files. The terraform and pulumi lexicons each
 * have a {@link TemplateEngine} under their `template` subpath.
 *
 * A catalog entry holds the engine's facts under `fields.<key>`, the same
 * way for every engine: `address` on the component, and `template` (the
 * parsed template.yml), `inputs` with each one's `type`, `outputs` and
 * `actions` on a version.
 */
import { appOutputRef, inputKindProblem, inputRequired, type TemplateInput } from "./template-spec";
import type { TemplateRequest } from "./template-request";

/** Why a request cannot be rendered. */
export type TemplateRenderErrorCode =
  | "wrong-kind"
  | "bad-name"
  | "not-a-version"
  | "unknown-input"
  | "missing-input"
  | "sensitive-input"
  | "input-type"
  | "unknown-output"
  /** The app is on another version of the package the add-on needs, and its file can name one. */
  | "version-conflict"
  /** The app's file is not laid out so that the add-on can be written into it. */
  | "app-file";

/** Thrown when a request cannot become files. `subject` names the input, output or field at fault. */
export class TemplateRenderError extends Error {
  constructor(
    public readonly code: TemplateRenderErrorCode,
    public readonly subject: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = "TemplateRenderError";
  }
}

/** One argument of a template call: a value, a reference to one of the app's outputs, or a secret the request never carries. */
export type TemplateArgument = { input: TemplateInput; value: unknown } | { input: TemplateInput; output: string } | { input: TemplateInput; secret: true };

/**
 * The arguments a request gives a template, in the order the template lists
 * its inputs. A default fills in for a value the request leaves out, an
 * optional input with neither is left out, and a sensitive input is always
 * a `secret`. With `appOutputs`, a value `app.<output>` is a reference.
 * Throws {@link TemplateRenderError}.
 */
export function templateArguments(request: Pick<TemplateRequest, "inputs">, inputs: readonly TemplateInput[], appOutputs?: ReadonlySet<string>): TemplateArgument[] {
  const given = request.inputs ?? {};
  const known = new Set(inputs.map((i) => i.name));
  const extra = Object.keys(given)
    .filter((k) => !known.has(k))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (extra.length > 0) {
    throw new TemplateRenderError("unknown-input", extra[0]!, `the template has no input ${extra.map((e) => JSON.stringify(e)).join(", ")}`);
  }
  const args: TemplateArgument[] = [];
  for (const input of inputs) {
    const has = Object.prototype.hasOwnProperty.call(given, input.name);
    if (input.sensitive) {
      if (has) throw new TemplateRenderError("sensitive-input", input.name, `${input.name} is sensitive, and a request never carries a secret`);
      args.push({ input, secret: true });
      continue;
    }
    const value = has ? given[input.name] : input.default;
    if (value === undefined) {
      if (inputRequired(input)) throw new TemplateRenderError("missing-input", input.name, `the request gives no ${input.name}, and the input is required`);
      continue;
    }
    const output = appOutputs ? appOutputRef(value) : undefined;
    if (output !== undefined) {
      if (!appOutputs!.has(output)) throw new TemplateRenderError("unknown-output", output, `${input.name} names app.${output}, and the app has no output ${output}`);
      args.push({ input, output });
      continue;
    }
    const problem = inputKindProblem(input, value);
    if (problem) throw new TemplateRenderError("input-type", input.name, `${input.name} ${problem}`);
    args.push({ input, value });
  }
  return args;
}

/** One output of a template, as the catalog's `outputs` lists it. */
export interface TemplateOutput {
  name: string;
  description?: string | null;
  sensitive?: boolean;
}

/** One file to write, its path relative to the app's root directory. */
export interface RenderedFile {
  path: string;
  text: string;
  /** The file is there already, and `text` is all of it with the change made. Absent: a new file, refused when one is there. */
  edits?: boolean;
}

/** One use of a template in an app's root: a module call, or a component resource. */
export interface TemplateCall {
  /** The block's or resource's name: the app's own, or the add-on's. */
  name: string;
  /** The file it is in, relative to the repository. */
  file: string;
  /** The template's address as the root names it. */
  source: string;
  /** The version the root pins, or null when it names none. */
  version: string | null;
}

/** An app made from a template, as its root's files stand. */
export interface TemplateApp {
  app: string;
  /** The root's path in the repository: `apps/orders`. */
  root: string;
  /** The app's own template. */
  call: TemplateCall;
  /** Each add-on, by name. */
  addons: TemplateCall[];
  /** Every name taken in the root, the app's and its add-ons' included. */
  names: string[];
  /** Every file in the root's directory. */
  files: string[];
}

/** The files of a tree: the checkout, or one commit. Paths are relative to the repository. */
export interface TreeFiles {
  /** Where the files come from, for a message: `the checkout` or a short commit. */
  label: string;
  /** The names in a directory, with a trailing `/` on each directory; empty when there is none. */
  list(dir: string): string[];
  read(path: string): string | undefined;
}

/** What an engine renders a new app's root from. */
export interface RenderAppInput {
  /** A checked request of kind `app`. */
  request: TemplateRequest;
  /** The template's address, from the catalog. */
  source: string;
  /** The template's inputs, in the order its template.yml lists them. */
  inputs: readonly TemplateInput[];
  /** The version's outputs, from the catalog. */
  outputs: readonly TemplateOutput[];
  /** All of the engine's fields on the version, for what core does not name, such as a component's type. */
  fields: Record<string, unknown>;
}

/** What an engine renders an add-on from. */
export interface RenderAddonInput {
  /** A checked request of kind `addon`. */
  request: TemplateRequest;
  source: string;
  inputs: readonly TemplateInput[];
  /** The outputs of the app's own template, which `app.<output>` values may name. */
  appOutputs: readonly TemplateOutput[];
  /** The engine's fields on the add-on's version. */
  fields: Record<string, unknown>;
  /** The app the add-on goes into. */
  app: TemplateApp;
  /** One of the root's files, by its path in the root. */
  read(path: string): string | undefined;
}

export interface TemplateEngine {
  /** The key the engine's facts sit under in the catalog: `terraform`, `pulumi`. */
  key: string;
  /** Read the root at `root` as an app's, or undefined when it holds no app made from a template. */
  readApp(tree: TreeFiles, root: string, app: string): Promise<TemplateApp | undefined>;
  /** The files of a new app's root. Throws {@link TemplateRenderError}. */
  renderApp(input: RenderAppInput): RenderedFile[];
  /** The files an add-on adds to the app's root, or changes there. Throws {@link TemplateRenderError}. */
  renderAddon(input: RenderAddonInput): RenderedFile[];
  /** The address an action of a call runs by. Absent: the engine has no actions. */
  actionAddress?(call: string, action: TemplateAction): string;
}

/** A day-2 action a template version declares. */
export interface TemplateAction {
  type: string;
  name: string;
}
