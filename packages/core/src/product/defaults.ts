/**
 * The defaults every CI product shares, read from the product contract
 * (`./contract`), and the ones that moved. A product reads a default with
 * {@link productDefault} and keeps none of its own, so the products cannot
 * drift apart.
 *
 * {@link movedProductDefaults} takes a repository's config and returns one
 * notice for each default that changed what the product does there: the
 * config leaves the setting out, and it uses the feature the setting is for.
 * The product's `config check` prints them. The config lookup's move depends
 * on the directory a command runs in, so the run itself says it
 * (`findProductConfig`, `./config-lookup`).
 *
 * A command that writes files or changes how the repository delivers, such as
 * `init`, `ci`, `upgrade` and `control reconcile`, calls
 * {@link noticesBeforeWriting} before its first write.
 *
 * ```ts
 * const when = config.locks?.when ?? productDefault<"apply" | "plan">("config.locks.when", product);
 * const notices = noticesBeforeWriting(config, { words, forge });
 * for (const n of notices) console.error(n);
 * // write, then print envelope(command, code, results, { names, notices })
 * ```
 */

import { isDeepStrictEqual } from "node:util";
import { CLAUDE_SETTINGS_LOCAL, CLAUDE_SETTINGS_SHARED } from "../agent-guard";
import { PRODUCT_CONFIG_WORDS, type CiProductWords } from "../ci-product-words";
import type { ForgeKind } from "../pr-forge";
import { heldValue, PRODUCT_CONFIG_DEFAULTS, PRODUCT_CONTRACT, type CiProduct, type Ruled } from "./contract";

type Config = Readonly<Record<string, unknown>>;

const CONFIG = "config.";
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const at = (config: Config, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (isMap(v) ? v[k] : undefined), config);

function ruledOf(id: string): Ruled<unknown> {
  const ruled = (id.startsWith(CONFIG) ? PRODUCT_CONFIG_DEFAULTS[id.slice(CONFIG.length)] : undefined) ?? PRODUCT_CONTRACT.find((c) => c.id === id)?.default;
  if (!ruled) throw new Error(`the product contract holds no default for ${id}`);
  return ruled;
}

/** The default of capability `id` (`exit.drift`, `config.locks.when`) for `product`, with `config` for one another key changes. Throws for an id with none. */
export function productDefault<T>(id: string, product: CiProduct, config: Config = {}): T | undefined {
  return heldValue(ruledOf(id), product, config) as T | undefined;
}

/**
 * The default `product` had before it moved, or undefined when it did not.
 * A file at the older path is still read where the one at the default is
 * missing, so a product looks for both: `config.review instructions`,
 * `artifact.agent guard`.
 */
export function olderProductDefault<T>(id: string, product: CiProduct): T | undefined {
  const ruled = ruledOf(id);
  return "moved" in ruled ? (ruled.moved?.[product] as T | undefined) : undefined;
}

/** A default that is one value in every product. */
const shared = <T>(id: string): T => {
  const ruled = ruledOf(id);
  if (!("value" in ruled)) throw new Error(`${id} is not one value in every product`);
  return ruled.value as T;
};

/**
 * Where approvals come from when a config leaves `approval` out: the ledger,
 * and the pull request's review where `approval_rules` has a rule. A review
 * proves its reviewer, so a rule on roles or on the author can be met.
 */
export function productApprovalSource(rules: Readonly<Record<string, unknown>> | readonly unknown[] | undefined): "ledger" | "pr-review" {
  return rules !== undefined && Object.keys(rules).length > 0 ? shared("stage.approval source with rules") : shared("config.approval");
}

/** Whether a rule of `approval_rules` leaves out the change's author: what the rule says, else yes. */
export function ruleLeavesOutAuthor(rule: { not_author?: boolean; notAuthor?: boolean }): boolean {
  return rule.not_author ?? rule.notAuthor ?? shared<boolean>("config.approval_rules.<rule>.not_author");
}

/** A default that changed what a product does with one repository's config. */
export interface MovedDefault {
  /** The capability's id in the contract. */
  id: string;
  /** The config key that sets it, when one does. */
  key?: string;
  from: unknown;
  to: unknown;
  /** One line for a person: the default now, the one before, and how to keep it. */
  notice: string;
}

