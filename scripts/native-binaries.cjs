"use strict";

const fs = require("node:fs");
const path = require("node:path");

/**
 * Native addons that ship prebuilt binaries for every platform. Only the file the
 * packaged app can load on its own platform/arch is kept; the rest is dead weight.
 * better-sqlite3 loads prebuilds/<platform>-<arch>.node (N-API, so the same file
 * works in Electron); @electron-internal/extract-zip picks index.<target>.node.
 */
const PACKAGES = [
  {
    dir: ["better-sqlite3", "prebuilds"],
    keep: (platform, arch) => platform === "linux"
      ? [`linux-${arch}.node`, `linuxmusl-${arch}.node`]
      : [`${platform}-${arch}.node`]
  },
  {
    dir: ["@electron-internal", "extract-zip"],
    keep: (platform, arch) => platform === "darwin"
      ? ["index.darwin-universal.node", `index.darwin-${arch}.node`]
      : platform === "win32"
        ? [`index.win32-${arch}-msvc.node`]
        : [`index.linux-${arch}-gnu.node`, `index.linux-${arch}-musl.node`]
  }
];

/** Files in `entries` (names in one package dir) that the given platform/arch never loads. */
function foreignBinaries(packageIndex, entries, platform, arch) {
  const keep = new Set(PACKAGES[packageIndex].keep(platform, arch));
  return entries.filter((name) => name.endsWith(".node") && !keep.has(name));
}

/** Removes foreign binaries under `<resourcesDir>/app.asar.unpacked/node_modules`. Returns removed paths. */
function pruneForeignNativeBinaries(resourcesDir, platform, arch) {
  const removed = [];
  const modulesDir = path.join(resourcesDir, "app.asar.unpacked", "node_modules");
  PACKAGES.forEach((pkg, index) => {
    const dir = path.join(modulesDir, ...pkg.dir);
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir);
    const kept = entries.filter((name) => name.endsWith(".node") && !foreignBinaries(index, [name], platform, arch).length);
    if (!kept.length) {
      throw new Error(`No ${platform}-${arch} native binary in ${dir}; refusing to prune it`);
    }
    for (const name of foreignBinaries(index, entries, platform, arch)) {
      fs.rmSync(path.join(dir, name));
      removed.push(path.join(...pkg.dir, name));
    }
  });
  return removed;
}

module.exports = { foreignBinaries, pruneForeignNativeBinaries };
