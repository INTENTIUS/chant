/**
 * `@intentius/chant/product/contract`: what a CI product built on chant
 * provides (#5708). {@link PRODUCT_CONTRACT} lists the capabilities by area:
 * stages, commands with their flags, config defaults, verbs, forges, written
 * artifacts, exit codes, JSON output, job and status names, and the
 * credential each job holds. Every key of `PRODUCT_CONFIG_WORDS`
 * (`../ci-product-words`) is a capability too, `config.<key>`; the
 * conformance suite (`./conformance`) joins the two lists.
 *
 * A product writes a {@link ProductDeclaration}: each capability as
 * supported, refused with a reason, or a gap with the issue that tracks it.
 * The suite checks the declaration against the product.
 *
 * A choice may be open, and none is now. A {@link Ruled} entry then holds
 * `waiting`: the ruling, one of {@link OPEN_RULINGS}, the values it may take,
 * and the value each product has today.
 * The suite holds a product to today's value and prints the entry in its
 * waiting list. Landing a ruling is one edit on the entry's line, from
 *
 *     ruling("3", ["issue", "pull-request"], { terragucci: "pull-request", plywood: "issue" })
 * to
 *     decided("issue", { moved: { terragucci: "pull-request" }, also: ["pull-request"] })
 *
 * where `moved` holds the default a product had before, which its
 * repositories are told about (`./defaults`), and `also` the other values a
 * product may offer,
 * or, for a name, `value("import", { plywood: "init --from" })`, where the
 * second argument holds the spellings products used before. Those are the
 * alias table: {@link productAliases} lists them and
 * {@link rewriteProductArgv} reads them.
 *
 * A settled choice may also be that each product says its engine's own word,
 * {@link ownWords}: one capability with no shared name. Its second argument
 * holds older spellings too, such as `stage tf-plan` for `plan`.
 *
 * The imports are types, so the contract loads with nothing else.
 */

import type { CiProductApplyMode, CiProductCommand, CiProductStage, CiProductWords, CiProductWordsInput } from "../ci-product-words";
import type { ForgeKind } from "../pr-forge";

/** A product the contract records values for, as `CI_PRODUCTS` names it. */
export type CiProduct = "terragucci" | "plywood" | "sql-yodeler";

/** A ruling that is not made yet, by its key in {@link OPEN_RULINGS}. */
export type OpenRuling = string;

/** The open rulings, each as the question it answers. None is open: every choice of the contract is settled. */
export const OPEN_RULINGS: Readonly<Record<OpenRuling, string>> = {};

/** A value per product, for the products that have one. */
export type PerProduct<T> = Readonly<Partial<Record<CiProduct, T>>>;

/** The default a config key has where another key is set: `value` in place of the default, once the config sets `key`. */
export interface DefaultWhere<T> {
  /** The other key, one at the top of the config, such as `promotion`. */
  key: string;
  value: T;
  /** A config that sets `key` and leaves the default out, which the suite passes to `defaults()`. */
  config: Readonly<Record<string, unknown>>;
}

/** A settled choice. `was` holds the spelling a product used before, which it still reads. */
export interface Settled<T> {
  value: T;
  was?: PerProduct<T>;
  /** For a flag: an older spelling a product reads as the flag left off, such as `--mode dry-run`. */
  unsaid?: PerProduct<T>;
  /** A config default that another key changes. */
  where?: DefaultWhere<T>;
  /** For a default: the one a product had before, which may still be `value` where only `where` changed. `movedProductDefaults` (`./defaults`) says so to a repository it changes. */
  moved?: PerProduct<T>;
  /** For a default: the other values a product may offer, which the suite renders when `choices` names them. */
  also?: readonly T[];
}

/** An open choice: the ruling it waits on, the values it may take and the value each product has today. */
export interface Waiting<T> {
  waiting: OpenRuling;
  /** The row of the ruling, such as `3.8`, when it has several. */
  row?: string;
  allowed: readonly T[];
  today: PerProduct<T>;
}

/** A settled choice where each product says its engine's own word. `was` holds the spelling a product used before, which it still reads. */
export interface OwnWords<T> {
  own: PerProduct<T>;
  was?: PerProduct<T>;
}

/** A choice every product makes the same way, or will once its ruling is made, or one where each says its own word. */
export type Ruled<T> = Settled<T> | OwnWords<T> | Waiting<T>;

/** A settled choice. */
export function value<T>(v: T, was?: PerProduct<T>, unsaid?: PerProduct<T>): Settled<T> {
  return { value: v, ...(was ? { was } : {}), ...(unsaid ? { unsaid } : {}) };
}

/** A settled default: the one each product had before, and the other values a product may offer. */
export function decided<T>(v: T, options: { moved?: PerProduct<T>; also?: readonly T[] } = {}): Settled<T> {
  return { value: v, ...options };
}

/** A settled choice where each product says its engine's own word. */
export function ownWords<T>(own: PerProduct<T>, was?: PerProduct<T>): OwnWords<T> {
  return { own, ...(was ? { was } : {}) };
}

/** A choice that waits on ruling `waiting`. */
export function ruling<T>(waiting: OpenRuling, allowed: readonly T[], today: PerProduct<T>, row?: string): Waiting<T> {
  return { waiting, ...(row ? { row } : {}), allowed, today };
}

/** Whether a choice is still open. */
export function isWaiting<T>(ruled: Ruled<T>): ruled is Waiting<T> {
  return "waiting" in ruled;
}

/**
 * The value a product is held to: the settled one, else the one it has today.
 * Undefined when none is recorded. With `config`, a default that depends on
 * another key is the one that config gives.
 */