export interface MovedDefaultsOptions {
  words: Pick<CiProductWords, "product" | "stages">;
  /** The forge the repository is on. A default that never held there is no move. */
  forge?: ForgeKind;
  /**
   * The settings files that hold the agent guard's hook in this checkout,
   * which no config key says: `agentGuardSettings` (`@intentius/chant/agent-guard`).
   * The guard's notices are for a hook in the local file alone. `true` says a
   * guard is installed and leaves the file out.
   */
  guard?: boolean | readonly string[];
}

/** What a move reads about the repository. */
interface Reads extends Pick<MovedDefaultsOptions, "guard"> {
  product: CiProduct;
  config: Config;
  forge?: ForgeKind;
  /** Whether the config sets a vocabulary key, under any spelling the product reads. */
  sets(key: string): boolean;
  /** What a key of the contract is set to, or its default. */
  value(key: string): unknown;
}

interface Move {
  id: string;
  /** The key that sets it. Set, the default does not apply. */
  key?: string;
  /** Whether the repository uses what the default is for. Default: yes. */
  when?: (r: Reads) => boolean;
  /** What the default decides, after `<product>: `, with `{from}` and `{to}` for the values. */
  says: string | ((r: Reads) => string);
  /** What a person does to keep the old one, when it is more than setting the key. */
  keep?: string | ((words: MovedDefaultsOptions["words"]) => string);
}

/** A guard written before its settings file moved sits in the local file alone; one in the shared file is new. */
const guardMoved = ({ guard }: Reads): boolean => (Array.isArray(guard) ? guard.includes(CLAUDE_SETTINGS_LOCAL) && !guard.includes(CLAUDE_SETTINGS_SHARED) : guard === true);

/** Whether the product's drift check exited 0 on drift before `exit.drift` moved. */
const driftPassed = ({ product }: Reads): boolean => olderProductDefault("exit.drift", product) === 0;

