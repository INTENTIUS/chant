import { describe, expect, test } from "vitest";
import type { AuditLine } from "../report-store";
import { auditRecordTable, chantQueryArgv, parseProductQuery, readProductTable, type ProductQuery, type ProductTable } from "./query";

const table = (over: Partial<Extract<ProductQuery, { form: "table" }>>): Extract<ProductQuery, { form: "table" }> => ({ form: "table", table: "changes", where: [], rest: [], ...over });

describe("parseProductQuery", () => {
  test("reads a table and its filters, and leaves the product's flags", () => {
    expect(parseProductQuery(["gates", "--where", "op=apply", "--where=gate=wave-1", "--since", "7d", "--json", "--bucket", "s3://b"], { valueFlags: ["--bucket"] })).toEqual({
      form: "table",
      table: "gates",
      where: ["op=apply", "gate=wave-1"],
      since: "7d",
      rest: ["--json", "--bucket", "s3://b"],
    });
    expect(parseProductQuery(["--config", "x.yml", "runs"], { valueFlags: ["--config"] })).toMatchObject({ table: "runs", rest: ["--config", "x.yml"] });
  });

  test("reads a statement behind --sql", () => {
    expect(parseProductQuery(["--sql", "SELECT * FROM gates", "--json"])).toEqual({ form: "sql", sql: "SELECT * FROM gates", rest: ["--json"] });
    expect(parseProductQuery(["--sql", "-- every gate\nSELECT 1"])).toMatchObject({ form: "sql" });
  });

  test("refuses a line that is neither, or both", () => {
    const why = (...args: string[]) => (parseProductQuery(args) as { error: string }).error;
    expect(why()).toContain("takes a table");
    expect(why("gates", "runs")).toContain("one table");
    expect(why("gates", "--sql", "SELECT 1")).toContain("both");
    expect(why("--sql", "SELECT 1", "--since", "7d")).toContain("--since filters a table");
    expect(why("--sql", " ")).toContain("takes a statement");
    expect(why("gates", "--where")).toBe("--where takes a value");
    expect(why("SELECT * FROM gates")).toContain("--sql");
  });
});

test("chant runs a table as its ledger read and a statement as its query", () => {
  const read = (line: string[], o = {}) => chantQueryArgv(parseProductQuery(line) as ProductQuery, o);
  expect(read(["gates", "--where", "op=up", "--since", "7d", "--at", "abc"], { members: ["shop"], json: true })).toEqual(["ledger", "gates", "--where", "op=up", "--since", "7d", "--at", "abc", "--member", "shop", "--json"]);
  expect(read(["--sql", "SELECT 1"])).toEqual(["query", "SELECT 1"]);
});

describe("readProductTable", () => {
  let reads = 0;
  const changes: ProductTable = {
    fields: { address: "text", wave: "number", finished: "time" },
    time: "finished",
    rows: () => {
      reads++;
      return [
        { address: "a.b", wave: 1, finished: "2026-12-01T00:00:00Z" },
        { address: "c.d", wave: 2, finished: "2026-12-20T00:00:00Z" },
      ];
    },
  };
  const options = { ledgers: () => [], tables: { changes, edges: { fields: { root: "text" as const }, rows: () => [] } }, now: new Date("2026-12-22T00:00:00Z") };

  test("filters a product's own table as chant filters the ledger's", async () => {
    expect(await readProductTable(table({ where: ["wave>1"], since: "7d" }), options)).toEqual({
      source: "product",
      table: "changes",
      columns: ["address", "wave", "finished"],
      at: null,
      filter: { where: ["wave>1"], since: "2026-12-15T00:00:00.000Z" },
      total: 2,
      rows: [{ address: "c.d", wave: 2, finished: "2026-12-20T00:00:00Z" }],
      malformed: 0,
    });
  });

  test("reads the stored audit record as the table audit", async () => {
    const line = (id: string, kind: "approved" | "applied", at: string): AuditLine => ({ schema: "chant.audit/v1", product: "acme", id, kind, project: "shop", at, who: "alice", what: "wave-1", digest: null, result: "sealed", evidence: { source: "ledger" }, detail: { op: "up" } });
    const audit = auditRecordTable(() => [line("1", "approved", "2026-12-01T00:00:00Z"), line("2", "applied", "2026-12-20T00:00:00Z")]);
    const got = await readProductTable(table({ table: "audit", since: "2026-12-10", where: ["kind=applied", "detail.op=up"] }), { ...options, tables: { audit } });
    expect(got).toMatchObject({ source: "product", table: "audit", total: 2, rows: [{ id: "2", who: "alice", source: "ledger" }] });
  });

  test("reads a ledger table through chant", async () => {
    expect(await readProductTable(table({ table: "gates" }), options)).toMatchObject({ source: "ledger", table: "gates", total: 0, rows: [] });
  });

  test("a bad table or filter is refused before a row is read", async () => {
    reads = 0;
    const why = async (q: Parameters<typeof table>[0]) => ((await readProductTable(table(q), options)) as { error: { code: string } }).error.code;
    expect(await why({ table: "nope" })).toBe("table-unknown");
    expect(await why({ where: ["colour=red"] })).toBe("filter-invalid");
    expect(await why({ at: "abc" })).toBe("filter-invalid");
    expect(await why({ table: "edges", since: "7d" })).toBe("filter-invalid");
    expect(reads).toBe(0);
  });
});
