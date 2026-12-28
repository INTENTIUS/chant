/**
 * `<product> query`, one command for every CI product: a table and filters,
 * `query <table> --where <field><op><value>`, or one SQL statement with
 * `query --sql "<statement>"`. `rewriteProductArgv` (`./contract`) reads the
 * older `query "<statement>"` as the second.
 *
 * {@link parseProductQuery} reads the arguments. A product whose rows are all
 * on the ledger hands the result to chant with {@link chantQueryArgv}. One
 * that keeps rows elsewhere too, such as in its reports bucket, reads any
 * table with {@link readProductTable}: a ledger table as `chant ledger` reads
 * it, its own table under the same filters.
 */

import { LEDGER_TABLES, readLedgerTable, type LedgerReadErrorCode, type LedgerRow } from "../lifecycle/ledger-read";
import type { QueryLedger } from "../lifecycle/query";
import { FilterError, matchesWhere, parseSince, parseWhere, type FilterFields } from "../read-filter";
import type { AuditLine } from "../report-store";
import { isSqlStatement } from "./contract";

/** What a `query` line asks for. `rest` holds the flags that are the product's to read. */
export type ProductQuery =
  | { form: "table"; table: string; where: string[]; since?: string; at?: string; rest: string[] }
  | { form: "sql"; sql: string; rest: string[] };

export interface ParseProductQueryOptions {
  /** The product's own flags that take a value, such as `--config` and `--bucket`. Any other flag is a switch. */
  valueFlags?: readonly string[];
}

/** The arguments after `query`, or why they are not a query. */
export function parseProductQuery(args: readonly string[], options: ParseProductQueryOptions = {}): ProductQuery | { error: string } {
  const own = ["--where", "--since", "--at", "--sql"];
  const given = new Map<string, string[]>();
  const rest: string[] = [];
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) {
      words.push(a);
      continue;
    }
    const cut = a.indexOf("=");
    const flag = cut < 0 ? a : a.slice(0, cut);
    const takes = own.includes(flag) || options.valueFlags?.includes(flag) === true;
    const v = !takes ? undefined : cut < 0 ? args[++i] : a.slice(cut + 1);
    // An SQL statement may start with a comment, so only a missing one is refused.
    if (takes && (v === undefined || (cut < 0 && flag !== "--sql" && v.startsWith("--")))) return { error: `${flag} takes a value` };
    if (own.includes(flag)) given.set(flag, [...(given.get(flag) ?? []), v!]);
    else rest.push(...(cut < 0 && takes ? [a, v!] : [a]));
  }
  const last = (flag: string): string | undefined => given.get(flag)?.at(-1);
  const sql = last("--sql");
  if (sql !== undefined) {
    const filters = ["--where", "--since", "--at"].filter((f) => given.has(f));
    if (filters.length > 0) return { error: `${filters.join(" and ")} ${filters.length === 1 ? "filters" : "filter"} a table; put the condition in the --sql statement` };
    if (words.length > 0) return { error: `query takes a table or --sql, and this line has both: ${words.join(" ")}` };
    if (sql.trim() === "") return { error: '--sql takes a statement, such as --sql "SELECT * FROM gates"' };
    return { form: "sql", sql, rest };
  }
  if (words.length === 0) return { error: "query takes a table, such as query gates --where op=apply, or --sql with a statement" };
  if (words.length > 1) return { error: `query reads one table, and this line names ${words.join(", ")}` };
  if (isSqlStatement(words[0]!)) return { error: "query takes a statement with --sql" };
  const since = last("--since");
  const at = last("--at");
  return { form: "table", table: words[0]!, where: given.get("--where") ?? [], ...(since !== undefined ? { since } : {}), ...(at !== undefined ? { at } : {}), rest };
}

/** The line chant runs for `q`: `chant ledger` for a table, `chant query` for a statement. */
export function chantQueryArgv(q: ProductQuery, options: { members?: readonly string[]; json?: boolean } = {}): string[] {
  const more = [...(options.members ?? []).flatMap((m) => ["--member", m]), ...(options.json ? ["--json"] : [])];
  if (q.form === "sql") return ["query", q.sql, ...more];
  return ["ledger", q.table, ...q.where.flatMap((w) => ["--where", w]), ...(q.since !== undefined ? ["--since", q.since] : []), ...(q.at !== undefined ? ["--at", q.at] : []), ...more];
}