const MOVES: readonly Move[] = [
  {
    id: "config.apply.when",
    key: "apply.when",
    // Without promotion the default is the one it was, which is no move.
    says: "with promotion set, each environment is applied from a {to}, and a merge applies nothing; a {from} applied the first environment. Write the CI files again to take it",
  },
  {
    id: "exit.drift",
    when: (r) => r.sets("drift.schedule"),
    says: "a drift check that finds drift exits {to}; it exited {from}. The generated drift job reports the drift and stays green, and a script of your own that runs the check sees the code",
  },
  {
    id: "stage.drift",
    // A check that exited 0 on drift failed its job with agent.drift alone, on the run that opened the issue for the agent.
    when: (r) => r.sets("drift.schedule") && (!driftPassed(r) || (r.sets("agent.drift") && at(r.config, "agent.drift") !== false)),
    says: (r) =>
      driftPassed(r)
        ? "with agent.drift, a drift run that opens an issue for the agent ends in {to}; it ended in {from}. The agent still starts, so an alert that waited for a failed run has to watch the issue"
        : "a scheduled drift job that finds drift ends in {to}; it ended in {from}. The job reports the drift and stays green, and the command exits 2, so an alert that waited for a failed job has to watch the report",
  },
  {
    id: "exit.guard",
    when: guardMoved,
    says: "a command the agent guard refuses exits {to}; it exited {from}, which now says a run waits for an approval and nothing else. Install the guard again to write the new code",
  },
  {
    id: "artifact.agent guard",
    when: guardMoved,
    says: "the agent guard writes its hook in {to}, a file to commit; it wrote it in {from}, on this checkout alone, and a hook there still guards it",
  },
  {
    id: "config.locks.when",
    key: "locks.when",
    // A lock is never taken at plan time on GitLab, so nothing moved there.
    when: (r) => r.forge !== "gitlab",
    says: "locks are taken at {to}, so an open pull request holds none; they were taken at {from}",
  },
  {
    id: "config.respond.drift",
    key: "respond.drift",
    when: (r) => r.sets("drift.schedule"),
    says: "drift the scheduled check finds is kept as an {to}; it opened a {from}",
  },
  {
    id: "stage.drift issue per",
    // respond.drift: off turns off the pull request, and the scheduled check keeps its issues either way.
    when: (r) => r.sets("drift.schedule"),
    says: "drift is kept as one issue per {to}, where one issue covered the whole {from}; the next run opens an issue for each that drifted and closes the old one",
  },
  {
    id: "stage.wave order",
    // With one environment, or none, the order is the dependency's either way.
    when: (r) => isMap(r.config.environments) && Object.keys(r.config.environments).length > 1,
    says: "init orders the waves by {to}, and by {from} inside each; it ordered them by {from} alone. A target that reads one of a later environment applies with it",
    keep: "the waves change when init next writes them",
  },
  {
    id: "credential.ephemeral",
    key: "ephemeral.identity",
    when: (r) => r.sets("ephemeral") && r.config.ephemeral !== false,
    says: "a pull request's environment is planned with the plan identity, and a job takes the apply identity only once a person approved that head commit with that plan ({to}); one job held it throughout ({from}). An approval of the plan's digest alone no longer counts, and an empty plan starts no apply. Write the CI files again, and give the plan identity the pull request environments' state to read",
  },
  {
    id: "credential.plan before merge",
    when: (r) => r.sets("identity") && r.value("apply.when") === "pull-request",
    says: "the plan of an apply before merge is made with the {to} identity; it was made with the {from} identity, which a job now takes only once that commit and its plan are approved. Write the CI files again",
    keep: ({ stages }) => `where the plan reads with a permission the ${stages.apply} role alone had, grant it to the role identity.${stages.plan} names, or name another role there`,
  },
  {
    id: "stage.merge approval coverage",
    key: "apply.approval",
    // Only a merge's waves read it: a release's approval is promote.approval, and an apply before merge has one plan.
    when: (r) => r.value("apply.when") === "merge",
    says: "each wave a merge applies waits for an approval of its own plan ({to}); one approval of the pull request covered every wave ({from})",
  },
  {
    id: "stage.approval source with rules",
    key: "approval",
    // A Prow flow's approvals come from the ledger, whatever the rules ask.
    when: (r) => approvalRules(r.config).length > 0 && r.config.runtime !== "prow",
    says: "with approval_rules set, an approval is the pull request's review ({to}); it was a row in the {from}, so an approval given with the approve command counts only when it is signed",
  },
  {
    id: "config.approval_rules.<rule>.not_author",
    when: (r) => approvalRules(r.config).some((rule) => rule.not_author === undefined && rule.notAuthor === undefined),
    says: "a rule of approval_rules needs an approver who is not the change's author; the author's own approval counted before",
    keep: "set not_author: false on a rule to count the author. Under approval: ledger the approver has to be proven, so sign approvals or set it there",
  },
  {
    id: "config.ephemeral.ttl",
    key: "ephemeral.ttl",
    when: (r) => r.sets("ephemeral") && r.config.ephemeral !== false,
    says: "a pull request's environment is taken down {to} after its last update; it stood for {from}",
  },
  {
    id: "config.review instructions",
    key: "review.instructions",
    when: (r) => r.sets("review.agent") && r.value("review.agent") !== false,
    says: "the review agent's instructions are read from {to}; they were read from {from}, which still counts where {to} is missing",
    keep: "move the file, or set review.instructions to its path",
  },
  {
    id: "verb.wave label",
    when: (r) => r.sets("notify"),
    says: "a message names a wave as '{to}'; it said '{from}', so a filter on that text has to change",
  },
  {
    id: "command.audit",
    when: (r) => r.sets("reports.bucket"),
    says: "audit {to} the trail and stores nothing; audit record builds the record and stores it",
    keep: "a step that runs audit with no table still writes the record, and says so. Change it to audit record",
  },
  {
    id: "command.audit record",
    when: (r) => r.sets("reports.bucket"),
    says: "audit record builds the audit record and stores it in the reports bucket; it printed the stored one",
    keep: "read the stored record with query audit. A line with --since, --file or --json still reads",
  },
  {
    id: "exit.no arguments",
    says: "with no arguments the help is printed and the exit code is {to}; it was {from}",
    keep: "a script that wants the help calls --help, which exits 0",
  },
];

/** Every rule of the config's `approval_rules`, the environments' own and those inside a group included. */
function approvalRules(config: Config): Record<string, unknown>[] {
  const list = (v: unknown): Record<string, unknown>[] =>
    (Array.isArray(v) ? v : isMap(v) ? Object.values(v) : []).filter(isMap).flatMap((r) => (r.all !== undefined || r.any !== undefined ? [...list(r.all), ...list(r.any)] : [r]));
  const environments = isMap(config.environments) ? Object.values(config.environments).filter(isMap) : [];
  return [config, ...environments].flatMap((c) => [...list(c.approval_rules), ...list(c.approvalRules)]);
}

/** The moves' ids, which the contract's `moved` entries but `config.lookup` are held to by a test. */
export const MOVED_DEFAULT_IDS: readonly string[] = MOVES.map((m) => m.id);

