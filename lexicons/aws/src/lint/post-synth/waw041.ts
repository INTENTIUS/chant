/**
 * WAW041: RDS Proxy TLS Not Required
 *
 * Flags RDS Proxy resources without RequireTLS: true — without it, a client
 * can connect to the proxy over plaintext.
 *
 * The condition is the rule description `rdsProxyRequireTls`
 * (packages/core/src/rule-description/aws/rds-proxy-require-tls.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsProxyRequireTls } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkDbProxyTls = cloudFormationCheck(rdsProxyRequireTls, "WAW041");

export const waw041: PostSynthCheck = {
  id: "WAW041",
  description: "RDS Proxy does not require TLS for client connections",
  check: checkDbProxyTls,
};
