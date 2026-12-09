import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { ManagedBackendManager } from "./managedBackends";

function managedProcess() {
  const child = Object.assign(new EventEmitter(), {
    killed: false, exitCode: null as number | null, signalCode: null as string | null,
    kill: vi.fn((_signal: string) => { child.killed = true; return true; })
  });
  const manager = new ManagedBackendManager();
  // Simulate only the manager-owned process. No OS process or user app is touched.
  (manager as unknown as { states: Map<string, unknown> }).states.set("local", {
    config: { id: "local" }, child, pollTimer: null, startDeadline: null,
    runtime: { backendId: "local", status: "running", models: [] }, logs: []
  });
  return { child, manager };
}

afterEach(() => vi.useRealTimers());

it("waits for process closure before replacing its files", async () => {
  vi.useFakeTimers();
  const { child, manager } = managedProcess();
  let complete = false;
  const stopped = manager.stopAndWait("local").then(() => { complete = true; });
  await vi.advanceTimersByTimeAsync(100);
  expect(child.kill).toHaveBeenCalledWith("SIGTERM");
  expect(complete).toBe(false);
  child.emit("close", 0);
  await stopped;
  expect(complete).toBe(true);
});

it("forces a stuck process even after ChildProcess.killed becomes true", async () => {
  vi.useFakeTimers();
  const { child, manager } = managedProcess();
  const stopped = manager.stopAndWait("local");
  await vi.advanceTimersByTimeAsync(3_000);
  expect(child.killed).toBe(true);
  expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  child.emit("close", null, "SIGKILL");
  await stopped;
});

it("refuses promotion if the owned process still has not stopped", async () => {
  vi.useFakeTimers();
  const { manager } = managedProcess();
  const stopped = expect(manager.stopAndWait("local")).rejects.toThrow("installation was preserved");
  await vi.advanceTimersByTimeAsync(5_000);
  await stopped;
});

it("waits for a real disposable Node process to exit", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "pipe" });
  const manager = new ManagedBackendManager();
  (manager as unknown as { states: Map<string, unknown> }).states.set("fixture", {
    config: { id: "fixture" }, child, pollTimer: null, startDeadline: null,
    runtime: { backendId: "fixture", status: "running", models: [] }, logs: []
  });
  try {
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    await manager.stopAndWait("fixture");
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }
});

it("force-kills a stuck process from stop() after ChildProcess.killed becomes true", async () => {
  vi.useFakeTimers();
  const { child, manager } = managedProcess();
  await manager.stop("local");
  expect(child.kill).toHaveBeenCalledWith("SIGTERM");
  expect(child.killed).toBe(true);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(child.kill).toHaveBeenCalledWith("SIGKILL");
});

function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitUntilGone(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !isAlive(pid);
}

/** Starts a disposable Node parent that spawns a SIGTERM-ignoring grandchild. */
async function spawnTree(parentIgnoresTerm: boolean) {
  const parentScript = `
    const { spawn } = require("node:child_process");
    ${parentIgnoresTerm ? 'process.on("SIGTERM", () => {});' : ""}
    const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});console.log('ready');setInterval(()=>{},1000)"], { stdio: ["ignore", "pipe", "ignore"] });
    // Publish the PID only after the grandchild has installed its signal handler.
    child.stdout.once("data", () => console.log(child.pid));
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ["-e", parentScript], { stdio: ["ignore", "pipe", "ignore"] });
  const manager = new ManagedBackendManager();
  (manager as unknown as { states: Map<string, unknown> }).states.set("tree", {
    config: { id: "tree" }, child, pollTimer: null, startDeadline: null,
    runtime: { backendId: "tree", status: "running", models: [] }, logs: []
  });
  const grandchild = await new Promise<number>((resolve, reject) => {
    let buffer = "";
    child.stdout!.on("data", (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/^(\d+)\s/);
      if (match) resolve(Number(match[1]));
    });
    child.once("error", reject);
  });
  const cleanup = () => {
    for (const pid of [child.pid, grandchild]) {
      if (pid) try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
    }
  };
  return { child, grandchild, manager, cleanup };
}

it.skipIf(process.platform === "win32")("kills a SIGTERM-ignoring managed process tree on quit", async () => {
  const { child, grandchild, manager, cleanup } = await spawnTree(true);
  try {
    await manager.stopAllAndWait();
    expect(await waitUntilGone(child.pid!, 1_000)).toBe(true);
    expect(await waitUntilGone(grandchild, 1_000)).toBe(true);
  } finally { cleanup(); }
}, 12_000);

it.skipIf(process.platform === "win32")("still kills a descendant orphaned when its parent exits on SIGTERM", async () => {
  const { child, grandchild, manager, cleanup } = await spawnTree(false);
  try {
    await manager.stop("tree");
    expect(await waitUntilGone(child.pid!, 1_000)).toBe(true);
    // The grandchild ignores SIGTERM and is reparented; only the remembered SIGKILL reaches it.
    expect(isAlive(grandchild)).toBe(true);
    expect(await waitUntilGone(grandchild, 5_000)).toBe(true);
  } finally { cleanup(); }
}, 12_000);
