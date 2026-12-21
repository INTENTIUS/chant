/**
 * Each block's references resolved into graph edges (#2265), with core's
 * parser when none is given. The resolution is `./portable/edges.ts`.
 */

import type { Declarable } from "@intentius/chant/declarable";
import type { Hcl2Json } from "@intentius/chant/terraform/hcl2json";
import { nodeHost } from "./node-host";
import * as portable from "./portable/edges";

export * from "./portable/edges";

/** {@link portable.resolveEntityReferences}, with core's parser when `hcl2json` is not given. */
export async function resolveEntityReferences(entities: Map<string, Declarable>, hcl2json?: Hcl2Json): Promise<void> {
  return portable.resolveEntityReferences(nodeHost, entities, hcl2json);
}
