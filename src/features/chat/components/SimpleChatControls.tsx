import type { ReactNode, RefObject } from "react";
import { useI18n } from "../../../shared/i18n";
import { RpReasoningToggle } from "./RpReasoningToggle";
import { SimpleChatModeMenu } from "./SimpleChatModeMenu";
import type { ChatMode } from "../constants";

export function SimpleChatControls({ engineStatus, modelLabel, modelTriggerRef, modelOpen, onModel, chatMode, chatModeDisabled, onChatMode, reasoning, reasoningDisabled, onReasoning, contextOpen, onContext, sceneOpen, onScene, contextPreview }: {
  contextPreview?: ReactNode;
  /** Character Engine status chip; renders nothing unless the engine is on. */
  engineStatus?: ReactNode;
  chatMode: ChatMode;
  chatModeDisabled?: boolean;
  onChatMode: (mode: ChatMode) => void;
  modelLabel: string;
  modelTriggerRef: RefObject<HTMLButtonElement>;
  modelOpen: boolean;
  onModel: () => void;
  reasoning: boolean;
  reasoningDisabled: boolean;
  onReasoning: () => void;
  contextOpen: boolean;
  onContext: () => void;
  sceneOpen: boolean;
  onScene: () => void;
}) {
  const { t } = useI18n();
  // Scene sliders and RP reasoning are never sent in Pure Chat, so hide them there.
  const roleplay = chatMode !== "pure_chat";
  return (
    <div className="chat-simple-controls" role="group" aria-label={t("chat.contextSetup")}>
      <button ref={modelTriggerRef} type="button" onClick={onModel} className="chat-simple-bar-model chat-simple-controls-model" title={modelLabel ? t("chat.modelHint").replace("{model}", modelLabel) : t("chat.selectModel")} aria-expanded={modelOpen}>
        <span className="truncate">{modelLabel || t("chat.selectModel")}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
      </button>
      <SimpleChatModeMenu chatMode={chatMode} disabled={chatModeDisabled} onChange={onChatMode} />
      {contextPreview}
      {roleplay && <RpReasoningToggle enabled={reasoning} disabled={reasoningDisabled} onToggle={onReasoning} />}
      {roleplay && engineStatus}
      <button type="button" onClick={onContext} className={`chat-simple-bar-model ${contextOpen ? "is-active" : ""}`} title={t("chat.contextSetupHint")} aria-expanded={contextOpen} aria-controls="chat-simple-inspector-sidebar">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6" /></svg>
        <span>{t("chat.contextSetup")}</span>
      </button>
      {roleplay && <button type="button" data-modal-trigger="scene-state" onClick={onScene} className={`chat-simple-bar-model ${sceneOpen ? "is-active" : ""}`} title={t("chat.sceneStateHint")} aria-expanded={sceneOpen}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M7 3v8m10-8v8M5 15h14M9 12v6m6-6v6" /></svg>
        <span>{t("inspector.sceneState")}</span>
      </button>}
    </div>
  );
}
