/**
 * WGC303: Missing VPC Service Controls perimeter
 *
 * The condition is the rule description `servicePerimeterPresent`
 * (packages/core/src/rule-description/gcp/service-perimeter-present.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { servicePerimeterPresent } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc303: PostSynthCheck = {
  id: "WGC303",
  description: "No AccessContextManager ServicePerimeter found — VPC Service Controls not configured",
  check: configConnectorCheck(servicePerimeterPresent, "WGC303"),
};
