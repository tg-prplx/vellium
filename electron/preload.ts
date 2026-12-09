import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ManagedBackendConfig, ManagedBackendLogEntry, ManagedBackendRuntimeState } from "../src/shared/types/contracts";
import type { LocalModelCatalog, LocalModelComponentId, LocalModelInstallRequest, LocalModelInstallResult, LocalModelProgress } from "../src/shared/types/localModels";
import type { LlamaCppDiscoveryResult, LlamaCppPickedFile } from "../src/shared/types/llamaCpp";

contextBridge.exposeInMainWorld("electronAPI", {
  minimize: () => ipcRenderer.invoke("window:minimize"),
  maximize: () => ipcRenderer.invoke("window:maximize"),
  close: () => ipcRenderer.invoke("window:close"),
  isMaximized: () => ipcRenderer.invoke("window:isMaximized"),
  getPlatform: () => ipcRenderer.invoke("window:getPlatform"),
  setZoomFactor: (factor: number) => ipcRenderer.invoke("window:setZoomFactor", factor) as Promise<number>,
  requestLiveMicrophonePermission: () => ipcRenderer.invoke("live:microphone-permission") as Promise<{ granted: boolean; status: string }>,
  captureLiveScreenContext: () =>
    ipcRenderer.invoke("live:screen-context") as Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; error?: string }>,
  saveFile: (filename: string, base64Data: string) => ipcRenderer.invoke("file:save", { filename, base64Data }),
  openExternal: (url: string) => ipcRenderer.invoke("shell:openExternal", url),
  relaunchApp: () => ipcRenderer.invoke("app:relaunch") as Promise<{ ok: boolean }>,
  showDesktopPet: (config?: unknown) => ipcRenderer.invoke("desktop-pet:show", config) as Promise<{ ok: boolean; visible: boolean }>,
  hideDesktopPet: () => ipcRenderer.invoke("desktop-pet:hide") as Promise<{ ok: boolean; visible: boolean }>,
  toggleDesktopPet: (config?: unknown) => ipcRenderer.invoke("desktop-pet:toggle", config) as Promise<{ ok: boolean; visible: boolean }>,
  configureDesktopPet: (config?: unknown) => ipcRenderer.invoke("desktop-pet:configure", config) as Promise<{ ok: boolean; visible: boolean }>,
  isDesktopPetVisible: () => ipcRenderer.invoke("desktop-pet:isVisible") as Promise<boolean>,
  startDesktopPetDrag: (point: { screenX: number; screenY: number }) => ipcRenderer.invoke("desktop-pet:drag-start", point) as Promise<{ ok: boolean }>,
  moveDesktopPetDrag: (point: { screenX: number; screenY: number }) => ipcRenderer.invoke("desktop-pet:drag-move", point) as Promise<{ ok: boolean; placement?: "above" | "below" }>,
  resizeDesktopPetUi: (expanded: boolean) => ipcRenderer.invoke("desktop-pet:ui-expanded", expanded) as Promise<{ ok: boolean; placement?: "above" | "below" }>,
  autonomyDesktopPetStep: (delta: { dx: number; dy: number }) => ipcRenderer.invoke("desktop-pet:autonomy-step", delta) as Promise<{ ok: boolean; placement?: "above" | "below" }>,
  listDesktopPetChats: (config?: unknown) => ipcRenderer.invoke("desktop-pet:chats", config),
  createDesktopPetChat: (title?: string, config?: unknown) => ipcRenderer.invoke("desktop-pet:new-chat", title, config),
  selectDesktopPetChat: (chatId: string, config?: unknown) => ipcRenderer.invoke("desktop-pet:select-chat", chatId, config),
  sendDesktopPetMessage: (message: string, screenContext?: { dataUrl: string; width?: number; height?: number }) =>
    ipcRenderer.invoke("desktop-pet:message", message, screenContext) as Promise<{ ok: boolean; reply: string; chatId?: string }>,
  captureDesktopPetScreenContext: () =>
    ipcRenderer.invoke("desktop-pet:screen-context") as Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; error?: string }>,
  requestDesktopPetMicrophonePermission: () =>
    ipcRenderer.invoke("desktop-pet:microphone-permission") as Promise<{ granted: boolean; status: string }>,
  transcribeDesktopPetSpeech: (payload: { audioBase64: string; mimeType: string }) =>
    ipcRenderer.invoke("desktop-pet:transcribe", payload) as Promise<{ ok: boolean; text?: string; error?: string }>,
  speakDesktopPetText: (text: string) => ipcRenderer.invoke("desktop-pet:tts", text) as Promise<{ ok: boolean; contentType?: string; base64?: string; error?: string }>,
  onDesktopPetPeerNear: (callback: (payload: { name?: string }) => void) => {
    const listener = (_event: IpcRendererEvent, payload: { name?: string }) => callback(payload);
    ipcRenderer.on("desktop-pet:peer-near", listener);
    return () => ipcRenderer.removeListener("desktop-pet:peer-near", listener);
  },
  listManagedBackends: () => ipcRenderer.invoke("managed-backends:list") as Promise<ManagedBackendRuntimeState[]>,
  startManagedBackend: (config: ManagedBackendConfig) => ipcRenderer.invoke("managed-backends:start", config) as Promise<ManagedBackendRuntimeState>,
  stopManagedBackend: (backendId: string) => ipcRenderer.invoke("managed-backends:stop", backendId) as Promise<ManagedBackendRuntimeState | null>,
  stopActiveManagedBackend: () => ipcRenderer.invoke("managed-backends:stop-active") as Promise<{ ok: boolean }>,
  getManagedBackendLogs: (backendId: string) => ipcRenderer.invoke("managed-backends:logs", backendId) as Promise<ManagedBackendLogEntry[]>,
  onMaximizedChange: (callback: (maximized: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, maximized: boolean) => callback(maximized);
    ipcRenderer.on("window:maximized", listener);
    return () => ipcRenderer.removeListener("window:maximized", listener);
  },
  onManagedBackendsUpdate: (callback: (states: ManagedBackendRuntimeState[]) => void) => {
    const listener = (_event: IpcRendererEvent, states: ManagedBackendRuntimeState[]) => callback(states);
    ipcRenderer.on("managed-backends:update", listener);
    return () => ipcRenderer.removeListener("managed-backends:update", listener);
  },
  discoverLlamaCpp: () => ipcRenderer.invoke("llama-cpp:discover") as Promise<LlamaCppDiscoveryResult>,
  pickLlamaCppExecutable: () => ipcRenderer.invoke("llama-cpp:pick-executable") as Promise<LlamaCppPickedFile>,
  pickLlamaCppModel: () => ipcRenderer.invoke("llama-cpp:pick-model") as Promise<LlamaCppPickedFile>,
  getLocalModelCatalog: () => ipcRenderer.invoke("local-models:catalog") as Promise<LocalModelCatalog>,
  installLocalModels: (request: LocalModelInstallRequest) => ipcRenderer.invoke("local-models:install", request) as Promise<LocalModelInstallResult>,
  cancelLocalModelInstall: (componentId?: LocalModelComponentId) => ipcRenderer.invoke("local-models:cancel", componentId) as Promise<{ ok: boolean }>,
  removeLocalModel: (componentId: LocalModelComponentId) => ipcRenderer.invoke("local-models:remove", componentId) as Promise<LocalModelCatalog>,
  onLocalModelProgress: (callback: (progress: LocalModelProgress) => void) => {
    const listener = (_event: IpcRendererEvent, progress: LocalModelProgress) => callback(progress);
    ipcRenderer.on("local-models:progress", listener);
    return () => ipcRenderer.removeListener("local-models:progress", listener);
  }
});
