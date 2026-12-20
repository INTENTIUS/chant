/**
 * WAW045: ALB Weak Or Missing TLS Policy
 *
 * Flags HTTPS/TLS listeners without a modern SslPolicy (TLS 1.2+). The
 * account-wide default (`ELBSecurityPolicy-2016-08`) still allows TLS 1.0, so
 * a missing SslPolicy is flagged the same as an explicit legacy one.
 *
 * The condition is the rule description `listenerTlsPolicy`
 * (packages/core/src/rule-description/aws/listener-tls-policy.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { listenerTlsPolicy } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkAlbTlsPolicy = cloudFormationCheck(listenerTlsPolicy, "WAW045");

export const waw045: PostSynthCheck = {
  id: "WAW045",
  description: "ALB HTTPS/TLS listener does not use a modern (TLS 1.2+) SslPolicy",
  check: checkAlbTlsPolicy,
};