export function heldValue<T>(ruled: Ruled<T>, product: CiProduct, config: Readonly<Record<string, unknown>> = {}): T | undefined {
  if (isWaiting(ruled)) return ruled.today[product];
  if ("own" in ruled) return ruled.own[product];
  return ruled.where && config[ruled.where.key] !== undefined ? ruled.where.value : ruled.value;
}

/** The part of a product a capability belongs to. */
export type CapabilityArea = "stage" | "command" | "config" | "verb" | "forge" | "artifact" | "exit" | "json" | "job" | "status" | "credential";

/** The jobs whose cloud credential the contract records. */
export type CredentialJob = "plan" | "plan-note" | "apply" | "before-merge-plan" | "drift" | "ephemeral";

/** The identity a job holds: the plan identity, the apply identity, none, or the plan identity until an approval and the apply identity in a job after it. */
export type JobIdentity = "none" | "plan" | "apply" | "plan-then-apply";

/** What the suite renders to check a capability, over the base scenario. */
export interface ScenarioInput {
  applyMode?: CiProductApplyMode;
  /** Config in the vocabulary's keys, nested as a config file nests them. */
  config?: Readonly<Record<string, unknown>>;
  /** The op runtime that applies the waves, {@link ProductScenario.host}. */
  host?: string;
}

/**
 * A command line a product took before, where the older name alone does not
 * say which line it is now: `query "<sql>"` and `query <table>` start alike.
 * With none of `sql`, `only` and `unless`, any line of flags after `old` is it.
 */
export interface OlderLine {
  old: string;
  name: string;
  /** The line carries an SQL statement, which becomes the value of the flag `name` ends with. */
  sql?: true;
  /** The line has one of these flags. */
  only?: readonly string[];
  /** The line has none of these flags. */
  unless?: readonly string[];
  /** One of these flags makes it the older line whatever else it carries. */
  always?: readonly string[];
  /** What the notice adds after the two names. */
  says?: string;
}

/** One thing a CI product provides. */
export interface Capability {
  /** Unique, and starts with its area: `command.config check`. */
  id: string;
  area: CapabilityArea;
  /** What it is, in a few words. */
  title: string;
  /** The forges it applies to. Absent: every forge the product supports. */
  forges?: readonly ForgeKind[];
  /** For a capability one engine has: the engine concept that forces it. */
  engineConcept?: string;
  /** For a capability every engine could have and a product may still refuse: why. With neither this nor `engineConcept`, a product supports it or tracks it as a gap. */
  optional?: string;
  /** The value when a config sets nothing. A config default sits on its key's capability. */
  default?: Ruled<unknown>;
  /** The name people type or read: a command, a flag, a config key, a JSON field, a job or a path. `{plan}` and `{apply}` stand for the product's stage words, `{product}` for its name. */
  names?: Ruled<string>;
  /** The older lines a product reads as this command by what they carry. */
  older?: PerProduct<readonly OlderLine[]>;
  /** A flag: the id of the command it belongs to. */
  of?: string;
  /** A stage, or the stage a status is for. */
  stage?: CiProductStage;
  /** A comment command. */
  comment?: CiProductCommand;
  /** An apply mode. */
  applyMode?: CiProductApplyMode;
  /** A part of release mode the stage graph file declares: the plans a promotion makes and holds to its approval, or the target each stage has. */
  release?: "plans" | "targets";
  forge?: ForgeKind;
  /** A job whose credential this is. */
  credential?: CredentialJob;
  /** The scenario a rendered capability is read from. Absent: the base one. */
  scenario?: ScenarioInput;
}

/**
 * How a product stands on a capability. A gap names the issue that tracks it,
 * as `owner/repo#1` or `#1`. A refusal gives the reason, and is for a
 * capability with an `engineConcept` or an `optional` alone. `except` names a
 * forge a supported capability is missing on, with the reason; where the
 * suite's check fails there, the reason names the issue.
 */
export type Support = { supported: true; except?: Readonly<Partial<Record<ForgeKind, string>>> } | { refused: string } | { gap: string };

/** One pipeline the suite asks a product to render. */
export interface ProductScenario {
  id: string;
  forge: ForgeKind;
  /** Config in the vocabulary's keys. The adapter adds what its engine needs, such as the members. */
  config: Readonly<Record<string, unknown>>;
  applyMode: CiProductApplyMode;
  /** The value taken for each open choice, by capability id. A choice left out keeps the product's default. */
  rulings: Readonly<Record<string, unknown>>;
  /**
   * The op runtime that hosts the apply, by its lexicon's name (`fly`). Each
   * applying job then starts its run with `--on <host>`, and the product
   * gives `none` as the apply job's identity: the machine holds it. With
   * `applyMode: "release"` the promoted stage's waves apply there, and with
   * `"before-merge"` the approved head of an open pull request does.
   */
  host?: string;
}

/** What a product rendered for a scenario. */
export interface RenderedProduct {
  /** Every job's name as the forge shows it. */
  jobs: readonly string[];
  /** Every status context the jobs post. */
  statuses: readonly string[];
  /** Each file written, by its path from the repository's root. */
  files: Readonly<Record<string, string>>;
  /** The cloud identity each job holds. */
  credentials?: Readonly<Partial<Record<CredentialJob, JobIdentity>>>;
}

