import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const { foreignBinaries, pruneForeignNativeBinaries } = createRequire(import.meta.url)("./native-binaries.cjs");

const SQLITE = ["darwin-arm64.node", "darwin-x64.node", "linux-arm64.node", "linux-x64.node", "linuxmusl-arm64.node", "linuxmusl-x64.node", "win32-arm64.node", "win32-x64.node"];
const ZIP = ["index.darwin-universal.node", "index.linux-arm-gnueabihf.node", "index.linux-arm64-gnu.node", "index.linux-arm64-musl.node", "index.linux-ia32-gnu.node", "index.linux-x64-gnu.node", "index.linux-x64-musl.node", "index.win32-arm64-msvc.node", "index.win32-x64-msvc.node"];
const kept = (index: number, entries: string[], platform: string, arch: string) => {
  const foreign = new Set(foreignBinaries(index, entries, platform, arch));
  return entries.filter((name) => !foreign.has(name));
};

describe("native binary pruning", () => {
  it("keeps only the binary each target loads", () => {
    expect(kept(0, SQLITE, "darwin", "arm64")).toEqual(["darwin-arm64.node"]);
    expect(kept(0, SQLITE, "win32", "x64")).toEqual(["win32-x64.node"]);
    expect(kept(0, SQLITE, "linux", "x64")).toEqual(["linux-x64.node", "linuxmusl-x64.node"]);
    expect(kept(1, ZIP, "darwin", "x64")).toEqual(["index.darwin-universal.node"]);
    expect(kept(1, ZIP, "win32", "x64")).toEqual(["index.win32-x64-msvc.node"]);
    expect(kept(1, ZIP, "linux", "x64")).toEqual(["index.linux-x64-gnu.node", "index.linux-x64-musl.node"]);
  });

  it("prunes an unpacked tree and refuses to leave a package without its binary", () => {
    const root = mkdtempSync(join(tmpdir(), "vellium-prune-"));
    const sqlite = join(root, "app.asar.unpacked", "node_modules", "better-sqlite3", "prebuilds");
    mkdirSync(sqlite, { recursive: true });
    for (const name of SQLITE) writeFileSync(join(sqlite, name), "");
    expect(pruneForeignNativeBinaries(root, "darwin", "arm64")).toHaveLength(7);
    expect(readdirSync(sqlite)).toEqual(["darwin-arm64.node"]);
    expect(() => pruneForeignNativeBinaries(root, "win32", "x64")).toThrow(/refusing/);
    expect(readdirSync(sqlite)).toEqual(["darwin-arm64.node"]);
  });
});
