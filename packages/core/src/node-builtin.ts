/**
 * A Node built-in for a module that also loads where there is no Node.
 *
 * It is reached through `process.getBuiltinModule`, as `./sha256.ts` reaches
 * `node:crypto`, so no bundler sees an import and a page can load the module.
 * Only a call that needs Node fails there, with {@link NodeUnavailableError},
 * which the audit reports as a rule it did not run.
 */

/** Thrown where a read needs Node, or data a page was not given. */
export class NodeUnavailableError extends Error {
  /** Told apart by this property, since two copies of this module have two classes. */
  readonly nodeUnavailable = true;
}

/** Whether `err` is a {@link NodeUnavailableError}. */
export function isNodeUnavailable(err: unknown): err is NodeUnavailableError {
  return (err as { nodeUnavailable?: unknown } | null | undefined)?.nodeUnavailable === true;
}

/** The built-in `id` (`node:fs`). Call it where it is used, never as a module loads. */
export function nodeBuiltin<T>(id: string): T {
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const found = typeof proc?.getBuiltinModule === "function" ? proc.getBuiltinModule(id) : undefined;
  if (!found) throw new NodeUnavailableError(`${id} is not available here`);
  return found as T;
}
