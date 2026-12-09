import { useCallback, useState } from "react";
import { REASONING_CALL_NAME } from "../constants";

interface StreamingToolCall {
  callId: string;
  name: string;
  args: string;
  status: "running" | "done";
  result?: string;
}

export function useChatStreaming(
  activeBranchId: string | null,
  clearGenerationFailure: (chatId: string, branchId: string | null) => void
) {
  const [streamText, setStreamText] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingChatId, setStreamingChatId] = useState<string | null>(null);
  const [streamingCharacterName, setStreamingCharacterName] = useState<string | null>(null);
  const [streamingToolCalls, setStreamingToolCalls] = useState<StreamingToolCall[]>([]);
  const [streamingReasoningCalls, setStreamingReasoningCalls] = useState<StreamingToolCall[]>([]);
  const [streamingToolsExpanded, setStreamingToolsExpanded] = useState(false);
  const [streamingReasoningExpanded, setStreamingReasoningExpanded] = useState(false);

  function startStreamingUi(characterName: string | null, chatId: string, branchId = activeBranchId) {
    clearGenerationFailure(chatId, branchId);
    setStreamText("");
    setStreaming(true);
    setStreamingChatId(chatId);
    setStreamingCharacterName(characterName);
    setStreamingToolCalls([]);
    setStreamingReasoningCalls([]);
    setStreamingToolsExpanded(false);
    setStreamingReasoningExpanded(false);
  }

  function stopStreamingUi() {
    setStreaming(false);
    setStreamingChatId(null);
    setStreamText("");
    setStreamingCharacterName(null);
    setStreamingToolCalls([]);
    setStreamingReasoningCalls([]);
    setStreamingToolsExpanded(false);
    setStreamingReasoningExpanded(false);
  }

  function handleStreamingToolEvent(event: {
    phase: "start" | "delta" | "done";
    callId: string;
    name: string;
    args?: string;
    result?: string;
  }) {
    if (event.name === REASONING_CALL_NAME) {
      if (event.phase !== "done") setStreamingReasoningExpanded(true);
    } else if (event.phase !== "done") {
      setStreamingToolsExpanded(true);
    }
    const targetSetter = event.name === REASONING_CALL_NAME ? setStreamingReasoningCalls : setStreamingToolCalls;
    targetSetter((prev) => {
      const callId = String(event.callId || "").trim() || `${event.name || "tool"}-${Date.now()}`;
      const idx = prev.findIndex((item) => item.callId === callId);
      if (idx === -1) {
        const next: StreamingToolCall = {
          callId,
          name: event.name || "tool",
          args: event.args || "{}",
          status: event.phase === "done" ? "done" : "running",
          result: event.result || ""
        };
        return [...prev, next];
      }
      const updated = [...prev];
      const prevResult = updated[idx].result || "";
      const deltaResult = event.result || "";
      const mergedResult = event.phase === "delta"
        ? `${prevResult}${deltaResult}`
        : (event.result ?? prevResult);
      updated[idx] = {
        ...updated[idx],
        name: event.name || updated[idx].name,
        args: event.args ?? updated[idx].args,
        status: event.phase === "done" ? "done" : "running",
        result: mergedResult
      };
      return updated;
    });
  }

  const appendStreamDelta = useCallback((delta: string) => {
    if (!delta) return;
    setStreamText((prev) => prev + delta);
  }, []);

  return {
    streamText,
    streaming,
    streamingChatId,
    streamingCharacterName,
    streamingToolCalls,
    streamingReasoningCalls,
    streamingToolsExpanded,
    setStreamingToolsExpanded,
    streamingReasoningExpanded,
    setStreamingReasoningExpanded,
    startStreamingUi,
    stopStreamingUi,
    handleStreamingToolEvent,
    appendStreamDelta
  };
}