/** A table a product keeps outside the ledger. */
export interface ProductTable {
  /** The columns, in the order they print, with the type `--where` reads each as. */
  fields: FilterFields;
  /** The column `--since` compares. Absent: the table has no time. */
  time?: string;
  /** Every row. Called once the filters are known to be good. */
  rows(): readonly LedgerRow[] | Promise<readonly LedgerRow[]>;
}

/**
 * The table `audit` of `query audit`: the stored audit record, one row per
 * line of `audit.jsonl`, as `readAuditRecord` (`../report-store`) reads it.
 * `audit record` writes it.
 */
export function auditRecordTable(read: () => readonly AuditLine[] | Promise<readonly AuditLine[]>): ProductTable {
  return {
    fields: { id: "text", kind: "text", project: "text", environment: "text", at: "time", who: "text", what: "text", digest: "text", result: "text", source: "text", detail: "json" },
    time: "at",
    rows: async () =>
      (await read()).map((l): LedgerRow => ({ id: l.id, kind: l.kind, project: l.project, environment: l.environment ?? null, at: l.at, who: l.who, what: l.what, digest: l.digest, result: l.result, source: l.evidence?.source ?? null, detail: l.detail ?? null })),
  };
}

export interface ReadProductTableOptions {
  /** The ledgers a ledger table is read from, at `at` when the line gives it. */
  ledgers(at?: string): readonly QueryLedger[] | Promise<readonly QueryLedger[]>;
  /** The product's own tables, by name. */
  tables?: Readonly<Record<string, ProductTable>>;
  now?: Date;
}

/** One table's rows, with the fields `chant ledger --json` prints. */
export interface ProductTableRead {
  source: "ledger" | "product";
  table: string;
  columns: string[];
  at: string | null;
  filter: { where: string[]; since: string | null };
  /** Rows in the table before the filter. */
  total: number;
  rows: LedgerRow[];
  /** What could not be read, left out. */
  malformed: number;
}

/** Reads one table and filters it. A bad table or filter is an error before anything is read. */
export async function readProductTable(q: Extract<ProductQuery, { form: "table" }>, options: ReadProductTableOptions): Promise<ProductTableRead | { error: { code: LedgerReadErrorCode; message: string } }> {
  const fail = (code: LedgerReadErrorCode, message: string) => ({ error: { code, message } });
  const own = Object.entries(options.tables ?? {}).find(([name]) => name === q.table)?.[1];
  if (!own) {
    if (!(LEDGER_TABLES as readonly string[]).includes(q.table)) return fail("table-unknown", `no table ${JSON.stringify(q.table)}; the tables are ${[...LEDGER_TABLES, ...Object.keys(options.tables ?? {})].join(", ")}`);
    const doc = await readLedgerTable(q.table, async () => options.ledgers(q.at), { where: q.where, ...(q.since !== undefined ? { since: q.since } : {}), at: q.at ?? null, ...(options.now ? { now: options.now } : {}) });
    if ("error" in doc) return { error: doc.error };
    const { table, columns, at, filter, total, rows, malformed } = doc;
    return { source: "ledger", table, columns, at, filter, total, rows, malformed };
  }
  if (q.at !== undefined) return fail("filter-invalid", `--at reads a commit of chant/lifecycle, and ${q.table} is kept elsewhere`);
  let clauses;
  let since: string | null = null;
  try {
    clauses = parseWhere(q.where, own.fields, options.now);
    if (q.since !== undefined) {
      if (own.time === undefined) throw new FilterError(`--since: ${q.table} has no time column; filter it with --where`);
      since = parseSince(q.since, options.now);
    }
  } catch (e) {
    if (e instanceof FilterError) return fail("filter-invalid", e.message);
    throw e;
  }
  const all = await own.rows();
  const from = since === null ? undefined : Date.parse(since);
  const rows = all.filter((r) => {
    const t = own.time === undefined ? undefined : r[own.time];
    return (from === undefined || (typeof t === "string" && Date.parse(t) >= from)) && matchesWhere(r, clauses);
  });
  return { source: "product", table: q.table, columns: Object.keys(own.fields), at: null, filter: { where: [...q.where], since }, total: all.length, rows, malformed: 0 };
}