function reads(config: Config, product: CiProduct, options: MovedDefaultsOptions): Reads {
  const sets = (key: string): boolean => {
    if (at(config, key) !== undefined) return true;
    const word = PRODUCT_CONFIG_WORDS.find((w) => w.key === key);
    return [...(word?.also ?? []).map((k) => ({ key: k, shape: undefined })), ...(word?.aliases ?? []).filter((a) => a.product === product)].some((a) => {
      const v = a.key === undefined ? undefined : at(config, a.key);
      return a.shape === "string" ? typeof v === "string" : v !== undefined;
    });
  };
  return { product, config, ...(options.forge !== undefined ? { forge: options.forge } : {}), ...(options.guard !== undefined ? { guard: options.guard } : {}), sets, value: (key) => at(config, key) ?? productDefault(`${CONFIG}${key}`, product, config) };
}

const show = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));

/**
 * The defaults that moved for `config`, which is in the vocabulary's keys or
 * an older spelling the product reads. A config of several projects is
 * passed one project at a time.
 */
export function movedProductDefaults(config: Config, options: MovedDefaultsOptions): MovedDefault[] {
  const product = options.words.product as CiProduct;
  const r = reads(config, product, options);
  return MOVES.flatMap((m): MovedDefault[] => {
    const ruled = ruledOf(m.id);
    if (!("value" in ruled)) return [];
    const from = ruled.moved?.[product];
    if (from === undefined || (m.key !== undefined && r.sets(m.key)) || m.when?.(r) === false) return [];
    // A stage's name is said in the product's own word.
    const said = (v: unknown): string => ((m.id === "config.locks.when" || m.id === "credential.plan before merge") && (v === "plan" || v === "apply") ? options.words.stages[v] : show(v));
    const to = heldValue(ruled, product, config);
    // A default another key changes is where it was until that key is set.
    if (isDeepStrictEqual(from, to)) return [];
    const keep = (typeof m.keep === "function" ? m.keep(options.words) : m.keep) ?? (m.key !== undefined ? `set ${m.key}: ${said(from)} to keep it` : undefined);
    const text = `${(typeof m.says === "string" ? m.says : m.says(r)).replaceAll("{from}", said(from)).replaceAll("{to}", said(to))}${keep ? `; ${keep}` : ""}`;
    return [{ id: m.id, ...(m.key !== undefined ? { key: m.key } : {}), from, to, notice: `${options.words.product}: ${text}` }];
  });
}

/** One project's settings over a control repository's `defaults`: a map in both is merged, and any other value is the project's. */
function over(defaults: Config, project: Config): Config {
  const out: Record<string, unknown> = { ...defaults };
  for (const [k, v] of Object.entries(project)) out[k] = isMap(v) && isMap(out[k]) ? over(out[k], v) : v;
  return out;
}

/** The forge a config names, as `forge: gitlab` or `forge: { kind: gitlab }`. */
const forgeIn = (config: Config): ForgeKind | undefined => (isMap(config.forge) ? config.forge.kind : config.forge) as ForgeKind | undefined;

/**
 * What a command that writes files or changes delivery (`init`, `ci`,
 * `upgrade`, `control reconcile`) says before its first write: the notice of
 * each default that moved for `config`, once each. The product prints each on
 * stderr and passes the list to `envelope` as `notices` under `--json`.
 *
 * `config` is the file as the person wrote it, before the product fills in
 * its defaults, since a default is read from a key left out. A control
 * repository's config, with `projects`, is read one project at a time over
 * its `defaults`, and a notice there names the projects it is for. A forge the
 * config names wins over `options.forge`.
 *
 * It reads the config alone and writes nothing. A repository with no config
 * file yet had no default before, so the product does not call it there.
 */
export function noticesBeforeWriting(config: Config, options: MovedDefaultsOptions): string[] {
  const read = (settings: Config): string[] => {
    const forge = forgeIn(settings) ?? options.forge;
    return movedProductDefaults(settings, { ...options, ...(forge !== undefined ? { forge } : {}) }).map((m) => m.notice);
  };
  if (!isMap(config.projects)) return [...new Set(read(config))];
  const defaults = isMap(config.defaults) ? config.defaults : {};
  const projects = new Map<string, string[]>();
  for (const [name, project] of Object.entries(config.projects)) {
    for (const notice of new Set(read(over(defaults, isMap(project) ? project : {})))) projects.set(notice, [...(projects.get(notice) ?? []), name]);
  }
  return [...projects].map(([notice, names]) => `${notice} (projects: ${names.join(", ")})`);
}
