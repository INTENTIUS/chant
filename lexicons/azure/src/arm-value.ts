/**
 * A declared value as an ARM template writes it: references become bracket
 * expressions, and a resource takes its ARM name. Apart from `./serializer.ts`,
 * which reads the generated registries from disk, so `./graph-edges.ts` also
 * runs in a browser. `./serializer.ts` re-exports what it exported before.
 */
import { isResourceDeclarable, type Declarable } from "@intentius/chant/declarable";
import { walkValue, type SerializerVisitor } from "@intentius/chant/serializer-walker";
import { armType } from "./arm-type";

/**
 * The ARM name of a chant export, as the arguments an ARM function takes
 * (#4183). A resource's `name` prop is its ARM name, and the export name is
 * used only when it has none. A literal name is quoted, one argument per
 * segment of a child's `parent/child` name; a bracket expression such as
 * `[parameters('n')]` is passed unwrapped.
 */
function armNameArgs(entity: Declarable | undefined, exportName: string): { args: string; literal: string | null } {
  const props = entity && isResourceDeclarable(entity) && typeof entity.props === "object" && entity.props !== null
    ? entity.props as Record<string, unknown>
    : undefined;
  const name = typeof props?.name === "string" ? props.name : exportName;
  if (name.startsWith("[") && name.endsWith("]")) return { args: name.slice(1, -1), literal: null };
  return { args: name.split("/").map((seg) => `'${seg}'`).join(", "), literal: name };
}

export function entityNamed(entityNames: Map<Declarable, string>, name: string): Declarable | undefined {
  return [...entityNames.entries()].find(([, n]) => n === name)?.[0];
}

/** `resourceId(...)` for an export: the type and its ARM name. */
export function armResourceId(entityNames: Map<Declarable, string>, name: string): string {
  const entity = entityNamed(entityNames, name);
  const { args } = armNameArgs(entity, name);
  return entity ? `resourceId('${armType(entity.entityType)}', ${args})` : `resourceId(${args})`;
}

/**
 * An attribute of an export. `id` is `resourceId()`, since `reference()`
 * returns the resource's properties and they have no `id`; anything else
 * reads `reference()` by the ARM name.
 */
export function armAttrExpression(entityNames: Map<Declarable, string>, name: string, attr: string): string {
  if (attr === "id") return `[${armResourceId(entityNames, name)}]`;
  const { args, literal } = armNameArgs(entityNamed(entityNames, name), name);
  const target = literal !== null && !literal.includes("/") ? args : armResourceId(entityNames, name);
  return `[reference(${target}).${attr}]`;
}

/**
 * ARM-specific visitor for the generic serializer walker.
 */
function armVisitor(entityNames: Map<Declarable, string>): SerializerVisitor {
  return {
    attrRef: (name, attr) => armAttrExpression(entityNames, name, attr),
    resourceRef: (name) => `[${armResourceId(entityNames, name)}]`,
    propertyDeclarable: (entity, walk) => {
      if (!isResourceDeclarable(entity) || typeof entity.props !== "object" || entity.props === null) {
        return undefined;
      }
      const props = entity.props as Record<string, unknown>;
      const armProps: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(props)) {
        if (value !== undefined) {
          armProps[key] = walk(value);
        }
      }
      return Object.keys(armProps).length > 0 ? armProps : undefined;
    },
  };
}

/** A prop value as the template writes it: references become bracket expressions. */
export function toArmValue(value: unknown, entityNames: Map<Declarable, string>): unknown {
  return walkValue(value, entityNames, armVisitor(entityNames));
}

/**
 * The name a resource takes in the template: its `name` prop, or the entity
 * key when it sets none. `findArmResourceRefs` reports references by this
 * name, so the dependsOn inference below and the graph edges
 * (./graph-edges.ts) both resolve a reference through it.
 */
export function armResourceName(entity: Declarable, key: string, entityNames: Map<Declarable, string>): unknown {
  const props = isResourceDeclarable(entity) && typeof entity.props === "object" && entity.props !== null
    ? entity.props as Record<string, unknown>
    : undefined;
  return props?.name !== undefined ? toArmValue(props.name, entityNames) : key;
}
