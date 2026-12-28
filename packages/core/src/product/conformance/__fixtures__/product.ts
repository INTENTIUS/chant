/**
 * Products that conform to the contract, for the suite's own tests (#5708).
 * {@link fixtureProduct} builds one from the contract: its help, its schema,
 * its defaults and its pipeline hold what the contract says of `product`
 * today. A test breaks one part and reads the problem the suite gives.
 */

import { fileURLToPath } from "node:url";
import { PLYWOOD, TERRAGUCCI } from "../../../__fixtures__/product-words";
import { PRODUCT_CONFIG_WORDS, productStatusContext, resolveProductWords, type CiProductWordsInput } from "../../../ci-product-words";
import { CHANT_EXIT } from "../../../exit-codes";
import { envelope, PRODUCT_ENVELOPE_NAMES } from "../../envelope";
import { fillProductName, heldValue, type Capability, type CredentialJob, type JobIdentity, type ProductDeclaration, type RenderedProduct, type Support } from "../../contract";
import { configSupport, productCapabilities } from "../index";

/** This directory: source that imports no chant entry by name. */
export const FIXTURE_SOURCE = fileURLToPath(new URL("./", import.meta.url));

const WORDS = {
  plywood: { ...PLYWOOD, commands: { ...PLYWOOD.commands, agent: "agent", action: "action", commit: "commit", reject: "reject" } },
  terragucci: { ...TERRAGUCCI, commands: { ...TERRAGUCCI.commands, action: "action", commit: "commit", reject: "reject" } },
} satisfies Record<string, CiProductWordsInput>;

interface SchemaNode {
  type?: string | string[];
  properties?: Record<string, SchemaNode>;
  additionalProperties?: SchemaNode | false;
  items?: SchemaNode;
}

/** A schema that takes `keys` and nothing else. */
export function schemaOf(keys: readonly string[]): SchemaNode {
  const root: SchemaNode = {};
  for (const key of keys) {
    let at = root;
    for (const part of key.split(".").flatMap((p) => (p.endsWith("[]") ? [p.slice(0, -2), "[]"] : [p]))) {
      if (part === "[]") at = at.items ??= {};
      else if (part.startsWith("<")) at = at.additionalProperties = at.additionalProperties || {};
      else at = (at.properties ??= {})[part] ??= {};
    }
  }
  const close = (n: SchemaNode): SchemaNode => {
    if (!n.properties && !n.additionalProperties && !n.items) return { type: ["string", "number", "boolean"] };
    return {
      type: n.items ? "array" : "object",
      ...(n.properties ? { properties: Object.fromEntries(Object.entries(n.properties).map(([k, v]) => [k, close(v)])) } : {}),
      ...(n.items ? { items: close(n.items) } : { additionalProperties: n.additionalProperties ? close(n.additionalProperties) : false }),
    };
  };
  return close(root);
}

export interface FixtureOptions {
  /** Changes the help text. */
  help?: (help: string) => string;
  /** The code a command line exits with, in place of the fixture's. */
  exit?: (argv: readonly string[]) => number | undefined;
  /** Changes the object `config check --json` prints. */
  json?: (body: Record<string, unknown>) => unknown;
  /** Changes the rendered pipeline. */
  rendered?: (r: RenderedProduct, forge: string) => RenderedProduct;
  /** Config keys the schema leaves out. */
  without?: readonly string[];
}

/** The promote jobs of a stage whose waves apply on `host`. */
const promotedOn = (host: string): string =>
  ["jobs:", "components promote --to prod --decide", `run wave --wave 1 --on ${host} --share 1 --promotion promotion.json`, "components promote --to prod --finish", ""].join("\n  # ");

/** The stage graph a product writes in release mode: a wave per component in each stage, with the approval binding a scenario chooses. */
function stageGraph(approval: unknown): string {
  const stages = ["dev", "prod"].map((name) => ({ name, waves: ["net", "app"].map((component) => ({ name: component, runs: [{ target: `${name}/${component}`, release: { component } }] })) }));
  const defaults = { op: "apply", step: { kind: "fixture-apply", target: "{target}" }, ...(approval === "pull-request" ? { approvals: { pullRequest: true } } : {}) };
  return `import { pipeline } from "@intentius/chant/pipeline";\nexport default pipeline(${JSON.stringify({ name: "estate", defaults, promote: { through: "waves", ...(approval ? { approval } : {}) }, stages })});\n`;
}

