#!/usr/bin/env node

const { pruneForeignNativeBinaries } = require("./native-binaries.cjs");

const ARCH_NAMES = { 0: "ia32", 1: "x64", 2: "armv7l", 3: "arm64", 4: "universal" };

// Signing is not done here: electron-builder embeds the ASAR integrity digest and
// flips fuses after afterPack, which would break a signature applied now. The
// ad-hoc seal for unsigned macOS builds lives in scripts/mac-sign.cjs instead.
module.exports = async function afterPack(context) {
  const arch = ARCH_NAMES[context.arch] || String(context.arch);
  // A universal app is merged from per-arch slices that were already pruned.
  if (arch === "universal") return;
  const resourcesDir = context.packager.getResourcesDir(context.appOutDir);
  const removed = pruneForeignNativeBinaries(resourcesDir, context.electronPlatformName === "mas" ? "darwin" : context.electronPlatformName, arch);
  if (removed.length) console.log(`  • removed ${removed.length} foreign native binaries (${context.electronPlatformName}-${arch})`);
};
