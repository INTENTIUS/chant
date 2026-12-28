/**
 * The CI product conformance suite (#5708). {@link checkProductConformance}
 * takes a product's declaration (`../contract`) and checks it against the
 * product: its words, its config schema and defaults, its command line, and
 * the pipeline it renders on each forge. It imports no test runner;
 * `@intentius/chant/product/conformance/vitest` wraps it in `describe` and
 * `it`.
 *
 * Every capability of {@link productCapabilities} has a check. How the
 * product stands on it decides how the result reads:
 *
 *   - supported: each problem the check finds is a failure.
 *   - gap: the check is expected to find a problem. When it finds none, the
 *     gap is closed and the stale entry is the failure.
 *   - refused: a failure, unless the contract names the engine concept that
 *     forces the capability or says it is optional. A command the help still
 *     lists, or a key the schema still takes, is a failure.
 *   - left out: a failure.
 *
 * A check that would look at nothing is a failure too: a rendered capability
 * needs a forge the product supports. The commands of
 * `PRODUCT_COMMAND_PROBES` run, and exit with a code of chant's table. An
 * exception that covers a failed check names the issue that tracks it.
 *
 * A choice that waits on a ruling is checked against the value the product
 * has today. For one of those, and for a settled default with other values a
 * product may offer, the product renders one more pipeline for each other
 * value its declaration's `choices` names.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { commandWord, PRODUCT_CONFIG_WORDS, productStatusContext, productWordsProblems, resolveProductWords, type ProductConfigWord } from "../../ci-product-words";
import { CHANT_EXIT, chantExitName } from "../../exit-codes";
import type { ForgeKind } from "../../pr-forge";
import { foldPipelineSource } from "../../pipeline/fold";
import { PROMOTE_APPROVALS, promoteApprovalOf, type PipelineSpec } from "../../pipeline/spec";
import {
  fillProductName,
  heldValue,
  isWaiting,
  OPEN_RULINGS,
  PRODUCT_CONFIG_DEFAULTS,
  PRODUCT_COMMAND_PROBES,
  PRODUCT_CONFIG_ENGINE_CONCEPTS,
  PRODUCT_CONFIG_OPTIONAL,
  PRODUCT_CONTRACT,
  type Capability,
  type CiProduct,
  type ProductCliResult,
  type ProductDeclaration,
  type ProductScenario,
  type RenderedProduct,
  type Ruled,
  type ScenarioInput,
  type Support,
  type Waiting,
} from "../contract";
import { SUPPORTED_PRODUCT_SUBPATHS } from "../subpaths";
import { helpEntries, helpExitProblems, namesFlag } from "./help";
import { importProblems, pinProblems } from "./packages";
import { schemaTakesKey } from "./schema";

export { schemaTakesKey } from "./schema";
export { helpEntries, helpExitProblems, namesFlag } from "./help";
export { chantImports, importProblems, pinProblems, runningChant } from "./packages";

const CONFIG = "config.";

/** Every capability: the contract's, and one for each key of `PRODUCT_CONFIG_WORDS`. */
export function productCapabilities(): readonly Capability[] {
  return [
    ...PRODUCT_CONTRACT,
    ...PRODUCT_CONFIG_WORDS.map(
      (w): Capability => ({
        id: `${CONFIG}${w.key}`,
        area: "config",
        title: w.concept,
        ...(PRODUCT_CONFIG_DEFAULTS[w.key] ? { default: PRODUCT_CONFIG_DEFAULTS[w.key] } : {}),
        ...(PRODUCT_CONFIG_ENGINE_CONCEPTS[w.key] ? { engineConcept: PRODUCT_CONFIG_ENGINE_CONCEPTS[w.key] } : {}),
        ...(PRODUCT_CONFIG_OPTIONAL[w.key] ? { optional: PRODUCT_CONFIG_OPTIONAL[w.key] } : {}),
      }),
    ),
  ];
}