/** What the suite reads from one command line. */
export interface ProductCliResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** A product as the suite sees it. */
export interface ProductDeclaration {
  product: CiProduct;
  words: CiProductWordsInput;
  /** Every capability's id, with how the product stands on it. */
  support: Readonly<Record<string, Support>>;
  /** The JSON Schema of the product's config file. */
  configSchema: unknown;
  /** How the config spells keys. Default `snake`. */
  configCase?: "snake" | "camel";
  /** Maps the vocabulary's keys also sit under, such as `ci`. */
  configScopes?: readonly string[];
  /**
   * The value in force where `config` leaves a key out, by vocabulary key, or
   * by capability id for a choice no key sets. The suite reads it for an empty
   * config, and for the config of each {@link DefaultWhere}.
   */
  defaults(config: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>>;
  /**
   * For an open choice, or a settled default with `also`, by capability id:
   * the values the product can run. Default: the one it is held to. `stage.approval coverage` is settled and
   * takes the bindings of `promote.approval` the product can run, each of
   * which the suite renders in release mode.
   */
  choices?: Readonly<Record<string, readonly unknown[]>>;
  /** Runs one command line. */
  cli(argv: string[], options: { cwd: string }): Promise<ProductCliResult>;
  render(forge: ForgeKind, scenario: ProductScenario): Promise<RenderedProduct>;
  /** The package.json files that pin chant. */
  manifests: readonly string[];
  /** The directory of the product's source. */
  sourceDir: string;
}

const command = (name: string | Ruled<string>, title: string, flags: readonly (string | { id: string; title: string; names: Ruled<string> })[] = [], id?: string): Capability[] => {
  const names = typeof name === "string" ? value(name) : name;
  const own = `command.${id ?? (typeof name === "string" ? name : "")}`;
  return [
    { id: own, area: "command", title, names },
    ...flags.map((f): Capability => (typeof f === "string" ? { id: `${own} ${f}`, area: "command", title: `${f} on it`, names: value(f), of: own } : { id: `${own} ${f.id}`, area: "command", title: f.title, names: f.names, of: own })),
  ];
};

/** A command as {@link command} lists it, with the older lines read as it and what it does by default. */
const withLines = (capabilities: readonly Capability[], more: Pick<Capability, "older" | "default">): Capability[] => capabilities.map((c, i) => (i === 0 ? { ...c, ...more } : c));

const configFlag = { id: "--config", title: "the config file to read", names: value("--config", { plywood: "--file" }) };
const defaultBranchFlag = { id: "--default-branch", title: "the branch applies run on", names: value("--default-branch", { plywood: "--branch" }) };
const jsonField = (field: string, title: string, names: Ruled<string> = value(field)): Capability => ({ id: `json.${field}`, area: "json", title, names });

/** The word a product's engine calls a package by, in commands and config keys. */
const PACKAGES = { terragucci: "modules", plywood: "packages" } as const;
/** A name built on each product's word for a package. */
const packageWords = (name: (word: string) => string): OwnWords<string> => ownWords({ terragucci: name(PACKAGES.terragucci), plywood: name(PACKAGES.plywood) });

/** Config that cuts releases and moves them through two environments. */
const STAGED: Readonly<Record<string, unknown>> = { environments: { dev: {}, prod: {} }, promotion: ["dev", "prod"] };

const SCHEDULED_DRIFT: ScenarioInput = { config: { drift: { schedule: "0 6 * * *" } } };

/** What a CI product provides, apart from the config keys of `PRODUCT_CONFIG_WORDS`. */
export const PRODUCT_CONTRACT: readonly Capability[] = Object.freeze([
  // Stages and how a change applies
  { id: "stage.plan", area: "stage", title: "a plan on every pull request", stage: "plan" },
  { id: "stage.apply", area: "stage", title: "a gated apply", stage: "apply" },
  { id: "stage.check", area: "stage", title: "a check before the plan", stage: "check" },
  { id: "stage.drift", area: "stage", title: "a scheduled drift read", stage: "drift", scenario: SCHEDULED_DRIFT, default: decided("success", { moved: { plywood: "failure", /* with agent.drift alone */ terragucci: "failure" } }) },
  { id: "stage.apply on-merge", area: "stage", title: "the merge applies", applyMode: "on-merge" },
  { id: "stage.apply before-merge", area: "stage", title: "an open pull request applies before it merges", applyMode: "before-merge", scenario: { applyMode: "before-merge", config: { apply: { when: "pull-request" } } } },
  { id: "stage.apply release", area: "stage", title: "a release applies, stage by stage", applyMode: "release", scenario: { applyMode: "release", config: STAGED } },
  { id: "stage.release plans", area: "stage", title: "a promotion plans the stage's waves again, and stops when an approved plan moved", release: "plans", scenario: { applyMode: "release", config: STAGED } },
  { id: "stage.release targets", area: "stage", title: "each component of a release has its own target in each stage", release: "targets", scenario: { applyMode: "release", config: STAGED } },
  { id: "stage.apply on a runtime", area: "stage", title: "a merge's waves apply on an op runtime, and the forge's job holds no apply identity", scenario: { host: "fly" } },
  { id: "stage.apply before-merge on a runtime", area: "stage", title: "an open pull request's approved head applies on an op runtime, which gets no forge token that writes", scenario: { applyMode: "before-merge", config: { apply: { when: "pull-request" } }, host: "fly" } },
  { id: "stage.promote on a runtime", area: "stage", title: "a promoted stage's waves apply on an op runtime: one job decides, one applies per share, one finishes", scenario: { applyMode: "release", config: STAGED, host: "fly" } },
  { id: "stage.approval coverage", area: "stage", title: "the plans one approval of a promotion covers", default: value("per-wave") },
  { id: "stage.merge approval coverage", area: "stage", title: "the waves one approval of a merged pull request covers", default: decided("per-wave", { moved: { plywood: "pull-request" }, also: ["pull-request"] }) },
  { id: "stage.approval source with rules", area: "stage", title: "where an approval comes from when approval_rules is set and approval is not", default: decided("pr-review", { moved: { terragucci: "ledger" }, also: ["ledger"] }) },
  { id: "stage.drift issue per", area: "stage", title: "the unit one drift issue covers", default: decided("target", { moved: { terragucci: "repository" } }) },
  { id: "stage.wave order", area: "stage", title: "the order init gives the waves: by environment, with dependency inside each", default: decided("environment", { moved: { terragucci: "dependency" } }) },

  // Commands and flags
  ...command("init", "set the repository up", ["--forge", "--gate", "--dry-run", "--no-bucket-check"]),
  ...command("config check", "check the config file", [configFlag]),
  ...command("config identities", "the cloud identity of each stage", [configFlag, defaultBranchFlag, { id: "narrow", title: "the flag that narrows it to one environment", names: value("--env") }, { id: "project", title: "the project of a control repository's config to read", names: ownWords({ terragucci: "--project" }) }]),
  ...command("forge check", "the identities beside the forge and the clouds", [configFlag, "--forge", "--repo", defaultBranchFlag, "--require-clouds"]),
  ...command("approve", "approve a waiting plan", ["--plan"]),
  ...command(value("approve ephemeral", { plywood: "approve review" }), "approve an ephemeral environment", [], "approve ephemeral"),
  ...command("override", "override a policy denial", ["--rule", "--reason"]),
  ...command("reject", "turn a release down", ["--plan", "--reason"]),
  ...command("pause", "stop releases entering a stage", ["--reason"]),
  ...command("resume", "let releases into a stage again", ["--reason"]),
  ...command("promote", "carry a release to the next stage", ["--to", "--release", "--from", "--allow-skip", "--urgent", "--reason"]),
  ...command("rollback", "go back to an earlier release", ["--release"]),
  ...command("action", "run a day-2 action"),
  ...command("estate", "the estate page", [{ id: "bucket", title: "the reports bucket to read", names: value("--bucket", { plywood: "--report-url" }) }]),
  ...command("view", "the members as one graph", ["--export", "--port", "--no-open"]),
  ...command("mcp", "a read-only MCP server", ["--propose"]),
  ...command(value("notify relay", { terragucci: "relay" }), "record approvals clicked in chat", [], "notify relay"),
  ...command("control init", "write the control repo's workflow", ["--forge"]),
  ...command(value("control put", { terragucci: "control records put" }), "write one control repo entry", [{ id: "settings", title: "the entry's settings file", names: value("--settings", { plywood: "--file" }) }], "control put"),
  ...command(value("control import", { terragucci: "control records import" }), "move a config file's projects into entries", [], "control import"),
  ...command(value("control retire", { terragucci: "control records retire" }), "retire one entry", [], "control retire"),
  ...command(value("control list", { terragucci: "control records list" }), "list the entries", [], "control list"),
  ...command(value("control reconcile", { terragucci: "reconcile" }), "bring each repository in line with its entry", [{ id: "write", title: "the flag that writes the changes", names: value("--apply", { terragucci: "--mode apply" }, { terragucci: "--mode dry-run" }) }], "control reconcile"),
  ...command(ownWords({ terragucci: "plan", plywood: "preview" }, { terragucci: "stage tf-plan" }), "plan the members a change reaches", [], "plan"),
  ...command(ownWords({ terragucci: "apply", plywood: "up" }, { terragucci: "stage tf-apply" }), "apply one wave", ["--wave"], "apply"),
  ...command(value("drift", { terragucci: "stage tf-drift" }), "read the members against the cloud", [], "drift"),
  ...command(value("check", { terragucci: "ci check" }), "run the check hooks", ["--base"], "check"),
  // `init` sets a repository up and still writes the files again where it did, so it is no older spelling of `ci`.
  ...command("ci", "write the CI files again", [], "write ci"),
  ...command(value("import", { plywood: "init --from" }), "read another tool's settings", [], "import"),
  ...command(value("state export", { plywood: "export" }), "download one version of a state", ["--out"], "state export"),
  ...command(value("state unlock", { terragucci: "unlock-state", plywood: "cancel" }), "release a stuck state lock", [], "state unlock"),
  // A table and filters, with SQL behind a flag. A statement with no flag is read as the flag's.
  ...withLines(command("query", "one table's rows, filtered, or one SQL statement over the tables", ["--where", "--since", "--at", "--sql", configFlag]), {
    default: value("table"),
    older: {
      terragucci: [{ old: "query", name: "query --sql", sql: true }],
      plywood: [
        { old: "query", name: "query --sql", sql: true },
        // plywood's `audit record` printed the stored record. These flags are a reader's, so the line still reads.
        { old: "audit record", name: "query audit", only: ["--since", "--file", "--json"], unless: ["--check"], says: "audit record builds and stores the record" },
      ],
    },
  }),
  ...withLines(command("audit", "print a table of the audit trail; it writes nothing", ["--since", "--where"]), { default: decided("reads", { moved: { terragucci: "writes" } }) }),
  ...withLines(command("audit record", "build the audit record and store it in the reports bucket; --check compares it and writes nothing", ["--check", "--bucket"]), {
    default: decided("writes", { moved: { plywood: "reads" } }),
    older: {
      // terragucci's `audit` wrote. A line that names no table and has no reader's flag is one of those, so a scheduled one still writes.
      terragucci: [
        {
          old: "audit",
          name: "audit record",
          always: ["--check", "--out", "--link-hours"],
          unless: ["--since", "--where", "--at", "--stack", "--json"],
          says: "it builds and stores the record. To print a table, name it first, such as audit approvals",
        },
      ],
    },
  }),
  ...command("guard check", "whether a coding agent may run a command line", [], "guard"),
  // terragucci's bare `guard` writes the hook, so that is the command it stands for.
  ...command(value("guard install", { terragucci: "guard" }), "keep a coding agent from applying: the hook and the wrappers", [], "guard install"),

  // Delivery: packages other repositories use, templates, and a version moved across many roots
  ...command(value("release publish", { terragucci: "publish" }), "publish the packages the repository holds, and the catalog that lists them", ["--dry-run"], "publish"),
  ...command(packageWords((w) => w), "the packages in the registry's catalog", ["--registry"], "packages"),
  ...command(packageWords((w) => `${w} deprecate`), "mark a version deprecated, with the reason", ["--reason", "--use"], "packages deprecate"),
  ...command(packageWords((w) => `${w} yank`), "mark a version yanked, with the reason", ["--reason", "--use"], "packages yank"),
  ...command(packageWords((w) => `${w} restore`), "make a deprecated or yanked version active again", [], "packages restore"),
  ...command(packageWords((w) => `${w} consumers`), "write the versions this repository's roots pin, for the publisher's catalog", ["--check"], "packages consumers"),
  ...command("templates", "the templates a request may name", ["--registry"]),
  ...command("templates apps", "the apps made from a template, with the upgrade each has", ["--template"]),
  ...command("request", "open a pull request that adds an app, or an add-on to one, from a template", ["--name", "--app", "--version", "--input", "--dry-run"]),
  ...command("rollout", "move a package's version as one pull request per wave", ["--from", { id: "write", title: "the flag that opens the pull requests", names: value("--apply", { terragucci: "--mode apply" }, { terragucci: "--mode dry-run" }) }]),
  { id: "command.rollout --provider", area: "command", title: "a rollout of a provider", of: "command.rollout", names: value("--provider"), engineConcept: "the providers a root locks at one version, apart from the packages it uses" },
  { id: "command.registry edge", area: "command", title: "write the function that checks a token in front of the registry", names: value("registry edge"), engineConcept: "the registry protocol the engine reads packages over, which static files serve" },
  { id: "command.image recipe", area: "command", title: "write the build of an image that holds the providers", names: value("image recipe"), engineConcept: "the providers a root downloads when it initialises, which a mirror in the image holds" },

  // Config: a key two products spell differently, or a behaviour of the config file
  { id: "config.packages publish", area: "config", title: "where the repository's packages are published", names: packageWords((w) => `${w}.publish`) },
  { id: "config.packages attest", area: "config", title: "the signature, provenance and SBOM of each release", names: packageWords((w) => `${w}.attest`) },
  { id: "config.packages require", area: "config", title: "the refusal of a root that uses an unsigned release of a listed publisher", names: packageWords((w) => `${w}.require`) },
  { id: "config.registry protocol", area: "config", title: "the registry written as static files", names: value("modules.registry"), engineConcept: "the registry protocol the engine reads packages over, which static files serve" },
  { id: "config.provider mirror", area: "config", title: "the directory of the image that holds the providers", names: value("image.mirror"), engineConcept: "the providers a root downloads when it initialises, which a mirror in the image holds" },
  { id: "config.unit versions", area: "config", title: "the release of the engine each unit runs, by glob", names: value("version"), engineConcept: "a unit that pins the release of the binary that runs it" },
  { id: "config.identity roles", area: "config", title: "the identity of a stage, per cloud", names: ownWords({ terragucci: "identity.plan.<cloud>", plywood: "identity.preview.<cloud>" }, { terragucci: "identity.plan_role" }) },
  { id: "config.review instructions", area: "config", title: "the file the review agent reads when the config names none", names: value("review.instructions"), default: decided(".chant/review.md", { moved: { terragucci: ".terragucci/review.md" } }) },
  { id: "config.lookup", area: "config", title: "where a command looks for the config file: up to the repository's root, printing the file it uses when that is not in the current directory", default: decided("repository", { moved: { terragucci: "directory" } }) },

  // Words
  { id: "verb.noun", area: "verb", title: "a noun for one member and for several" },
  { id: "verb.approve line", area: "verb", title: "the approve line under the product's name" },
  { id: "verb.override line", area: "verb", title: "the override line under the product's name" },
  { id: "verb.reject line", area: "verb", title: "the reject line under the product's name" },
  { id: "verb.comment plan", area: "verb", title: "a comment that plans again", comment: "plan" },
  { id: "verb.comment apply", area: "verb", title: "a comment that applies", comment: "apply" },
  { id: "verb.comment lock", area: "verb", title: "a comment that takes the locks", comment: "lock" },
  { id: "verb.comment unlock", area: "verb", title: "a comment that releases the locks", comment: "unlock" },
  { id: "verb.comment agent", area: "verb", title: "a comment that asks the agent", comment: "agent" },
  { id: "verb.comment action", area: "verb", title: "a comment that runs a day-2 action", comment: "action" },
  { id: "verb.comment commit", area: "verb", title: "a comment that commits what a command writes, once respond.commit is true", comment: "commit" },
  { id: "verb.comment reject", area: "verb", title: "a comment that turns a release down", comment: "reject" },
  { id: "verb.wave label", area: "verb", title: "how a message names a wave", default: decided("wave {k} ({name}) of {spec}", { moved: { terragucci: "wave {k}" } }) },

  // Forges
  { id: "forge.github", area: "forge", title: "a pipeline on GitHub", forge: "github" },
  { id: "forge.gitlab", area: "forge", title: "a pipeline on GitLab", forge: "gitlab" },
  { id: "forge.forgejo", area: "forge", title: "a pipeline on Forgejo", forge: "forgejo" },

  // Written files
  { id: "artifact.github workflow", area: "artifact", title: "the GitHub workflow", forges: ["github"], names: value(".github/workflows/{product}.yml") },
  { id: "artifact.forgejo workflow", area: "artifact", title: "the Forgejo workflow", forges: ["forgejo"], names: value(".forgejo/workflows/{product}.yml") },
  { id: "artifact.gitlab pipeline", area: "artifact", title: "the GitLab pipeline", forges: ["gitlab"], names: value(".gitlab/{product}.yml", { plywood: ".gitlab-ci.yml" }) },
  { id: "artifact.stage graph", area: "artifact", title: "the stages of a release", names: value(".chant/pipeline.ts"), scenario: { applyMode: "release", config: STAGED } },
  { id: "artifact.agent guard", area: "artifact", title: "the settings file the agent guard writes its hook in", default: decided(".claude/settings.json", { moved: { terragucci: ".claude/settings.local.json" } }) },

  // Exit codes
  { id: "exit.table", area: "exit", title: "every command exits with a code of chant's table" },
  { id: "exit.help", area: "exit", title: "the help lists chant's exit codes" },
  { id: "exit.usage", area: "exit", title: "an unknown command exits 1", default: value(1) },
  { id: "exit.no arguments", area: "exit", title: "the exit code with no arguments", default: decided(1, { moved: { plywood: 0 } }) },
  { id: "exit.drift", area: "exit", title: "the exit code of a scheduled run that finds drift", default: decided(2, { moved: { terragucci: 0 } }) },
  { id: "exit.guard", area: "exit", title: "the exit code of a command the agent guard refuses", default: decided(1, { moved: { terragucci: 3 } }) },

  // JSON output
  jsonField("command", "the command that ran"),
  jsonField("schema", "the version of the output's shape"),
  jsonField("status", "chant's name for the exit code"),
  jsonField("results", "the command's own fields"),
  jsonField("error", "why the command could not run"),
  jsonField("exit code", "the exit code", value("exitCode", { terragucci: "exit" })),
  { id: "json.ok", area: "json", title: "whether the output holds ok beside status", default: value(true) },
  { id: "json.status of 0", area: "json", title: "the status of a command that worked", default: value("ok") },

  // Job names
  { id: "job.plan", area: "job", title: "the plan job", names: value("plan") },
  { id: "job.plan note", area: "job", title: "the job that posts the plan's note", names: value("plan-note") },
  { id: "job.replan", area: "job", title: "the job that plans again on a comment", forges: ["github", "forgejo"], names: value("replan") },
  { id: "job.replan note", area: "job", title: "the job that posts that plan's note", forges: ["github", "forgejo"], names: value("replan-note") },

  // Status contexts
  { id: "status.plan", area: "status", title: "the plan's status", stage: "plan" },
  { id: "status.apply", area: "status", title: "the apply's status", stage: "apply" },
  { id: "status.approval", area: "status", title: "the approval's status, with approvals from reviews", stage: "approval", forges: ["github", "forgejo"], scenario: { config: { approval: "pr-review" } } },
  { id: "status.lock", area: "status", title: "the lock's status, with locks taken at plan time", stage: "lock", forges: ["github", "forgejo"], scenario: { config: { locks: { when: "plan" } } } },

  // The cloud credential each job holds
  { id: "credential.plan", area: "credential", title: "the plan job's identity", credential: "plan", default: value("plan") },
  { id: "credential.plan note", area: "credential", title: "the note job's identity", credential: "plan-note", default: value("none") },
  { id: "credential.apply", area: "credential", title: "an apply job's identity", credential: "apply", default: value("apply") },
  { id: "credential.plan before merge", area: "credential", title: "the identity of the job that plans an apply before merge", credential: "before-merge-plan", default: decided("plan", { moved: { terragucci: "apply", plywood: "apply" } }), scenario: { applyMode: "before-merge", config: { apply: { when: "pull-request" } } } },
  { id: "credential.drift", area: "credential", title: "the drift job's identity", credential: "drift", default: value("plan"), scenario: SCHEDULED_DRIFT },
  { id: "credential.ephemeral", area: "credential", title: "the ephemeral environment job's identity", credential: "ephemeral", default: decided("plan-then-apply", { moved: { terragucci: "apply", plywood: "apply" }, also: ["apply"] }), scenario: { config: { ephemeral: { ttl: "24h" } } } },
] satisfies Capability[]);

/**
 * The defaults of config keys, by vocabulary key. `locks.when` names a stage,
 * so it is compared by the stage and not by the product's word for it.
 */
export const PRODUCT_CONFIG_DEFAULTS: Readonly<Record<string, Ruled<unknown>>> = Object.freeze({
  gate: value("on-destructive"),
  approval: value("ledger"),
  "approval_rules.<rule>.count": value(1),
  "approval_rules.<rule>.not_author": decided(true, { moved: { terragucci: false } }),
  // A release moves through the environments `promotion` lists, so a config without it applies on the merge, as every config did before.
  "apply.when": { value: "merge", moved: { terragucci: "merge", plywood: "merge" }, where: { key: "promotion", value: "release", config: STAGED } },
  "apply.merge": value("manual"),
  "promote.approval": value("per-wave"),
  "locks.when": decided("apply", { moved: { plywood: "plan" }, also: ["plan"] }),
  "policy.engine": value("conftest"),
  "respond.wave-refused": value("diff"),
  "respond.apply-failed": value("triage"),
  "respond.description": value("off"),
  "respond.drift": decided("issue", { moved: { terragucci: "pull-request" }, also: ["pull-request"] }),
  "respond.commit": value(false),
  "ephemeral.ttl": decided("24h", { moved: { plywood: "72h" } }),
  "review.key_secret": value("ANTHROPIC_API_KEY"),
  "review.timeout": value(10),
  "agent.key_secret": value("ANTHROPIC_API_KEY"),
  "templates.apps": value("apps/{name}"),
  "templates.require": value("signed"),
});

/** The config keys one engine's concept forces, with that concept. */
export const PRODUCT_CONFIG_ENGINE_CONCEPTS: Readonly<Record<string, string>> = Object.freeze({
  "locks.grain": "the unit the engine's state store locks",
  "cost.format": "the output of the estimator the engine has",
});

/** The config keys a product may refuse with no engine's concept behind it, each with the reason ({@link Capability.optional}). */
export const PRODUCT_CONFIG_OPTIONAL: Readonly<Record<string, string>> = Object.freeze({
  forges: "a repository has one forge, which `forge` names; a product that renders for several at once lists them",
});

/**
 * The commands the conformance suite runs, by capability id, with the words
 * that follow the command's name. Each reads, or stops at its usage error, in
 * an empty directory outside a repository, and ends by itself. A command that
 * serves, writes files or reaches a registry is left out, and the suite reads
 * it from the help alone.
 */
export const PRODUCT_COMMAND_PROBES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "command.config check": [],
  "command.config identities": [],
  "command.override": [],
  "command.reject": [],
  "command.pause": [],
  "command.promote": [],
  "command.rollback": [],
  "command.action": [],
  "command.control put": [],
  "command.control retire": [],
  "command.control list": [],
  "command.import": [],
  "command.state export": [],
  "command.state unlock": [],
  "command.query": ["gates"],
  "command.audit": ["gates"],
  "command.guard": [],
  "command.packages": [],
  "command.templates": [],
  "command.request": [],
  "command.rollout": [],
});

