/**
 * The part of a generated `lexicon-<name>.json` a lexicon's checks read, for
 * its `generated/lint-data.json`: what its `./lint/browser` hands an audit that
 * runs in a page, where the whole file would be megabytes.
 */
export function lintDataJson(lexiconJson: string, fields: readonly string[], keep: (entry: Record<string, unknown>) => unknown): string {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, entry] of Object.entries(JSON.parse(lexiconJson) as Record<string, Record<string, unknown>>)) {
    if (keep(entry)) out[name] = Object.fromEntries(fields.flatMap((f) => (entry[f] === undefined ? [] : [[f, entry[f]]])));
  }
  return JSON.stringify(out) + "\n";
}
