/**
 * The entities `chant audit` checks for one Terraform root, over any
 * {@link ReaderHost}: the plugin's `auditEntities` hands it Node's, and
 * `../../lint/browser.ts` a page's. The plugin's hook says what each input
 * does.
 */

import type { Declarable } from "@intentius/chant/declarable";
import type { AuditEntitiesInput } from "@intentius/chant/lexicon";
import { descendModules } from "./descend";
import type { ReaderHost } from "./host";
import { auditRootName, LOCK_FILENAME, parseTerraformRootContent } from "./parse";

export async function auditTerraformEntities(host: ReaderHost, content: string, input?: AuditEntitiesInput): Promise<Map<string, Declarable>> {
  try {
    const root = auditRootName(input?.path);
    // A local audit knows the root's directory, so it can say whether the
    // lock file is beside the `.tf` files (TF040); a fetched one cannot.
    const lockFile = input?.dir !== undefined ? host.fs.existsSync(host.path.join(input.dir, LOCK_FILENAME)) : undefined;
    // An audit has no `terraform.binary` to follow (chant#4457). A root
    // that carries a `.tofu` file is written for OpenTofu, so it is read
    // as a tofu root; any other is read as terraform, the config default.
    const binary = /^# file: .*\.tofu(\.json)?\s*$/m.test(content) ? "tofu" : undefined;
    const modeOptions = {
      ...(binary !== undefined ? { binary } : {}),
      ...(lockFile !== undefined ? { lockFile } : {}),
    };
    const entities = await parseTerraformRootContent(host, content, root, undefined, Object.keys(modeOptions).length > 0 ? modeOptions : undefined);
    if (input?.dir === undefined) return entities;
    const { entities: children } = await descendModules(host, entities, {
      dir: input.dir,
      root,
      projectRoot: input.baseDir ?? input.dir,
      ...(binary !== undefined ? { modeOptions: { binary } } : {}),
    });
    for (const [key, entity] of children) entities.set(key, entity);
    return entities;
  } catch (err) {
    if (typeof (err as { parserPackage?: unknown } | null)?.parserPackage === "string") throw err;
    return new Map();
  }
}
