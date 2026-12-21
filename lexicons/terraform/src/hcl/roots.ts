/**
 * Terraform build roots, read from Node's file system. The render is
 * `./portable/roots.ts`; the browser entry (`../browser.ts`) runs the same
 * render over a caller's file system.
 */

import { nodeHost } from "./node-host";
import * as portable from "./portable/roots";
import type { RenderTerraformRootsOptions, TerraformRootsResult } from "./portable/roots";

export * from "./portable/roots";

/** {@link portable.renderTerraformRoots} over Node's file system. */
export async function renderTerraformRoots(opts: RenderTerraformRootsOptions): Promise<TerraformRootsResult> {
  return portable.renderTerraformRoots(nodeHost, opts);
}
