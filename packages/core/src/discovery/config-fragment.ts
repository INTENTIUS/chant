/**
 * Telling a lint-scoping `chant.config.json` from a project config, by its
 * text. No Node import, so the discovery walk's project boundary is the same
 * rule over a folder held in a browser.
 */

/**
 * The top-level keys of `./lint/config.ts`'s `LintConfigSchema` (plus the
 * `$schema` editor convention). A `chant.config.json` whose keys all come from
 * this set is a lint-scoping fragment, not a project config — see
 * `loadChantConfigUpward` (../config.ts). `chant.config.ts` is never a fragment: it is
 * project-authored code, and inspecting it would mean evaluating it.
 */
export const LINT_FRAGMENT_KEYS = new Set(["$schema", "extends", "rules", "overrides", "plugins", "policies"]);

/**
 * JSON has no comments, so a project that wants to explain why it disabled a
 * rule reaches for an underscore-prefixed key. chant #1711: both CockroachDB
 * examples carried a `_ruleNotes` object in every stack's fragment, and one
 * unrecognized key was enough to stop the walk — `chant build src/east`
 * resolved the fragment as the project config, found no `buildParams`, no
 * `ownership` and no `lexicons`, and emitted
 * `gke-crdb-east-crdb@undefined.iam.gserviceaccount.com`. Silently.
 *
 * An underscore key is a comment. It does not make a fragment a project config.
 */
export const isCommentKey = (k: string): boolean => k.startsWith("_");

/** Whether the text of a `chant.config.json` holds only lint keys. Unparseable text is not a fragment. */
export function isLintOnlyFragmentText(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    const keys = Object.keys(parsed).filter((k) => !isCommentKey(k));
    return keys.length > 0 && keys.every((k) => LINT_FRAGMENT_KEYS.has(k));
  } catch {
    return false;
  }
}
