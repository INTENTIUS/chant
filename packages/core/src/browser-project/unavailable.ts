/**
 * What a page tells a person whose source imports a name that needs Node. An
 * `authoring` entry leaves such a name out, so esbuild reports it; this turns
 * that report into the sentence to show.
 */

/** The parts of an esbuild message this reads. */
export interface BundleMessage {
  text: string;
  location?: { file: string; line: number } | null;
}

const MISSING = /^No matching export in "[^"]*\bauthoring\.(?:ts|js)" for import "([^"]+)"$|^Import "([^"]+)" will always be undefined because there is no matching export in "[^"]*\bauthoring\.(?:ts|js)"$/;

/**
 * One sentence for each name of `messages` (esbuild's errors, and its warnings,
 * where a name read off `import * as` lands) that an `authoring` entry lacks.
 * Fail the bundle when this returns any. A name a project's own barrel
 * re-exports is not reported by esbuild, which takes it for a type: using it
 * throws a ReferenceError when the bundle runs.
 */
export function unavailableImports(messages: readonly BundleMessage[]): string[] {
  return messages.flatMap(({ text, location }) => {
    const m = MISSING.exec(text);
    if (!m) return [];
    const where = location ? ` (${location.file}:${location.line})` : "";
    return [`${m[1] ?? m[2]} is not available in a page: it needs Node, or no such name is exported${where}`];
  });
}
