/**
 * AZR020: App Service missing managed identity
 *
 * Warns when a Web App has no managed identity: no identity type, or None.
 * Managed identity eliminates the need for credentials in code
 * and enables secure access to Azure services.
 * The condition is the rule description `webAppIdentity` (packages/core/src/rule-description/
 * azure/web-app-identity.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { webAppIdentity } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr020: PostSynthCheck = {
  id: "AZR020",
  description: "App Service missing managed identity — enable SystemAssigned or UserAssigned identity",
  check: armCheck(webAppIdentity, "AZR020"),
};
