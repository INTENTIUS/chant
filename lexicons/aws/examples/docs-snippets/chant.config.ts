import type { ChantConfig } from "@intentius/chant";

// docs-snippets is the code embedded in the lexicon docs, not a deployable
// stack. Each bucket illustrates one page's concept, and WAW042 would want
// a BucketPolicy next to every one of them. It stays visible as a warning;
// the deployable examples (lambda-api, lambda-s3, rds-postgres) satisfy
// the check for real. Same story for WAW062 (#1140): conditions.ts,
// lint-waw006-good.ts, and lint-waw006-bad.ts each independently illustrate
// a bucket literally named "my-bucket" — a real collision only because this
// non-deployable project synthesizes every snippet into one template.
export default {
  lexicons: ["aws"],
  lint: { rules: { WAW042: "warning", WAW062: "warning" } },
} satisfies ChantConfig;
