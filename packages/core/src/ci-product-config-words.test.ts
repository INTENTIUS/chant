import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  CI_PRODUCTS,
  PRODUCT_AUDIT_KINDS,
  PRODUCT_CONFIG_SCOPED_ALIASES_FLOOR,
  PRODUCT_CONFIG_WORDS,
  PRODUCT_CONFIG_WORDS_FLOOR,
  PRODUCT_RELEASE_ALIASES,
  PRODUCT_RELEASE_WORDS,
  productConfigProblems,
  productConfigWord,
} from "./ci-product";
import { PROMOTE_APPROVAL_DEFAULT, PROMOTE_APPROVALS } from "./pipeline/spec";
import { PRODUCT_CONFIG_DEFAULTS } from "./product/contract";
import { NEXT_RELEASE } from "./release-floors";

const PAGE = readFileSync(fileURLToPath(new URL("../../../docs/src/content/docs/reference/ci-product-config.mdx", import.meta.url)), "utf8");

const paths = (problems: { path: string }[]) => problems.map((p) => p.path).sort();

describe("the vocabulary (#5343)", () => {
  test("each key is spelled once, and every alias names a product it was settled across", () => {
    const keys = PRODUCT_CONFIG_WORDS.map((w) => w.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const w of PRODUCT_CONFIG_WORDS) for (const a of w.aliases ?? []) expect(CI_PRODUCTS).toContain(a.product);
  });

  test("the reference page lists every key, place, alias and release word", () => {
    for (const w of PRODUCT_CONFIG_WORDS) {
      expect(PAGE, w.key).toContain(`\`${w.key}\``);
      for (const also of w.also ?? []) expect(PAGE, also).toContain(`\`${also}\``);
      for (const v of w.values ?? []) expect(PAGE, `${w.key}: ${v}`).toContain(`\`${v}\``);
      for (const a of w.aliases ?? []) {
        if (a.key) expect(PAGE, `${a.product} ${a.key}`).toMatch(new RegExp(`\\| ${a.product} \\| \`${a.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
        if (a.value) expect(PAGE, `${a.product} ${a.value[0]}`).toContain(`: ${a.value[0]}\``);
      }
    }
    for (const word of Object.values(PRODUCT_RELEASE_WORDS)) expect(PAGE).toContain(word);
    for (const a of PRODUCT_RELEASE_ALIASES) expect(PAGE).toContain(`| ${a.product} | \`${a.command} ${a.alias}\``);
    for (const kind of Object.keys(PRODUCT_AUDIT_KINDS)) expect(PAGE).toContain(`\`${kind}\``);
  });

  test("the promotion order has its own key, apart from plywood's environments", () => {
    expect(productConfigWord("promotion")?.section).toBe("stage");
    expect(productConfigWord("promotion")?.chant).toContain("chant.config.ts");
    expect(PRODUCT_RELEASE_WORDS).toMatchObject({ promote: "promote", rollback: "rollback", to: "--to", release: "--release", allowSkip: "--allow-skip" });
  });

  test("an environment's config and secret set: a forge secret's name is checked, a store map is read as the product's (#5348)", () => {
    const config = {
      config_sets: { common: { secrets: { SENTRY_DSN: "SENTRY_DSN", BAD: { forge_secret: "not a name" } } } },
      environments: { staging: { imports: ["common"], config: { REGION: "us-east-2" }, secrets: { DB: "STAGING DB", API: { aws_secrets_manager: "arn:x" } } } },
    };
    expect(paths(productConfigProblems(config, { product: "terragucci" }))).toEqual(["config_sets.common.secrets.BAD.forge_secret", "environments.staging.secrets.DB"]);
    expect(productConfigWord("config_sets.<set>")?.section).toBe("stage");
  });

  test("terragucci and plywood both read the rollout's other repositories and canary, the review's questions and the merge's method", () => {
    const config = {
      rollouts: { repositories: ["acme/orders", "acme/web"], canary: ["acme/web"] },
      risk: { questions: [{ id: "data", text: "Does it touch customer data?", weight: 0.5 }] },
      apply: { when: "pull-request", merge: "auto", merge_method: "squash" },
    };
    for (const product of ["terragucci", "plywood"]) expect(productConfigProblems(config, { product }), product).toEqual([]);
    for (const key of ["rollouts.repositories", "rollouts.canary", "risk.questions", "apply.merge_method"]) expect(productConfigWord(key)?.products, key).toEqual(expect.arrayContaining(["terragucci", "plywood"]));
  });

  test("a request's and a rollout's token are secret names under their own keys", () => {
    const check = (name: string, product: string) => productConfigProblems({ templates: { token_env: name }, rollouts: { token_env: name } }, { product }).map((p) => p.path).sort();
    for (const product of ["terragucci", "plywood"]) {
      expect(check("DELIVERY_TOKEN", product)).toEqual([]);
      expect(check("not a name", product)).toEqual(["rollouts.token_env", "templates.token_env"]);
    }
  });

  test("the control token, the audit log and the review agent have one key, and each product's older one is read as it", () => {
    const check = (config: unknown, product: string) => productConfigProblems(config, { product }).map((p) => [p.level, p.path, p.key]);
    const shared = { control: { repo: "o/control", token_env: "CONTROL" }, drift: { schedule: "0 6 * * *", audit_log: "aws:eu-west-1" }, review: { agent: true, timeout: 5 } };
    for (const product of ["terragucci", "plywood"]) expect(check(shared, product), product).toEqual([]);
    expect(check({ audit_region: "eu-west-1" }, "terragucci")).toEqual([["warning", "audit_region", "drift.audit_log"]]);
    expect(check({ control: { token_secret: "CONTROL" } }, "plywood")).toEqual([["warning", "control.token_secret", "control.token_env"]]);
    expect(check({ review: true }, "plywood")).toEqual([["warning", "review", "review.agent"]]);
    for (const product of ["terragucci", "plywood"]) expect(check({ control: { repo: "o/control", read_token_env: "CONTROL_READ" } }, product), product).toEqual([]);
    expect(check({ control: { read_token_secret: "CONTROL_READ" } }, "plywood")).toEqual([["warning", "control.read_token_secret", "control.read_token_env"]]);
    // A map under review is the key's own, not the older switch.
    expect(check({ review: { timeout: 5 } }, "plywood")).toEqual([]);
    expect(check({ control: { token_secret: "A", token_env: "B" } }, "plywood")).toContainEqual(["error", "control.token_secret", "control.token_env"]);
  });

  test("the commit comment is off by default, and both products take its switch and who may ask", () => {
    const config = { respond: { commit: true }, comment_allow: { commit: ["alice", "team:acme/release"] } };
    for (const product of ["terragucci", "plywood"]) expect(productConfigProblems(config, { product }), product).toEqual([]);
    expect(PRODUCT_CONFIG_DEFAULTS["respond.commit"]).toEqual({ value: false });
  });

  test("the canary stage has its own key, which pipelineFromConfig reads (#5327)", () => {
    const word = productConfigWord("environments.<name>.canary");
    expect(word?.section).toBe("stage");
    expect(word?.chant).toContain("`canary`");
    expect(PAGE).toContain("| `environments.<name>.canary` |");
  });

  test("release mode's words (#5677): plywood's config takes them, and what one approval covers has three values and defaults to each wave's plan", () => {
    const config = { promotion: ["dev", "prod"], apply: { when: "release" }, promote: { approval: "promotion" }, release: { first: "1.0.0" } };
    expect(productConfigProblems(config, { product: "plywood" })).toEqual([]);
    expect(paths(productConfigProblems({ ...config, promote: { approval: "both" }, apply: { when: "later" } }, { product: "plywood" }))).toEqual(["apply.when", "promote.approval"]);
    expect(productConfigWord("promote.approval")?.values).toEqual([...PROMOTE_APPROVALS]);
    expect(PRODUCT_CONFIG_DEFAULTS["promote.approval"]).toEqual({ value: PROMOTE_APPROVAL_DEFAULT });
  });

  test("the floor names the next release", () => {
    expect(PRODUCT_CONFIG_WORDS_FLOOR).toBe(NEXT_RELEASE);
  });
});

describe("productConfigProblems", () => {
  test("terragucci's own spellings are warnings naming the key, and its config has no errors", () => {
    const problems = productConfigProblems(
      {
        gate: "on-destroy",
        locks: "apply",
        drift: "0 6 * * *",
        oidc: { plan_role: "arn:aws:iam::123456789012:role/plan" },
        url: "http://forge.internal:8080/acme/infra",
        apply: { when: "merge", branches: { release: ["envs/prod/**"] } },
        notify: { slack: "SLACK_URL", relay: "chat", relay_key: "RELAY_KEY" },
        reports: { bucket: "s3://reports/infra", url: "https://reports.example.com" },
        respond: { "wave-refused": "diff", drift: "off" },
        environments: { dev: { roots: ["envs/dev/*"], gate: "never" }, prod: { roots: ["envs/prod/*"], gate: "on-destroy" } },
        promotion: ["dev", "prod"],
      },
      { product: "terragucci" },
    );
    expect(problems.filter((p) => p.level === "error")).toEqual([]);
    expect(paths(problems)).toEqual(["apply.branches", "drift", "environments.prod.gate", "gate", "locks", "notify.relay", "oidc", "url"]);
    expect(problems.find((p) => p.path === "oidc")?.message).toBe("is accepted as identity, the vocabulary's key");
    expect(problems.find((p) => p.path === "gate")?.message).toBe("on-destroy is accepted as on-destructive, the vocabulary's word");
  });

  test("plywood's spellings, its forge environments map and its storage reports.url read as aliases", () => {
    const problems = productConfigProblems(
      {
        environments: { "*-prod": "production", "*-dev": { name: "dev", url: "https://dev.example.com" } },
        reports: { url: "s3://reports/plywood" },
        respond: { wave_refused: "off", apply_failed: "triage", drift: "none" },
        review: { key_env: "ANTHROPIC_API_KEY" },
        agent: { comment: true, key_env: "ANTHROPIC_API_KEY" },
        telemetry: { endpoint: "https://otel.example.com", headers_env: "OTEL_HEADERS" },
        notify: { slack: { webhook: "SLACK_URL" }, webhook: { url: "HOOK_URL", key: "HOOK_KEY" }, on: ["drift"], relay: "RELAY_KEY" },
        policy: { rego: "policy", engine: "conftest" },
        review_stacks: { template: "app/dev", ttl: "48h" },
        forge: { kind: "forgejo", url: "https://code.example.com" },
        approval_rules: { prod: { role: "sre", quorum: 2 } },
        pass: ["CLOUDFLARE_TOKEN"],
        runners: "self-hosted",
        locks: { when: "preview", grain: "stack" },
        promotion: ["dev", "staging", "prod"],
      },
      { product: "plywood" },
    );
    expect(problems.filter((p) => p.level === "error")).toEqual([]);
    expect(paths(problems)).toEqual(
      [
        "agent.key_env",
        "approval_rules.prod.quorum",
        "approval_rules.prod.role",
        "environments",
        "forge.kind",
        "forge.url",
        "notify.on",
        "notify.relay",
        "notify.slack.webhook",
        "notify.webhook.key",
        "notify.webhook.url",
        "pass",
        "policy.rego",
        "reports.url",
        "respond.apply_failed",
        "respond.drift",
        "respond.wave_refused",
        "review.key_env",
        "review_stacks",
        "review_stacks.ttl",
        "runners",
        "telemetry.headers_env",
      ].sort(),
    );
  });

  test("apply.runtime is { on, profile, secrets, issuer, role }, and terragucci's name reads as on", () => {
    const runtime = { profile: "apply", secrets: ["FLY_API_TOKEN"], issuer: "https://oidc.fly.io/acme" };
    const check = (more: Record<string, unknown>, product = "terragucci") => productConfigProblems({ apply: { runtime: { ...runtime, ...more } } }, { product }).map((p) => [p.level, p.path, p.key]);
    expect(check({ on: "fly" })).toEqual([]);
    expect(check({ name: "fly" })).toEqual([["warning", "apply.runtime.name", "apply.runtime.on"]]);
    expect(check({ on: "fly", name: "fly" })).toContainEqual(["error", "apply.runtime.name", "apply.runtime.on"]);
    expect(check({ on: "nomad" })).toEqual([["error", "apply.runtime.on", "apply.runtime.on"]]);
    for (const field of ["on", "profile", "secrets", "issuer", "role"]) expect(productConfigWord(`apply.runtime.${field}`), field).toBeDefined();
    // plywood reads every field too.
    expect(check({ on: "fly", role: "start" }, "plywood")).toEqual([]);
    for (const field of ["secrets", "issuer"]) expect(productConfigWord(`apply.runtime.${field}`)?.products, field).toContain("plywood");
  });

  test("rollouts.repositories and rollouts.canary are shared words, which plywood's config takes", () => {
    const config = { rollouts: { repositories: ["acme/orders", "acme/billing"], canary: ["acme/orders"] } };
    expect(productConfigProblems(config, { product: "plywood" })).toEqual([]);
    for (const key of ["rollouts.repositories", "rollouts.canary"]) expect(productConfigWord(key)?.section).toBe("delivery");
  });

  test("an alias set beside its key is an error", () => {
    const problems = productConfigProblems({ reports: { url: "s3://a/b", bucket: "s3://a/b" }, respond: { wave_refused: "off", "wave-refused": "off" } }, { product: "plywood" });
    expect(problems.filter((p) => p.level === "error").map((p) => p.path)).toEqual(["respond.wave_refused", "reports.url"]);
  });

  test("an https reports.url is the browser address in plywood too", () => {
    expect(productConfigProblems({ reports: { url: "https://reports.example.com" } }, { product: "plywood" })).toEqual([]);
  });

  test("a value outside the words, or one product's alias in another, is an error", () => {
    const problems = productConfigProblems({ gate: "sometimes", respond: { drift: "none" }, telemetry: { headers_secret: "not a name" } }, { product: "terragucci" });
    expect(problems).toEqual([
      { level: "error", path: "gate", key: "gate", message: "is sometimes; gate takes always, on-destructive, never" },
      { level: "error", path: "respond.drift", key: "respond.drift", message: "is none; respond.drift takes issue, pull-request, attribute, up, off" },
      { level: "error", path: "telemetry.headers_secret", key: "telemetry.headers_secret", message: "is not a name; telemetry.headers_secret is a secret or variable name" },
    ]);
  });

  test("a camelCase config under a ci scope: sql-yodeler", () => {
    const problems = productConfigProblems(
      {
        waves: [
          { env: "dev", gate: "never", approval: "ledger" },
          { env: "prod", gate: "on-destroy", approval: "sealed" },
        ],
        notify: { webhook: "YODEL_WEBHOOK_URL", key: "YODEL_WEBHOOK_KEY", relayName: "yodel" },
        ci: { login: { aws: { roleArn: "arn:aws:iam::123456789012:role/yodel" } }, evidence: { runnerKeySecret: "bad name" }, forges: ["github", "bitbucket"] },
      },
      { product: "sql-yodeler", case: "camel", scopes: ["ci"] },
    );
    expect(problems.map((p) => [p.level, p.path])).toEqual([
      ["warning", "ci.login"],
      ["warning", "notify.key"],
      ["error", "waves[1].gate"],
      ["error", "ci.evidence.runnerKeySecret"],
      ["error", "ci.forges"],
    ]);
  });

  test("an alias beside its key is an error at the top level", () => {
    const problems = productConfigProblems({ oidc: { plan_role: "a" }, identity: { aws: {} } }, { product: "terragucci" });
    expect(problems.filter((p) => p.level === "error").map((p) => [p.path, p.message])).toEqual([["oidc", "and identity are both set; set identity alone"]]);
  });

  test("an alias beside its key inside a scope is an error naming both", () => {
    const problems = productConfigProblems({ ci: { login: { aws: {} }, identity: { aws: {} } } }, { product: "sql-yodeler", case: "camel", scopes: ["ci"] });
    expect(problems.filter((p) => p.level === "error").map((p) => [p.path, p.message])).toEqual([["ci.login", "and ci.identity are both set; set ci.identity alone"]]);
    expect(problems.filter((p) => p.level === "warning").map((p) => p.path)).toEqual(["ci.login"]);
    // The alias alone gives the warning and no error; a scope the caller does not pass is not read.
    expect(productConfigProblems({ ci: { login: { aws: {} } } }, { product: "sql-yodeler", case: "camel", scopes: ["ci"] }).filter((p) => p.level === "error")).toEqual([]);
    expect(productConfigProblems({ ci: { login: {}, identity: {} } }, { product: "sql-yodeler", case: "camel" }).filter((p) => p.level === "error")).toEqual([]);
  });

  test("a key inside its alias's path reads as the key", () => {
    const plywood = { product: "plywood" };
    expect(productConfigProblems({ pass: { secrets: ["TOKEN"] } }, plywood)).toEqual([]);
    // The alias alone, in either of its shapes, is still a warning and not an error.
    for (const pass of [["TOKEN"], { TOKEN: "x" }]) {
      const problems = productConfigProblems({ pass }, plywood);
      expect(problems.map((p) => [p.level, p.path])).toEqual([["warning", "pass"]]);
    }
  });

  test("an alias beside a key outside its path is still an error in a scope", () => {
    const problems = productConfigProblems({ ci: { login: { aws: {} }, identity: { aws: {} } } }, { product: "sql-yodeler", case: "camel", scopes: ["ci"] });
    expect(problems.filter((p) => p.level === "error").map((p) => p.path)).toEqual(["ci.login"]);
  });

  test("the scoped-alias floor names the next release", () => {
    expect(PRODUCT_CONFIG_SCOPED_ALIASES_FLOOR).toBe(NEXT_RELEASE);
  });

  test("promotion is a list of distinct environment names the environments map declares", () => {
    const check = (promotion: unknown, environments?: unknown) =>
      productConfigProblems({ promotion, ...(environments ? { environments } : {}) }, { product: "terragucci" }).map((p) => p.message);
    expect(check(["dev", "staging", "prod"], { dev: {}, staging: {}, prod: {} })).toEqual([]);
    expect(check("dev")).toEqual(["is a list of environment names, first to last"]);
    expect(check([])).toEqual(["is a list of environment names, first to last"]);
    expect(check(["dev", "dev"])).toEqual(["names dev twice; an environment is one step"]);
    expect(check(["pr-*", "prod"])).toEqual(["names pr-*, a pattern; each step is one environment"]);
    expect(check(["dev", "prod"], { dev: {} })).toEqual(["names prod, which environments does not declare"]);
    // plywood's environments maps globs to forge environments, so it names no steps.
    expect(productConfigProblems({ promotion: ["dev", "prod"], environments: { "*-dev": "dev" } }, { product: "plywood" }).filter((p) => p.level === "error")).toEqual([]);
  });

  test("a key the product does not support is a warning, at the outermost place it is set (#5708)", () => {
    const check = (config: unknown, product: string) => productConfigProblems(config, { product }).map((p) => [p.level, p.path, p.message]);
    expect(check({ locks: { when: "apply", grain: "stack" }, labels: { hotfix: ["envs/*"] } }, "terragucci")).toEqual([["warning", "locks.grain", "is not supported by terragucci"]]);
    expect(check({ image_base: "chainguard" }, "plywood")).toEqual([["warning", "image_base", expect.stringContaining("image.base")]]);
    expect(productConfigProblems({ image_base: "debian", image: { base: "debian" } }, { product: "plywood" }).map((p) => p.level)).toContain("error");
    expect(check({ environments: { dev: { canary: true } } }, "plywood")).toEqual([["warning", "environments.dev.canary", "is not supported by plywood"]]);
    // Keys both products read give no warning in either.
    const both = {
      approval_rules: [{ roles: ["sre"], count: 1, not_author: true }],
      environments: { dev: { hooks: { "before-apply": [{ command: ["make", "check"] }] }, targets: { net: "envs/dev/net" } }, prod: {} },
      promotion: ["dev", "prod"],
      promote: { approval: "per-wave" },
      release: { first: "0.1.0" },
      notify: { relay_name: "deploys" },
    };
    for (const product of ["terragucci", "plywood"]) expect(check(both, product), product).toEqual([]);
    expect(productConfigProblems({ ci: { locks: { when: "apply" } } }, { product: "sql-yodeler", case: "camel", scopes: ["ci"] }).map((p) => p.path)).toEqual(["ci.locks.when"]);
    // The outermost key alone: agent.schedule, and not its cron and task too.
    expect(productConfigProblems({ ci: { agent: { schedule: { cron: "0 6 * * *", task: "tidy" } } } }, { product: "sql-yodeler", case: "camel", scopes: ["ci"] }).map((p) => p.path)).toEqual(["ci.agent.schedule"]);
    // A name chant holds no list for is not judged.
    expect(check({ labels: { hotfix: ["envs/*"] } }, "acme")).toEqual([]);
  });

  test("keys the vocabulary does not hold, and configs that are not maps, give nothing", () => {
    expect(productConfigProblems({ roots: ["a"], stacks: { a: { dir: "a" } } }, { product: "terragucci" })).toEqual([]);
    expect(productConfigProblems(null, { product: "plywood" })).toEqual([]);
    expect(productConfigProblems(["x"], { product: "plywood" })).toEqual([]);
  });
});
