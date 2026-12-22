/**
 * Telemetry attribution (#2558, #2524 D22, ws-060).
 *
 * A workload's spans carry resource attributes that name the declaration and
 * the release that produced them, so a reader (hud, behold) can join a span
 * back to a member, a release and a node of `chant workspace graph`. They use
 * OpenTelemetry semantic conventions where those exist and a `chant.*`
 * namespace for the rest ({@link TELEMETRY_ATTRIBUTES}).
 *
 * A lexicon that declares workloads stamps them as environment variables
 * (`OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES`, which every OTel SDK
 * reads) when it builds inside a workspace. The build resolves the facts once
 * ({@link resolveTelemetryAttribution}) and hands them to each serializer on
 * `SerializeContext.telemetry`, and {@link telemetryEnvironment} turns them
 * into the variables for one workload.
 *
 * Level 0 is untouched: a project with no `chant.workspace.json` above it,
 * and no `telemetry.attribution: true` in its config, resolves to nothing and
 * its output is the same bytes as before. The workspace declaration reader is
 * imported only once a declaration has been found (#2525 rule 5, pinned by
 * #2526's goldens), and this module's name keeps it off the workspace-module
 * list.
 */

import { relative, resolve, sep } from "node:path";
import { findWorkspaceRoot } from "./project-root";

import type { TelemetryAttribution } from "./telemetry-attributes";

export * from "./telemetry-attributes";


/** The config's opt-in or opt-out, `telemetry.attribution`. */
function configured(config: Record<string, unknown> | undefined): boolean | undefined {
  const telemetry = config?.telemetry;
  if (typeof telemetry !== "object" || telemetry === null) return undefined;
  const value = (telemetry as { attribution?: unknown }).attribution;
  return typeof value === "boolean" ? value : undefined;
}

/**
 * What a build at `projectDir` stamps, or `undefined` for nothing.
 *
 * Inside a workspace attribution is on, and `telemetry.attribution: false`
 * turns it off. Outside one it is off, and `telemetry.attribution: true`
 * turns it on, with the attributes that need no workspace (`chant.workspace`
 * and `chant.member` are then absent).
 *
 * A declaration that can't be read stamps the workspace-free attributes only:
 * `chant workspace check` is where a broken declaration is reported, and a
 * build must not fail on it.
 */
export async function resolveTelemetryAttribution(
  projectDir: string,
  config: Record<string, unknown> | undefined,
  environment?: string,
): Promise<TelemetryAttribution | undefined> {
  const setting = configured(config);
  if (setting === false) return undefined;
  const found = findWorkspaceRoot(projectDir);
  if (!found && setting !== true) return undefined;
  const out: TelemetryAttribution = {};
  if (found) {
    // Only now does workspace code load.
    try {
      const { readDeclaration, resolveGroups, ownerOf } = await import("./workspace/declaration");
      const { workingTree } = await import("./workspace/tree");
      const tree = workingTree(found.dir);
      const declaration = readDeclaration(tree);
      out.workspace = declaration.name;
      const rel = relative(found.dir, resolve(projectDir));
      const owner = ownerOf(declaration, resolveGroups(declaration, tree), rel === "" ? "" : rel.split(sep).join("/"));
      if (owner && "member" in owner) out.member = owner.member.name;
    } catch {
      // Left to `chant workspace check`.
    }
  }
  if (environment) out.environment = environment;
  return out;
}
