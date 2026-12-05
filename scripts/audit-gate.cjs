#!/usr/bin/env node
/**
 * Dependency audit gate. Equivalent to `npm audit --audit-level=low`, except
 * for advisories listed below that have no patched release. An allowlisted
 * advisory still fails the gate if it reaches production dependencies, hits
 * another package, or its review date has passed.
 */
const { spawnSync } = require("child_process");

// Advisories that only reach build tooling and have no patched release compatible
// with the pinned tool. Each entry needs { id, packages, reviewBy, reason }.
function makeTarAdvisory(id) {
  return {
    id,
    packages: ["tar"],
    reviewBy: "2027-06-05",
    reason: "node-gyp 12 and app-builder-lib pin tar 7's streaming extract API; tar 8 rejects node-gyp's extract call. Build tooling only: the packaged app and production dependencies use tar 8.1.3."
  };
}
const ALLOWED_ADVISORIES = [
  makeTarAdvisory("GHSA-25mm-r35j-6hgm"),
  makeTarAdvisory("GHSA-mhqm-9wj8-w7r4"),
  makeTarAdvisory("GHSA-jmj2-9c5q-vw73"),
  makeTarAdvisory("GHSA-hqgx-p3r3-2cfg"),
  makeTarAdvisory("GHSA-gvrf-jx37-rjv5"),
  makeTarAdvisory("GHSA-6wwr-g865-f46r"),
  makeTarAdvisory("GHSA-4pf9-5fpx-xmr6"),
  makeTarAdvisory("GHSA-3wwj-8j6r-q339"),
  makeTarAdvisory("GHSA-98v3-7xjr-fg83"),
  makeTarAdvisory("GHSA-wpwg-r92p-fjjh"),
  makeTarAdvisory("GHSA-rgjp-p5j7-w36x"),
  makeTarAdvisory("GHSA-qv2w-fc3h-pm27"),
  makeTarAdvisory("GHSA-p96f-8xj2-g85p"),
  makeTarAdvisory("GHSA-mpg7-vg3p-wc3m"),
  makeTarAdvisory("GHSA-ffhw-4r4q-5cwv"),
  makeTarAdvisory("GHSA-7c32-79xj-j3jp"),
  makeTarAdvisory("GHSA-72fp-85cc-g945"),
  makeTarAdvisory("GHSA-ph3c-p786-j4rp"),
  makeTarAdvisory("GHSA-xm6h-2993-3ch9"),
  makeTarAdvisory("GHSA-9hmx-4f52-v64x"),
  makeTarAdvisory("GHSA-9239-v992-p74f")
];
const FAILING_SEVERITIES = new Set(["low", "moderate", "high", "critical"]);

function runAudit(extraArgs) {
  const result = spawnSync(`npm audit --json ${extraArgs.join(" ")}`.trim(), {
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
  let report;
  try {
    report = JSON.parse(result.stdout || "{}");
  } catch {
    throw new Error(`npm audit did not return JSON (exit ${result.status}): ${String(result.stderr || result.stdout).slice(0, 2000)}`);
  }
  if (report.error) {
    throw new Error(`npm audit failed: ${JSON.stringify(report.error).slice(0, 2000)}`);
  }
  return report;
}

function collectAdvisories(report) {
  const advisories = new Map();
  for (const vulnerability of Object.values(report.vulnerabilities || {})) {
    for (const via of vulnerability.via || []) {
      if (!via || typeof via !== "object") continue;
      if (!FAILING_SEVERITIES.has(String(via.severity))) continue;
      const id = String(via.url || "").split("/").pop() || String(via.source);
      const entry = advisories.get(id) || { id, title: via.title, severity: via.severity, packages: new Set() };
      entry.packages.add(String(via.name || vulnerability.name));
      advisories.set(id, entry);
    }
  }
  return advisories;
}

function main() {
  const today = new Date().toISOString().slice(0, 10);
  const allowedById = new Map(ALLOWED_ADVISORIES.map((entry) => [entry.id, entry]));
  const all = collectAdvisories(runAudit([]));
  const production = collectAdvisories(runAudit(["--omit=dev"]));
  const failures = [];

  for (const advisory of all.values()) {
    const allowed = allowedById.get(advisory.id);
    const label = `${advisory.id} (${advisory.severity}) in ${[...advisory.packages].join(", ")}: ${advisory.title}`;
    if (!allowed) {
      failures.push(label);
      continue;
    }
    if (today > allowed.reviewBy) {
      failures.push(`${label} — allowlist entry expired on ${allowed.reviewBy}; re-review it`);
    } else if ([...advisory.packages].some((name) => !allowed.packages.includes(name))) {
      failures.push(`${label} — affects packages outside the allowlist entry`);
    } else if (production.has(advisory.id)) {
      failures.push(`${label} — now reachable from production dependencies`);
    } else {
      console.log(`Allowed (dev-only, review by ${allowed.reviewBy}): ${label}\n  ${allowed.reason}`);
    }
  }

  if (failures.length > 0) {
    console.error(`Dependency audit failed:\n${failures.map((line) => `  - ${line}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Dependency audit passed (${all.size} advisories checked).`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
