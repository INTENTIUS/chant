/**
 * The tree a workspace read goes through, and the two path rules every reader
 * of one shares. No Node import, so the read also runs in a page
 * (`./browser.ts`). `./tree.ts` has the trees: the working tree and a commit's.
 */

export interface WorkspaceTree {
  /** Appended to messages, such as " at 91c7547e". Empty for the working tree. */
  label: string;
  /** Whether `path` is a file, a directory, or missing. */
  stat(path: string): "file" | "dir" | undefined;
  /** The names of the entries directly inside directory `path`, or undefined when it is missing. */
  list(path: string): { name: string; type: "file" | "dir" }[] | undefined;
  /** The text of the file at `path`. Throws when it can't be read. */
  read(path: string): string;
  /**
   * The bytes of the file at `path`, for hashing (#2549). Throws when it can't
   * be read. A tree without it is read as UTF-8 text.
   */
  bytes?(path: string): Uint8Array;
}

/** Join tree-relative path parts, leaving out `""` and `"."`. */
export function joinPath(...parts: string[]): string {
  return parts.filter((p) => p !== "" && p !== ".").join("/");
}

/** Directory names a workspace walk never enters. */
export function skippedDir(name: string): boolean {
  return name === "node_modules" || name.startsWith(".");
}
