/**
 * AZR027: Container Registry admin user enabled
 *
 * Warns when a Container Registry has the admin user enabled.
 * Admin user provides shared credentials which cannot be individually
 * revoked. Use Azure AD authentication or service principals instead.
 * The condition is the rule description `containerRegistryAdmin` (packages/core/src/rule-description/
 * azure/container-registry-admin.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { containerRegistryAdmin } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr027: PostSynthCheck = {
  id: "AZR027",
  description: "Container Registry admin user enabled — disable admin and use Azure AD or service principals",
  check: armCheck(containerRegistryAdmin, "AZR027"),
};