/** A name with `{plan}`, `{apply}` and `{product}` filled from a product's words. */
export function fillProductName(name: string, words: Pick<CiProductWords, "product" | "stages">): string {
  return name.replaceAll("{plan}", words.stages.plan).replaceAll("{apply}", words.stages.apply).replaceAll("{product}", words.product);
}

/** An older spelling a product still reads, and the name it prints in its place. */
export interface ProductNameAlias {
  /** The capability the name belongs to. */
  id: string;
  /** A `line` is an older name read by what the command line carries, `line`. */
  kind: "command" | "line" | "flag" | "config" | "json" | "job" | "artifact";
  /** For a flag: the command it is on, by its name. */
  command?: string;
  /** For a line: what it carries. */
  line?: OlderLine;
  /** A flag with a value, such as `--mode apply`, is written with a space. */
  old: string;
  /** Empty for a flag that says what leaving the name off says. */
  name: string;
}

/**
 * The alias table of one product: each name of the contract the product
 * spelled another way. A name still open has no row; the row appears when its
 * ruling lands. The older spellings of the vocabulary's config keys are on
 * `PRODUCT_CONFIG_WORDS`.
 */
export function productAliases(product: CiProduct, words: Pick<CiProductWords, "product" | "stages">, contract: readonly Capability[] = PRODUCT_CONTRACT): ProductNameAlias[] {
  const nameOf = (id: string): string | undefined => {
    const c = contract.find((x) => x.id === id);
    const held = c?.names && heldValue(c.names, product);
    return held === undefined ? undefined : fillProductName(held, words);
  };
  return contract.flatMap((c): ProductNameAlias[] => {
    if (!c.names || isWaiting(c.names)) return [];
    const held = heldValue(c.names, product);
    if (held === undefined) return [];
    const { was, unsaid } = "own" in c.names ? { was: c.names.was, unsaid: undefined } : c.names;
    if (c.area !== "command" && c.area !== "config" && c.area !== "json" && c.area !== "job" && c.area !== "artifact") return [];
    const on = c.of === undefined ? undefined : nameOf(c.of);
    const row = (old: string | undefined, name: string): ProductNameAlias[] =>
      old === undefined || old === name ? [] : [{ id: c.id, kind: c.of ? "flag" : (c.area as ProductNameAlias["kind"]), ...(on ? { command: on } : {}), old: fillProductName(old, words), name: fillProductName(name, words) }];
    const lines = (c.older?.[product] ?? []).map((line): ProductNameAlias => ({ id: c.id, kind: "line", old: line.old, name: line.name, line }));
    return [...row(was?.[product], held), ...row(unsaid?.[product], ""), ...lines];
  });
}

