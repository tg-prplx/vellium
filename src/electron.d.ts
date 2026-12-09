import type { ManagedBackendConfig, ManagedBackendLogEntry, ManagedBackendRuntimeState } from "./shared/types/contracts";
import type { LocalModelCatalog, LocalModelComponentId, LocalModelInstallRequest, LocalModelInstallResult, LocalModelProgress } from "./shared/types/localModels";
import type { LlamaCppDiscoveryResult, LlamaCppPickedFile } from "./shared/types/llamaCpp";

export interface ElectronAPI {
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  getPlatform: () => Promise<string>;
  setZoomFactor: (factor: number) => Promise<number>;
  requestLiveMicrophonePermission: () => Promise<{ granted: boolean; status: string }>;
  captureLiveScreenContext: () => Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; error?: string }>;
  saveFile: (filename: string, base64Data: string) => Promise<{ ok: boolean; canceled: boolean; filePath?: string }>;
  relaunchApp?: () => Promise<{ ok: boolean }>;
  openExternal: (url: string) => Promise<{ ok: boolean }>;
  showDesktopPet: (config?: unknown) => Promise<{ ok: boolean; visible: boolean }>;
  hideDesktopPet: () => Promise<{ ok: boolean; visible: boolean }>;
  toggleDesktopPet: (config?: unknown) => Promise<{ ok: boolean; visible: boolean }>;
  configureDesktopPet: (config?: unknown) => Promise<{ ok: boolean; visible: boolean }>;
  isDesktopPetVisible: () => Promise<boolean>;
  startDesktopPetDrag: (point: { screenX: number; screenY: number }) => Promise<{ ok: boolean }>;
  moveDesktopPetDrag: (point: { screenX: number; screenY: number }) => Promise<{ ok: boolean; placement?: "above" | "below" }>;
  resizeDesktopPetUi: (expanded: boolean) => Promise<{ ok: boolean; placement?: "above" | "below" }>;
  autonomyDesktopPetStep: (delta: { dx: number; dy: number }) => Promise<{ ok: boolean; placement?: "above" | "below" }>;
  listDesktopPetChats: (config?: unknown) => Promise<DesktopPetChatsPayload>;
  createDesktopPetChat: (title?: string, config?: unknown) => Promise<DesktopPetChatsPayload>;
  selectDesktopPetChat: (chatId: string, config?: unknown) => Promise<DesktopPetChatsPayload>;
  sendDesktopPetMessage: (message: string, screenContext?: { dataUrl: string; width?: number; height?: number }) => Promise<{ ok: boolean; reply: string; chatId?: string }>;
  captureDesktopPetScreenContext: () => Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; error?: string }>;
  requestDesktopPetMicrophonePermission: () => Promise<{ granted: boolean; status: string }>;
  transcribeDesktopPetSpeech: (payload: { audioBase64: string; mimeType: string }) => Promise<{ ok: boolean; text?: string; error?: string }>;
  speakDesktopPetText: (text: string) => Promise<{ ok: boolean; contentType?: string; base64?: string; error?: string }>;
  onDesktopPetPeerNear: (callback: (payload: { name?: string }) => void) => () => void;
  listManagedBackends: () => Promise<ManagedBackendRuntimeState[]>;
  startManagedBackend: (config: ManagedBackendConfig) => Promise<ManagedBackendRuntimeState>;
  stopManagedBackend: (backendId: string) => Promise<ManagedBackendRuntimeState | null>;
  stopActiveManagedBackend: () => Promise<{ ok: boolean }>;
  getManagedBackendLogs: (backendId: string) => Promise<ManagedBackendLogEntry[]>;
  onMaximizedChange: (callback: (maximized: boolean) => void) => () => void;
  onManagedBackendsUpdate: (callback: (states: ManagedBackendRuntimeState[]) => void) => () => void;
  discoverLlamaCpp: () => Promise<LlamaCppDiscoveryResult>;
  pickLlamaCppExecutable: () => Promise<LlamaCppPickedFile>;
  pickLlamaCppModel: () => Promise<LlamaCppPickedFile>;
  getLocalModelCatalog: () => Promise<LocalModelCatalog>;
  installLocalModels: (request: LocalModelInstallRequest) => Promise<LocalModelInstallResult>;
  cancelLocalModelInstall: (componentId?: LocalModelComponentId) => Promise<{ ok: boolean }>;
  removeLocalModel: (componentId: LocalModelComponentId) => Promise<LocalModelCatalog>;
  onLocalModelProgress: (callback: (progress: LocalModelProgress) => void) => () => void;
}

export type DesktopPetChatsPayload = {
  ok: boolean;
  activeChatId: string;
  persistentMemory?: string;
  chats: Array<{ id: string; title: string; updatedAt: number; count: number }>;
  history?: Array<{
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    count: number;
    messages: Array<{
      role: "user" | "assistant";
      content: string;
      createdAt: number;
      attachments?: Array<{ type: "image"; dataUrl: string; mimeType: string; filename: string; createdAt: number }>;
    }>;
  }>;
};

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
