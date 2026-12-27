/**
 * Pulumi's half of a template request. An app is a YAML project whose
 * resource `app` is a component from a package pinned under `packages:`, and
 * an add-on is any other resource of a pinned package, in the same
 * `Pulumi.yaml`, so they preview and update together.
 *
 * On a version, the catalog's `fields.pulumi.type` is the component's type
 * token. On the component, `fields.pulumi.address` is the package's source.
 */
import { parseYAML } from "@intentius/chant/yaml";
import { TemplateRenderError, type TemplateCall, type TemplateEngine } from "@intentius/chant/template-request";
import { APP_RESOURCE_NAME, packageOfType, packageSpec, PROJECT_FILE, renderAddonResource, renderAppStack } from "./render";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const keysOf = (v: unknown): string[] => (isRecord(v) ? Object.keys(v) : []);

function typeOf(fields: Record<string, unknown>): string {
  if (typeof fields.type === "string") return fields.type;
  throw new TemplateRenderError("bad-name", "type", "the catalog gives this version no component type (fields.pulumi.type)");
}

/** The engine. `stacks` are the stacks a new app gets a `Pulumi.<stack>.yaml` for. */
export function pulumiTemplates(options: { stacks: readonly string[] }): TemplateEngine {
  return {
    key: "pulumi",
    async readApp(tree, root, app) {
      const file = `${root}/${PROJECT_FILE}`;
      const text = tree.read(file);
      if (text === undefined) return undefined;
      let doc: Record<string, unknown>;
      try {
        doc = parseYAML(text);
      } catch {
        // A project that does not parse is the preview's to report.
        return undefined;
      }
      if (!isRecord(doc) || !isRecord(doc.resources)) return undefined;
      const packages = isRecord(doc.packages) ? doc.packages : {};
      const calls: TemplateCall[] = [];
      for (const [name, resource] of Object.entries(doc.resources)) {
        const pkg = isRecord(resource) && typeof resource.type === "string" ? packageOfType(resource.type) : undefined;
        const spec = pkg !== undefined && pkg in packages ? packageSpec(packages[pkg]) : undefined;
        if (spec) calls.push({ name, file, ...spec });
      }
      const call = calls.find((c) => c.name === APP_RESOURCE_NAME);
      if (!call) return undefined;
      return {
        app,
        root,
        call,
        addons: calls.filter((c) => c !== call).sort((a, b) => (a.name < b.name ? -1 : 1)),
        names: [...new Set([doc.resources, doc.variables, doc.config, doc.configuration].flatMap(keysOf))],
        files: tree.list(root).filter((f) => !f.endsWith("/")),
      };
    },
    renderApp: ({ request, source, inputs, outputs, fields }) => renderAppStack({ request, source, type: typeOf(fields), inputs, outputs, stacks: options.stacks }),
    renderAddon({ request, source, inputs, appOutputs, fields, read }) {
      const text = read(PROJECT_FILE);
      if (text === undefined) throw new TemplateRenderError("app-file", PROJECT_FILE, `the app has no ${PROJECT_FILE}`);
      return [{ path: PROJECT_FILE, edits: true, text: renderAddonResource({ request, source, type: typeOf(fields), inputs, appOutputs, text }) }];
    },
  };
}
