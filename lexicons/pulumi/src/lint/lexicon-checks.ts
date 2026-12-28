/**
 * What the plugin and the page entry (`./browser.ts`) both say of this
 * lexicon's checks, with no Node import.
 */
import { PULUMI_RUNTIME_NAMES } from "../lsp/keys";
import { pulumiAuditCatalog } from "./audit-catalog";

/** The presets, from each check's tier in the catalog: `recommended` is the merge-worthy ones, `all` every check. */
export function pulumiLintPresets(): Record<string, string[]> {
  const ids = Object.keys(pulumiAuditCatalog);
  return { recommended: ids.filter((id) => pulumiAuditCatalog[id].tier === "merge-worthy"), all: ids };
}

/**
 * A `pulumi stack export` document or a parsed `Pulumi.yaml`, recognised by
 * content (#4510), so `chant import` names this lexicon for either and then
 * says it has no template import, rather than finding no lexicon at all.
 *
 * A stack export is `{ version: <number>, deployment: { ... } }` with the
 * deployment holding a `manifest` or a `resources` list. A `Pulumi.yaml` has
 * a string `name` and a `runtime` that is one of Pulumi's runtime names,
 * as a string or as `{ name }`. Nothing else Pulumi writes carries either
 * shape, and neither matches a CloudFormation template, a Kubernetes
 * manifest or a Compose file. Anything else, a raw string included, is
 * false: neither file is read from text here.
 */
export function looksLikePulumi(data: unknown): boolean {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  const doc = data as Record<string, unknown>;
  const deployment = doc.deployment as Record<string, unknown> | undefined;
  if (typeof doc.version === "number" && typeof deployment === "object" && deployment !== null && !Array.isArray(deployment)) {
    return typeof deployment.manifest === "object" || Array.isArray(deployment.resources);
  }
  if (typeof doc.name !== "string" || doc.name.length === 0) return false;
  const runtime = doc.runtime as unknown;
  const runtimeName =
    typeof runtime === "string" ? runtime : typeof runtime === "object" && runtime !== null ? (runtime as { name?: unknown }).name : undefined;
  return typeof runtimeName === "string" && PULUMI_RUNTIME_NAMES.includes(runtimeName);
}
