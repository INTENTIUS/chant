/** Whether a JSON Schema takes a config key of the product vocabulary (`./index`, #5708). */

type Node = Record<string, unknown>;

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);

/** A key's parts: `soak.checks[].kind` as `soak`, `checks`, `[]`, `kind`, each spelled in `kase`. */
function partsOf(key: string, kase: "snake" | "camel"): string[] {
  const spell = (s: string): string => (kase === "snake" || s.startsWith("<") ? s : s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()));
  return key.split(".").flatMap((raw) => (raw.endsWith("[]") ? [spell(raw.slice(0, -2)), "[]"] : [spell(raw)]));
}

function followRef(root: unknown, ref: unknown): unknown {
  if (typeof ref !== "string" || !ref.startsWith("#/")) return undefined;
  return ref
    .slice(2)
    .split("/")
    .reduce<unknown>((at, k) => (isNode(at) ? at[k.replaceAll("~1", "/").replaceAll("~0", "~")] : undefined), root);
}

/** A schema that takes any object without naming its keys. */
function isOpen(n: Node): boolean {
  if (["$ref", "anyOf", "oneOf", "allOf", "enum", "const", "properties", "patternProperties"].some((k) => k in n)) return false;
  if (n.additionalProperties !== undefined && n.additionalProperties !== true) return false;
  return n.type === undefined || n.type === "object" || (Array.isArray(n.type) && n.type.includes("object"));
}

/**
 * Whether `schema` takes `key`, dotted, with `<name>` for any key of a map
 * and `[]` for a list's items. A key inside an object the schema leaves open
 * counts as taken, since a config that sets it validates.
 */
export function schemaTakesKey(schema: unknown, key: string, options: { case?: "snake" | "camel"; scopes?: readonly string[] } = {}): boolean {
  const kase = options.case ?? "snake";
  const parts = partsOf(key, kase);
  const go = (node: unknown, i: number, refs: readonly unknown[]): boolean => {
    if (node === true) return true;
    if (!isNode(node)) return false;
    if (i === parts.length || isOpen(node)) return true;
    if (node.$ref !== undefined && !refs.includes(node.$ref) && go(followRef(schema, node.$ref), i, [...refs, node.$ref])) return true;
    for (const k of ["anyOf", "oneOf", "allOf"]) {
      const branches = node[k];
      if (Array.isArray(branches) && branches.some((b) => go(b, i, refs))) return true;
    }
    const part = parts[i]!;
    const next = (n: unknown): boolean => go(n, i + 1, []);
    if (part === "[]") return node.items !== undefined && next(node.items);
    const named = isNode(node.properties) ? node.properties : {};
    const patterned = isNode(node.patternProperties) ? node.patternProperties : {};
    const rest = node.additionalProperties;
    if (part.startsWith("<")) return [...Object.values(named), ...Object.values(patterned), ...(isNode(rest) || rest === true ? [rest] : [])].some(next);
    if (Object.prototype.hasOwnProperty.call(named, part)) return next(named[part]);
    return Object.entries(patterned).some(([re, n]) => new RegExp(re, "u").test(part) && next(n)) || (isNode(rest) && next(rest));
  };
  if (go(schema, 0, [])) return true;
  return (options.scopes ?? []).some((scope) => {
    parts.unshift(scope);
    const held = go(schema, 0, []);
    parts.shift();
    return held;
  });
}
