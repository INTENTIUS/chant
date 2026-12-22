/**
 * The kustomize renderer (#1548) — one implementation, two consumers.
 *
 * Piece 1 (`components/kustomize-apply.ts`) renders at DEPLOY time in front
 * of the server-side applier; piece 3 (`./root.ts`) renders at BUILD time to
 * give an overlay estate a declared side. Both run the same command with the
 * same fallback through the same injectable runner, so a test asserts the
 * exact invocation without either binary installed and the two paths cannot
 * drift apart on how an overlay is rendered.
 *
 * Renderer resolution: `kustomize build`, falling back to `kubectl
 * kustomize` (the same renderer vendored into kubectl) when the standalone
 * binary is absent. When NEITHER binary exists the failure names both — a
 * missing renderer is an environment problem the operator can fix in one
 * install, and it must read as that, not as a stack trace. A render failure
 * from an existing binary (a broken overlay, a missing base) propagates
 * untouched: that error text is kustomize's own diagnosis and is strictly
 * better than anything this module could wrap it in.
 *
 * The 64MiB maxBuffer mirrors helm-upgrade's — a big overlay renders
 * megabytes.
 */
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { nodeHost } from "../node-host";
import * as portable from "../portable/kustomize-render";
import type { KustomizeHelmOptions, KustomizeRunner } from "../portable/kustomize-render";

export {
  KustomizeBinaryMissingError,
  KustomizeHelmDisabledError,
  KustomizeHelmRenderError,
  renderCommand,
} from "../portable/kustomize-render";
export type { KustomizeHelmOptions, KustomizeRunner } from "../portable/kustomize-render";

const execAsync = promisify(exec);

export const defaultKustomizeRunner: KustomizeRunner = (command) =>
  execAsync(command, { maxBuffer: 64 * 1024 * 1024 });

/**
 * Check a render's Helm settings before any subprocess runs. With inflation
 * off, a kustomization that has `helmCharts` is refused here, naming the
 * charts and the option. With it on and `fetchCharts` off, a chart that is
 * not in its chart home is refused naming the chart and the directory it is
 * expected in, so a render with no network says what is missing and never
 * starts a pull. Kustomizations the root lists are checked too.
 */
export function checkHelmOptions(dir: string, helm: KustomizeHelmOptions = {}): void {
  portable.checkHelmOptions(nodeHost, dir, helm);
}

/**
 * Render the kustomization at `dir` and parse the emitted YAML into document
 * objects. Falls back to kubectl's vendored kustomize when the standalone
 * binary is missing; when both binaries are missing, fails with a message
 * naming them.
 */
export async function renderKustomizeDocuments(
  dir: string,
  run: KustomizeRunner = defaultKustomizeRunner,
  helm: KustomizeHelmOptions = {},
): Promise<Array<Record<string, unknown>>> {
  return portable.renderKustomizeDocuments(nodeHost, dir, run, helm);
}
