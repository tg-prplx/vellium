import type { AppSettings, AppUpdateInfo, McpDiscoverResult, McpImportResult, McpServerConfig, McpServerTestResult, ProviderModel } from "../types/contracts";
import type { ComfyCheckResult, ComfyWorkflowPreset } from "../types/comfy";
import { get, patchReq, post } from "./core";

const LONG_RUNNING_REQUEST_OPTIONS = { timeoutMs: 0 };

export const accountSettingsClient = {
  accountCreate: (password: string, recoveryKey?: string) =>
    post<string>("/account/create", { password, recoveryKey }),
  accountUnlock: (password: string, recoveryKey?: string) =>
    post<boolean>("/account/unlock", { password, recoveryKey }),
  settingsGet: () => get<AppSettings>("/settings"),
  settingsUpdate: (patchData: Partial<AppSettings>) => patchReq<AppSettings>("/settings", patchData),
  settingsReset: () => post<AppSettings>("/settings/reset"),
  appUpdateLatest: () => get<AppUpdateInfo>("/updates/latest"),
  settingsFetchTtsModels: (baseUrl?: string, apiKey?: string, adapterId?: string | null) =>
    post<ProviderModel[]>("/settings/tts/models", { baseUrl, apiKey, adapterId }, LONG_RUNNING_REQUEST_OPTIONS),
  settingsFetchTtsVoices: (baseUrl?: string, apiKey?: string, adapterId?: string | null) =>
    post<ProviderModel[]>("/settings/tts/voices", { baseUrl, apiKey, adapterId }, LONG_RUNNING_REQUEST_OPTIONS),
  settingsFetchSttModels: (baseUrl?: string, apiKey?: string) =>
    post<ProviderModel[]>("/settings/stt/models", { baseUrl, apiKey }, LONG_RUNNING_REQUEST_OPTIONS),
  /** Contacts ComfyUI and dry-runs one workflow; nothing is queued. */
  settingsComfyCheck: (comfyUrl: string, preset: Pick<ComfyWorkflowPreset, "workflow" | "positiveNode" | "negativeNode">) =>
    post<ComfyCheckResult>("/settings/comfy-check", { comfyUrl, ...preset }, { timeoutMs: 15000 }),
  settingsTestMcpServer: (server: McpServerConfig) =>
    post<McpServerTestResult>("/settings/mcp/test", { server }, LONG_RUNNING_REQUEST_OPTIONS),
  settingsImportMcpSource: (source: string) =>
    post<McpImportResult>("/settings/mcp/import", { source }, LONG_RUNNING_REQUEST_OPTIONS),
  settingsDiscoverMcpTools: (serverIds?: string[]) =>
    post<McpDiscoverResult>("/settings/mcp/discover", { serverIds }, LONG_RUNNING_REQUEST_OPTIONS)
};