/**
 * Support for every key `PRODUCT_CONFIG_WORDS` lists `product` under. The
 * product adds an entry for each key it is not listed under.
 */
export function configSupport(product: CiProduct): Record<string, Support> {
  return Object.fromEntries(PRODUCT_CONFIG_WORDS.filter((w) => w.products.includes(product)).map((w) => [`${CONFIG}${w.key}`, { supported: true }]));
}

/** The groups the suite reports by, in the order it runs them. */
export const PRODUCT_CHECKS = ["words", "support", "config", "commands", "exit codes", "json", "pipeline", "imports", "pins"] as const;
export type ProductCheck = (typeof PRODUCT_CHECKS)[number];

const CHECK_OF: Readonly<Record<Capability["area"], ProductCheck>> = {
  verb: "words",
  config: "config",
  command: "commands",
  exit: "exit codes",
  json: "json",
  stage: "pipeline",
  forge: "pipeline",
  artifact: "pipeline",
  job: "pipeline",
  status: "pipeline",
  credential: "pipeline",
};

export interface ProductConformanceOptions {
  /** The other products' package.json files: a chant package pinned at another version there is a problem. */
  peerManifests?: readonly string[];
  /** The entries a product may import. Default: `SUPPORTED_PRODUCT_SUBPATHS`. */
  supportedSubpaths?: readonly string[];
  /** The capabilities to check. Default: {@link productCapabilities}. */
  capabilities?: readonly Capability[];
}

export interface ProductConformanceReport {
  /** Each failure. Empty when the product conforms. */
  problems: string[];
  /** Each choice that waits on a ruling, with the product's value today. */
  waiting: string[];
  /** Each capability the product does not have yet, with its issue. */
  gaps: string[];
  /** {@link problems} by the check that found them. */
  checks: Record<ProductCheck, string[]>;
}

const show = (v: unknown): string => (typeof v === "string" ? v : (JSON.stringify(v) ?? String(v)));
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `locks.when` with a value as the map a config file holds. A `<name>` part becomes `example`. */
function nested(key: string, value: unknown): Record<string, unknown> {
  return key.split(".").reduceRight<unknown>((v, part) => ({ [part.startsWith("<") ? "example" : part]: v }), value) as Record<string, unknown>;
}

