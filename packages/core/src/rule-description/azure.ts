/**
 * The azure rule descriptions (#5679). `@intentius/chant/rule-description/azure`.
 * Add a moved rule's description here; the terraform lexicon builds its
 * `azure` rule set from them.
 */
import type { RuleDescription } from "../rule-description";
import { keyVaultPurgeProtection } from "./azure/key-vault-purge-protection";

export { keyVaultPurgeProtection };

export const azureRules: readonly RuleDescription[] = [keyVaultPurgeProtection];
