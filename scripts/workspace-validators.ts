#!/usr/bin/env tsx
/**
 * Writes packages/core/src/workspace/schema-validators.data.ts, the checks of
 * the declaration schema and the kinds schema as plain code, for
 * `@intentius/chant/workspace/browser`: ajv compiles a schema with
 * `new Function`, which a page's content security policy refuses.
 *
 *   npx tsx scripts/workspace-validators.ts           write the module
 *   npx tsx scripts/workspace-validators.ts --check   fail when the committed module is stale
 *
 * The code is ajv's own standalone output for the options the command compiles
 * with (`packages/core/src/workspace/{declaration,kinds}.ts`), so a refusal
 * reads the same. It changes with either schema and with the ajv version.
 * scripts/workspace-validators.test.ts runs `--check`'s comparison and holds
 * the module equal to the schemas compiled at run time.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const VALIDATORS_FILE = "packages/core/src/workspace/schema-validators.data.ts";
const SCHEMAS = {
  validateDeclaration: "packages/core/src/workspace/declaration.schema.json",
  validateKindData: "packages/core/src/workspace/workspace-kinds.schema.json",
};

/** The keywords whose value is a map from a name to a schema, and those whose value is data. */
const MAPS = new Set(["properties", "patternProperties", "dependentSchemas", "$defs"]);
const DATA = new Set(["const", "enum", "default", "examples"]);

/** `schema` without its descriptions, which no check reads and the output would carry. */
export function withoutDescriptions(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutDescriptions);
  if (typeof schema !== "object" || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => key !== "description")
      .map(([key, value]) => {
        if (DATA.has(key)) return [key, value];
        if (MAPS.has(key)) return [key, Object.fromEntries(Object.entries(value as object).map(([name, s]) => [name, withoutDescriptions(s)]))];
        return [key, withoutDescriptions(value)];
      }),
  );
}

/** The module's text, from the schemas under `root`. */
export function renderValidators(root: string): string {
  // ajv is core's dependency, and CommonJS.
  const require = createRequire(join(root, "packages/core/package.json"));
  const { default: Ajv } = require("ajv/dist/2020") as { default: new (opts: object) => object };
  const { default: standaloneCode } = require("ajv/dist/standalone") as { default: (ajv: object, names: Record<string, string>) => string };

  const schemas = Object.entries(SCHEMAS).map(([name, file]) => [name, withoutDescriptions(JSON.parse(readFileSync(join(root, file), "utf-8"))) as { $id: string }] as const);
  const ajv = new Ajv({ allErrors: true, strict: true, schemas: schemas.map(([, s]) => s), code: { source: true, esm: true, lines: true } });
  const code = standaloneCode(ajv, Object.fromEntries(schemas.map(([name, s]) => [name, s.$id])));

  // ajv writes its helpers as `require` calls even in an ES module.
  const imports: string[] = [];
  const body = code.replace(/^"use strict";\n?/, "").replace(/^const (\w+) = require\("(ajv\/dist\/runtime\/\w+)"\)\.default;$/gm, (_, name: string, path: string) => {
    imports.push(`import * as ${name}Module from "${path}.js";`);
    // The helper is the default export, or that export's own default, as the loader has CommonJS.
    return `const ${name} = ${name}Module.default.default ?? ${name}Module.default;`;
  });
  const left = /\brequire\s*\(|\bnew Function\b|\beval\s*\(/.exec(body);
  if (left) throw new Error(`ajv's standalone code holds ${left[0]}, which a page can't run`);

  return `// @ts-nocheck
// Written by scripts/workspace-validators.ts from declaration.schema.json and
// workspace-kinds.schema.json. Do not edit; run npx tsx scripts/workspace-validators.ts
${imports.sort().join("\n")}

${body.trimEnd()}
`;
}

/** The module the schemas give, and the one in the tree. */
export function validatorsAgainst(root: string): { want: string; have: string | undefined } {
  const want = renderValidators(root);
  try {
    return { want, have: readFileSync(join(root, VALIDATORS_FILE), "utf-8") };
  } catch {
    return { want, have: undefined };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const root = join(import.meta.dirname, "..");
  const { want, have } = validatorsAgainst(root);
  if (process.argv.includes("--check")) {
    if (want !== have) {
      console.error(`${VALIDATORS_FILE} is stale; run npx tsx scripts/workspace-validators.ts`);
      process.exit(1);
    }
    console.log(`${VALIDATORS_FILE} is what the schemas give`);
  } else {
    if (want !== have) writeFileSync(join(root, VALIDATORS_FILE), want);
    console.log(want === have ? `${VALIDATORS_FILE} is current` : `wrote ${VALIDATORS_FILE}`);
  }
}
