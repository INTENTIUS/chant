/**
 * A web or function app that allows TLS older than 1.2: AZR022 (ARM) and
 * TF304 (Terraform, azure set). The minimum must be `1.2` or `1.3`. Unset, it
 * is `1.2` in both formats, so absence passes; in ARM an expression still
 * fails.
 *
 * https://learn.microsoft.com/en-us/azure/app-service/overview-tls
 * ("By default, the minimum is set to TLS 1.2.")
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/linux_web_app
 * (and `windows_web_app`, `linux_function_app`, `windows_function_app`).
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

const APP_TYPES = ["azurerm_linux_web_app", "azurerm_windows_web_app", "azurerm_linux_function_app", "azurerm_windows_function_app"];

export const webAppMinTls = describeRule({
  key: "azure/web-app-min-tls",
  cloud: "azure",
  types: { minTlsVersion: "string" },
  require: { attr: "minTlsVersion", op: "within", value: ["1.2", "1.3"] },
  faces: {
    arm: {
      id: "AZR022",
      description: "App Service missing minimum TLS 1.2 — set minTlsVersion in siteConfig to enforce TLS 1.2+",
      level: "warning",
      resources: [{ type: "Microsoft.Web/sites", attrs: { minTlsVersion: "properties.siteConfig.minTlsVersion" }, defaults: { minTlsVersion: "1.2" }, expressionContainersAsAbsent: true }],
      unknown: "fail",
      message: 'App Service "{name}" does not enforce minimum TLS 1.2 — set siteConfig.minTlsVersion to "1.2"',
    },
    terraform: {
      id: "TF304",
      description: "Web or function app allows TLS older than 1.2",
      level: "warning",
      resources: APP_TYPES.map((type) => ({
        type,
        attrs: { minTlsVersion: "site_config.minimum_tls_version" },
        defaults: { minTlsVersion: "1.2" },
      })),
      message: "sets `site_config.minimum_tls_version` below `1.2`, so clients can connect over TLS 1.0 or 1.1. Set it to `1.2` or `1.3`.",
      notDetermined: "TF304 does not evaluate expressions, so it cannot tell which TLS versions the app accepts.",
      plan: {
        message: "plans an app with `site_config.minimum_tls_version` below `1.2`, so clients can connect over TLS 1.0 or 1.1. Set it to `1.2` or `1.3`.",
        notDetermined: "so TF304 cannot tell which TLS versions the app accepts. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Outdated TLS versions allowed on a web or function app",
        remediation: "Set `site_config { minimum_tls_version = \"1.2\" }` on the app (`1.2` unless set).",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
