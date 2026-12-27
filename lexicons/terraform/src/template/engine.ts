/**
 * Terraform's half of a template request: an app is a root whose
 * `module "app"` calls a template, and each add-on is a `module "<name>"` in
 * `addon-<name>.tf` beside it (ruling C of #4642), so they plan and apply
 * together.
 */
import { posix } from "node:path";
import { loadHcl2json, type Hcl2Json } from "@intentius/chant/terraform/hcl2json";
import type { TemplateCall, TemplateEngine } from "@intentius/chant/template-request";
import { addonFile, APP_MODULE_NAME, renderAddonCall, renderAppRoot } from "./render";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The engine. `parser` is `@cdktn/hcl2json`, loaded from the project when it is not given. */
export function terraformTemplates(options: { parser?: Hcl2Json } = {}): TemplateEngine {
  return {
    key: "terraform",
    async readApp(tree, root, app) {
      const files = tree.list(root).filter((f) => !f.endsWith("/"));
      const sources = files.filter((f) => f.endsWith(".tf"));
      if (sources.length === 0) return undefined;
      const parser = options.parser ?? (await loadHcl2json());
      const calls: TemplateCall[] = [];
      for (const name of sources) {
        const file = posix.join(root, name);
        const text = tree.read(file);
        if (text === undefined) continue;
        let modules: unknown;
        try {
          modules = ((await parser.parse(file, text)) as Record<string, unknown>).module;
        } catch {
          // A file that does not parse is the plan's to report.
          continue;
        }
        for (const [call, blocks] of Object.entries(isRecord(modules) ? modules : {})) {
          const body = Array.isArray(blocks) && isRecord(blocks[0]) ? blocks[0] : {};
          calls.push({ name: call, file, source: typeof body.source === "string" ? body.source : "", version: typeof body.version === "string" ? body.version : null });
        }
      }
      const call = calls.find((c) => c.name === APP_MODULE_NAME);
      if (!call) return undefined;
      const addons = calls.filter((c) => c.name !== APP_MODULE_NAME && posix.basename(c.file) === addonFile(c.name)).sort((a, b) => (a.name < b.name ? -1 : 1));
      return { app, root, call, addons, names: calls.map((c) => c.name), files };
    },
    renderApp: ({ request, source, inputs, outputs }) => renderAppRoot({ request, source, inputs, outputs }),
    renderAddon: ({ request, source, inputs, appOutputs }) => [renderAddonCall({ request, source, inputs, appOutputs })],
    actionAddress: (call, action) => `module.${call}.action.${action.type}.${action.name}`,
  };
}
