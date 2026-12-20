/**
 * WGC302: Service API not explicitly enabled
 *
 * The condition is the rule description `serviceUsagePresent`
 * (packages/core/src/rule-description/gcp/service-usage-present.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { serviceUsagePresent } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc302: PostSynthCheck = {
  id: "WGC302",
  description: "No Service resource found — GCP APIs may not be explicitly enabled",
  check: configConnectorCheck(serviceUsagePresent, "WGC302"),
};