/** Whether `text` is an SQL statement that reads, by its first word past comments. A table's name is not one. */
export function isSqlStatement(text: string): boolean {
  return /^(select|with|values)[\s(*]/i.test(text.replace(/^(\s+|--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)*/, ""));
}

/** `out` read as the line `a` names, or undefined when it is not the older line. */
function readOlderLine(out: readonly string[], a: ProductNameAlias): string[] | undefined {
  const line = a.line!;
  const words = line.old.split(" ");
  if (!words.every((w, i) => out[i] === w)) return undefined;
  const end = out.indexOf("--") < 0 ? out.length : out.indexOf("--");
  const has = (flags: readonly string[] = []): boolean => out.slice(words.length, end).some((w) => flags.includes(w.split("=")[0]!));
  if (line.sql) {
    const name = line.name.split(" ");
    if (has([name.at(-1)!])) return undefined;
    // Right after the command a word with a space is no table, so the engine says what is wrong with it.
    const i = out.findIndex((w, n) => n >= words.length && n < end && (isSqlStatement(w) || (n === words.length && !w.startsWith("-") && /\s/.test(w.trim()))));
    return i < 0 ? undefined : [...name, out[i]!, ...out.slice(words.length, i), ...out.slice(i + 1)];
  }
  const next = out[words.length];
  if (next !== undefined && !next.startsWith("-")) return undefined;
  const isOlder = has(line.always) || ((line.only === undefined || has(line.only)) && !has(line.unless));
  return isOlder ? [...line.name.split(" "), ...out.slice(words.length)] : undefined;
}

/** A command line with each older spelling moved onto its name, and one line per move for stderr. */
export interface RewrittenArgv {
  argv: string[];
  notices: string[];
}

/**
 * Reads a command line's older spellings: `relay` as `notify relay`, and
 * `--file` on `config check` as `--config`. The product runs the returned
 * line and prints the notices. Words after `--` are left as they are. A flag
 * alias with a value reads both `--mode apply` and `--mode=apply`, and leaves
 * another value of the flag for the product to refuse. `init --from x`, with
 * the flag anywhere on the line, reads as `import x`; an `init` without it
 * stays `init`. An {@link OlderLine} is read by what the line carries, so
 * `query "SELECT ..."` reads as `query --sql "SELECT ..."` and `query gates`
 * stays as it is.
 *
 * `stages` names the promotion's stages. `approve <stage>` approves one, so
 * with a stage named `review`, `approve review` is that stage's approval and
 * stays as it is. A function is called only when a line could be either.
 */
export function rewriteProductArgv(argv: readonly string[], aliases: readonly ProductNameAlias[], options: { stages?: readonly string[] | (() => readonly string[]) } = {}): RewrittenArgv {
  let out = [...argv];
  const notices: string[] = [];
  const starts = (line: readonly string[], name: string): boolean => name.split(" ").every((w, i) => line[i] === w);
  const longest = (a: { old: string }, b: { old: string }): number => b.old.split(" ").length - a.old.split(" ").length;
  // `init --from x` is a command, a flag and its value: the value is what the command under its name takes first.
  for (const a of aliases) {
    const [verb, flag] = a.old.split(/ (?=--)/);
    if (a.kind !== "command" || flag === undefined || !starts(out, verb!)) continue;
    const words = verb!.split(" ").length;
    const end = out.indexOf("--") < 0 ? out.length : out.indexOf("--");
    const i = out.findIndex((w, n) => n >= words && n < end && (w === flag || w.startsWith(`${flag}=`)));
    if (i < 0) continue;
    const apart = out[i] === flag;
    const given = apart ? out[i + 1] : out[i]!.slice(flag.length + 1);
    // With no value there is nothing to move, and the product says what is missing.
    if (!given || (apart && i + 1 >= end)) continue;
    out = [...a.name.split(" "), given, ...out.slice(words, i), ...out.slice(i + (apart ? 2 : 1))];
    notices.push(`'${a.old}' is now '${a.name}'`);
    return { argv: out, notices };
  }
  // `guard` stands for `guard install` when no word follows it, so `guard check` stays as it is.
  const bare = (a: ProductNameAlias): boolean => {
    const next = out[a.old.split(" ").length];
    return !a.name.startsWith(`${a.old} `) || next === undefined || next.startsWith("-");
  };
  const moved = aliases.filter((a) => a.kind === "command" && !a.old.includes(" --") && starts(out, a.old) && bare(a)).sort(longest)[0];
  const namesStage = (a: ProductNameAlias): boolean => {
    const [verb, stage, ...rest] = a.old.split(" ");
    if (verb !== "approve" || stage === undefined || rest.length > 0) return false;
    const stages = typeof options.stages === "function" ? options.stages() : options.stages;
    return stages?.includes(stage) === true;
  };
  if (moved && !starts(out, moved.name) && !namesStage(moved)) {
    out = [...moved.name.split(" "), ...out.slice(moved.old.split(" ").length)];
    notices.push(`'${moved.old}' is now '${moved.name}'`);
  }
  for (const a of aliases) {
    const read = a.kind === "line" ? readOlderLine(out, a) : undefined;
    if (!read) continue;
    out = read;
    notices.push(`'${a.old}${a.line?.sql ? ' "<sql>"' : ""}' is now '${a.name}${a.line?.sql ? ' "<sql>"' : ""}'${a.line?.says ? `: ${a.line.says}` : ""}`);
    // One line is one command, so the first older line it matches is the one it is.
    break;
  }
  for (const a of aliases) {
    if (a.kind !== "flag" || a.command === undefined || !starts(out, a.command)) continue;
    const end = out.indexOf("--") < 0 ? out.length : out.indexOf("--");
    const [flag, given] = a.old.split(" ") as [string, string?];
    const next: string[] = [];
    let found = false;
    for (let i = 0; i < out.length; i++) {
      const w = out[i]!;
      const two = given !== undefined && i + 1 < end && w === flag && out[i + 1] === given;
      const one = given === undefined ? w === flag || w.startsWith(`${flag}=`) : w === `${flag}=${given}`;
      if (i >= end || (!two && !one)) {
        next.push(w);
        continue;
      }
      found = true;
      if (two) i++;
      // Without a value of its own, the alias keeps what follows `=`.
      if (a.name !== "") next.push(given === undefined ? a.name + w.slice(flag.length) : a.name);
    }
    out = next;
    if (found) notices.push(a.name === "" ? `${a.old} is now what the command does with neither flag` : `${a.old} is now ${a.name}`);
  }
  return { argv: out, notices };
}

/** A capability's support as supported, for each id. */
export function supported(...ids: string[]): Record<string, Support> {
  return Object.fromEntries(ids.map((id) => [id, { supported: true }]));
}
