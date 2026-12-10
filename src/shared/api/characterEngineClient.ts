import type {
  CeBelief,
  CeCharacterProfile,
  CeEvent,
  CeGoal,
  CeInspectorPayload,
  CeMemory,
  CeMemoryQuery,
  CeRelationshipVector,
  CeRetrievalTrace,
  CeRunSummary,
  CeSessionConfig,
  CeSessionOverview,
  CeSubsystem,
  CeEmotionVector
} from "../types/characterEngine";
import { del as deleteRequest, get, patchReq as patchRequest, post as postRequest, put as putRequest } from "./core";

const enc = encodeURIComponent;
const BASE = "/character-engine";

async function notifyChange<T>(result: Promise<T>): Promise<T> {
  const value = await result;
  window.dispatchEvent(new Event("character-engine-changed"));
  return value;
}

const patchReq = <T>(...args: Parameters<typeof patchRequest>) => notifyChange(patchRequest<T>(...args));
const post = <T>(...args: Parameters<typeof postRequest>) => notifyChange(postRequest<T>(...args));
const put = <T>(...args: Parameters<typeof putRequest>) => notifyChange(putRequest<T>(...args));
const del = <T>(...args: Parameters<typeof deleteRequest>) => notifyChange(deleteRequest<T>(...args));

function branchQuery(branchId?: string | null) {
  return branchId ? `?branchId=${enc(branchId)}` : "";
}

function chatPath(chatId: string, characterId?: string) {
  return `${BASE}/chats/${enc(chatId)}${characterId ? `/characters/${enc(characterId)}` : ""}`;
}

function memoryQuery(branchId: string | null | undefined, query: CeMemoryQuery) {
  const params = new URLSearchParams();
  if (branchId) params.set("branchId", branchId);
  if (query.q) params.set("q", query.q);
  if (query.type) params.set("type", query.type);
  if (query.status) params.set("status", query.status);
  if (query.pinned) params.set("pinned", "true");
  if (query.limit) params.set("limit", String(query.limit));
  if (query.offset) params.set("offset", String(query.offset));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export type CeSessionPatch = Partial<Pick<CeSessionConfig, "enabled" | "mode" | "lightRp" | "subsystems" | "absentCharacterIds">> & { analyzeHistory?: boolean };
export type CeManualStatePatch = {
  emotions?: Partial<CeEmotionVector>;
  relationship?: { target: string; name?: string; values: Partial<CeRelationshipVector> };
};

export const characterEngineClient = {
  ceGetProfile: (characterId: string) =>
    get<CeCharacterProfile>(`${BASE}/characters/${enc(characterId)}/profile`),
  cePatchProfile: (characterId: string, patch: Partial<CeCharacterProfile>) =>
    patchReq<CeCharacterProfile>(`${BASE}/characters/${enc(characterId)}/profile`, patch),

  ceOverview: (chatId: string, branchId?: string | null) =>
    get<CeSessionOverview>(`${chatPath(chatId)}/overview${branchQuery(branchId)}`),
  cePatchSession: (chatId: string, branchId: string | null | undefined, patch: CeSessionPatch) =>
    patchReq<CeSessionOverview>(`${chatPath(chatId)}/session`, { ...patch, branchId }),
  ceAnalyze: (chatId: string, branchId: string | null | undefined, options: { backfill?: boolean; wait?: boolean } = {}) =>
    post<CeSessionOverview>(`${chatPath(chatId)}/analyze`, { branchId, ...options }),
  ceCancel: (chatId: string, branchId?: string | null) =>
    post<{ ok: boolean }>(`${chatPath(chatId)}/cancel`, { branchId }),
  ceRebuild: (chatId: string, branchId: string | null | undefined, fromMessageId: string) =>
    post<CeSessionOverview>(`${chatPath(chatId)}/rebuild`, { branchId, fromMessageId }),
  ceRuns: (chatId: string, branchId?: string | null) =>
    get<CeRunSummary[]>(`${chatPath(chatId)}/runs${branchQuery(branchId)}`),
  ceRetrievals: (chatId: string, branchId?: string | null) =>
    get<CeRetrievalTrace[]>(`${chatPath(chatId)}/retrievals${branchQuery(branchId)}`),

  ceInspector: (chatId: string, branchId: string | null | undefined, characterId: string) =>
    get<CeInspectorPayload>(`${chatPath(chatId, characterId)}${branchQuery(branchId)}`),
  ceMemories: (chatId: string, branchId: string | null | undefined, characterId: string, query: CeMemoryQuery = {}) =>
    get<{ items: CeMemory[]; total: number }>(`${chatPath(chatId, characterId)}/memories${memoryQuery(branchId, query)}`),
  ceCreateMemory: (chatId: string, branchId: string | null | undefined, characterId: string, memory: Partial<CeMemory>) =>
    post<CeMemory>(`${chatPath(chatId, characterId)}/memories`, { ...memory, branchId }),
  ceCreateBelief: (chatId: string, branchId: string | null | undefined, characterId: string, belief: Partial<CeBelief>) =>
    post<{ id: string }>(`${chatPath(chatId, characterId)}/beliefs`, { ...belief, branchId }),
  ceCreateGoal: (chatId: string, branchId: string | null | undefined, characterId: string, goal: Partial<CeGoal>) =>
    post<{ id: string }>(`${chatPath(chatId, characterId)}/goals`, { ...goal, branchId }),
  ceSetState: (chatId: string, branchId: string | null | undefined, characterId: string, patch: CeManualStatePatch) =>
    post<CeInspectorPayload>(`${chatPath(chatId, characterId)}/state`, { ...patch, branchId }),
  ceSetFrozen: (chatId: string, branchId: string | null | undefined, characterId: string, keys: string[]) =>
    put<CeInspectorPayload>(`${chatPath(chatId, characterId)}/frozen`, { keys, branchId }),
  ceResetSubsystem: (chatId: string, branchId: string | null | undefined, characterId: string, subsystem: CeSubsystem) =>
    post<CeInspectorPayload>(`${chatPath(chatId, characterId)}/reset`, { subsystem, branchId }),

  cePatchMemory: (id: string, patch: Partial<CeMemory>) => patchReq<CeMemory>(`${BASE}/memories/${enc(id)}`, patch),
  ceDeleteMemory: (id: string) => del<{ ok: boolean }>(`${BASE}/memories/${enc(id)}`),
  cePatchBelief: (id: string, patch: Partial<CeBelief>) => patchReq<{ ok: boolean }>(`${BASE}/beliefs/${enc(id)}`, patch),
  ceDeleteBelief: (id: string) => del<{ ok: boolean }>(`${BASE}/beliefs/${enc(id)}`),
  cePatchGoal: (id: string, patch: Partial<CeGoal>) => patchReq<{ ok: boolean }>(`${BASE}/goals/${enc(id)}`, patch),
  ceDeleteGoal: (id: string) => del<{ ok: boolean }>(`${BASE}/goals/${enc(id)}`),
  ceRevertEvent: (id: string, reverted: boolean) => post<CeEvent>(`${BASE}/events/${enc(id)}/revert`, { reverted })
};
