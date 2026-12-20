/**
 * WAW044: ALB HTTP Listener Not Redirecting To HTTPS (full tier)
 *
 * Flags load balancer Listener resources on Protocol: HTTP whose
 * DefaultActions don't redirect to HTTPS — the listener serves plaintext
 * traffic instead of upgrading it. Access logging is WAW024; this covers
 * transport security on the listener itself.
 *
 * Tier-aware (#917), same seam as WAW040/WAW052 (#894): a relaxed "light"
 * stack only warns, since the light tier is intentionally HTTP-only with no
 * ACM cert to redirect to; the strict "full"/production tier fails the build.
 *
 * The condition is the rule description `albHttpRedirect`
 * (packages/core/src/rule-description/aws/alb-http-redirect.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { albHttpRedirect } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkAlbHttpRedirect = cloudFormationCheck(albHttpRedirect, "WAW044");

export const waw044: PostSynthCheck = {
  id: "WAW044",
  description: "ALB HTTP listener does not redirect to HTTPS (full tier)",
  check: checkAlbHttpRedirect,
};
