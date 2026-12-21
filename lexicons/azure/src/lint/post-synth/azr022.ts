/**
 * AZR022: App Service missing minimum TLS 1.2
 *
 * Warns when a Web App sets a minimum TLS version below 1.2 (unset, it is
 * 1.2).
 * Older TLS versions (1.0, 1.1) have known vulnerabilities and should
 * not be used.
 * The condition is the rule description `webAppMinTls` (packages/core/src/rule-description/
 * azure/web-app-min-tls.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { webAppMinTls } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr022: PostSynthCheck = {
  id: "AZR022",
  description: "App Service missing minimum TLS 1.2 — set minTlsVersion in siteConfig to enforce TLS 1.2+",
  check: armCheck(webAppMinTls, "AZR022"),
};
