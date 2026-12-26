/**
 * Which lexicon hosts the runtime `--on <name>` names.
 *
 * A lexicon's `opRuntime` answers to the lexicon's own name. A lexicon that
 * hosts runs in more than one place lists the others in `opRuntimes`, each
 * under its own name: fly has `sprites` beside `fly`. A lexicon's name wins
 * over another lexicon's extra runtime of the same name.
 */

import type { OpRuntimeProvider } from "./runtime";

/** The part of a lexicon plugin the lookup reads. */
export interface RuntimeHostingPlugin {
  readonly name: string;
  readonly opRuntime?: OpRuntimeProvider;
  readonly opRuntimes?: readonly OpRuntimeProvider[];
}

export interface OpRuntimeLookup<P extends RuntimeHostingPlugin> {
  /** The lexicon the name led to: the one so named, else the one that lists the runtime. */
  plugin?: P;
  /** Absent when the lexicon hosts nothing under the name. */
  runtime?: OpRuntimeProvider;
}

/**
 * Find runtime `name` among `loaded` plugins, then among the `configured`
 * lexicons. Those are loaded one at a time, and only as far as needed. An
 * error loading the lexicon called `name` is thrown; another one that cannot
 * be loaded is passed over.
 */
export async function findOpRuntime<P extends RuntimeHostingPlugin>(
  name: string,
  loaded: readonly P[],
  configured: readonly string[],
  load: (lexicon: string) => Promise<P | undefined>,
): Promise<OpRuntimeLookup<P>> {
  const named = loaded.find((p) => p.name === name) ?? (configured.includes(name) ? await load(name) : undefined);
  if (named) {
    const runtime = named.opRuntime ?? named.opRuntimes?.find((r) => r.name === name);
    return { plugin: named, ...(runtime ? { runtime } : {}) };
  }
  // A configured lexicon that failed to load is not another lexicon's runtime.
  if (configured.includes(name)) return {};
  const extra = (plugin: P | undefined): OpRuntimeLookup<P> | undefined => {
    const runtime = plugin?.opRuntimes?.find((r) => r.name === name);
    return runtime ? { plugin, runtime } : undefined;
  };
  for (const plugin of loaded) {
    const found = extra(plugin);
    if (found) return found;
  }
  for (const lexicon of configured) {
    if (loaded.some((p) => p.name === lexicon)) continue;
    const found = extra(await load(lexicon).catch(() => undefined));
    if (found) return found;
  }
  return {};
}
