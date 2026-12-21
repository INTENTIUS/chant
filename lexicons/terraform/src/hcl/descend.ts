/**
 * Following a root's local `module` calls (#2112), over Node's file system.
 * The walk and its refusals are `./portable/descend.ts`.
 */

import type { Declarable } from "@intentius/chant/declarable";
import { nodeHost } from "./node-host";
import * as portable from "./portable/descend";
import type { DescendOptions, DescendResult } from "./portable/descend";

export * from "./portable/descend";

/** {@link portable.descendModules} over Node's file system. */
export async function descendModules(scope: Map<string, Declarable>, opts: DescendOptions): Promise<DescendResult> {
  return portable.descendModules(nodeHost, scope, opts);
}
