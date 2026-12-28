/**
 * `@intentius/chant-lexicon-terraform/template` (#4652): a template request
 * (`@intentius/chant/template-request`) as Terraform files, an app's new
 * root or an add-on's module call in it, and the `TemplateEngine` core's
 * request and app listing run over.
 */

export { TemplateRenderError, type RenderedFile, type TemplateOutput, type TemplateRenderErrorCode } from "@intentius/chant/template-request";
export { renderAppRoot, renderAddonCall, terraformInputType, addonFile, APP_MODULE_NAME, APP_OUTPUT_PREFIX, APP_ROOT_FILE } from "./render";
export type { RenderAppRootOptions, RenderAddonCallOptions } from "./render";
export { terraformTemplates } from "./engine";
