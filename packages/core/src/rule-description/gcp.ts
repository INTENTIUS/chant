/**
 * The gcp rule descriptions (#5679). `@intentius/chant/rule-description/gcp`.
 * Add a moved rule's description here; the terraform lexicon builds its
 * `gcp` rule set from them.
 */
import type { RuleDescription } from "../rule-description";
import { kmsCryptoKeyRotation } from "./gcp/kms-crypto-key-rotation";
import { sqlAuthorizedNetworkOpen } from "./gcp/sql-authorized-network-open";

export { kmsCryptoKeyRotation, sqlAuthorizedNetworkOpen };

export const gcpRules: readonly RuleDescription[] = [sqlAuthorizedNetworkOpen, kmsCryptoKeyRotation];
