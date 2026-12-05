/* In-flight work is process-local: a restart cannot revive a stale model result. */
export interface WorkScope { chatId: string; branchId?: string; characterId?: string }
interface Work { scope: WorkScope; kind: "background" | "context"; controller: AbortController; done: Promise<void> }
const work = new Set<Work>();
let foreground = 0;
const idleListeners = new Set<() => void>();

export function abortError(): Error {
  return new DOMException("Character Engine work was superseded", "AbortError");
}

export function registerEngineWork(scope: WorkScope, parentSignal?: AbortSignal, kind: Work["kind"] = "background") {
  const controller = new AbortController();
  let resolve!: () => void;
  const entry: Work = { scope, kind, controller, done: new Promise<void>((done) => { resolve = done; }) };
  const abort = () => controller.abort();
  if (parentSignal?.aborted) abort();
  else parentSignal?.addEventListener("abort", abort, { once: true });
  work.add(entry);
  return {
    signal: controller.signal,
    controller,
    isCurrent: () => !controller.signal.aborted,
    finish() {
      parentSignal?.removeEventListener("abort", abort);
      work.delete(entry);
      resolve();
    }
  };
}

export function invalidateEngineWork(scope: Partial<WorkScope> = {}) {
  for (const entry of work) {
    if (scope.chatId && scope.chatId !== entry.scope.chatId) continue;
    if (scope.branchId && scope.branchId !== entry.scope.branchId) continue;
    // Branch jobs cover all participants; a character change must cancel them too.
    if (scope.characterId && entry.scope.characterId && scope.characterId !== entry.scope.characterId) continue;
    entry.controller.abort();
  }
}

export async function waitForForeground(signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw abortError();
  if (!foreground) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => { idleListeners.delete(idle); signal.removeEventListener("abort", abort); };
    const idle = () => { cleanup(); resolve(); };
    const abort = () => { cleanup(); reject(abortError()); };
    idleListeners.add(idle);
    signal.addEventListener("abort", abort, { once: true });
  });
  if (signal.aborted) throw abortError();
}

/** Main inference takes priority; wait for cancellation to settle before using the GPU. */
export async function beginForegroundGeneration(): Promise<() => void> {
  foreground += 1;
  const pending = [...work].filter((entry) => entry.kind === "background");
  for (const entry of pending) entry.controller.abort();
  await Promise.all(pending.map((entry) => entry.done));
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    foreground -= 1;
    if (!foreground) for (const idle of [...idleListeners]) idle();
  };
}

let helperTail: Promise<void> = Promise.resolve();
/** All helper requests, including pre-analysis, share one bounded inference lane. */
export async function acquireHelperSlot(signal: AbortSignal): Promise<() => void> {
  if (signal.aborted) throw abortError();
  const previous = helperTail;
  let release!: () => void;
  const slot = new Promise<void>((resolve) => { release = resolve; });
  helperTail = previous.then(() => slot);
  let abort!: () => void;
  try {
    await Promise.race([previous, new Promise<never>((_, reject) => {
      abort = () => reject(abortError());
      signal.addEventListener("abort", abort, { once: true });
    })]);
    if (signal.aborted) throw abortError();
    return release;
  } catch (error) {
    release();
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
