import { readFileSync, existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { z } from "zod";
import { evaluateProjectConfigSync } from "../config-sandbox";
import type { Severity, RuleConfig } from "./rule";
import { moduleDir, getRuntime } from "../runtime-adapter";
import { lintSectionOf } from "./config-shape";
import strictPreset from "./presets/strict.json" with { type: "json" };

// chant #1117 — the upward config-discovery walk moved to a shared module
// (`../project-root`) so `chant build`/`lint.policies` use the identical walk
// `chant lint`/`chant graph` already did. Re-exported here since this is
// still where every existing call site (`./config.test.ts`, `../cli/commands/lint.ts`)
// imports it from.
export { findProjectRoot } from "../project-root";
export * from "./severity";

/** Mapping of built-in preset names to their file paths */
const BUILTIN_PRESETS: Record<string, string> = {
  "@intentius/chant/lint/presets/strict": resolve(moduleDir(import.meta.url), "presets/strict.json"),
  "@intentius/chant/lint/presets/relaxed": resolve(moduleDir(import.meta.url), "presets/relaxed.json"),
};

// ── Zod schemas for lint config validation ─────────────────────────

const SeveritySchema = z.enum(["off", "error", "warning", "info"]);

const RuleConfigSchema = z.union([
  SeveritySchema,
  z.tuple([SeveritySchema, z.record(z.string(), z.unknown())]),
]);

export const LintConfigSchema = z.object({
  rules: z.record(z.string(), RuleConfigSchema).optional(),
  extends: z.array(z.string()).optional(),
  overrides: z.array(z.object({
    files: z.array(z.string()),
    rules: z.record(z.string(), RuleConfigSchema),
  })).optional(),
  plugins: z.array(z.string()).optional(),
  policies: z.array(z.string()).optional(),
  presets: z.record(z.string(), z.string()).optional(),
});

/**
 * Check if a Zod union error is specifically about an invalid severity string
 * (as opposed to a completely wrong type like a number).
 */
function isBadSeverityError(issue: z.ZodIssue, config: unknown, path: readonly (string | number)[]): string | null {
  if (issue.code !== "invalid_union") return null;

  // Navigate to the value in the config to see what was actually provided
  let value: unknown = config;
  for (const key of path) {
    if (value == null || typeof value !== "object") return null;
    value = (value as Record<string, unknown>)[key];
  }

  // If the value is a string, the user meant it as a severity — show the specific severity error
  if (typeof value === "string") {
    return value;
  }
  return null;
}

/**
 * Format a Zod error into a human-readable message matching existing error patterns.
 */
function formatLintConfigError(configPath: string, error: z.ZodError, rawConfig: unknown): string {
  const issue = error.issues[0];
  const path = issue.path;

  // Cast path to (string | number)[] — Zod's path is PropertyKey[] but only uses string | number
  const p = path as (string | number)[];

  // rules.{ruleId} — invalid severity or structure
  if (p[0] === "rules" && p.length >= 2) {
    const ruleId = p[1];
    const badValue = isBadSeverityError(issue, rawConfig, p);
    if (badValue !== null) {
      return `Invalid config file ${configPath}: rule "${ruleId}" has invalid severity "${badValue}". Must be "off", "error", "warning", or "info"`;
    }
    return `Invalid config file ${configPath}: rule "${ruleId}" must be a severity string or [severity, options] tuple`;
  }

  // rules — wrong type
  if (p[0] === "rules" && p.length === 1) {
    return `Invalid config file ${configPath}: rules must be an object`;
  }

  // extends — wrong type or element type
  if (p[0] === "extends") {
    if (p.length === 1) {
      return `Invalid config file ${configPath}: extends must be an array`;
    }
    return `Invalid config file ${configPath}: extends must be an array of strings`;
  }

  // overrides[i].* errors
  if (p[0] === "overrides") {
    if (p.length === 1) {
      return `Invalid config file ${configPath}: overrides must be an array`;
    }
    const i = p[1];
    if (p.length === 2) {
      return `Invalid config file ${configPath}: overrides[${i}] must be an object`;
    }
    if (p[2] === "files") {
      if (p.length === 3) {
        return `Invalid config file ${configPath}: overrides[${i}].files must be an array`;
      }
      return `Invalid config file ${configPath}: overrides[${i}].files must be an array of strings`;
    }
    if (p[2] === "rules") {
      if (p.length === 3) {
        return `Invalid config file ${configPath}: overrides[${i}].rules must be an object`;
      }
      if (p.length >= 4) {
        const ruleId = p[3];
        const badValue = isBadSeverityError(issue, rawConfig, p);
        if (badValue !== null) {
          return `Invalid config file ${configPath}: overrides[${i}] rule "${ruleId}" has invalid severity "${badValue}". Must be "off", "error", "warning", or "info"`;
        }
        return `Invalid config file ${configPath}: overrides[${i}] rule "${ruleId}" must be a severity string or [severity, options] tuple`;
      }
    }
  }

  // plugins — wrong type or element type
  if (p[0] === "plugins") {
    if (p.length === 1) {
      return `Invalid config file ${configPath}: plugins must be an array`;
    }
    return `Invalid config file ${configPath}: plugins must be an array of strings`;
  }

  // Fallback
  return `Invalid config file ${configPath}: ${issue.message}`;
}

/**
 * Per-file rule override
 */
export interface LintOverride {
  /** Glob patterns to match file paths */
  files: string[];
  /** Rule overrides for matched files */
  rules: Record<string, RuleConfig>;
}

/**
 * Lint configuration
 */
export interface LintConfig {
  /** Rule configurations: rule ID -> severity string or [severity, options] tuple */
  rules?: Record<string, RuleConfig>;
  /** Array of config file paths to extend from */
  extends?: string[];
  /** Per-file rule overrides via glob patterns */
  overrides?: LintOverride[];
  /** Array of plugin file paths to load custom rules from (project-local, not inherited) */
  plugins?: string[];
  /**
   * Array of file paths to load project-authored organizational policy checks
   * from — each exporting one or more {@link PostSynthCheck} objects. They run
   * during `chant build` over the resolved resources, with the current `env` in
   * context. Distinct from `plugins` (declarative lint rules) by authorship and
   * phase; same engine.
   */
  policies?: string[];
  /**
   * Lexicon name mapped to a preset name (chant #2113), e.g.
   * `{ terraform: "recommended" }`. A preset is a lexicon's own bundle of
   * post-synth check ids. tflint ships `recommended` (a subset) and `all`
   * for its Terraform-language rules the same way, and a lexicon that ships
   * one exposes it through its plugin's `lintPresets()` (`../lexicon.ts`).
   * Naming a preset here changes which of that lexicon's post-synth findings
   * are reported at all, distinct from `rules`, which changes an
   * already-reported finding's severity. A rule a preset excludes is not
   * suppressed (it never runs the severity-override gauntlet in the first
   * place), but an explicit `rules` entry for it always wins and re-enables
   * it regardless of the active preset, see `resolvePresetIds`/
   * `applyConfiguredPreset` below. Unset, it is `"recommended"`; naming a
   * preset the lexicon does not export is an error. A lexicon that ships no
   * presets at all is unaffected by this field, same as today. Names joined
   * with `+` (`"recommended+aws"`, chant #5679) select the union of those
   * presets; `chant audit` also reads them to turn on rule-set checks.
   */
  presets?: Record<string, string>;
}

/**
 * Default configuration with all rules enabled at strict preset severities
 */
export const DEFAULT_CONFIG: LintConfig = {
  rules: { ...strictPreset.rules } as Record<string, RuleConfig>,
  extends: [],
};

/**
 * Load and merge a single config file
 */
function loadConfigFile(configPath: string, visited: Set<string> = new Set()): LintConfig {
  // Check for circular extends
  if (visited.has(configPath)) {
    throw new Error(`Circular extends detected: ${configPath}`);
  }
  visited.add(configPath);

  // Read and parse config file
  if (!existsSync(configPath)) {
    throw new Error(`Config file not found: ${configPath}`);
  }

  let content: string;
  try {
    content = readFileSync(configPath, "utf-8");
  } catch (err) {
    throw new Error(`Failed to read config file ${configPath}: ${err instanceof Error ? err.message : String(err)}`);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    throw new Error(`Failed to parse config file ${configPath}: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Validate config structure
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`Invalid config file ${configPath}: must be an object`);
  }

  // Both shapes: a `lint` key (the shape the docs give, as `chant.config.ts`
  // writes it) and lint keys at the top of the file (a lint fragment). A key
  // set in both with different values is an error (`./config-shape.ts`).
  const rawObj = raw as Record<string, unknown>;
  const config = (lintSectionOf(rawObj, configPath) ?? {}) as LintConfig;

  // Validate with Zod schema
  const parseResult = LintConfigSchema.safeParse(config);
  if (!parseResult.success) {
    throw new Error(formatLintConfigError(configPath, parseResult.error, config));
  }

  // Process extends
  let mergedConfig: LintConfig = { rules: {}, extends: [] };

  if (config.extends && config.extends.length > 0) {
    const baseDir = dirname(configPath);

    for (const extendPath of config.extends) {
      // Resolve paths: relative, built-in preset, or absolute
      let resolvedPath: string;
      if (extendPath.startsWith(".")) {
        resolvedPath = join(baseDir, extendPath);
      } else if (extendPath.startsWith("@intentius/chant")) {
        const builtinPath = BUILTIN_PRESETS[extendPath];
        if (builtinPath) {
          resolvedPath = builtinPath;
        } else {
          throw new Error(`Unknown preset: ${extendPath} (extended from ${configPath})`);
        }
      } else {
        resolvedPath = extendPath;
      }

      // Check if extended config exists
      if (!existsSync(resolvedPath)) {
        throw new Error(`Extended config file not found: ${resolvedPath} (extended from ${configPath})`);
      }

      // Load extended config recursively
      const extendedConfig = loadConfigFile(resolvedPath, visited);

      // Merge rules (later configs override earlier ones)
      mergedConfig.rules = {
        ...mergedConfig.rules,
        ...extendedConfig.rules,
      };
    }
  }

  // Merge current config rules on top
  mergedConfig.rules = {
    ...mergedConfig.rules,
    ...config.rules,
  };

  // Preserve overrides from the current config
  if (config.overrides) {
    mergedConfig.overrides = config.overrides;
  }

  // Preserve plugins from the current config only (not inherited from extends)
  if (config.plugins) {
    mergedConfig.plugins = config.plugins;
  }

  // `policies` and `presets` are the project's own, like `plugins`: not inherited.
  if (config.policies) {
    mergedConfig.policies = config.policies;
  }
  if (config.presets) {
    mergedConfig.presets = config.presets;
  }

  return mergedConfig;
}

/**
 * Load lint configuration from a directory.
 *
 * Tries `chant.config.ts` first (extracts `lint` property from ChantConfig),
 * then falls back to `chant.config.json`: a `lint` key, or lint keys at the top
 * of the file (./config-shape.ts).
 * Returns default configuration if neither exists.
 *
 * chant #1113 — the `chant.config.ts` branch executes project-authored code,
 * so it goes through `../config-sandbox.ts` like every other config load
 * rather than `require`-ing the file itself. Unarmed (which is every `chant
 * lint` invocation today — `lint` has no `--sandbox` flag) that is the
 * identical `createRequire` path this used before, moved one module over.
 *
 * @param dir - Directory path to search for config file
 * @returns Loaded and merged configuration, or default config if not found
 */
export function loadConfig(dir: string): LintConfig {
  // Try chant.config.ts first — Bun has native require() for .ts, Node uses tsx's loader
  const tsConfigPath = join(dir, "chant.config.ts");
  if (existsSync(tsConfigPath)) {
    try {
      const config = evaluateProjectConfigSync(tsConfigPath, dir);
      if (typeof config === "object" && config !== null) {
        // ChantConfig format: extract lint property
        if ("lint" in config && typeof config.lint === "object") {
          return config.lint as LintConfig;
        }
        // Bare rules at top level
        if ("rules" in config) {
          return config as LintConfig;
        }
        // Config exists but has no lint section — use defaults
        return DEFAULT_CONFIG;
      }
    } catch {
      // Fall through to JSON
    }
  }

  // Fall back to chant.config.json
  const jsonConfigPath = join(dir, "chant.config.json");
  if (!existsSync(jsonConfigPath)) {
    return DEFAULT_CONFIG;
  }

  try {
    return loadConfigFile(jsonConfigPath);
  } catch (error) {
    throw error;
  }
}

/**
 * Resolve the effective rules for a specific file path by applying overrides.
 *
 * Starts with the base config rules, then iterates through overrides in order.
 * For each override whose file globs match the given path, merges override rules on top.
 *
 * @param config - The loaded lint configuration
 * @param filePath - The file path to resolve rules for (relative to project root)
 * @returns Merged rule configuration with overrides applied
 */
export function resolveRulesForFile(config: LintConfig, filePath: string): Record<string, RuleConfig> {
  const rules: Record<string, RuleConfig> = { ...config.rules };

  if (!config.overrides) {
    return rules;
  }

  for (const override of config.overrides) {
    const matches = override.files.some((pattern) => {
      return getRuntime().globMatch(pattern, filePath);
    });

    if (matches) {
      Object.assign(rules, override.rules);
    }
  }

  return rules;
}
