import { describe, expect, it } from "vitest";
import {
  isSensitiveSecretName,
  maskUrlCredentials,
  openAdapterHeaders,
  openMcpEnv,
  presentAdapterHeaders,
  presentMcpEnv,
  presentProxyUrl,
  resolveMcpEnv,
  sealAdapterHeaders,
  sealMcpEnv,
  sealProxyUrl,
  transformSettingsSecrets
} from "./secretFields.js";
import { decryptSecret, encryptSecret, isEncryptedSecret } from "./secretVault.js";

describe("secret fields", () => {
  it("recognises credential-bearing names", () => {
    for (const name of ["GITHUB_TOKEN", "OPENAI_API_KEY", "X-Api-Key", "Authorization", "Cookie", "DB_PASSWORD", "apiKey", "SENTRY_DSN"]) {
      expect(isSensitiveSecretName(name)).toBe(true);
    }
    for (const name of ["LOG_LEVEL", "PATH", "PWD", "X-Client", "Content-Type", "MONKEY", "BYPASS_CACHE"]) {
      expect(isSensitiveSecretName(name)).toBe(false);
    }
  });

  it("masks URL credentials only", () => {
    expect(maskUrlCredentials("http://user:pass-1234@proxy.local:8080/x")).toBe("http://user:****@proxy.local:8080/x");
    expect(maskUrlCredentials("socks5://tok-abcdef123456@proxy.local")).toBe("socks5://tok-***3456@proxy.local");
    expect(maskUrlCredentials("http://proxy.local:8080")).toBe("http://proxy.local:8080");
  });

  it("stores MCP env encrypted and round-trips masked echoes", () => {
    const plain = "GITHUB_TOKEN=ghp_secret_abcd1234\nLOG_LEVEL=debug\nDATABASE_URL=postgres://app:dbpass@db/x\n# comment";
    const stored = sealMcpEnv(plain, "");
    expect(isEncryptedSecret(stored)).toBe(true);
    expect(openMcpEnv(stored)).toBe(plain);
    const shown = presentMcpEnv(stored);
    expect(shown).toBe("GITHUB_TOKEN=ghp_***1234\nLOG_LEVEL=debug\nDATABASE_URL=postgres://app:****@db/x\n# comment");
    expect(resolveMcpEnv(shown, stored)).toBe(plain);
    expect(resolveMcpEnv(`${shown}\nNEW_TOKEN=fresh`, stored)).toBe(`${plain}\nNEW_TOKEN=fresh`);
    expect(resolveMcpEnv("GITHUB_TOKEN=replaced", stored)).toBe("GITHUB_TOKEN=replaced");
    // A mask is only honoured for the key it was produced for.
    expect(resolveMcpEnv("OTHER_TOKEN=ghp_***1234", stored)).toBe("OTHER_TOKEN=ghp_***1234");
    expect(resolveMcpEnv({ GITHUB_TOKEN: "ghp_***1234" }, stored)).toBe("GITHUB_TOKEN=ghp_secret_abcd1234");
    expect(openMcpEnv("LEGACY=plain")).toBe("LEGACY=plain");
  });

  it("refuses ciphertext submitted by a client", () => {
    const stored = sealMcpEnv("TOKEN=mine", "");
    expect(resolveMcpEnv(stored, stored)).toBe("TOKEN=mine");
    expect(resolveMcpEnv(encryptSecret("TOKEN=someone-elses"), stored)).toBe("");
    expect(sealProxyUrl(encryptSecret("http://u:p@elsewhere"), "")).toBeNull();
  });

  it("encrypts adapter header values and masks only secret ones", () => {
    const incoming = [{ id: "a", chat: { path: "/c", headersTemplate: { "X-Api-Key": "hdr-secret-9876", "X-Client": "vellium", Authorization: "Bearer {{apiKey}}" } } }];
    const stored = sealAdapterHeaders(incoming, []) as typeof incoming;
    const headers = stored[0].chat.headersTemplate;
    expect(Object.values(headers).every(isEncryptedSecret)).toBe(true);
    expect(openAdapterHeaders(headers)).toEqual(incoming[0].chat.headersTemplate);
    const shown = presentAdapterHeaders(stored) as typeof incoming;
    expect(shown[0].chat.headersTemplate).toEqual({ "X-Api-Key": "hdr-***9876", "X-Client": "vellium", Authorization: "Bearer {{apiKey}}" });

    const resealed = sealAdapterHeaders(shown, stored) as typeof incoming;
    expect(resealed[0].chat.headersTemplate["X-Api-Key"]).toBe(headers["X-Api-Key"]);
    expect(decryptSecret(resealed[0].chat.headersTemplate["X-Client"])).toBe("vellium");
    // The same mask on another adapter or endpoint does not resolve to this secret.
    const elsewhere = sealAdapterHeaders([{ id: "b", chat: { path: "/c", headersTemplate: { "X-Api-Key": "hdr-***9876" } } }], stored) as typeof incoming;
    expect(decryptSecret(elsewhere[0].chat.headersTemplate["X-Api-Key"])).toBe("hdr-***9876");
    const smuggled = sealAdapterHeaders([{ id: "a", chat: { path: "/c", headersTemplate: { "X-Api-Key": encryptSecret("stolen") } } }], stored) as typeof incoming;
    expect(smuggled[0].chat.headersTemplate).toEqual({});
  });

  it("seals proxy URLs and keeps the stored value for a masked echo", () => {
    const stored = sealProxyUrl("http://u:proxy-pass@proxy.local", null) as string;
    expect(decryptSecret(stored)).toBe("http://u:proxy-pass@proxy.local");
    expect(presentProxyUrl(stored)).toBe("http://u:****@proxy.local");
    expect(decryptSecret(sealProxyUrl("http://u:****@proxy.local", stored) as string)).toBe("http://u:proxy-pass@proxy.local");
    expect(decryptSecret(sealProxyUrl("http://u:proxy-pass@proxy.local", "http://u:proxy-pass@proxy.local") as string)).toBe("http://u:proxy-pass@proxy.local");
    expect(sealProxyUrl("", stored)).toBeNull();
    expect(presentProxyUrl(null)).toBeNull();
  });

  it("walks every stored settings secret and reports changes", () => {
    const settings: Record<string, unknown> = {
      ttsApiKey: "sk-tts",
      sttApiKey: "",
      theme: "dark",
      mcpServers: [{ id: "a", env: "TOKEN=x" }, { id: "b", env: { TOKEN: "y" } }, { id: "c" }],
      customEndpointAdapters: [{ id: "x", chat: { path: "/c", headersTemplate: { "X-Api-Key": "k" } } }]
    };
    const seen: string[] = [];
    expect(transformSettingsSecrets(settings, (value) => { seen.push(value); return `#${value}`; })).toBe(true);
    expect(seen.sort()).toEqual(["TOKEN=x", "TOKEN=y", "k", "sk-tts"]);
    expect(settings).toMatchObject({
      ttsApiKey: "#sk-tts",
      sttApiKey: "",
      theme: "dark",
      mcpServers: [{ id: "a", env: "#TOKEN=x" }, { id: "b", env: "#TOKEN=y" }, { id: "c" }],
      customEndpointAdapters: [{ chat: { headersTemplate: { "X-Api-Key": "#k" } } }]
    });
    expect(transformSettingsSecrets(settings, () => null)).toBe(false);
  });
});
