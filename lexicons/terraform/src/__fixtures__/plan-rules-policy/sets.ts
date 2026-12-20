// A policy file that turns on the aws and gcp rule sets over a plan (#5679).
export * from "@intentius/chant-lexicon-terraform/plan-rules/aws";
export * from "@intentius/chant-lexicon-terraform/plan-rules/gcp";
export { TF036 } from "@intentius/chant-lexicon-terraform/plan-rules";