/** Checks a product against the contract. */
export async function checkProductConformance(d: ProductDeclaration, options: ProductConformanceOptions = {}): Promise<ProductConformanceReport> {
  const capabilities = options.capabilities ?? productCapabilities();
  const words = resolveProductWords(d.words);
  const fill = (name: string): string => fillProductName(name, words);
  const checks = Object.fromEntries(PRODUCT_CHECKS.map((c) => [c, []])) as unknown as Record<ProductCheck, string[]>;
  const gaps: string[] = [];
  const configWords = new Map<string, ProductConfigWord>(PRODUCT_CONFIG_WORDS.map((w) => [`${CONFIG}${w.key}`, w]));

  // ── What the product says and does, each read once ────────────────────────

  const cwd = mkdtempSync(join(tmpdir(), "chant-product-"));
  const runs = new Map<string, Promise<ProductCliResult>>();
  const cli = (...argv: string[]): Promise<ProductCliResult> => {
    const key = argv.join("\0");
    if (!runs.has(key)) runs.set(key, d.cli(argv, { cwd }));
    return runs.get(key)!;
  };
  const PROBES = { help: ["--help"], none: [], unknown: ["no-such-command"], json: ["config", "check", "--json"] };
  const help = async (): Promise<string> => {
    const r = await cli(...PROBES.help);
    return `${r.stdout}\n${r.stderr}`;
  };
  const envelope = async (): Promise<{ code: number; body: Record<string, unknown> }> => {
    const r = await cli(...PROBES.json);
    let body: unknown;
    try {
      body = JSON.parse(r.stdout);
    } catch {
      throw new Error("config check --json prints something other than one JSON document on stdout");
    }
    if (!isMap(body)) throw new Error("config check --json does not print a JSON object");
    return { code: r.code, body };
  };

  const scenarios = new Map<string, Promise<RenderedProduct>>();
  const render = (forge: ForgeKind, input: ScenarioInput = {}, id = "base", rulings: Record<string, unknown> = {}): Promise<RenderedProduct> => {
    const scenario: ProductScenario = { id, forge, config: input.config ?? {}, applyMode: input.applyMode ?? "on-merge", rulings, ...(input.host !== undefined ? { host: input.host } : {}) };
    const key = JSON.stringify({ ...scenario, id: undefined });
    if (!scenarios.has(key)) scenarios.set(key, Promise.resolve().then(() => d.render(forge, scenario)));
    return scenarios.get(key)!;
  };
  const isSupported = (s: Support | undefined): s is Extract<Support, { supported: true }> => s !== undefined && "supported" in s;
  const forges = capabilities.flatMap((c) => (c.forge && isSupported(d.support[c.id]) ? [c.forge] : []));

  let defaults: Readonly<Record<string, unknown>> = {};
  try {
    defaults = d.defaults({});
  } catch (e) {
    checks.config.push(`defaults() threw: ${messageOf(e)}`);
  }

  // ── One capability's check ────────────────────────────────────────────────

  /** `value` against the one the product is held to. */
  const compare = (c: Capability, ruled: Ruled<unknown>, actual: unknown, what: string): string[] => {
    const held = heldValue(ruled, d.product);
    if (held === undefined || isDeepStrictEqual(actual, held)) return [];
    if (actual === undefined) return [`${c.id}: ${what} is not known; it is ${show(held)} in the contract`];
    return [isWaiting(ruled) ? `${c.id}: ${what} is ${show(actual)}; the contract records ${show(held)} for ${d.product} until ruling ${ruled.row ?? ruled.waiting} is made` : `${c.id}: ${what} is ${show(actual)}; the contract says ${show(held)}`];
  };

  /** The default a product reports, or that its words already say. */
  const defaultOf = (c: Capability, from = defaults): unknown => {
    // A promotion's binding is the config's; the words' approval is the merge's.
    if (c.id === "stage.approval coverage") return from["promote.approval"];
    if (c.id === "stage.merge approval coverage") return words.approval;
    if (c.id === "verb.wave label") return words.notify.wave;
    const key = configWords.has(c.id) ? c.id.slice(CONFIG.length) : c.id;
    const v = from[key];
    // The value names a stage in the product's own word: plywood's `preview` is `plan`.
    if (key === "locks.when") return v === words.stages.plan ? "plan" : v === words.stages.apply ? "apply" : v;
    return v;
  };
  /** The default with a config that sets nothing, and with one that sets the key the default depends on. */
  const defaultProblems = (c: Capability): string[] => {
    if (!c.default) return [];
    const out = compare(c, c.default, defaultOf(c), "the default");
    if (!("where" in c.default) || !c.default.where) return out;
    const { key, value, config } = c.default.where;
    return [...out, ...compare(c, { value }, defaultOf(c, d.defaults(config)), `the default where ${key} is set`)];
  };

  const takes = (key: string): boolean => schemaTakesKey(d.configSchema, key, { case: d.configCase, scopes: d.configScopes });

  const configProblems = (c: Capability): string[] => {
    const out: string[] = [];
    const word = configWords.get(c.id);
    if (word) {
      if (![word.key, ...(word.also ?? [])].some(takes)) out.push(`${c.id}: the config schema does not take ${word.key}`);
      for (const alias of word.aliases ?? []) {
        if (alias.product === d.product && alias.key !== undefined && !takes(alias.key)) out.push(`${c.id}: the config schema does not take ${alias.key}, the older spelling ${d.product} reads`);
      }
    } else if (c.names) {
      const held = heldValue(c.names, d.product);
      if (held !== undefined && !takes(fill(held))) out.push(`${c.id}: the config schema does not take ${fill(held)}`);
      const older = isWaiting(c.names) ? undefined : c.names.was?.[d.product];
      if (older !== undefined && !takes(fill(older))) out.push(`${c.id}: the config schema does not take ${fill(older)}, the older spelling ${d.product} reads`);
    }
    return [...out, ...defaultProblems(c)];
  };

  const commandProblems = async (c: Capability): Promise<string[]> => {
    const on = c.of === undefined ? c : capabilities.find((x) => x.id === c.of);
    const held = on?.names && heldValue(on.names, d.product);
    if (held === undefined) return defaultProblems(c);
    // `init --from` is a command and the flag that makes it this one.
    const [name, ...rest] = fill(held).split(/ (?=--)/) as [string, ...string[]];
    const entries = helpEntries(await help(), words.product, name);
    if (entries.length === 0 || !rest.every((f) => entries.some((e) => namesFlag(e, f)))) return [`${c.id}: the help does not list ${words.product} ${fill(held)}`];
    if (c.of !== undefined && c.names) {
      const flag = heldValue(c.names, d.product);
      if (flag !== undefined && !entries.some((e) => namesFlag(e, flag))) return [`${c.id}: the help does not list ${flag} on ${words.product} ${name}`];
    }
    return defaultProblems(c);
  };

  /** The exit code of a command the suite may run, against chant's table. */
  const runProblems = async (c: Capability): Promise<string[]> => {
    const after = PRODUCT_COMMAND_PROBES[c.id];
    const held = c.names && heldValue(c.names, d.product);
    if (after === undefined || held === undefined) return [];
    const argv = [...fill(held).split(" "), ...after];
    const { code } = await cli(...argv);
    return chantExitName(code) === undefined ? [`${c.id}: ${[words.product, ...argv].join(" ")} exits ${code}, which chant's table does not hold`] : [];
  };

  const verbProblems = (c: Capability): string[] => {
    const line = (template: string | undefined, verb: string): string[] => {
      const [bin, said] = (template ?? "").split(" ");
      return bin === words.product && said === verb ? [] : [`${c.id}: the words' ${verb} line is "${template ?? ""}", which does not start with ${words.product} ${verb}`];
    };
    if (c.id === "verb.approve line") return line(d.words.approve, "approve");
    if (c.id === "verb.override line") return line(d.words.override, "override");
    if (c.id === "verb.reject line") return line(d.words.reject, "reject");
    if (c.id === "verb.noun") return d.words.noun ? [] : [`${c.id}: the words name no noun`];
    if (c.comment) return commandWord(words, c.comment) === undefined ? [`${c.id}: the words map no comment command onto ${c.comment}`] : [];
    return defaultProblems(c);
  };

  const exitProblems = async (c: Capability): Promise<string[]> => {
    switch (c.id) {
      case "exit.table": {
        const out: string[] = [];
        for (const argv of Object.values(PROBES)) {
          const { code } = await cli(...argv);
          if (chantExitName(code) === undefined) out.push(`${c.id}: ${[words.product, ...argv].join(" ")} exits ${code}, which chant's table does not hold`);
        }
        const { code } = await cli(...PROBES.help);
        if (code !== CHANT_EXIT.done) out.push(`${c.id}: ${words.product} --help exits ${code}`);
        return out;
      }
      case "exit.help":
        return helpExitProblems(await help()).map((p) => `${c.id}: ${p}`);
      case "exit.usage":
        return compare(c, c.default!, (await cli(...PROBES.unknown)).code, "the exit code of an unknown command");
      case "exit.no arguments":
        return compare(c, c.default!, (await cli(...PROBES.none)).code, "the exit code with no arguments");
      default:
        return defaultProblems(c);
    }
  };

  const jsonProblems = async (c: Capability): Promise<string[]> => {
    if (c.id === "json.status of 0") return defaultProblems(c);
    const { code, body } = await envelope();
    if (c.id === "json.ok") return compare(c, c.default!, "ok" in body, "whether ok is in the output");
    const field = c.names && heldValue(c.names, d.product);
    if (field === undefined) return [];
    if (!(field in body)) return [`${c.id}: config check --json has no ${field}`];
    const said = body[field];
    const wrong = (is: unknown): string[] => [`${c.id}: config check --json says ${field} is ${show(said)}; it is ${show(is)}`];
    if (c.id === "json.exit code" && said !== code) return wrong(code);
    // A field's older spelling is still printed beside it, for a script that reads that one.
    const older = c.names && "value" in c.names ? c.names.was?.[d.product] : undefined;
    if (older !== undefined && !isDeepStrictEqual(body[older], said)) return [`${c.id}: config check --json does not hold ${older}, the older spelling of ${field}, with the same value`];
    const status = code === CHANT_EXIT.done ? heldValue(capabilities.find((x) => x.id === "json.status of 0")?.default ?? { value: "ok" as unknown }, d.product) : chantExitName(code);
    if (c.id === "json.status" && said !== status) return wrong(status);
    if (c.id === "json.command" && said !== "config check") return wrong("config check");
    return [];
  };

  const STAGE_GRAPH = ".chant/pipeline.ts";
  const COVERAGE = "stage.approval coverage";

  /** The stage graph a product wrote, folded as chant reads it at promote time. */
  const stageGraph = (r: RenderedProduct): PipelineSpec => {
    const text = r.files[STAGE_GRAPH];
    if (text === undefined) throw new Error(`the product does not write ${STAGE_GRAPH}`);
    const fold = foldPipelineSource(text);
    if (!("spec" in fold)) throw new Error(`${STAGE_GRAPH} does not fold: ${fold.finding.message}`);
    return fold.spec;
  };

  /**
   * Release mode as the stage graph declares it. `plans` renders once for
   * each approval binding the product can run and reads that binding back:
   * chant's promote then plans the stage again and exits 4 on a plan that
   * moved since its approval.
   */
  const releaseProblems = async (c: Capability, forge: ForgeKind): Promise<string[]> => {
    const at = `${c.id} on ${forge}`;
    if (c.release === "targets") {
      const spec = stageGraph(await render(forge, c.scenario, c.id));
      const out: string[] = [];
      const seen = new Map<string, string>();
      for (const stage of spec.stages) {
        const runs = (stage.waves ?? []).flatMap((w) => w.runs ?? []);
        if (runs.length === 0) out.push(`${at}: stage ${stage.name} has no waves, so a release applies nothing there`);
        for (const run of runs) {
          if (!run.release?.component) out.push(`${at}: ${run.target} in stage ${stage.name} names no release component, so its record and its rollback have none`);
          const other = seen.get(run.target);
          if (other !== undefined && other !== stage.name) out.push(`${at}: ${run.target} is the target of stage ${other} and stage ${stage.name}`);
          seen.set(run.target, stage.name);
        }
      }
      return out;
    }
    const coverage = capabilities.find((x) => x.id === COVERAGE);
    const held = coverage?.default && heldValue(coverage.default, d.product);
    const bindings = d.choices?.[COVERAGE] ?? (held === undefined ? [] : [held]);
    const out: string[] = [];
    for (const binding of bindings) {
      // A binding no pipeline takes is the `support` check's problem.
      if (!PROMOTE_APPROVALS.some((a) => a === binding)) continue;
      const r = await render(forge, c.scenario, `${c.id}=${show(binding)}`, { [COVERAGE]: binding });
      const spec = stageGraph(r);
      if (spec.promote?.through !== "waves") out.push(`${at}: ${STAGE_GRAPH} does not set promote.through to waves, so a promotion runs the components in place of the stage's waves`);
      if (promoteApprovalOf(spec) !== binding) out.push(`${at}: ${STAGE_GRAPH} has promote.approval ${show(promoteApprovalOf(spec))} with ${show(binding)} chosen, so a moved plan does not stop the promotion`);
      for (const stage of spec.stages.slice(1)) if (!r.jobs.some((j) => j.includes(`promote-${stage.name}`))) out.push(`${at}: no job is named promote-${stage.name}; the jobs are ${r.jobs.join(", ") || "none"}`);
    }
    return out;
  };

  /** A rendered capability on one forge. */
  const renderedProblems = async (c: Capability, forge: ForgeKind): Promise<string[]> => {
    if (c.release) return releaseProblems(c, forge);
    const r = await render(forge, c.scenario, c.id);
    const at = `${c.id} on ${forge}`;
    const host = c.scenario?.host;
    if (host !== undefined) {
      const lines = Object.values(r.files).flatMap((text) => text.split("\n"));
      const on = new RegExp(`--on ${host}(?![\\w-])`);
      const identity = r.credentials?.apply;
      if (c.scenario?.applyMode === "release") {
        // The promoted stage's chain: its deciding job, applies under the promotion file, and its finish job.
        return [
          ...(lines.some((l) => /components promote .*--decide(?![\w-])/.test(l)) ? [] : [`${at}: no promote job decides with --decide`]),
          ...(lines.some((l) => on.test(l) && /--promotion \S/.test(l)) ? [] : [`${at}: no job starts a promoted wave's apply with --on ${host} and --promotion`]),
          ...(lines.some((l) => /components promote .*--finish(?![\w-])/.test(l)) ? [] : [`${at}: no job ends the promotion with --finish`]),
          ...(identity === "none" ? [] : [`${at}: the apply job's identity is ${identity ?? "not given"}; with the apply on ${host} it is none`]),
        ];
      }
      const starts = lines.some((l) => on.test(l));
      return [
        ...(starts ? [] : [`${at}: no job starts its apply with --on ${host}`]),
        ...(identity === "none" ? [] : [`${at}: the apply job's identity is ${identity ?? "not given"}; with the apply on ${host} it is none`]),
      ];
    }
    if (c.forge || c.applyMode) return r.jobs.length > 0 && Object.keys(r.files).length > 0 ? [] : [`${at}: the product rendered no pipeline`];
    if (c.area === "stage" && c.stage) {
      const word = words.stages[c.stage];
      const named = [...r.jobs, ...r.statuses].some((n) => n.toLowerCase().split(/[^a-z0-9]+/).includes(word));
      return named ? [] : [`${at}: no job or status is named for ${word}`];
    }
    if (c.area === "status" && c.stage) {
      const context = productStatusContext(words, c.stage);
      return r.statuses.some((s) => s === context || s.startsWith(`${context}/`)) ? [] : [`${at}: no job posts ${context}; the statuses are ${r.statuses.join(", ") || "none"}`];
    }
    if (c.area === "credential" && c.credential && c.default) return compare(c, c.default, r.credentials?.[c.credential], `the identity of the ${c.credential} job on ${forge}`);
    const held = c.names && heldValue(c.names, d.product);
    if (held === undefined) return [];
    if (c.area === "job") return r.jobs.includes(fill(held)) ? [] : [`${at}: no job is named ${fill(held)}; the jobs are ${r.jobs.join(", ") || "none"}`];
    return fill(held) in r.files ? [] : [`${at}: the product does not write ${fill(held)}; it writes ${Object.keys(r.files).join(", ") || "nothing"}`];
  };
  const isRendered = (c: Capability): boolean => CHECK_OF[c.area] === "pipeline" && (c.stage !== undefined || c.applyMode !== undefined || c.release !== undefined || c.forge !== undefined || c.credential !== undefined || c.names !== undefined || c.scenario?.host !== undefined);

  const attempt = async (c: Capability, run: () => string[] | Promise<string[]>): Promise<string[]> => {
    try {
      return await run();
    } catch (e) {
      return [`${c.id}: ${messageOf(e)}`];
    }
  };

  /** Everything wrong with a capability, and for one that is supported, with its exceptions. */
  const evaluate = async (c: Capability): Promise<string[]> => {
    if (!isRendered(c)) {
      const check = { config: configProblems, command: commandProblems, verb: verbProblems, exit: exitProblems, json: jsonProblems }[c.area as string] ?? defaultProblems;
      return [...(await attempt(c, () => check(c))), ...(c.area === "command" ? await attempt(c, () => runProblems(c)) : [])];
    }
    const support = d.support[c.id];
    const except = isSupported(support) ? (support.except ?? {}) : {};
    const on = c.forge ? [c.forge] : forges.filter((f) => !c.forges || c.forges.includes(f));
    if (on.length === 0) return [`${c.id}: the product supports ${c.forges ? `none of ${c.forges.join(", ")}` : "no forge"}, so there is no pipeline to check it on`];
    const out: string[] = [];
    for (const forge of on) {
      const found = await attempt(c, () => renderedProblems(c, forge));
      const reason = except[forge];
      if (reason === undefined) out.push(...found);
      else if (reason.trim() === "") out.push(`${c.id}: the exception for ${forge} gives no reason`);
      else if (found.length === 0) out.push(`${c.id}: ${forge} is an exception (${reason}), and its check passes; remove the exception`);
      else if (!/#\d+/.test(reason)) out.push(...found, `${c.id}: the exception for ${forge} covers a failed check and names no issue: "${reason}"`);
      else gaps.push(`${c.id} on ${forge}: ${reason}`);
    }
    return out;
  };

  // ── The checks ────────────────────────────────────────────────────────────

  try {
    checks.words.push(...productWordsProblems(words));
    const known = new Set(capabilities.map((c) => c.id));
    for (const id of Object.keys(d.support)) if (!known.has(id)) checks.support.push(`${id} is not a capability of the contract`);

    for (const c of capabilities) {
      const support = d.support[c.id];
      if (support === undefined) {
        // A flag another product's engine alone has a word for, such as terragucci's `--project`, is nothing to declare here.
        if (c.of !== undefined && c.names && "own" in c.names && heldValue(c.names, d.product) === undefined) continue;
        checks.support.push(`${c.id} (${c.title}) is not declared: say it is supported, refused with a reason, or a gap with its issue`);
      } else if ("refused" in support) {
        if (support.refused.trim() === "") checks.support.push(`${c.id} is refused with no reason`);
        else if (!c.engineConcept && !c.optional) checks.support.push(`${c.id} (${c.title}) is refused (${support.refused}), and no engine concept forces it: support it, or name the issue that tracks it as a gap`);
        else if ((c.area === "config" || c.area === "command") && (c.names || configWords.has(c.id)) && (await attempt(c, () => (c.area === "config" ? configProblems({ ...c, default: undefined }) : commandProblems({ ...c, default: undefined })))).length === 0) {
          checks.support.push(`${c.id} is refused (${support.refused}), and the product still takes it`);
        }
      } else {
        const found = await evaluate(c);
        if ("gap" in support) {
          if (!/#\d+/.test(support.gap)) checks.support.push(`${c.id} is a gap that names no issue: "${support.gap}"`);
          if (found.length === 0) checks.support.push(`${c.id} is a gap (${support.gap}), and its check passes; declare it supported`);
          else gaps.push(`${c.id} (${c.title}): ${support.gap}`);
        } else {
          checks[CHECK_OF[c.area]].push(...found);
          const word = configWords.get(c.id);
          if (word && found.length === 0 && !word.products.includes(d.product)) gaps.push(`${c.id}: chant's PRODUCT_CONFIG_WORDS does not list ${d.product} yet`);
        }
      }
    }

    const waiting: string[] = [];
    const open = new Set<string>();
    for (const c of capabilities) {
      for (const ruled of [c.names, c.default]) {
        // A settled default with other values a product may offer is rendered with each one, as an open choice is.
        const offered = ruled && !isWaiting(ruled) && "value" in ruled && ruled.also ? [ruled.value, ...ruled.also] : undefined;
        if (!ruled || (!isWaiting(ruled) && !offered)) continue;
        const support = d.support[c.id];
        if (support && "refused" in support) continue;
        if (isWaiting(ruled)) waiting.push(waitingLine(c, ruled, d));
        if (ruled === c.default) open.add(c.id);
        if (ruled !== c.default || !d.choices?.[c.id]) continue;
        const today = heldValue(ruled, d.product);
        const allowed = isWaiting(ruled) ? ruled.allowed : offered!;
        for (const choice of d.choices[c.id]!) {
          if (!allowed.some((a) => isDeepStrictEqual(a, choice))) {
            checks.support.push(`choices names ${show(choice)} for ${c.id}; ${isWaiting(ruled) ? `ruling ${ruled.row ?? ruled.waiting}` : "the contract"} allows ${allowed.map(show).join(", ")}`);
            continue;
          }
          if (isDeepStrictEqual(choice, today)) continue;
          for (const forge of c.forges ? forges.filter((f) => c.forges!.includes(f)) : forges) {
            const except = isSupported(support) ? support.except?.[forge] : undefined;
            if (except !== undefined) continue;
            const config = configWords.has(c.id) ? nested(c.id.slice(CONFIG.length), choice) : c.scenario?.config;
            checks.pipeline.push(
              ...(await attempt(c, async () => {
                const r = await render(forge, { ...c.scenario, config }, `${c.id}=${show(choice)}`, { [c.id]: choice });
                if (r.jobs.length === 0) return [`${c.id} on ${forge}: the product rendered no pipeline with ${show(choice)}`];
                if (c.credential && r.credentials?.[c.credential] !== choice) return [`${c.id} on ${forge}: the ${c.credential} job holds ${show(r.credentials?.[c.credential])} with ${show(choice)} chosen`];
                return [];
              })),
            );
          }
        }
      }
    }
    for (const choice of d.choices?.[COVERAGE] ?? []) if (!PROMOTE_APPROVALS.some((a) => a === choice)) checks.support.push(`choices names ${show(choice)} for ${COVERAGE}; promote.approval is ${PROMOTE_APPROVALS.join(", ")}`);
    for (const id of Object.keys(d.choices ?? {})) if (id !== COVERAGE && !open.has(id)) checks.support.push(`choices names ${id}, which has one value`);

    checks.imports.push(...importProblems(d.sourceDir, options.supportedSubpaths ?? SUPPORTED_PRODUCT_SUBPATHS));
    checks.pins.push(...pinProblems(d.manifests, options.peerManifests));
    return { problems: PRODUCT_CHECKS.flatMap((c) => checks[c]), waiting, gaps, checks };
  } finally {
    await Promise.allSettled([...runs.values(), ...scenarios.values()]);
    rmSync(cwd, { recursive: true, force: true });
  }
}

function waitingLine(c: Capability, ruled: Waiting<unknown>, d: ProductDeclaration): string {
  const today = ruled.today[d.product];
  const also = (d.choices?.[c.id] ?? []).filter((v) => !isDeepStrictEqual(v, today)).map(show);
  return `${ruled.row ?? ruled.waiting} ${c.id} (${OPEN_RULINGS[ruled.waiting] ?? c.title}): ${today === undefined ? "no value recorded" : `${show(today)} today`}, of ${ruled.allowed.map(show).join(", ")}${also.length ? `; also run with ${also.join(", ")}` : ""}`;
}
