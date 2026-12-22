import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex, sha256HexPure } from "./sha256";

const node = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

describe("sha256", () => {
  it("equals node:crypto on text, at every length around a block edge", () => {
    const texts = ["", "abc", "infra/a very long directory/with-é-and-漢字/😀", "a\0b\0", ...[54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000].map((n) => "x".repeat(n))];
    for (const t of texts) {
      expect(sha256HexPure(t), `${t.length}`).toBe(node(t));
      expect(sha256Hex(t), `${t.length}`).toBe(node(t));
    }
  });

  it("equals node:crypto on bytes", () => {
    const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31 + (i >>> 3)) & 0xff);
    expect(sha256HexPure(bytes)).toBe(node(bytes));
  });
});
