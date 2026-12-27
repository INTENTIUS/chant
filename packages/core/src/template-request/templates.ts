/**
 * The templates of a release catalog, and the versions of one a request may
 * name. A template is a component whose release carries a template.yml, which
 * publish copies into the version's entry under `fields.<engine>.template`.
 * Everything here reads the catalog document alone.
 */
import type { AttestationState, CatalogComponent, CatalogVersion, ReleaseCatalog } from "../lifecycle/release-catalog";
import type { TemplateAction, TemplateCall, TemplateOutput } from "./engine";
import { inputRequired, type TemplateInput, type TemplateScalarKind, type TemplateSpec } from "./template-spec";
import { templateName } from "./template-request";

/** Whether a version needs a signed release to be requested or offered. */
export type TemplateRequire = "signed" | "any";

/** One version a request may name. */
export interface TemplateVersionRow {
  version: string;
  attestation: AttestationState;
  time: string;
  commit: string;
}

/** One form field: a template input, with the engine's own type when the catalog has it. */
export interface TemplateField {
  name: string;
  kind: TemplateInput["kind"];
  of?: TemplateScalarKind;
  label: string;
  description?: string;
  default?: unknown;
  required: boolean;
  sensitive: boolean;
  type?: string;
}

/** One template, with the versions a request may name. */
export interface TemplateRow {
  /** The address a request names: `acme/bucket/aws`. */
  template: string;
  /** The template's short name, as its branch uses it: `bucket`. */
  name: string;
  /** The catalog component. */
  component: string;
  /** The full address, which an app's root names. */
  address: string;
  kind: "app" | "addon";
  description: string;
  /** Newest first. */
  versions: TemplateVersionRow[];
  /** The newest of `versions`: the one a request that names none takes. */
  latest: string;
  /** The newest version's inputs, in the order its template.yml lists them. */
  fields: TemplateField[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * An address without its host: `acme/bucket/aws` for
 * `modules.example.com/acme/bucket/aws`, `acme/bucket` for
 * `github.com/acme/bucket`. The host is the first of four segments or more,
 * or a first segment with a dot in it, which no namespace has.
 */
export function addressWithoutHost(address: string): string {
  const parts = address.split("/");
  return parts.length >= 4 || (parts.length === 3 && parts[0]!.includes(".")) ? parts.slice(1).join("/") : address;
}

/** A component's full address: `fields.<engine>.address`, else its name. */
export function templateSource(component: CatalogComponent, engine: string): string {
  const address = component.fields[engine]?.address;
  return typeof address === "string" ? address : component.name;
}

/** The address a request names the component by. */
export const templateAddress = (component: CatalogComponent, engine: string): string => addressWithoutHost(templateSource(component, engine));

/** The component a name names: its catalog name, its address with or without the host, or its name's last segment. */
export function findTemplateComponent(catalog: ReleaseCatalog, engine: string, name: string): CatalogComponent | undefined {
  const want = name.replace(/\/+$/, "");
  const all = catalog.components;
  return (
    all.find((c) => c.name === want) ??
    all.find((c) => templateSource(c, engine) === want) ??
    all.find((c) => templateAddress(c, engine) === want) ??
    all.find((c) => c.name.split("/").pop() === want)
  );
}

/** The template.yml a version's entry carries, or undefined when the version is no template. */
export function versionTemplate(version: CatalogVersion, engine: string): TemplateSpec | undefined {
  const t = version.fields[engine]?.template;
  return isRecord(t) && Array.isArray(t.inputs) && typeof t.description === "string" ? (t as unknown as TemplateSpec) : undefined;
}

/** A version's outputs, as its entry lists them. */
export function versionOutputs(version: CatalogVersion | undefined, engine: string): TemplateOutput[] {
  const outputs = version?.fields[engine]?.outputs;
  if (!Array.isArray(outputs)) return [];
  return outputs
    .filter((o): o is Record<string, unknown> & { name: string } => isRecord(o) && typeof o.name === "string")
    .map((o) => ({ name: o.name, ...(typeof o.description === "string" && o.description ? { description: o.description } : {}), ...(o.sensitive === true ? { sensitive: true } : {}) }));
}

/** The day-2 actions a version declares, as its entry lists them. */
export function versionActions(version: CatalogVersion | undefined, engine: string): TemplateAction[] {
  const actions = version?.fields[engine]?.actions;
  if (!Array.isArray(actions)) return [];
  return actions.filter((a): a is TemplateAction => isRecord(a) && typeof a.type === "string" && typeof a.name === "string").map((a) => ({ type: a.type, name: a.name }));
}

/** Whether `require` lets a version be requested or offered. */
export function attestedFor(version: CatalogVersion, require: TemplateRequire): boolean {
  return require === "any" || version.attestation.state !== "unsigned";
}

/** Whether a version may be requested: active, a template, and attested as `require` asks. */
export function requestable(version: CatalogVersion, engine: string, require: TemplateRequire): boolean {
  return version.status.state === "active" && version.version !== null && versionTemplate(version, engine) !== undefined && attestedFor(version, require);
}

function fieldsOf(version: CatalogVersion, engine: string, spec: TemplateSpec): TemplateField[] {
  const inputs = version.fields[engine]?.inputs;
  const types = new Map((Array.isArray(inputs) ? inputs.filter(isRecord) : []).map((i) => [i.name, i.type]));
  return spec.inputs.map((i) => {
    const type = types.get(i.name);
    return {
      name: i.name,
      kind: i.kind,
      ...(i.of ? { of: i.of } : {}),
      label: i.label ?? i.name,
      ...(i.description ? { description: i.description } : {}),
      ...("default" in i ? { default: i.default } : {}),
      required: inputRequired(i),
      sensitive: i.sensitive === true,
      ...(typeof type === "string" ? { type } : {}),
    };
  });
}

/** Each template in the catalog with a version a request may name, by its address. */
export function listTemplates(catalog: ReleaseCatalog, engine: string, require: TemplateRequire = "signed"): TemplateRow[] {
  const out: TemplateRow[] = [];
  for (const c of catalog.components) {
    const versions = c.versions.filter((v) => requestable(v, engine, require));
    if (versions.length === 0) continue;
    const spec = versionTemplate(versions[0]!, engine)!;
    const template = templateAddress(c, engine);
    out.push({
      template,
      name: templateName(template),
      component: c.name,
      address: templateSource(c, engine),
      kind: spec.kind ?? "app",
      description: spec.description,
      versions: versions.map((v) => ({ version: v.version!, attestation: v.attestation.state, time: v.time, commit: v.commit })),
      latest: versions[0]!.version!,
      fields: fieldsOf(versions[0]!, engine, spec),
    });
  }
  return out.sort((a, b) => (a.template < b.template ? -1 : a.template > b.template ? 1 : 0));
}

/** The listed template a name names: its address (with or without the host), its component or the component's last segment. */
export function findTemplate(rows: readonly TemplateRow[], name: string): TemplateRow | undefined {
  const want = name.replace(/\/+$/, "");
  return rows.find((r) => r.template === want || r.address === want || r.component === want) ?? rows.find((r) => r.component.split("/").pop() === want);
}

// ── versions ─────────────────────────────────────────────────────────────────

type Triple = [number, number, number];

/** A plain `major.minor.patch`, with an optional leading `v`; undefined for anything else, a pre-release included. */
function triple(text: string | null | undefined): Triple | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text?.trim() ?? "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

const order = (a: Triple, b: Triple): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Compare two plain versions, as a sort does; undefined when either is not `major.minor.patch`. */
export function comparePlainVersions(a: string, b: string): number | undefined {
  const [x, y] = [triple(a), triple(b)];
  return x && y ? order(x, y) : undefined;
}

/** The version a call pins, without a leading `=`: `1.2.0` for `= 1.2.0`; null for none. */
export function pinnedVersion(version: string | null | undefined): string | null {
  return version?.trim().replace(/^=\s*/, "") || null;
}

/** The catalog's component and version a call pins, when the catalog lists them. */
export function calledVersion(catalog: ReleaseCatalog | undefined, engine: string, call: Pick<TemplateCall, "source" | "version">): { component?: CatalogComponent; version?: CatalogVersion } {
  const component = catalog && call.source ? findTemplateComponent(catalog, engine, call.source) : undefined;
  if (!component) return {};
  const pin = pinnedVersion(call.version);
  const version = pin ? component.versions.find((v) => v.version === pin) : undefined;
  return { component, ...(version ? { version } : {}) };
}

/**
 * The newest active version of a component above `pin`, or null: none is
 * newer, or the pin is no plain version. Under `signed` an unsigned version
 * is never the upgrade, as a request refuses it.
 */
export function upgradeOf(component: CatalogComponent | undefined, pin: string | null, require: TemplateRequire = "signed"): string | null {
  const at = triple(pin);
  if (!component || !at) return null;
  let best: { v: Triple; text: string } | undefined;
  for (const x of component.versions) {
    const v = x.status.state === "active" && attestedFor(x, require) ? triple(x.version) : undefined;
    if (v && order(v, at) > 0 && (!best || order(v, best.v) > 0)) best = { v, text: x.version! };
  }
  return best?.text ?? null;
}

/** One version's changelog entries, as the catalog keeps them. */
export interface VersionChangelog {
  version: string;
  entries: CatalogVersion["changelog"]["entries"];
}

/** The changelog of each version above `from` up to and including `to`, newest first. */
export function changelogBetween(component: CatalogComponent, from: string, to: string): VersionChangelog[] {
  const lo = triple(from);
  const hi = triple(to);
  if (!lo || !hi) return [];
  return component.versions
    .flatMap((x) => {
      const v = triple(x.version);
      return v && order(v, lo) > 0 && order(v, hi) <= 0 ? [{ x, v }] : [];
    })
    .sort((a, b) => order(b.v, a.v))
    .map(({ x }) => ({ version: x.version!, entries: x.changelog.entries }));
}
