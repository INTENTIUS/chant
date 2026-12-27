/**
 * The defaults every CI product shares, read from the product contract
 * (`./contract`), and the ones that moved. A product reads a default with
 * {@link productDefault} and keeps none of its own, so the products cannot
 * drift apart.
 *
 * {@link movedProductDefaults} takes a repository's config and returns one
 * notice for each default that changed what the product does there: the
 * config leaves the setting out, and it uses the feature the setting is for.
 * The product's `config check` prints them.
 *
 * ```ts
 * const when = config.locks?.when ?? productDefault<"apply" | "plan">("config.locks.when", product);
 * for (const m of movedProductDefaults(config, { words, forge })) console.log(m.notice);
 * ```
 */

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
  /** Whether the agent guard is installed in this checkout, which no config key says. */
  guard?: boolean;
}

/** What a move reads about the repository. */
interface Reads extends Pick<MovedDefaultsOptions, "guard"> {
  config: Config;
  forge?: ForgeKind;
  /** Whether the config sets a vocabulary key, under any spelling the product reads. */
  sets(key: string): boolean;
}

interface Move {
  id: string;
  /** The key that sets it. Set, the default does not apply. */
  key?: string;
  /** Whether the repository uses what the default is for. Default: yes. */
  when?: (r: Reads) => boolean;
  /** What the default decides, after `<product>: `, with `{from}` and `{to}` for the values. */
  says: string;
  /** What a person does to keep the old one, when it is more than setting the key. */
  keep?: string;
}

const MOVES: readonly Move[] = [
  {
    id: "exit.drift",
    when: (r) => r.sets("drift.schedule"),
    says: "a drift check that finds drift exits {to}; it exited {from}. The generated drift job reports the drift and stays green, and a script of your own that runs the check sees the code",
  },
  {
    id: "exit.guard",
    when: (r) => r.guard === true,
    says: "a command the agent guard refuses exits {to}; it exited {from}, which now says a run waits for an approval and nothing else. Install the guard again to write the new code",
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
];

/** The moves' ids, which the contract's `moved` entries are held to by a test. */
export const MOVED_DEFAULT_IDS: readonly string[] = MOVES.map((m) => m.id);

function reads(config: Config, product: string, options: MovedDefaultsOptions): Reads {
  const sets = (key: string): boolean => {
    if (at(config, key) !== undefined) return true;
    const word = PRODUCT_CONFIG_WORDS.find((w) => w.key === key);
    return [...(word?.also ?? []).map((k) => ({ key: k, shape: undefined })), ...(word?.aliases ?? []).filter((a) => a.product === product)].some((a) => {
      const v = a.key === undefined ? undefined : at(config, a.key);
      return a.shape === "string" ? typeof v === "string" : v !== undefined;
    });
  };
  return { config, ...(options.forge !== undefined ? { forge: options.forge } : {}), ...(options.guard !== undefined ? { guard: options.guard } : {}), sets };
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
    const said = (v: unknown): string => (m.id === "config.locks.when" && (v === "plan" || v === "apply") ? options.words.stages[v] : show(v));
    const to = heldValue(ruled, product, config);
    const keep = m.keep ?? (m.key !== undefined ? `set ${m.key}: ${said(from)} to keep it` : undefined);
    const text = `${m.says.replaceAll("{from}", said(from)).replaceAll("{to}", said(to))}${keep ? `; ${keep}` : ""}`;
    return [{ id: m.id, ...(m.key !== undefined ? { key: m.key } : {}), from, to, notice: `${options.words.product}: ${text}` }];
  });
}
