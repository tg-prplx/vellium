#!/usr/bin/env node

const { spawnSync } = require("node:child_process");

/**
 * Custom mac.sign: electron-builder calls it last, after the ASAR integrity digest
 * and fuses, and also when no certificate is available.
 * - With an Apple identity, sign normally through @electron/osx-sign.
 * - Without one, seal the bundle ad hoc so macOS can tie Local Network privacy to
 *   Vellium instead of an unbound Electron executable, and so the modified
 *   framework/executable still carry a valid signature.
 */
module.exports = async function sign(options) {
  if (options.identity) {
    const { sign: osxSign } = await import("@electron/osx-sign");
    return osxSign(options);
  }
  const result = spawnSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", options.app], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`Failed to ad-hoc sign ${options.app}: ${`${result.stdout || ""}\n${result.stderr || ""}`.trim()}`);
  }
};
