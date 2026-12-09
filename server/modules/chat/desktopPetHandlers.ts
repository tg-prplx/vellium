import type { Request, Response } from "express";
import { isLocalhostUrl } from "../../db.js";
import { completeProviderOnce } from "./providerExecution.js";
import { getSettings, type ProviderRow } from "./routeHelpers.js";
import { getProviderRow } from "../../services/providerStore.js";

export async function desktopPetReply(req: Request, res: Response) {
  const content = String(req.body?.content || "").trim().slice(0, 1000);
  if (!content) {
    res.status(400).json({ error: "content is required" });
    return;
  }

  const settings = getSettings();
  const providerId = String(settings.activeProviderId || "").trim();
  const modelId = String(settings.activeModel || "").trim();
  if (!providerId || !modelId) {
    res.json({ reply: "[No provider configured] Configure a provider in Settings." });
    return;
  }

  const provider = getProviderRow<ProviderRow>(providerId);
  if (!provider) {
    res.json({ reply: "[Provider not found] Configure a provider in Settings." });
    return;
  }
  if (settings.fullLocalMode && !isLocalhostUrl(provider.base_url)) {
    res.status(400).json({ error: "Provider blocked by Full Local Mode" });
    return;
  }

  const pet = req.body?.pet && typeof req.body.pet === "object" && !Array.isArray(req.body.pet)
    ? req.body.pet as Record<string, unknown>
    : {};
  const name = String(pet.name || "Desktop Pet").trim().slice(0, 80);
  const history: Array<{ role: "assistant" | "user"; content: string }> = Array.isArray(req.body?.history)
    ? req.body.history.flatMap((item: unknown): Array<{ role: "assistant" | "user"; content: string }> => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const record = item as Record<string, unknown>;
      const role = record.role === "assistant" ? "assistant" as const : record.role === "user" ? "user" as const : null;
      const historyContent = String(record.content || "").replace(/\s+/g, " ").trim().slice(0, 1200);
      return role && historyContent ? [{ role, content: historyContent }] : [];
    }).slice(-12)
    : [];
  const recentConversation = history
    .map((item) => `${item.role === "assistant" ? name : "User"}: ${item.content}`)
    .join("\n");
  const rawScreenContexts = Array.isArray(req.body?.screenContexts)
    ? req.body.screenContexts
    : req.body?.screenContext
      ? [req.body.screenContext]
      : [];
  const screenContexts: Array<{ dataUrl: string }> = rawScreenContexts.flatMap((item: unknown): Array<{ dataUrl: string }> => {
    const row = item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {};
    const dataUrl = String(row.dataUrl || "").slice(0, 8 * 1024 * 1024);
    return dataUrl.startsWith("data:image/") ? [{ dataUrl }] : [];
  }).slice(0, 2);
  const systemPrompt = [
    String(settings.defaultSystemPrompt || "").trim(),
    String(pet.systemPrompt || "").trim().slice(0, 4000),
    `[Pet Character]\nName: ${name}\nDescription: ${String(pet.description || "").trim().slice(0, 2000)}\nPersonality: ${String(pet.personality || "").trim().slice(0, 4000)}\nScenario: ${String(pet.scenario || "").trim().slice(0, 4000)}`,
    String(req.body?.runtimeSystemPrompt || "").trim().slice(0, 4000)
  ].filter(Boolean).join("\n\n");

  const controller = new AbortController();
  const abortDisconnectedRequest = () => {
    if (!res.writableEnded) controller.abort(new Error("Client disconnected"));
  };
  req.once("aborted", abortDisconnectedRequest);
  res.once("close", abortDisconnectedRequest);
  try {
    const reply = await completeProviderOnce({
      provider,
      modelId,
      systemPrompt,
      userPrompt: [
        recentConversation ? `[Recent Pet Conversation]\n${recentConversation}` : "",
        screenContexts.length ? `[Screen Context]\nUp to two recent screenshots from this pet chat are attached. The desktop pet itself was hidden before capture, so do not claim to see the pet in the image unless it is actually visible.` : "",
        `[Current User Message]\n${content}`
      ].filter(Boolean).join("\n\n"),
      imageDataUrls: screenContexts.map((item) => item.dataUrl),
      samplerConfig: {
        ...((settings.samplerConfig as Record<string, unknown> | undefined) || {}),
        maxTokens: 420
      },
      apiParamPolicy: settings.apiParamPolicy,
      signal: controller.signal
    });
    res.json({ reply: reply.trim() || "..." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Desktop pet LLM request failed";
    res.status(500).json({ error: message });
  } finally {
    req.off("aborted", abortDisconnectedRequest);
    res.off("close", abortDisconnectedRequest);
  }
}
