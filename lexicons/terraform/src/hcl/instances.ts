/**
 * The instance nodes a declared graph can count (#4486), reading a root's
 * tfvars files from Node's file system. The counting is `./portable/instances.ts`.
 */

import type { Declarable } from "@intentius/chant/declarable";
import { nodeHost } from "./node-host";
import * as portable from "./portable/instances";
import type { ResolveInstancesOptions } from "./portable/instances";

export * from "./portable/instances";

/** {@link portable.resolveInstanceNodes} over Node's file system. */
export async function resolveInstanceNodes(
  entities: Map<string, Declarable>,
  root: string,
  opts: ResolveInstancesOptions,
): Promise<void> {
  return portable.resolveInstanceNodes(nodeHost, entities, root, opts);
}
