/**
 * AZR021: App Service missing HTTPS-only
 *
 * Warns when a Web App does not enforce HTTPS-only traffic.
 * HTTP traffic can be intercepted and exposes sensitive data.
 * The condition is the rule description `webAppHttpsOnly` (packages/core/src/rule-description/
 * azure/web-app-https-only.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { webAppHttpsOnly } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr021: PostSynthCheck = {
  id: "AZR021",
  description: "App Service missing HTTPS-only — set httpsOnly to true to enforce encrypted traffic",
  check: armCheck(webAppHttpsOnly, "AZR021"),
};
