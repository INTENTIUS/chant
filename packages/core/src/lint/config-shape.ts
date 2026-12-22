/**
 * The lint section of a `chant.config.json`, read the one way by every command
 * that reads it (`chant lint`, `chant build`, `chant audit`).
 *
 * The shape the docs give, and `chant.config.ts` uses, is a `lint` key:
 * `{ "lint": { "rules": {...}, "presets": {...} } }`. A `chant.config.json`
 * that holds only lint keys at the top (`{ "extends": [...], "rules": {...} }`,
 * a lint fragment: most examples in this repository are one) is read as the
 * same section. A file may use either. A key set in both places with different
 * values is an error naming both keys, since neither is the one to believe.
 *
 * A leaf module: no imports from the rest of the lint code, so the static
 * config reader can use it.
 */

/** Whether two values a config file can hold are the same, whatever order their keys are in. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** The keys of a lint section, which a fragment writes at the top of the file. */
export const LINT_SECTION_KEYS = ["rules", "extends", "overrides", "plugins", "policies", "presets"] as const;

/** A `lint` key and a top-level lint key of one file disagree. */
export class LintConfigShapeError extends Error {
  constructor(configPath: string, key: string) {
    super(
      `Invalid config file ${configPath}: "lint.${key}" and top-level "${key}" are both set and differ. ` +
        `Keep "lint.${key}" and remove the top-level "${key}"`,
    );
    this.name = "LintConfigShapeError";
  }
}

/**
 * The lint section of a parsed `chant.config.json`: its `lint` object, and the
 * lint keys at its top, merged. `undefined` when it has neither. Throws
 * {@link LintConfigShapeError} when one key is set in both and the values differ.
 */
export function lintSectionOf(raw: Record<string, unknown>, configPath: string): Record<string, unknown> | undefined {
  const nested = typeof raw.lint === "object" && raw.lint !== null && !Array.isArray(raw.lint) ? (raw.lint as Record<string, unknown>) : undefined;
  const top: Record<string, unknown> = {};
  for (const k of LINT_SECTION_KEYS) if (raw[k] !== undefined) top[k] = raw[k];
  if (nested === undefined) return Object.keys(top).length > 0 ? top : undefined;
  for (const k of Object.keys(top)) {
    if (nested[k] !== undefined && !sameValue(nested[k], top[k])) throw new LintConfigShapeError(configPath, k);
  }
  return { ...top, ...nested };
}
