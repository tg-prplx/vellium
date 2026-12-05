import { PROVIDER_PRESETS } from "../../shared/providerPresets";
import type { ProviderProfile } from "../../shared/types/contracts";

/** True for loopback, link-local, private-LAN and `.local` endpoints. */
export function isLocalProviderEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (hostname === "localhost" || hostname.endsWith(".local")) return true;
    if (hostname === "::1" || hostname.startsWith("fc") || hostname.startsWith("fd") || hostname.startsWith("fe80:")) {
      return true;
    }

    const parts = hostname.split(".").map((segment) => Number(segment));
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
      return false;
    }

    return parts[0] === 10
      || parts[0] === 127
      || parts[0] === 0
      || (parts[0] === 192 && parts[1] === 168)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 169 && parts[1] === 254);
  } catch {
    return false;
  }
}

export function resolveProviderPresetKey(provider: Pick<ProviderProfile, "id" | "baseUrl" | "providerType">): string {
  const normalizedType = provider.providerType === "koboldcpp" || provider.providerType === "custom"
    ? provider.providerType
    : "openai";
  const preset = PROVIDER_PRESETS.find((item) => (
    item.defaultId === provider.id
    || (item.baseUrl === provider.baseUrl && item.providerType === normalizedType)
  ));
  if (preset) return preset.key;
  if (normalizedType === "koboldcpp") return "koboldcpp";
  return "custom";
}

export function parseManualModels(raw: string): string[] {
  return raw
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}
