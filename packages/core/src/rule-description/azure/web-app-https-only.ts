/**
 * A web or function app that accepts plain HTTP: AZR021 (ARM) and TF303
 * (Terraform, azure set). Anything but a literal `true` fails; azurerm's
 * `https_only` defaults to `false`, so absence fails there too.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/linux_web_app
 * (and `windows_web_app`, `linux_function_app`, `windows_function_app`).
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

const APP_TYPES = ["azurerm_linux_web_app", "azurerm_windows_web_app", "azurerm_linux_function_app", "azurerm_windows_function_app"];

export const webAppHttpsOnly = describeRule({
  key: "azure/web-app-https-only",
  cloud: "azure",
  types: { httpsOnly: "bool" },
  require: { attr: "httpsOnly", op: "equals", value: true },
  faces: {
    arm: {
      id: "AZR021",
      description: "App Service missing HTTPS-only — set httpsOnly to true to enforce encrypted traffic",
      level: "warning",
      resources: [{ type: "Microsoft.Web/sites", attrs: { httpsOnly: "properties.httpsOnly" }, expressionContainersAsAbsent: true }],
      unknown: "fail",
      message: 'App Service "{name}" does not enforce HTTPS-only — set httpsOnly to true',
    },
    terraform: {
      id: "TF303",
      description: "Web or function app does not require HTTPS",
      level: "warning",
      resources: APP_TYPES.map((type) => ({ type, attrs: { httpsOnly: "https_only" }, defaults: { httpsOnly: false } })),
      message: "does not set `https_only = true`, so the app accepts plain HTTP. Set it to `true`.",
      notDetermined: "TF303 does not evaluate expressions, so it cannot tell whether the app requires HTTPS.",
      plan: {
        message: "plans an app without `https_only = true`, so it accepts plain HTTP. Set it to `true`.",
        notDetermined: "so TF303 cannot tell whether the app requires HTTPS. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Web or function app does not require HTTPS",
        remediation: "Set `https_only = true` on the app. The provider default is `false`.",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
