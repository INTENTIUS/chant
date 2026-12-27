/**
 * `@intentius/chant-lexicon-pulumi/template`: a template request
 * (`@intentius/chant/template-request`) as a Pulumi YAML project, an app's
 * own or an add-on's resource in it, and the `TemplateEngine` core's request
 * and app listing run over.
 */
export { renderAppStack, renderAddonResource, packageOfType, packageSpec, APP_RESOURCE_NAME, APP_OUTPUT_PREFIX, PROJECT_FILE } from "./render";
export type { RenderAppStackOptions, RenderAddonResourceOptions } from "./render";
export { pulumiTemplates } from "./engine";
