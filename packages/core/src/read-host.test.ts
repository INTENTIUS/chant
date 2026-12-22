import { afterAll, describe, expect, it } from "vitest";
import { memoryFs, treeOf } from "./read-host";
import { cleanScratch, scratchDir, writeFiles } from "./workspace/__fixtures__/contract-repo";
import { workingTree } from "./workspace/tree";

afterAll(cleanScratch);

const FILES = { "a/main.tf": "x", "a/modules/m/main.tf": "é", "b.tf": "z" };

describe("treeOf", () => {
  it("reads a folder as the working tree does", () => {
    const root = scratchDir("chant-read-host-");
    writeFiles(root, FILES);
    const disk = workingTree(root);
    const held = treeOf(memoryFs(Object.entries(FILES).map(([p, t]) => [`/picked/${p}`, t] as const)), "/picked");
    const byName = (l: { name: string; type: string }[] | undefined) => l?.sort((x, y) => (x.name < y.name ? -1 : 1));
    for (const path of ["", "a", "a/modules/m", "a/main.tf", "b.tf", "nope", "nope/x"]) {
      expect(held.stat(path), path).toBe(disk.stat(path));
      expect(byName(held.list(path)), path).toEqual(byName(disk.list(path)));
    }
    for (const path of Object.keys(FILES)) {
      expect(held.read(path)).toBe(disk.read(path));
      expect([...held.bytes!(path)]).toEqual([...disk.bytes!(path)]);
    }
    expect(() => held.read("nope")).toThrow(/ENOENT/);
  });

  it("gives no bytes for a file that was not UTF-8 text", () => {
    const text = new TextDecoder().decode(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]));
    expect(() => treeOf(memoryFs({ "/p/cover.png": text }), "/p").bytes!("cover.png")).toThrow(/not UTF-8/);
  });
});