/** A product that conforms, apart from what `options` breaks. */
export function fixtureProduct(product: "plywood" | "terragucci" = "plywood", options: FixtureOptions = {}): ProductDeclaration {
  const input = WORDS[product];
  const words = resolveProductWords(input);
  const capabilities = productCapabilities();
  const nameOf = (c: Capability | undefined): string | undefined => {
    const held = c?.names && heldValue(c.names, product);
    return held === undefined ? undefined : fillProductName(held, words);
  };

  // The config: every key the vocabulary lists the product under, its older spellings, and the contract's named keys.
  const listed = PRODUCT_CONFIG_WORDS.filter((w) => w.products.includes(product));
  const keys = [
    ...listed.flatMap((w) => [w.key, ...(w.aliases ?? []).flatMap((a) => (a.product === product && a.key ? [a.key] : []))]),
    ...capabilities.flatMap((c) => (c.area === "config" && c.names ? [nameOf(c) ?? "", ("waiting" in c.names ? undefined : c.names.was?.[product]) ?? ""] : [])),
  ].filter((k) => k !== "" && !options.without?.includes(k));
  const support: Record<string, Support> = {
    ...Object.fromEntries(capabilities.map((c): [string, Support] => [c.id, c.area === "config" && !c.names && c.id !== "config.lookup" ? { gap: "INTENTIUS/chant#1" } : { supported: true }])),
    ...configSupport(product),
  };

  // The help: a line per command with its flags, then the exit codes.
  const help = [
    `Usage: ${words.product} <command>`,
    "",
    ...capabilities
      .filter((c) => c.area === "command" && c.of === undefined)
      .map((c) => [`  ${nameOf(c)}`, ...capabilities.filter((f) => f.of === c.id).map((f) => `[${nameOf(f)} <value>]`)].join(" ")),
    "",
    `Exit codes: ${Object.entries(CHANT_EXIT)
      .map(([name, code]) => `${code} ${name}`)
      .join("; ")}`,
  ].join("\n");

  return {
    product,
    words: input,
    support,
    configSchema: schemaOf(keys),
    defaults: (config) =>
      Object.fromEntries(
        capabilities.flatMap((c) => {
          if (!c.default) return [];
          const key = PRODUCT_CONFIG_WORDS.some((w) => c.id === `config.${w.key}`) ? c.id.slice("config.".length) : c.id;
          const held = heldValue(c.default, product, config);
          return [[key, key === "locks.when" ? words.stages[held as "plan" | "apply"] : held]];
        }),
      ),
    cli: async (argv) => {
      const line = argv.join(" ");
      const noArguments = heldValue(capabilities.find((c) => c.id === "exit.no arguments")!.default!, product) as number;
      const code = options.exit?.(argv) ?? (line === "--help" ? 0 : line === "" ? noArguments : 1);
      if (line !== "config check --json") return { code, stdout: (options.help ?? ((h) => h))(help), stderr: "" };
      const body = envelope("config check", code, null, { names: { ...PRODUCT_ENVELOPE_NAMES, ...(product === "terragucci" ? { exit: "both" } : {}) }, error: "no config file here" });
      return { code, stdout: JSON.stringify((options.json ?? ((b) => b))(body)), stderr: "" };
    },
    render: async (forge, scenario) => {
      const status = (stage: "plan" | "apply" | "check" | "lock" | "approval"): string => productStatusContext(words, stage);
      const locks = scenario.config.locks as { when?: string } | undefined;
      const ephemeral = scenario.rulings["credential.ephemeral"] as JobIdentity | undefined;
      const credentials: Record<CredentialJob, JobIdentity> = { plan: "plan", "plan-note": "none", apply: scenario.host ? "none" : "apply", "before-merge-plan": "plan", drift: "plan", ephemeral: ephemeral ?? "plan-then-apply" };
      const files = { github: ".github/workflows/{product}.yml", forgejo: ".forgejo/workflows/{product}.yml", gitlab: nameOf(capabilities.find((c) => c.id === "artifact.gitlab pipeline"))!, "azure-devops": "azure-pipelines.yml" };
      const r: RenderedProduct = {
        jobs: ["check", "plan", "plan-note", "replan", "replan-note", "wave-1", ...(scenario.config.drift ? ["drift"] : []), ...(scenario.applyMode === "release" ? ["promote-prod"] : [])],
        statuses: [status("check"), status("plan"), status("apply"), ...(scenario.config.approval === "pr-review" ? [status("approval")] : []), ...(locks?.when === "plan" ? [status("lock")] : [])],
        files: { [fillProductName(files[forge], words)]: scenario.host && scenario.applyMode === "release" ? promotedOn(scenario.host) : scenario.host ? `jobs:\n  # run wave --wave 1 --on ${scenario.host} --share 1\n` : "jobs:\n", ...(scenario.applyMode === "release" ? { ".chant/pipeline.ts": stageGraph(scenario.rulings["stage.approval coverage"]) } : {}) },
        credentials,
      };
      return options.rendered ? options.rendered(r, forge) : r;
    },
    manifests: [],
    sourceDir: FIXTURE_SOURCE,
  };
}
