import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { useNovelFromChat, useOpenChatRequest } from "./hooks/useNovelBridge";
import { AvatarBadge } from "../../components/AvatarBadge";
import { ModalShell } from "../../components/ModalShell";
import { ThreePanelLayout, PanelTitle, Badge, EmptyState } from "../../components/Panels";
import { PluginActionBar, PluginSlotMount } from "../plugins/PluginHost";
import { CharacterEngineCard } from "../characterEngine/public";
import { api, resolveApiAssetUrl } from "../../shared/api";
import { useI18n } from "../../shared/i18n";
import { getSceneLevelTranslationKey, type SceneLevelAxis } from "../../shared/sceneLevels";
import { modelDisplayName } from "./modelDisplay";
import { isLegacyChatFailure } from "../../shared/chatGenerationError";
import { ContextManagerModal } from "./components/ContextManagerModal";
import { ContextMeter } from "./components/ContextMeter";
import { useContextBudget } from "./hooks/useContextBudget";
import { useReplySuggestions, useReplySuggestionsSetting } from "./hooks/useReplySuggestions";
import { ReplySuggestions } from "./components/ReplySuggestions";
import { ChatGenerationFailure } from "./components/ChatGenerationFailure";
import { SimpleChatControls } from "./components/SimpleChatControls";
import { useChatGenerationFailure } from "./hooks/useChatGenerationFailure";
import { useSimplePanelController } from "./hooks/useSimplePanelController";
import type {
  AppSettings,
  ChatMessage,
  ChatSession,
  CustomInspectorField,
  FileAttachment,
  PromptBlock,
  RpSceneState,
  CharacterDetail,
  LoreBook,
  RagCollection,
  SamplerConfig,
  SamplerPreset,
  ProviderProfile,
  ProviderModel,
  SecuritySettings,
  UserPersona
} from "../../shared/types/contracts";
import {
  DEFAULT_AUTHOR_NOTE,
  DEFAULT_CHAT_SECURITY_SETTINGS,
  DEFAULT_PROMPT_STACK,
  DEFAULT_SCENE_FIELD_VISIBILITY,
  DEFAULT_SCENE_STATE,
  MESSAGE_DELETE_ANIMATION_MS,
  REASONING_CALL_NAME,
  type ChatMode
} from "./constants";
import {
  guessMimeType,
  imageSourceFromAttachment,
  normalizeReasoningDisplayText,
  normalizePromptStack,
  parseInlineReasoning,
  parseToolCallContent,
  parseToolResultDisplay,
  readSceneVarPercent,
  renderContentWithFallback,
  resolveChatMode,
  sanitizeSceneVariables,
  type ParsedToolCallContent
} from "./utils";
import {
  buildActivePersonaPayload,
  calcSimpleHomeComposerWidth,
  filterChatsByQuery,
  groupToolMessages,
  resolveActiveProviderType,
  type GroupedToolMessage
} from "./derived";
import {
  useActiveChatHydration,
  useChatBootstrap,
  useProviderModelLoader,
  useTimelineLoader
} from "./hooks";
import { AttachmentPreviewModal, type AttachmentViewerState } from "./components/AttachmentPreviewModal";
import { PersonaModal } from "./components/PersonaModal";
import { CustomSceneFieldInput } from "./components/CustomSceneFieldInput";
import { AttachmentCard } from "./components/AttachmentCard";
import { ToolResultPreview, type ToolResultMediaItem } from "./components/ToolResultPreview";
import { SceneControlsEditor } from "./components/SceneControlsEditor";
import { SimpleSceneModal } from "./components/SimpleSceneModal";
import { BranchManager } from "./components/BranchManager";
import { ChatHistoryList } from "./components/ChatHistoryList";
import { AutoConversationControl, type AutoConversationProgress } from "./components/AutoConversationControl";
import { MessageActions, ReplyVariantSwitcher } from "./components/MessageActions";
import { ChatHistorySearch } from "./components/ChatHistorySearch";
import { ChatRpPresets } from "./components/ChatRpPresets";
import { SimpleInspectorNavigation, type SimpleInspectorSection } from "./components/SimpleInspectorNavigation";
import { SimpleChatActionsMenu } from "./components/SimpleChatActionsMenu";
import { RpReasoningToggle } from "./components/RpReasoningToggle";
import { ChatModeHint } from "./components/ChatModeHint";
import { ChatSystemPromptField } from "./components/ChatSystemPromptField";
import { ModelSetupNotice } from "./components/ModelSetupNotice";
import { SamplerPresetSelect } from "./components/SamplerPresetSelect";
import {
  failBackgroundTask,
  finishBackgroundTask,
  startBackgroundTask,
  updateBackgroundTask,
  useBackgroundTasks
} from "../../shared/backgroundTasks";
import { useMessageTranslation } from "./hooks/useMessageTranslation";
import { useChatJsonExport } from "./hooks/useChatJsonExport";
import { useBranchManagement } from "./hooks/useBranchManagement";
import { useRpReasoningToggle } from "./hooks/useRpReasoningToggle";
import { usePureChatSystemPrompt } from "./hooks/usePureChatSystemPrompt";
import { useTtsPlayback } from "./hooks/useTtsPlayback";
import { useComposerFileDrop } from "./hooks/useComposerFileDrop";
import { useLiveChatContextSync } from "./hooks/useLiveChatContextSync";

interface StreamingToolCall {
  callId: string;
  name: string;
  args: string;
  status: "running" | "done";
  result?: string;
}

/** Second line in character pickers: tags, else the description; nothing rather than filler. */
function characterMeta(character: { tags?: string[]; description?: string; personality?: string }) {
  return character.tags?.slice(0, 2).join(" · ") || character.description || character.personality || "";
}

export function ChatScreen() {
  const { t } = useI18n();
  const backgroundTasks = useBackgroundTasks();
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [activeChat, setActiveChat] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [authorNote, setAuthorNote] = useState(DEFAULT_AUTHOR_NOTE);
  const [sceneState, setSceneState] = useState<RpSceneState>({
    chatId: "",
    ...DEFAULT_SCENE_STATE
  });
  const [sceneFieldVisibility, setSceneFieldVisibility] = useState({ ...DEFAULT_SCENE_FIELD_VISIBILITY });
  const [securitySettings, setSecuritySettings] = useState<SecuritySettings>({ ...DEFAULT_CHAT_SECURITY_SETTINGS });
  const [customInspectorFields, setCustomInspectorFields] = useState<CustomInspectorField[]>([]);
  const [promptStack, setPromptStack] = useState<PromptBlock[]>([...DEFAULT_PROMPT_STACK]);
  const [contextManagerOpen, setContextManagerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [streamText, setStreamText] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingChatId, setStreamingChatId] = useState<string | null>(null);
  const [streamingCharacterName, setStreamingCharacterName] = useState<string | null>(null);
  const [streamingToolCalls, setStreamingToolCalls] = useState<StreamingToolCall[]>([]);
  const [streamingReasoningCalls, setStreamingReasoningCalls] = useState<StreamingToolCall[]>([]);
  const [streamingToolsExpanded, setStreamingToolsExpanded] = useState(false);
  const [streamingReasoningExpanded, setStreamingReasoningExpanded] = useState(false);
  const [errorText, setErrorText] = useState<string>("");
  const [ttsRealtime, setTtsRealtime] = useState(false);
  const { ttsLoadingId, ttsPlayingId, handleTts } = useTtsPlayback(ttsRealtime, setErrorText);
  const { rpReasoningEnabled, setRpReasoningEnabled, savingRpReasoning, toggleRpReasoning } = useRpReasoningToggle(setErrorText);
  const { branches, setBranches, activeBranchId, setActiveBranchId, forkBranch: handleFork, renameBranch, removeBranch } = useBranchManagement({ activeChat, setMessages, setErrorText });
  const { generationFailure, clearGenerationFailure, reportGenerationFailure } = useChatGenerationFailure(activeChat?.id || null, activeBranchId, setMessages);
  const { exportingChat, exportChat: exportChatJson } = useChatJsonExport(setErrorText);
  const novelBridge = useNovelFromChat(setErrorText);
  useOpenChatRequest((list, chat) => { setChats(list); activeChatIdRef.current = chat.id; setActiveChat(chat); });
  const {
    translatingId,
    translatedTexts,
    inPlaceTranslations,
    setInPlaceTranslations,
    translateMessage: handleTranslate
  } = useMessageTranslation(setErrorText);
  const [activeModelLabel, setActiveModelLabel] = useState<string>("");
  const [activatingModel, setActivatingModel] = useState(false);
  const [modelStatusLoaded, setModelStatusLoaded] = useState(false);
  const { pureChatSystemPrompt, updatePureChatSystemPrompt } = usePureChatSystemPrompt();
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [showChatSearchModal, setShowChatSearchModal] = useState(false);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renamingChatTitle, setRenamingChatTitle] = useState("");

  // Character state
  const [characters, setCharacters] = useState<CharacterDetail[]>([]);
  const [showCharacterPicker, setShowCharacterPicker] = useState(false);
  const [characterQuery, setCharacterQuery] = useState("");
  // Multi-character state
  const [chatCharacterIds, setChatCharacterIds] = useState<string[]>([]);
  const [showMultiCharPanel, setShowMultiCharPanel] = useState(false);
  const [multiCharPickerMode, setMultiCharPickerMode] = useState<"new" | "edit">("new");
  const [multiCharDraftIds, setMultiCharDraftIds] = useState<string[]>([]);
  const [autoConvoRunning, setAutoConvoRunning] = useState(false);
  const [autoConvoProgress, setAutoConvoProgress] = useState<AutoConversationProgress | null>(null);
  const [autoConversationConfig, setAutoConversationConfig] = useState({ turns: 5, delayMs: 500 });
  const [multiCharCollapsed, setMultiCharCollapsed] = useState(false);
  const autoConvoRef = useRef(false);
  const [draggingCharacterId, setDraggingCharacterId] = useState<string | null>(null);
  // Sampler state
  const [samplerConfig, setSamplerConfig] = useState<SamplerConfig>({
    temperature: 0.9, topP: 1.0, frequencyPenalty: 0.0,
    presencePenalty: 0.0, maxTokens: 2048, stop: [],
    topK: 100, topA: 0, minP: 0, typical: 1, tfs: 1,
    nSigma: 0,
    repetitionPenalty: 1.1, repetitionPenaltyRange: 0, repetitionPenaltySlope: 1,
    samplerOrder: [6, 0, 1, 3, 4, 2, 5],
    koboldMemory: "",
    koboldBannedPhrases: [],
    koboldUseDefaultBadwords: false
  });
  const [samplerPresets, setSamplerPresets] = useState<SamplerPreset[]>([]);

  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [compressing, setCompressing] = useState(false);
  const [attachmentViewer, setAttachmentViewer] = useState<AttachmentViewerState | null>(null);

  // Model selector in chat — auto-loading
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [chatProviderId, setChatProviderId] = useState("");
  const [chatModelId, setChatModelId] = useState("");
  const [showModelSelector, setShowModelSelector] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);

  // Active preset
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [lorebooks, setLorebooks] = useState<LoreBook[]>([]);
  const [activeLorebookIds, setActiveLorebookIds] = useState<string[]>([]);
  const [ragCollections, setRagCollections] = useState<RagCollection[]>([]);
  const [chatRagEnabled, setChatRagEnabled] = useState(false);
  const [chatRagCollectionIds, setChatRagCollectionIds] = useState<string[]>([]);
  const [chatRagTopK, setChatRagTopK] = useState(6);

  // User persona
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [activePersona, setActivePersona] = useState<UserPersona | null>(null);
  const [showPersonaModal, setShowPersonaModal] = useState(false);
  const [editingPersona, setEditingPersona] = useState<UserPersona | null>(null);
  const [koboldBansInput, setKoboldBansInput] = useState("");

  // Per-chat sampler — auto-save debounce
  const [samplerSaved, setSamplerSaved] = useState(false);
  const samplerSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const promptStackSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const samplerInitializedRef = useRef(false);
  const authorNoteSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sceneStateSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authorNoteInitializedRef = useRef(false);
  const sceneStateInitializedRef = useRef(false);

  // Collapsible sections in left sidebar
  const [switchingVariant, setSwitchingVariant] = useState(false);
  const [presetsCollapsed, setPresetsCollapsed] = useState(true);
  const [zenMode, setZenMode] = useState(false);
  const [alternateSimpleMode, setAlternateSimpleMode] = useState(true);
  const [simpleSidebarOpen, setSimpleSidebarOpen] = useState(false);
  const [simpleSceneOpen, setSimpleSceneOpen] = useState(false);
  const [simpleInspectorOpen, setSimpleInspectorOpen] = useState(false);
  const [simpleInspectorSection, setSimpleInspectorSection] = useState<SimpleInspectorSection>("context");
  const [simpleThreadChromeHeight, setSimpleThreadChromeHeight] = useState(0);
  const [simpleBottomChromeHeight, setSimpleBottomChromeHeight] = useState(0);
  const [sceneControlsOpen, setSceneControlsOpen] = useState(false);
  const [sceneControlsSaving, setSceneControlsSaving] = useState(false);
  const [sceneControlsError, setSceneControlsError] = useState("");

  // Inspector collapse
  const [inspectorSection, setInspectorSection] = useState<Record<string, boolean>>({
    scene: true, sampler: false, context: false
  });
  const [toolPanelsExpanded, setToolPanelsExpanded] = useState<Record<string, boolean>>({});
  const [reasoningPanelsExpanded, setReasoningPanelsExpanded] = useState<Record<string, boolean>>({});
  const [deletingMessageIds, setDeletingMessageIds] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const simpleThreadChromeRef = useRef<HTMLDivElement>(null);
  const simpleBottomChromeRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatSearchModalInputRef = useRef<HTMLInputElement>(null);
  const sidebarSearchInputRef = useRef<HTMLInputElement>(null);
  const modelSelectorRef = useRef<HTMLDivElement>(null);
  const modelSelectorTriggerRef = useRef<HTMLButtonElement>(null);
  const promptStackRef = useRef<PromptBlock[]>([...DEFAULT_PROMPT_STACK]);
  const backgroundChatTaskIdRef = useRef<string | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const activeChatIdRef = useRef<string | null>(null);

  const orderedBlocks = useMemo(
    () => normalizePromptStack(promptStack),
    [promptStack]
  );
  useEffect(() => {
    promptStackRef.current = promptStack;
  }, [promptStack]);
  const chatMode = resolveChatMode(sceneState);
  const activeModelDisplayLabel = modelDisplayName(activeModelLabel);
  const needsModel = modelStatusLoaded && !activeModelLabel;
  const pureChatMode = chatMode === "pure_chat";
  const simpleModeActive = alternateSimpleMode && !zenMode;
  const { openSidebar: openSimpleSidebar, openInspector: openSimpleInspector } = useSimplePanelController({
    active: simpleModeActive,
    sidebarOpen: simpleSidebarOpen,
    inspectorOpen: simpleInspectorOpen,
    sceneOpen: simpleSceneOpen,
    sceneControlsOpen,
    modelSelectorOpen: showModelSelector,
    setSidebarOpen: setSimpleSidebarOpen,
    setInspectorOpen: setSimpleInspectorOpen,
    setSceneOpen: setSimpleSceneOpen,
    setSceneControlsOpen,
    setModelSelectorOpen: setShowModelSelector
  });
  const simpleSidebarCollapsed = simpleModeActive && !simpleSidebarOpen;
  const streamingActiveChat = streaming && (!streamingChatId || streamingChatId === activeChat?.id);
  const simpleHomeState = simpleModeActive && messages.length === 0 && !streamingActiveChat;
  const hasDraftPayload = input.trim().length > 0 || attachments.length > 0;
  const canResendLast = messages.length > 0 && messages[messages.length - 1]?.role === "user";
  const activeBackgroundChatTask = useMemo(
    () => backgroundTasks.find((task) => task.scope === "chat" && task.status === "running") || null,
    [backgroundTasks]
  );
  const chatGenerationBusy = streaming || autoConvoRunning || Boolean(activeBackgroundChatTask);
  const { isFileDropActive, composerFileDropProps } = useComposerFileDrop({
    disabled: chatGenerationBusy || uploading,
    onFiles: (files) => { void uploadComposerFiles(files); }
  });
  const simpleHomeComposerWidth = useMemo(() => {
    return calcSimpleHomeComposerWidth(simpleHomeState, input, attachments.length);
  }, [simpleHomeState, input, attachments.length]);
  const visibleCustomSceneFields = useMemo(() => {
    return customInspectorFields
      .filter((field) => field.section === "scene" && field.enabled !== false && (!pureChatMode || field.visibleInPureChat))
      .sort((a, b) => a.order - b.order);
  }, [customInspectorFields, pureChatMode]);
  const systemPromptBlock = useMemo(
    () => orderedBlocks.find((block) => block.kind === "system") || null,
    [orderedBlocks]
  );

  const lastGeneration = useMemo(() => [...messages].reverse().find(message => message.role === "assistant" && !isLegacyChatFailure(message))?.generationStats, [messages]);
  const contextTrigger = activeChat && <button className="chat-context-trigger" onClick={() => setContextManagerOpen(true)} title={t("context.lastInputHint")} aria-haspopup="dialog">
    <span>{t("context.title")}</span>{lastGeneration?.inputTokens !== undefined && <b>{lastGeneration.inputTokens.toLocaleString()} tok</b>}
  </button>;
  const { budget: contextBudget, refresh: refreshContextBudget } = useContextBudget(activeChat?.id ?? null, activeBranchId, `${lastGeneration?.inputTokens ?? ""}:${contextManagerOpen}`);
  const contextMeter = activeChat && <ContextMeter usedTokens={lastGeneration?.inputTokens} estimated={lastGeneration?.tokenSource === "estimate"}
    windowTokens={contextBudget?.contextWindowSize} reservedTokens={contextBudget?.reservedOutputTokens}
    onOpen={() => setContextManagerOpen(true)} onPeek={refreshContextBudget} />;
  const visibleMessages = useMemo(
    () => messages.filter((msg) => msg.role !== "tool"),
    [messages]
  );
  const messageTokensPerSecond = useMemo(() => {
    const next: Record<string, string> = {};
    for (const msg of visibleMessages) {
      const speed = msg.generationStats?.tokensPerSecond;
      if (msg.role !== "assistant" || !speed || !Number.isFinite(speed)) continue;
      next[msg.id] = `${msg.generationStats?.speedSource === "provider" ? "" : "≈"}${speed >= 10 ? speed.toFixed(0) : speed.toFixed(1)} t/s`;
    }
    return next;
  }, [visibleMessages]);
  const groupedToolsByParent = useMemo(() => {
    return groupToolMessages(messages);
  }, [messages]);
  const activePersonaPayload = useMemo(() => {
    return buildActivePersonaPayload(activePersona, t("chat.user"));
  }, [activePersona, t]);
  const replySuggestionsEnabled = useReplySuggestionsSetting();
  const lastAssistantMessageId = useMemo(() => {
    const last = [...messages].reverse().find((message) => message.role !== "tool");
    return last && last.role === "assistant" && !isLegacyChatFailure(last) ? last.id : null;
  }, [messages]);
  const replySuggestions = useReplySuggestions({ enabled: replySuggestionsEnabled, chatId: activeChat?.id ?? null, branchId: activeBranchId,
    lastAssistantId: lastAssistantMessageId, busy: chatGenerationBusy, userName: activePersonaPayload?.name });
  const activeProviderType = useMemo(() => {
    return resolveActiveProviderType(providers, chatProviderId);
  }, [providers, chatProviderId]);
  const filteredChats = useMemo(() => {
    return filterChatsByQuery(chats, chatSearchQuery, characters);
  }, [chats, chatSearchQuery, characters]);
  const filteredCharacters = useMemo(() => {
    const query = characterQuery.trim().toLowerCase();
    if (!query) return characters;
    return characters.filter((character) => [character.name, character.personality, ...(character.tags || [])]
      .some((value) => String(value || "").toLowerCase().includes(query)));
  }, [characters, characterQuery]);
  const multiCharPickerIds = multiCharPickerMode === "new" ? multiCharDraftIds : chatCharacterIds;
  const selectedLorebooks = useMemo(
    () => lorebooks.filter((book) => activeLorebookIds.includes(book.id)),
    [lorebooks, activeLorebookIds]
  );
  useEffect(() => {
    const raw = samplerConfig.koboldBannedPhrases;
    if (Array.isArray(raw)) {
      setKoboldBansInput(raw.join(", "));
      return;
    }
    setKoboldBansInput(typeof raw === "string" ? raw : "");
  }, [samplerConfig.koboldBannedPhrases]);

  useEffect(() => {
    const scroller = chatScrollRef.current;
    if (!scroller || !shouldStickToBottomRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      scroller.scrollTop = scroller.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
    // Timeline identity, not length: a swapped reply variant changes height without adding rows.
  }, [messages, streamText]);

  useLayoutEffect(() => {
    if (!simpleModeActive || simpleHomeState) {
      setSimpleThreadChromeHeight(0);
      return;
    }

    const chrome = simpleThreadChromeRef.current;
    if (!chrome) return;

    const updateHeight = () => {
      setSimpleThreadChromeHeight(Math.ceil(chrome.getBoundingClientRect().height));
    };
    updateHeight();

    const observer = new ResizeObserver(updateHeight);
    observer.observe(chrome);
    return () => observer.disconnect();
  }, [simpleHomeState, simpleModeActive]);

  useLayoutEffect(() => {
    if (!simpleModeActive || simpleHomeState) {
      setSimpleBottomChromeHeight(0);
      return;
    }

    const chrome = simpleBottomChromeRef.current;
    if (!chrome) return;

    const updateHeight = () => {
      setSimpleBottomChromeHeight(Math.ceil(chrome.getBoundingClientRect().height));
    };
    updateHeight();

    const observer = new ResizeObserver(updateHeight);
    observer.observe(chrome);
    return () => observer.disconnect();
  }, [simpleHomeState, simpleModeActive]);

  useEffect(() => {
    activeChatIdRef.current = activeChat?.id || null;
    shouldStickToBottomRef.current = true;
  }, [activeChat?.id, activeBranchId]);

  useEffect(() => {
    if (!zenMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setZenMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zenMode]);

  useEffect(() => {
    setDeletingMessageIds((prev) => {
      const liveIds = new Set(messages.map((msg) => msg.id));
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [id, value] of Object.entries(prev)) {
        if (!value) continue;
        if (liveIds.has(id)) {
          next[id] = true;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [messages]);

  useEffect(() => {
    if (!sceneControlsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSceneControlsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sceneControlsOpen]);

  useEffect(() => {
    if (simpleModeActive) return;
    setSimpleInspectorOpen(false);
    setSimpleSceneOpen(false);
    setShowModelSelector(false);
  }, [simpleModeActive]);

  useEffect(() => {
    if (!showModelSelector) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (modelSelectorRef.current?.contains(target)) return;
      if (modelSelectorTriggerRef.current?.contains(target)) return;
      setShowModelSelector(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowModelSelector(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showModelSelector]);

  useChatBootstrap({
    setChats,
    setActiveChat,
    setChatProviderId,
    setActiveModelLabel,
    setModelStatusLoaded,
    setChatModelId,
    setSamplerConfig,
    setSamplerPresets,
    setPromptStack,
    setAlternateSimpleMode,
    setTtsRealtime,
    setRpReasoningEnabled,
    setAutoConversationConfig,
    setSimpleSidebarOpen,
    setSceneFieldVisibility,
    setSecuritySettings,
    setCustomInspectorFields,
    setChatRagTopK,
    setCharacters,
    setLorebooks,
    setRagCollections,
    setProviders,
    setPersonas,
    setActivePersona
  });

  useEffect(() => {
    const refreshChatList = () => {
      void api.chatList().then(setChats).catch(() => {});
    };
    window.addEventListener("chat-list-refresh", refreshChatList);
    return () => window.removeEventListener("chat-list-refresh", refreshChatList);
  }, []);

  useLiveChatContextSync({
    activeChat,
    activePersona,
    activeBranchId,
    personas,
    setChats,
    setActiveChat,
    setBranches,
    setActiveBranchId,
    setMessages,
    setActivePersona
  });

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<AppSettings>).detail;
      if (!detail || typeof detail !== "object") return;
      setAlternateSimpleMode(detail.alternateSimpleMode === true);
      setTtsRealtime(detail.ttsRealtime === true);
      setRpReasoningEnabled(detail.rpReasoningEnabled === true);
      setAutoConversationConfig({ turns: detail.autoConversationDefaultTurns, delayMs: detail.autoConversationDelayMs });
      setSamplerPresets(detail.samplerPresets || []);
      if (detail.alternateSimpleMode !== true) {
        setSimpleSidebarOpen(true);
      }
    };
    window.addEventListener("settings-change", handler);
    return () => window.removeEventListener("settings-change", handler);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<AppSettings>).detail;
      if (!detail) return;
      setChatProviderId(detail.activeProviderId || "");
      setChatModelId(detail.activeModel || "");
      setActiveModelLabel(detail.activeModel || "");
      if (detail.samplerConfig) setSamplerConfig(detail.samplerConfig);
    };
    window.addEventListener("active-model-change", handler);
    return () => window.removeEventListener("active-model-change", handler);
  }, []);

  useEffect(() => {
    return () => {
      if (promptStackSaveTimerRef.current) {
        clearTimeout(promptStackSaveTimerRef.current);
      }
    };
  }, []);

  useProviderModelLoader({
    chatProviderId,
    setModels,
    setChatModelId,
    setLoadingModels
  });

  useActiveChatHydration({
    activeChat,
    setMessages,
    setBranches,
    setActiveBranchId,
    setChatCharacterIds,
    setActiveLorebookIds,
    setChatRagEnabled,
    setChatRagCollectionIds,
    setSceneState,
    setAuthorNote,
    setActivePreset,
    setToolPanelsExpanded,
    setReasoningPanelsExpanded,
    setSamplerConfig,
    setLorebooks,
    setSamplerSaved,
    samplerInitializedRef,
    authorNoteInitializedRef,
    sceneStateInitializedRef
  });

  useTimelineLoader({
    activeChatId: activeChat?.id,
    activeBranchId,
    setMessages,
    paused: chatGenerationBusy
  });

  // Auto-save sampler config when it changes (debounced)
  useEffect(() => {
    if (!activeChat || !samplerInitializedRef.current) return;
    if (samplerSaveTimerRef.current) clearTimeout(samplerSaveTimerRef.current);
    samplerSaveTimerRef.current = setTimeout(() => {
      api.chatSaveSampler(activeChat.id, samplerConfig).then(() => {
        setSamplerSaved(true);
        setTimeout(() => setSamplerSaved(false), 1500);
      }).catch(() => {});
    }, 800);
    return () => { if (samplerSaveTimerRef.current) clearTimeout(samplerSaveTimerRef.current); };
  }, [samplerConfig, activeChat]);

  useEffect(() => {
    if (!activeChat || !authorNoteInitializedRef.current) return;
    if (authorNoteSaveTimerRef.current) clearTimeout(authorNoteSaveTimerRef.current);
    authorNoteSaveTimerRef.current = setTimeout(() => {
      api.rpUpdateAuthorNote(activeChat.id, authorNote).catch(() => {});
    }, 600);
    return () => {
      if (authorNoteSaveTimerRef.current) clearTimeout(authorNoteSaveTimerRef.current);
    };
  }, [authorNote, activeChat]);

  useEffect(() => {
    if (!activeChat || !sceneStateInitializedRef.current) return;
    if (sceneStateSaveTimerRef.current) clearTimeout(sceneStateSaveTimerRef.current);
    sceneStateSaveTimerRef.current = setTimeout(() => {
      api.rpSetSceneState({ ...sceneState, chatId: activeChat.id }).catch(() => {});
    }, 600);
    return () => {
      if (sceneStateSaveTimerRef.current) clearTimeout(sceneStateSaveTimerRef.current);
    };
  }, [sceneState, activeChat]);

  const refreshActiveTimeline = useCallback(async () => {
    if (!activeChat) return;
    setMessages(await api.chatTimeline(activeChat.id, activeBranchId || undefined));
  }, [activeChat, activeBranchId]);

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

  function resolveActiveChatTaskId() {
    return backgroundChatTaskIdRef.current || activeBackgroundChatTask?.id || null;
  }

  type ChatTaskOptions = {
    progress?: number | null;
    progressLabel?: string;
    cancellable?: boolean;
    cancelLabel?: string;
    onCancel?: (() => Promise<void> | void) | null;
  };

  function startChatBackgroundTask(
    label: string,
    options: ChatTaskOptions = {}
  ) {
    const id = startBackgroundTask({
      scope: "chat",
      type: "generate",
      label,
      ...options
    });
    backgroundChatTaskIdRef.current = id;
    return id;
  }

  function getChatTaskTemplate(chatId: string) {
    return {
      cancellable: true,
      cancelLabel: t("taskManager.stop"),
      onCancel: () => api.chatAbort(chatId).then(() => {})
    };
  }

  function clearChatBackgroundTask(taskId: string) {
    if (backgroundChatTaskIdRef.current === taskId) {
      backgroundChatTaskIdRef.current = null;
    }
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

  const savePromptStack = useCallback(
    (newBlocks: PromptBlock[]) => {
      const normalized = normalizePromptStack(newBlocks);
      promptStackRef.current = normalized;
      setPromptStack(normalized);
      if (promptStackSaveTimerRef.current) clearTimeout(promptStackSaveTimerRef.current);
      promptStackSaveTimerRef.current = setTimeout(() => {
        api.settingsUpdate({ promptStack: normalized }).then((updated) => {
          const persisted = normalizePromptStack(updated.promptStack);
          promptStackRef.current = persisted;
          setPromptStack(persisted);
        }).catch(() => {});
      }, 350);
    },
    []
  );

  const flushPromptStack = useCallback(async () => {
    if (!promptStackSaveTimerRef.current) return;
    clearTimeout(promptStackSaveTimerRef.current);
    promptStackSaveTimerRef.current = null;
    const normalized = normalizePromptStack(promptStackRef.current);
    const updated = await api.settingsUpdate({ promptStack: normalized });
    const persisted = normalizePromptStack(updated.promptStack);
    promptStackRef.current = persisted;
    setPromptStack(persisted);
  }, []);

  async function handleCreateChat(characterId?: string, multiCharIds?: string[]) {
    const ids = multiCharIds || (characterId ? [characterId] : []);
    const character = ids[0] ? characters.find((c) => c.id === ids[0]) : null;
    const title = character ? (ids.length > 1 ? `${character.name} & others` : character.name) : `Session ${new Date().toLocaleTimeString()}`;
    const created = await api.chatCreate(title, ids[0] || undefined, ids.length > 1 ? ids : undefined);
    const branchList = await api.chatBranches(created.id);
    const initialBranchId = branchList[0]?.id ?? null;
    const timeline = await api.chatTimeline(created.id, initialBranchId || undefined);
    setChats((prev) => [created, ...prev]);
    setActiveChat(created);
    activeChatIdRef.current = created.id;
    setBranches(branchList);
    setActiveBranchId(initialBranchId);
    setChatCharacterIds(ids);
    setMessages(timeline);
    setShowCharacterPicker(false);
    setShowMultiCharPanel(false);
    textareaRef.current?.focus();
  }

  async function handleDeleteChat(chatId: string) {
    await api.chatDelete(chatId);
    setChats((prev) => prev.filter((c) => c.id !== chatId));
    if (renamingChatId === chatId) {
      cancelRenameChat();
    }
    if (activeChat?.id === chatId) {
      setActiveChat(null);
      setBranches([]);
      setActiveBranchId(null);
      setMessages([]);
    }
  }

  function startRenameChat(chat: ChatSession) {
    setErrorText("");
    setRenamingChatId(chat.id);
    setRenamingChatTitle(chat.title || "");
  }

  function cancelRenameChat() {
    setRenamingChatId(null);
    setRenamingChatTitle("");
  }

  async function submitRenameChat(chatId: string) {
    const nextTitle = renamingChatTitle.trim();
    if (!nextTitle) {
      setErrorText(t("chat.renameEmptyError"));
      return;
    }
    try {
      const result = await api.chatRename(chatId, nextTitle);
      setChats((prev) => prev.map((chat) => (
        chat.id === chatId ? { ...chat, title: result.title } : chat
      )));
      setActiveChat((prev) => (prev && prev.id === chatId ? { ...prev, title: result.title } : prev));
      cancelRenameChat();
    } catch (error) {
      setErrorText(String(error));
    }
  }

  // Without an active model the server only echoes a placeholder; guide to the picker instead.
  function promptForModel(): boolean {
    if (!needsModel) return false;
    if (simpleModeActive) setShowModelSelector(true);
    else setErrorText(t("chat.modelSetupPickTitle"));
    return true;
  }

  async function handleSend() {
    if ((!input.trim() && attachments.length === 0) || chatGenerationBusy) return;
    if (promptForModel()) return;
    let targetChatId = activeChat?.id;
    let targetBranchId = activeBranchId;
    setErrorText("");
    setShowModelSelector(false);
    const taskId = startChatBackgroundTask(t("chat.send"));
    try {
      let chatId = activeChat?.id;
      let branchId = activeBranchId;
      if (!chatId) {
        const title = input.trim().slice(0, 40) + (input.trim().length > 40 ? "..." : "");
        const created = await api.chatCreate(title);
        setChats((prev) => [created, ...prev]);
        setActiveChat(created);
        activeChatIdRef.current = created.id;
        chatId = created.id;
        const branchList = await api.chatBranches(chatId);
        setBranches(branchList);
        branchId = branchList[0]?.id ?? null;
        setActiveBranchId(branchId);
      }
      updateBackgroundTask(taskId, getChatTaskTemplate(chatId));
      targetChatId = chatId;
      targetBranchId = branchId;
      await Promise.allSettled([
        flushPromptStack(),
        api.rpSetSceneState({ ...sceneState, chatId }),
        api.rpUpdateAuthorNote(chatId, authorNote)
      ]);

      const currentAttachments = [...attachments];
      const currentInput = input;
      setInput("");
      setAttachments([]);
      shouldStickToBottomRef.current = true;

      const optimisticMsg: ChatMessage = {
        id: `temp-${Date.now()}`, chatId, branchId: branchId || "main",
        role: "user", content: currentInput, attachments: currentAttachments, tokenCount: 0, createdAt: new Date().toISOString()
      };
      setMessages((prev) => [...prev, optimisticMsg]);
      startStreamingUi(null, chatId, branchId);

      const updated = await api.chatSend(chatId, currentInput, branchId || undefined, {
        onDelta: appendStreamDelta,
        onToolEvent: handleStreamingToolEvent,
        onDone: () => {}
      }, activePersonaPayload, currentAttachments);
      if (activeChatIdRef.current === chatId) setMessages(updated);
      stopStreamingUi();
      if (backgroundChatTaskIdRef.current === taskId) {
        finishBackgroundTask(taskId);
        clearChatBackgroundTask(taskId);
      }
    } catch (error) {
      stopStreamingUi();
      if (backgroundChatTaskIdRef.current === taskId) {
        failBackgroundTask(taskId, String(error));
        clearChatBackgroundTask(taskId);
      }
      if (targetChatId) await reportGenerationFailure(error, targetChatId, targetBranchId);
      else setErrorText(String(error));
    }
  }

  async function handleAbort() {
    const targetChatId = streamingChatId || activeChat?.id;
    if (!targetChatId) return;
    const taskId = resolveActiveChatTaskId();
    try {
      await api.chatAbort(targetChatId);
      stopStreamingUi();
      autoConvoRef.current = false;
      setAutoConvoRunning(false);
      setAutoConvoProgress(null);
      if (taskId) {
        // A stop the user asked for is a cancellation, not a failure to surface as an error.
        updateBackgroundTask(taskId, { status: "cancelled", result: t("chat.stop"), finishedAt: Date.now() });
        clearChatBackgroundTask(taskId);
      }
      if (activeChatIdRef.current === targetChatId) await refreshActiveTimeline();
    } catch (error) {
      setErrorText(String(error));
    }
  }

  async function handleRegenerate() {
    if (!activeChat || chatGenerationBusy) return;
    if (promptForModel()) return;
    const targetChatId = activeChat.id;
    const targetBranchId = activeBranchId;
    setErrorText("");
    const taskId = startChatBackgroundTask(t("chat.regenerate"), getChatTaskTemplate(activeChat.id));
    try {
      await flushPromptStack();
      startStreamingUi(null, targetChatId);
      const updated = await api.chatRegenerate(targetChatId, targetBranchId || undefined, {
        onDelta: appendStreamDelta,
        onToolEvent: handleStreamingToolEvent,
        onDone: () => {}
      });
      if (activeChatIdRef.current === targetChatId) setMessages(updated);
      stopStreamingUi();
      if (backgroundChatTaskIdRef.current === taskId) {
        finishBackgroundTask(taskId);
        clearChatBackgroundTask(taskId);
      }
    } catch (error) {
      stopStreamingUi();
      if (backgroundChatTaskIdRef.current === taskId) {
        failBackgroundTask(taskId, String(error));
        clearChatBackgroundTask(taskId);
      }
      await reportGenerationFailure(error, targetChatId, targetBranchId);
    }
  }

  async function handleCompress() {
    if (!activeChat) return;
    setErrorText("");
    setCompressing(true);
    try {
      const result = await api.chatCompressContext(activeChat.id, activeBranchId || undefined);
      if (!result.summary) throw new Error(t("context.compressFailed"));
      setContextManagerOpen(true);
    } catch (error) {
      setErrorText(String(error));
    }
    setCompressing(false);
  }

  async function handleExportChatJson() {
    if (!activeChat || exportingChat) return;
    setErrorText(""); return exportChatJson(activeChat.id, activeChat.title, activeBranchId || undefined);
  }

  function buildClipboardFilename(file: File, index: number): string {
    const original = String(file.name || "").trim();
    if (original) return original;
    const type = String(file.type || "").toLowerCase();
    const ext = type.startsWith("image/")
      ? type.slice("image/".length).replace(/[^a-z0-9]+/gi, "") || "png"
      : "bin";
    return `pasted-image-${Date.now()}-${index + 1}.${ext}`;
  }

  async function readFileAsBase64(file: File): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        resolve(result.split(",")[1] || result);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function uploadComposerFiles(files: File[]) {
    if (!files.length) return;
    setUploading(true);
    try {
      for (const [index, file] of files.entries()) {
        const uploadFile = file.name
          ? file
          : new File([file], buildClipboardFilename(file, index), { type: file.type || "image/png" });
        const base64 = await readFileAsBase64(uploadFile);
        const attachment = await api.uploadFile(base64, uploadFile.name);
        const mimeType = attachment.mimeType || file.type || guessMimeType(file.name);
        const normalizedAttachment: FileAttachment = {
          ...attachment,
          mimeType
        };
        if (attachment.type === "image") {
          normalizedAttachment.dataUrl = `data:${mimeType};base64,${base64}`;
        }
        setAttachments((prev) => [...prev, normalizedAttachment]);
      }
    } catch (error) {
      setErrorText(String(error));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    await uploadComposerFiles(files);
  }

  function handleComposerPaste(e: ReactClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.kind === "file" && String(item.type || "").startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((item): item is File => Boolean(item));

    if (imageFiles.length === 0) return;
    e.preventDefault();
    setErrorText("");
    void uploadComposerFiles(imageFiles);
  }

  function renderToolResultPreview(result: string, summary?: string, media?: ToolResultMediaItem[]) {
    return (
      <ToolResultPreview
        result={result}
        summary={summary}
        media={media}
        onPreview={previewAttachment}
        t={t}
      />
    );
  }

  function removeAttachment(id: string) { setAttachments((prev) => prev.filter((a) => a.id !== id)); }

  function resolveAttachmentHref(att: FileAttachment): string | null {
    return imageSourceFromAttachment(att) || resolveApiAssetUrl(att.url);
  }

  async function openAttachmentRaw(att: FileAttachment) {
    const href = resolveAttachmentHref(att);
    if (!href) return;
    if (window.electronAPI) {
      await window.electronAPI.openExternal(href);
      return;
    }
    window.open(href, "_blank", "noopener,noreferrer");
  }

  function previewAttachment(att: FileAttachment) {
    const imageSrc = imageSourceFromAttachment(att);
    if (imageSrc) {
      setAttachmentViewer({ attachment: att, mode: "image", previewUrl: imageSrc });
      return;
    }
    if (att.type === "text" && String(att.content || "").trim()) {
      setAttachmentViewer({ attachment: att, mode: "text" });
      return;
    }
    void openAttachmentRaw(att);
  }

  async function handleDelete(messageId: string) {
    if (deletingMessageIds[messageId]) return;
    setDeletingMessageIds((prev) => ({ ...prev, [messageId]: true }));
    try {
      await new Promise((resolve) => setTimeout(resolve, MESSAGE_DELETE_ANIMATION_MS));
      const result = await api.chatDeleteMessage(messageId);
      setMessages(result.timeline);
    } catch (error) {
      setErrorText(String(error));
    } finally {
      setDeletingMessageIds((prev) => {
        if (!prev[messageId]) return prev;
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
    }
  }

  async function saveEdit(messageId: string) {
    const result = await api.chatEditMessage(messageId, editingValue);
    setEditingId(null);
    setEditingValue("");
    setMessages(result.timeline);
  }

  async function applyPreset(preset: string) {
    if (!activeChat) return;
    try {
      const result = await api.rpApplyStylePreset(activeChat.id, preset);
      if (result.sceneState) {
        const nextMode = resolveChatMode(result.sceneState);
        setSceneState({
          chatId: activeChat.id,
          mood: result.sceneState.mood || DEFAULT_SCENE_STATE.mood,
          pacing: result.sceneState.pacing || DEFAULT_SCENE_STATE.pacing,
          intensity: typeof result.sceneState.intensity === "number" ? result.sceneState.intensity : DEFAULT_SCENE_STATE.intensity,
          variables: sanitizeSceneVariables(result.sceneState.variables),
          chatMode: nextMode,
          pureChatMode: nextMode === "pure_chat"
        });
      }
      setActivePreset(preset);
      api.chatSavePreset(activeChat.id, preset).catch(() => {});
    } catch (error) {
      setErrorText(String(error));
    }
  }

  // Picking a model applies it right away; a separate OK step left the picker
  // showing a model that chat was not using yet.
  async function selectChatModel(modelId: string) {
    setChatModelId(modelId);
    if (!chatProviderId || !modelId || activatingModel) return;
    setActivatingModel(true);
    try {
      const result = await api.providerActivateModel(chatProviderId, modelId);
      const updated = result.settings;
      // Writer and Settings stay mounted; tell them before applying our friendlier label.
      window.dispatchEvent(new CustomEvent("settings-change", { detail: updated }));
      window.dispatchEvent(new CustomEvent("active-model-change", { detail: updated }));
      setActiveModelLabel(result.activeModelLabel || updated.activeModel || "");
      if (updated.activeProviderId) setChatProviderId(updated.activeProviderId);
      if (result.actualModelId) setChatModelId(result.actualModelId);
      if (updated.samplerConfig) setSamplerConfig(updated.samplerConfig);
    } catch (error) {
      setErrorText(String(error));
    } finally {
      setActivatingModel(false);
    }
  }

  function parsePhraseBansInput(raw: string): string[] {
    return raw
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function applyChatCharactersResult(
    chatId: string,
    result: { characterIds: string[]; characterId: string | null }
  ) {
    setChatCharacterIds(result.characterIds);
    setActiveChat((prev) => (
      prev && prev.id === chatId
        ? { ...prev, characterIds: result.characterIds, characterId: result.characterId }
        : prev
    ));
    setChats((prev) => prev.map((chat) => (
      chat.id === chatId
        ? { ...chat, characterIds: result.characterIds, characterId: result.characterId }
        : chat
    )));
  }

  // Multi-character: add/remove characters from chat
  async function addCharacterToChat(charId: string) {
    if (!activeChat || chatCharacterIds.includes(charId)) return;
    const chatId = activeChat.id;
    const prevIds = [...chatCharacterIds];
    const newIds = [...chatCharacterIds, charId];
    setChatCharacterIds(newIds);
    try {
      const result = await api.chatUpdateCharacters(chatId, newIds);
      applyChatCharactersResult(chatId, result);
    } catch (error) {
      setChatCharacterIds(prevIds);
      setErrorText(String(error));
    }
  }

  async function removeCharacterFromChat(charId: string) {
    if (!activeChat) return;
    const chatId = activeChat.id;
    const prevIds = [...chatCharacterIds];
    const newIds = chatCharacterIds.filter((id) => id !== charId);
    setChatCharacterIds(newIds);
    try {
      const result = await api.chatUpdateCharacters(chatId, newIds);
      applyChatCharactersResult(chatId, result);
    } catch (error) {
      setChatCharacterIds(prevIds);
      setErrorText(String(error));
    }
  }

  async function reorderCharactersInChat(sourceId: string, targetId: string) {
    if (!activeChat || sourceId === targetId) return;
    const chatId = activeChat.id;
    const prevIds = [...chatCharacterIds];
    const sourceIndex = prevIds.indexOf(sourceId);
    const targetIndex = prevIds.indexOf(targetId);
    if (sourceIndex === -1 || targetIndex === -1) return;

    const nextIds = [...prevIds];
    const [moved] = nextIds.splice(sourceIndex, 1);
    nextIds.splice(targetIndex, 0, moved);

    setChatCharacterIds(nextIds);
    try {
      const result = await api.chatUpdateCharacters(chatId, nextIds);
      applyChatCharactersResult(chatId, result);
    } catch (error) {
      setChatCharacterIds(prevIds);
      setErrorText(String(error));
    }
  }

  function toggleNewMultiCharPicker() {
    const shouldOpen = !showMultiCharPanel || multiCharPickerMode !== "new";
    setShowCharacterPicker(false);
    setMultiCharPickerMode("new");
    if (shouldOpen) setMultiCharDraftIds([]);
    setShowMultiCharPanel(shouldOpen);
  }

  function openEditMultiCharPicker() {
    setShowCharacterPicker(false);
    setMultiCharPickerMode("edit");
    setShowMultiCharPanel(true);
  }

  function addCharacterFromPicker(charId: string) {
    if (multiCharPickerMode === "new") {
      setMultiCharDraftIds((prev) => prev.includes(charId) ? prev : [...prev, charId]);
      return;
    }
    void addCharacterToChat(charId);
  }

  function removeCharacterFromPicker(charId: string) {
    if (multiCharPickerMode === "new") {
      setMultiCharDraftIds((prev) => prev.filter((id) => id !== charId));
      return;
    }
    void removeCharacterFromChat(charId);
  }

  function reorderCharactersFromPicker(sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    if (multiCharPickerMode === "edit") {
      void reorderCharactersInChat(sourceId, targetId);
      return;
    }
    setMultiCharDraftIds((prev) => {
      const sourceIndex = prev.indexOf(sourceId);
      const targetIndex = prev.indexOf(targetId);
      if (sourceIndex === -1 || targetIndex === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  }

  async function saveLorebooksForChat(nextLorebookIds: string[]) {
    if (!activeChat) return;
    const normalizedIds = Array.from(new Set(nextLorebookIds.map((id) => String(id || "").trim()).filter(Boolean)));
    const primaryLorebookId = normalizedIds[0] || null;
    setActiveLorebookIds(normalizedIds);
    setActiveChat({ ...activeChat, lorebookId: primaryLorebookId, lorebookIds: normalizedIds });
    setChats((prev) => prev.map((chat) => (
      chat.id === activeChat.id ? { ...chat, lorebookId: primaryLorebookId, lorebookIds: normalizedIds } : chat
    )));

    if (normalizedIds.length > 0) {
      const hasEnabledLoreBlock = orderedBlocks.some((block) => block.kind === "lore" && block.enabled);
      if (!hasEnabledLoreBlock) {
        const updatedBlocks = orderedBlocks.map((block) => (
          block.kind === "lore" ? { ...block, enabled: true } : block
        ));
        savePromptStack(updatedBlocks);
      }
    }

    try {
      await api.chatSaveLorebooks(activeChat.id, normalizedIds);
    } catch (error) {
      setErrorText(String(error));
    }
  }

  async function toggleLorebookForChat(lorebookId: string, enabled: boolean) {
    const nextIds = enabled
      ? [...activeLorebookIds, lorebookId]
      : activeLorebookIds.filter((id) => id !== lorebookId);
    await saveLorebooksForChat(nextIds);
  }

  async function updateChatRag(nextEnabled: boolean, nextCollectionIds: string[]) {
    if (!activeChat) return;
    const normalizedIds = Array.from(new Set(nextCollectionIds.map((id) => String(id || "").trim()).filter(Boolean)));
    setChatRagEnabled(nextEnabled);
    setChatRagCollectionIds(normalizedIds);
    try {
      await api.chatSaveRag(activeChat.id, nextEnabled, normalizedIds);
    } catch (error) {
      setErrorText(String(error));
    }
  }

  // Next turn for a specific character (multi-char)
  async function handleSelectVariant(messageId: string, direction: -1 | 1) {
    if (!activeChat || chatGenerationBusy || switchingVariant) return;
    const targetChatId = activeChat.id;
    setSwitchingVariant(true);
    try {
      const timeline = await api.chatSelectVariant(targetChatId, messageId, direction, activeBranchId || undefined);
      if (activeChatIdRef.current !== targetChatId) return;
      // The switcher sits under the reply; keep it in view when the reply length changes.
      shouldStickToBottomRef.current = true;
      setMessages(timeline);
    } catch (error) {
      setErrorText(String(error));
      if (activeChatIdRef.current === targetChatId) setMessages(await api.chatTimeline(targetChatId, activeBranchId || undefined));
    } finally {
      setSwitchingVariant(false);
    }
  }

  async function handleNextTurn(characterName: string) {
    if (!activeChat || chatGenerationBusy) return;
    const targetChatId = activeChat.id;
    const targetBranchId = activeBranchId;
    setErrorText("");
    const taskId = startChatBackgroundTask(`${t("chat.nextTurn")}: ${characterName}`, getChatTaskTemplate(activeChat.id));
    startStreamingUi(characterName, targetChatId);
    try {
      await flushPromptStack();
      const updated = await api.chatNextTurn(targetChatId, characterName, targetBranchId || undefined, {
        onDelta: appendStreamDelta,
        onToolEvent: handleStreamingToolEvent,
        onDone: () => {}
      }, false, activePersonaPayload);
      if (activeChatIdRef.current === targetChatId) setMessages(updated);
      stopStreamingUi();
      if (backgroundChatTaskIdRef.current === taskId) {
        finishBackgroundTask(taskId);
        clearChatBackgroundTask(taskId);
      }
    } catch (error) {
      stopStreamingUi();
      if (backgroundChatTaskIdRef.current === taskId) {
        failBackgroundTask(taskId, String(error));
        clearChatBackgroundTask(taskId);
      }
      await reportGenerationFailure(error, targetChatId, targetBranchId, characterName);
    }
  }

  // Auto-conversation: characters take turns automatically
  async function startAutoConversation() {
    if (!activeChat || chatCharacterIds.length < 2 || chatGenerationBusy) return;
    const targetChatId = activeChat.id;
    const targetBranchId = activeBranchId;
    await flushPromptStack();
    autoConvoRef.current = true;
    setAutoConvoRunning(true);
    setAutoConvoProgress(null);
    const taskId = startChatBackgroundTask(t("chat.autoConvo"), {
      ...getChatTaskTemplate(activeChat.id),
      progress: 0
    });

    const charNames = chatCharacterIds
      .map((id) => characters.find((c) => c.id === id))
      .filter((c): c is CharacterDetail => Boolean(c))
      .map((c) => c.name);

    if (charNames.length < 2) {
      autoConvoRef.current = false;
      setAutoConvoRunning(false);
      if (backgroundChatTaskIdRef.current === taskId) {
        failBackgroundTask(taskId, t("chat.autoConvoStop"));
        clearChatBackgroundTask(taskId);
      }
      return;
    }
    const lastAssistantChar = [...messages]
      .reverse()
      .find((msg) => msg.role === "assistant" && msg.characterName && charNames.includes(msg.characterName))
      ?.characterName;
    const startIndex = lastAssistantChar
      ? (Math.max(0, charNames.indexOf(lastAssistantChar)) + 1) % charNames.length
      : 0;
    const turns = Number.isFinite(autoConversationConfig.turns) ? Math.max(1, Math.min(50, Math.floor(autoConversationConfig.turns))) : 1;
    updateBackgroundTask(taskId, {
      progress: 0,
      progressLabel: `0 / ${turns} ${t("chat.turns")}`
    });

    for (let turn = 0; turn < turns; turn++) {
      if (!autoConvoRef.current) break;

      const charName = charNames[(startIndex + turn) % charNames.length];
      setAutoConvoProgress({ done: turn, total: turns, speaker: charName });
      updateBackgroundTask(taskId, {
        progress: (turn / turns) * 100,
        progressLabel: `${turn + 1} / ${turns} · ${charName}`
      });
      startStreamingUi(charName, targetChatId);

      try {
        const updated = await api.chatNextTurn(targetChatId, charName, targetBranchId || undefined, {
          onDelta: appendStreamDelta,
          onToolEvent: handleStreamingToolEvent,
          onDone: () => {}
        }, true, activePersonaPayload); // isAutoConvo = true
        if (activeChatIdRef.current === targetChatId) setMessages(updated);
        stopStreamingUi();
      } catch (error) {
        stopStreamingUi();
        if (backgroundChatTaskIdRef.current === taskId) {
          failBackgroundTask(taskId, String(error));
          clearChatBackgroundTask(taskId);
        }
        await reportGenerationFailure(error, targetChatId, targetBranchId, charName);
        break;
      }

      setAutoConvoProgress({ done: turn + 1, total: turns, speaker: charName });
      updateBackgroundTask(taskId, {
        progress: ((turn + 1) / turns) * 100,
        progressLabel: `${turn + 1} / ${turns} ${t("chat.turns")}`
      });

      if (autoConvoRef.current && turn < turns - 1) {
        await new Promise((r) => setTimeout(r, autoConversationConfig.delayMs));
      }
    }

    autoConvoRef.current = false;
    setAutoConvoRunning(false);
    setAutoConvoProgress(null);
    stopStreamingUi();
    if (backgroundChatTaskIdRef.current === taskId) {
      finishBackgroundTask(taskId);
      clearChatBackgroundTask(taskId);
    }
  }

  function stopAutoConversation() {
    const taskId = resolveActiveChatTaskId();
    autoConvoRef.current = false;
    setAutoConvoRunning(false);
    setAutoConvoProgress(null);
    stopStreamingUi();
    if (taskId) {
      updateBackgroundTask(taskId, { status: "cancelled", result: t("chat.autoConvoStop"), finishedAt: Date.now() });
      clearChatBackgroundTask(taskId);
    }
    if (activeChat) {
      api.chatAbort(activeChat.id).catch(() => {});
    }
  }

  function setChatMode(nextMode: ChatMode) {
    setSceneState((prev) => ({
      ...prev,
      chatMode: nextMode,
      pureChatMode: nextMode === "pure_chat"
    }));
  }

  function setSystemPromptContent(content: string) {
    const normalized = String(content || "");
    const existing = orderedBlocks.find((block) => block.kind === "system");
    let updated: PromptBlock[];
    if (existing) {
      updated = orderedBlocks.map((block) => (
        block.kind === "system" ? { ...block, content: normalized } : block
      ));
    } else {
      const maxOrder = orderedBlocks.reduce((max, block) => Math.max(max, block.order), 0);
      updated = [
        ...orderedBlocks,
        {
          id: `system-${Date.now()}`,
          kind: "system",
          enabled: true,
          order: maxOrder + 1,
          content: normalized
        }
      ];
    }
    savePromptStack(updated);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!uploading) {
        void handleSend();
      }
    }
  }

  function setSceneVariable(key: string, value: string) {
    setSceneState((prev) => ({
      ...prev,
      variables: { ...prev.variables, [key]: value }
    }));
  }

  function setSceneVariablePercent(key: string, value: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    setSceneVariable(key, String(clamped));
  }

  function openSceneControlsEditor() {
    setSceneControlsError("");
    setSceneControlsOpen(true);
  }

  async function saveSceneControls(
    nextVisibility: typeof sceneFieldVisibility,
    nextFields: CustomInspectorField[]
  ) {
    setSceneControlsSaving(true);
    setSceneControlsError("");
    try {
      const updated = await api.settingsUpdate({
        sceneFieldVisibility: nextVisibility,
        customInspectorFields: nextFields
      });
      setSceneFieldVisibility({
        ...DEFAULT_SCENE_FIELD_VISIBILITY,
        ...(updated.sceneFieldVisibility || nextVisibility)
      });
      setCustomInspectorFields(Array.isArray(updated.customInspectorFields) ? updated.customInspectorFields : nextFields);
      setSceneControlsOpen(false);
    } catch (error) {
      setSceneControlsError(error instanceof Error ? error.message : String(error));
    } finally {
      setSceneControlsSaving(false);
    }
  }

  function toggleSection(key: string) {
    setInspectorSection((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  // Get character info for message display
  const chatCharacters = useMemo(() => {
    return chatCharacterIds
      .map((id) => characters.find((c) => c.id === id))
      .filter((c): c is CharacterDetail => Boolean(c));
  }, [chatCharacterIds, characters]);

  const chatRagCollectionsAvailable = useMemo(
    () => ragCollections.filter((collection) => collection.scope === "global" || collection.scope === "chat"),
    [ragCollections]
  );

  const activeChatCharacter = useMemo(() => {
    if (!activeChat?.characterId && chatCharacterIds.length === 0) return null;
    const primaryId = chatCharacterIds[0] || activeChat?.characterId;
    return primaryId ? characters.find((c) => c.id === primaryId) ?? null : null;
  }, [activeChat, chatCharacterIds, characters]);

  const streamingRenderedHtml = useMemo(() => {
    if (!streamText) return "";
    const streamChar = streamingCharacterName
      ? (chatCharacters.find((item) => item.name === streamingCharacterName) ?? null)
      : activeChatCharacter;
    const renderCharName = streamChar?.name || activeChatCharacter?.name;
    return renderContentWithFallback(
      streamText,
      renderCharName,
      activePersona?.name || t("chat.user"),
      securitySettings
    );
  }, [streamText, streamingCharacterName, chatCharacters, activeChatCharacter, activePersona, t, securitySettings]);
  function getCharacterForMessage(msg: ChatMessage): CharacterDetail | null {
    if (msg.characterName) {
      return chatCharacters.find((c) => c.name === msg.characterName) ?? null;
    }
    return activeChatCharacter;
  }

  async function handleRenderedContentClick(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href || href.startsWith("#")) {
      event.preventDefault();
      return;
    }
    if (!securitySettings.allowExternalLinks) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    if (window.electronAPI) {
      await window.electronAPI.openExternal(href);
      return;
    }
    window.open(href, "_blank", "noopener,noreferrer");
  }

  // Persona helpers
  async function savePersona() {
    if (!editingPersona) return;
    if (editingPersona.id) {
      const updated = await api.personaUpdate(editingPersona.id, editingPersona);
      setPersonas((prev) => prev.map((p) => p.id === updated.id ? updated : p));
      if (activePersona?.id === updated.id) setActivePersona(updated);
    } else {
      const created = await api.personaCreate(editingPersona);
      setPersonas((prev) => [...prev, created]);
      setActivePersona(created);
    }
    setEditingPersona(null);
  }

  async function deletePersona(id: string) {
    await api.personaDelete(id);
    setPersonas((prev) => prev.filter((p) => p.id !== id));
    if (activePersona?.id === id) setActivePersona(null);
    setEditingPersona(null);
  }

  return (
    <>
      <AttachmentPreviewModal
        viewer={attachmentViewer}
        onClose={() => setAttachmentViewer(null)}
        onOpenRaw={openAttachmentRaw}
        t={t}
      />

      {showChatSearchModal && (
        <ModalShell
          title={t("chat.searchChats")}
          onClose={() => {
            setShowChatSearchModal(false);
            setChatSearchQuery("");
          }}
          closeLabel={t("chat.cancel")}
          size="sm"
          originId="chat-search"
          icon={(
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.1-5.15a6.25 6.25 0 11-12.5 0 6.25 6.25 0 0112.5 0z" />
            </svg>
          )}
          bodyClassName="chat-search-modal-body"
        >
          <div className="chat-search-modal-field">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.1-5.15a6.25 6.25 0 11-12.5 0 6.25 6.25 0 0112.5 0z" />
            </svg>
            <input
              ref={chatSearchModalInputRef}
              data-modal-autofocus
              value={chatSearchQuery}
              onChange={(event) => setChatSearchQuery(event.target.value)}
              placeholder={t("chat.searchChats")}
              className="chat-search-modal-input"
            />
            {chatSearchQuery && (
              <button type="button" onClick={() => setChatSearchQuery("")} aria-label={t("chat.cancel")}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
          <div className="chat-search-modal-results">
            {filteredChats.length === 0 ? (
              <EmptyState title={t("chat.noSearchResults")} description={t("chat.noSearchResultsDesc")} />
            ) : filteredChats.slice(0, 40).map((chat) => {
              const primaryId = chat.characterId || chat.characterIds?.[0] || null;
              const character = primaryId ? characters.find((item) => item.id === primaryId) : null;
              const multiCount = chat.characterIds?.length || 0;
              return (
                <button
                  key={chat.id}
                  type="button"
                  className={`chat-search-result ${activeChat?.id === chat.id ? "is-active" : ""}`}
                  onClick={() => {
                    activeChatIdRef.current = chat.id;
                    setActiveChat(chat);
                    setShowChatSearchModal(false);
                    setChatSearchQuery("");
                    if (simpleModeActive && window.innerWidth < 1280) setSimpleSidebarOpen(false);
                  }}
                >
                  <AvatarBadge
                    name={character?.name || chat.title}
                    src={resolveApiAssetUrl(character?.avatarUrl)}
                    className="h-9 w-9 rounded-full"
                    fallbackClassName="bg-accent-subtle text-[10px] font-bold text-accent"
                  />
                  <span className="min-w-0 flex-1 text-left">
                    <span className="chat-search-result-title">{chat.title}</span>
                    <span className="chat-search-result-meta">
                      {new Date(chat.createdAt).toLocaleString()}{multiCount > 1 ? ` · ${multiCount} chars` : ""}
                    </span>
                  </span>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              );
            })}
          </div>
        </ModalShell>
      )}

      <PersonaModal
        open={showPersonaModal}
        personas={personas}
        activePersona={activePersona}
        editingPersona={editingPersona}
        onClose={() => {
          setShowPersonaModal(false);
          setEditingPersona(null);
        }}
        onSelect={(persona) => {
          setActivePersona(persona);
          setShowPersonaModal(false);
        }}
        onSetDefault={async (personaId) => {
          await api.personaSetDefault(personaId);
          setPersonas((prev) => prev.map((persona) => ({ ...persona, isDefault: persona.id === personaId })));
        }}
        onStartEdit={setEditingPersona}
        onEditChange={setEditingPersona}
        onCreateNew={() => setEditingPersona({ id: "", name: "", description: "", personality: "", scenario: "", isDefault: false, createdAt: "" })}
        onSave={savePersona}
        onDelete={deletePersona}
        t={t}
      />

      <SceneControlsEditor
        open={sceneControlsOpen}
        saving={sceneControlsSaving}
        errorText={sceneControlsError}
        builtInVisibility={sceneFieldVisibility}
        customFields={customInspectorFields}
        onClose={() => {
          if (sceneControlsSaving) return;
          setSceneControlsOpen(false);
        }}
        onSave={(nextVisibility, nextFields) => {
          void saveSceneControls(nextVisibility, nextFields);
        }}
        t={t}
      />

      <SimpleSceneModal
        open={simpleModeActive && simpleSceneOpen}
        pureChatMode={pureChatMode}
        sceneState={sceneState}
        sceneFieldVisibility={sceneFieldVisibility}
        visibleCustomSceneFields={visibleCustomSceneFields}
        onClose={() => setSimpleSceneOpen(false)}
        onEditControls={openSceneControlsEditor}
        onSceneStateChange={setSceneState}
        onSceneVariableChange={setSceneVariable}
        onSceneVariablePercentChange={setSceneVariablePercent}
        t={t}
      />

      <ThreePanelLayout
        layout={zenMode ? "center" : "three"}
        className={simpleModeActive ? `chat-simple-layout ${simpleSidebarOpen ? "is-sidebar-open" : "is-sidebar-closed"} ${simpleInspectorOpen ? "is-inspector-open" : "is-inspector-closed"} ${simpleHomeState ? "is-home" : "is-thread"}` : ""}
        leftClassName={simpleModeActive ? "chat-simple-sidebar-panel" : ""}
        centerClassName={simpleModeActive ? "chat-simple-center-panel" : ""}
        rightClassName={simpleModeActive ? "chat-simple-right-panel" : ""}
        leftId={simpleModeActive ? "chat-simple-history-sidebar" : undefined}
        rightId={simpleModeActive ? "chat-simple-inspector-sidebar" : undefined}
        leftAriaLabel={simpleModeActive ? t("chat.title") : undefined}
        rightAriaLabel={simpleModeActive ? t("chat.contextSetup") : undefined}
        panelBackdrop={simpleModeActive ? (
          <button
            type="button"
            className="chat-simple-panel-backdrop"
            aria-label={t("common.close")}
            onClick={() => {
              setSimpleSidebarOpen(false);
              setSimpleInspectorOpen(false);
            }}
          />
        ) : undefined}
        rightInert={simpleModeActive && !simpleInspectorOpen}
        left={
          <>
            {simpleModeActive ? (
              <>
                <div className={`chat-simple-sidebar-header ${simpleSidebarCollapsed ? "is-collapsed" : "is-open"}`}>
                  <button
                    onClick={() => openSimpleSidebar()}
                    className="chat-simple-sidebar-toggle"
                    aria-label={simpleSidebarCollapsed ? t("chat.title") : t("common.close")}
                    aria-expanded={!simpleSidebarCollapsed}
                    aria-controls="chat-simple-history-sidebar"
                    title={simpleSidebarCollapsed ? t("chat.title") : t("common.close")}
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      {simpleSidebarCollapsed ? (
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                      ) : (
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
                      )}
                    </svg>
                  </button>
                  {!simpleSidebarCollapsed && (
                    <div className="min-w-0">
                      <h2 className="chat-sidebar-heading">{t("chat.title")}</h2>
                    </div>
                  )}
                </div>
                <div className={`chat-simple-actions ${simpleSidebarCollapsed ? "is-collapsed" : "is-open"}`}>
                  <button
                    onClick={() => handleCreateChat()}
                    className="chat-simple-action-button is-primary"
                    aria-label={t("chat.new")}
                    title={t("chat.new")}
                  >
                    <svg className="chat-simple-action-icon h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
                    </svg>
                    {!simpleSidebarCollapsed && <span>{t("chat.new")}</span>}
                  </button>
                  {simpleSidebarCollapsed && (
                  <button
                    onClick={() => {
                      openSimpleSidebar(true);
                      window.requestAnimationFrame(() => sidebarSearchInputRef.current?.focus());
                    }}
                    className="chat-simple-action-button"
                    aria-label={t("chat.searchChats")}
                    title={t("chat.searchChats")}
                  >
                    <svg className="chat-simple-action-icon h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.1-5.15a6.25 6.25 0 11-12.5 0 6.25 6.25 0 0112.5 0z" />
                    </svg>
                    {!simpleSidebarCollapsed && <span>{t("chat.searchChats")}</span>}
                  </button>
                  )}
                  <button
                    onClick={() => {
                      openSimpleSidebar(true);
                      const shouldOpen = !showCharacterPicker && !showMultiCharPanel;
                      setShowCharacterPicker(shouldOpen);
                      setShowMultiCharPanel(false);
                      setMultiCharPickerMode("new");
                    }}
                    className={`chat-simple-action-button ${showCharacterPicker || showMultiCharPanel ? "is-active" : ""}`}
                    title={t("tab.characters")}
                    aria-pressed={showCharacterPicker || showMultiCharPanel}
                  >
                    <svg className="chat-simple-action-icon h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                    {!simpleSidebarCollapsed && <span>{t("tab.characters")}</span>}
                  </button>
                </div>
                {!simpleSidebarCollapsed && <ChatHistorySearch query={chatSearchQuery} onChange={setChatSearchQuery} inputRef={sidebarSearchInputRef} />}
              </>
            ) : (
              <PanelTitle
                action={
                  <div className="flex gap-1">
                    <button onClick={() => {
                      const shouldOpen = !showCharacterPicker && !showMultiCharPanel;
                      setShowCharacterPicker(shouldOpen);
                      setShowMultiCharPanel(false);
                    }}
                      className="flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-text-secondary hover:bg-bg-hover"
                      title={t("tab.characters")}>
                      <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                    </button>
                    <button onClick={() => handleCreateChat()}
                      className="flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-text-inverse hover:bg-accent-hover">
                      <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                      </svg>
                      {t("chat.new")}
                    </button>
                  </div>
                }
              >
                {t("chat.title")}
              </PanelTitle>
            )}

            {!simpleSidebarCollapsed && showCharacterPicker && (
              <div className="chat-character-picker">
                <div className="chat-character-picker-header">
                  <div>
                    <div className="chat-character-picker-title">{t("tab.characters")}</div>
                    <div className="chat-character-picker-count">{characters.length}</div>
                  </div>
                  <button onClick={() => setShowCharacterPicker(false)} className="chat-character-picker-close" aria-label={t("chat.cancel")}>
                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <div className="chat-character-mode-switch" role="tablist" aria-label={t("tab.characters")}>
                  <button type="button" className="is-active" role="tab" aria-selected="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                    <span>{t("chat.pickerSingle")}</span>
                  </button>
                  <button type="button" role="tab" aria-selected="false" onClick={toggleNewMultiCharPicker}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.36-1.86M17 20H7m10 0v-2a5 5 0 00-10 0v2m0 0H2v-2a3 3 0 015.36-1.86M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    <span>{t("chat.pickerGroup")}</span>
                  </button>
                </div>
                <div className="chat-character-search-wrap">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.1-5.15a6.25 6.25 0 11-12.5 0 6.25 6.25 0 0112.5 0z" />
                  </svg>
                  <input
                    value={characterQuery}
                    onChange={(event) => setCharacterQuery(event.target.value)}
                    placeholder={t("chat.pickCharacter")}
                    className="chat-character-search"
                  />
                </div>
                {characters.length === 0 ? (
                  <p className="chat-character-picker-empty">{t("chat.noCharacters")}</p>
                ) : (
                  <div className="chat-character-picker-list">
                    {filteredCharacters.map((char) => (
                      <button key={char.id}
                        onClick={() => handleCreateChat(char.id)}
                        className="chat-character-option">
                        <AvatarBadge
                          name={char.name}
                          src={resolveApiAssetUrl(char.avatarUrl)}
                          alt={char.name}
                          className="h-8 w-8 rounded-full"
                          fallbackClassName="bg-accent-subtle text-[10px] font-bold text-accent"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="chat-character-option-name">{char.name}</span>
                          {characterMeta(char) ? <span className="chat-character-option-meta">{characterMeta(char)}</span> : null}
                        </span>
                        <svg className="chat-character-option-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                        </svg>
                      </button>
                    ))}
                  </div>
                )}
                <button onClick={() => handleCreateChat()}
                  className="chat-character-empty-action">
                  {t("chat.noCharacter")}
                </button>
              </div>
            )}

            {/* Multi-character panel */}
            {!simpleSidebarCollapsed && showMultiCharPanel && (
              <div className="chat-character-picker is-multi">
                <div className="chat-character-picker-header">
                  <div>
                    <div className="chat-character-picker-title">{t("tab.characters")}</div>
                    <div className="chat-character-picker-count">{multiCharPickerIds.length} / {characters.length}</div>
                  </div>
                  <button onClick={() => setShowMultiCharPanel(false)} className="chat-character-picker-close" aria-label={t("chat.cancel")}>
                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>

                <div className="chat-character-mode-switch" role="tablist" aria-label={t("tab.characters")}>
                  <button type="button" role="tab" aria-selected="false" onClick={() => {
                    setShowMultiCharPanel(false);
                    setShowCharacterPicker(true);
                  }}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                    <span>{t("chat.pickerSingle")}</span>
                  </button>
                  <button type="button" className="is-active" role="tab" aria-selected="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.36-1.86M17 20H7m10 0v-2a5 5 0 00-10 0v2m0 0H2v-2a3 3 0 015.36-1.86M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    <span>{t("chat.pickerGroup")}</span>
                  </button>
                </div>

                <div className="chat-character-search-wrap">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.1-5.15a6.25 6.25 0 11-12.5 0 6.25 6.25 0 0112.5 0z" />
                  </svg>
                  <input
                    value={characterQuery}
                    onChange={(event) => setCharacterQuery(event.target.value)}
                    placeholder={t("chat.pickCharacter")}
                    className="chat-character-search"
                  />
                </div>

                {multiCharPickerIds.length > 0 && (
                  <div className="chat-multi-selected-list">
                    {multiCharPickerIds.map((cid) => {
                      const ch = characters.find((c) => c.id === cid);
                      if (!ch) return null;
                      return (
                        <div
                          key={cid}
                          className={`chat-character-option chat-multi-selected-item is-selected ${draggingCharacterId === cid ? "is-dragging" : ""}`}
                          draggable={multiCharPickerIds.length > 1}
                          onDragStart={(e) => {
                            setDraggingCharacterId(cid);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onDragOver={(e) => {
                            if (!draggingCharacterId || draggingCharacterId === cid) return;
                            e.preventDefault();
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (!draggingCharacterId || draggingCharacterId === cid) return;
                            reorderCharactersFromPicker(draggingCharacterId, cid);
                            setDraggingCharacterId(null);
                          }}
                          onDragEnd={() => setDraggingCharacterId(null)}
                        >
                          <AvatarBadge
                            name={ch.name}
                            src={resolveApiAssetUrl(ch.avatarUrl)}
                            className="h-7 w-7 rounded-full"
                            fallbackClassName="bg-accent-subtle text-[9px] font-bold text-accent"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="chat-character-option-name">{ch.name}</span>
                            {characterMeta(ch) ? <span className="chat-character-option-meta">{characterMeta(ch)}</span> : null}
                          </span>
                          <button onClick={() => removeCharacterFromPicker(cid)}
                            className="chat-multi-selected-remove" aria-label={`${t("chat.removeCharacter")}: ${ch.name}`}>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="chat-multi-available-list">
                  {filteredCharacters.filter((c) => !multiCharPickerIds.includes(c.id)).map((char) => (
                    <button key={char.id} onClick={() => addCharacterFromPicker(char.id)}
                      className="chat-character-option">
                      <AvatarBadge
                        name={char.name}
                        src={resolveApiAssetUrl(char.avatarUrl)}
                        className="h-7 w-7 rounded-full"
                        fallbackClassName="bg-bg-tertiary text-[9px] font-bold text-text-secondary"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="chat-character-option-name">{char.name}</span>
                        {characterMeta(char) ? <span className="chat-character-option-meta">{characterMeta(char)}</span> : null}
                      </span>
                      <svg className="chat-character-option-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
                      </svg>
                    </button>
                  ))}
                </div>

                {multiCharPickerMode === "new" && multiCharDraftIds.length >= 2 && (
                  <button onClick={() => {
                    const multiIds = [...multiCharDraftIds];
                    setShowMultiCharPanel(false);
                    handleCreateChat(multiIds[0], multiIds);
                  }}
                    className="chat-multi-create-button">
                    {t("chat.startGroupChat")} · {multiCharDraftIds.length}
                  </button>
                )}
              </div>
            )}

            {!simpleSidebarCollapsed && (
            <ChatHistoryList
              chats={simpleModeActive ? filteredChats : chats} searching={simpleModeActive && Boolean(chatSearchQuery.trim())}
              characters={characters} activeChatId={activeChat?.id} simple={simpleModeActive}
              renamingId={renamingChatId} renamingTitle={renamingChatTitle}
              onRenamingTitleChange={setRenamingChatTitle} onRename={startRenameChat}
              onSaveRename={(id) => { void submitRenameChat(id); }} onCancelRename={cancelRenameChat}
              onDelete={(id) => { void handleDeleteChat(id); }}
              onSelect={(chat) => {
                activeChatIdRef.current = chat.id;
                setActiveChat(chat);
                if (simpleModeActive && window.innerWidth < 1280) setSimpleSidebarOpen(false);
              }}
            />
            )}

            {!simpleModeActive && <ChatRpPresets activePreset={activePreset} expanded={!presetsCollapsed}
              onToggle={() => setPresetsCollapsed(!presetsCollapsed)} onApply={(preset) => { void applyPreset(preset); }} />}
            {!simpleSidebarCollapsed && simpleModeActive && (
              <button type="button" className="chat-sidebar-context-link" aria-expanded={simpleInspectorOpen}
                aria-controls="chat-simple-inspector-sidebar" onClick={() => {
                  setSimpleInspectorSection("context"); openSimpleInspector(true);
                }}>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-xs font-medium">{t("chat.contextSetup")}</span>
                  <span className="mt-1 block truncate text-[11px] text-text-tertiary">{activePersona?.name || t("chat.user")}{selectedLorebooks.length > 0 ? ` · ${selectedLorebooks.length} ${t("chat.lorebook")}` : ""}</span>
                </span>
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
              </button>
            )}
            <PluginSlotMount
              slotId="chat.sidebar.bottom"
              contextPayload={{
                chatId: activeChat?.id || null,
                branchId: activeBranchId,
                mode: chatMode,
                simpleMode: simpleModeActive
              }}
            />
          </>
        }
        center={
          <>
            {simpleModeActive && (
              <div className={`chat-simple-ambient ${simpleHomeState ? "is-home" : "is-thread"}`} aria-hidden="true">
                <span className="chat-simple-blob blob-a" />
                <span className="chat-simple-blob blob-b" />
                <span className="chat-simple-blob blob-c" />
              </div>
            )}
            {simpleModeActive && simpleHomeState && (
              <div className="chat-simple-top-controls">
                <button
                  onClick={() => openSimpleSidebar()}
                  className="chat-simple-top-button chat-simple-top-sidebar xl:hidden!"
                  aria-expanded={simpleSidebarOpen} aria-controls="chat-simple-history-sidebar"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                  {t("chat.title")}
                </button>
              </div>
            )}

            <div
              ref={simpleThreadChromeRef}
              className={simpleModeActive && !simpleHomeState ? "chat-simple-thread-chrome" : "chat-thread-chrome"}
            >
            {(!simpleModeActive || !simpleHomeState) && (
            <div className={`mb-3 ${simpleModeActive ? "chat-simple-thread-header" : ""}`}>
              {!simpleModeActive ? (
                <div className="rounded-xl border border-border-subtle bg-bg-primary/95 p-3 shadow-[0_18px_40px_rgba(0,0,0,0.18)]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-semibold text-text-primary">
                          {activeChat ? activeChat.title : t("tab.chat")}
                        </h2>
                        {!zenMode && contextTrigger}
                        {!zenMode && <BranchManager branches={branches} activeBranchId={activeBranchId} disabled={chatGenerationBusy} onSelect={setActiveBranchId} onRename={renameBranch} onDelete={removeBranch} />}
                      </div>
                      <div className="mt-3 grid gap-2 xl:grid-cols-[minmax(180px,1fr)_minmax(240px,1.2fr)_180px]">
                        <div>
                          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("settings.provider")}</label>
                          <select
                            value={chatProviderId}
                            disabled={activatingModel}
                            onChange={(e) => setChatProviderId(e.target.value)}
                            className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-xs text-text-primary"
                          >
                            <option value="">{t("settings.selectProvider")}</option>
                            {providers.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("chat.model")}</label>
                          <select
                            value={chatModelId}
                            disabled={activatingModel || loadingModels || !chatProviderId}
                            onChange={(e) => { void selectChatModel(e.target.value); }}
                            className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-xs text-text-primary disabled:opacity-60"
                          >
                            <option value="">{chatProviderId ? t("settings.selectModel") : t("chat.selectProviderFirst")}</option>
                            {models.map((m) => (<option key={m.id} value={m.id}>{m.label || m.id}</option>))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("inspector.chatMode")}</label>
                          <select
                            value={chatMode}
                            onChange={(e) => setChatMode(e.target.value as ChatMode)}
                            className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-xs text-text-primary"
                          >
                            <option value="rp">{t("inspector.modeRp")}</option>
                            <option value="light_rp">{t("inspector.modeLightRp")}</option>
                            <option value="pure_chat">{t("inspector.modePureChat")}</option>
                          </select>
                        </div>
                      </div>
                      <ChatModeHint chatMode={chatMode} hasCharacter={chatCharacterIds.length > 0} onSwitchToPureChat={() => setChatMode("pure_chat")} className="mt-2" />
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-text-tertiary">
                        {activeModelLabel ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-success/20 bg-success/10 px-2 py-1 text-success">
                            <span className="h-1.5 w-1.5 rounded-full bg-success" />
                            {activeModelDisplayLabel}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/20 bg-warning/10 px-2 py-1 text-warning">
                            <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
                            </svg>
                            {t("chat.noModel")}
                          </span>
                        )}
                        {(loadingModels || activatingModel) && <span>{t("chat.loading")}</span>}
                        <SamplerPresetSelect presets={samplerPresets} samplerConfig={samplerConfig} disabled={chatGenerationBusy} onApply={(preset) => setSamplerConfig({ ...preset.samplerConfig })} />
                        <RpReasoningToggle enabled={rpReasoningEnabled} disabled={chatGenerationBusy || savingRpReasoning} variant="status" onToggle={() => { void toggleRpReasoning(); }} />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {chatGenerationBusy && (
                        <button onClick={handleAbort}
                          className="vellium-button vellium-button-danger">
                          {t("chat.stop")}
                        </button>
                      )}
                      <button onClick={handleRegenerate}
                        disabled={chatGenerationBusy || !activeChat || messages.length === 0}
                        className="vellium-button vellium-button-secondary">
                        {t("chat.regenerate")}
                      </button>
                      <button onClick={handleCompress}
                        disabled={compressing || chatGenerationBusy || !activeChat || messages.length < 4}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          compressing
                            ? "border-accent bg-accent-subtle text-accent"
                            : "border-border text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                        } disabled:cursor-not-allowed disabled:opacity-40`}>
                        {compressing ? t("chat.compressing") : t("chat.compress")}
                      </button>
                      <button
                        onClick={() => { void handleExportChatJson(); }}
                        disabled={exportingChat || !activeChat}
                        className="rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
                        title={t("chat.exportJson")}
                      >
                        {exportingChat ? t("chat.exporting") : t("chat.exportJson")}
                      </button>
                      <button
                        onClick={() => { if (activeChat) void novelBridge.start(activeChat.id, activeBranchId); }}
                        disabled={novelBridge.creating || !activeChat || chatGenerationBusy || messages.length === 0}
                        className="rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
                        title={t("chat.toNovelHint")}
                      >
                        {novelBridge.creating ? t("chat.toNovelBusy") : t("chat.toNovel")}
                      </button>
                      <button
                        onClick={() => setZenMode((prev) => !prev)}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          zenMode
                            ? "border-accent-border bg-accent-subtle text-accent"
                            : "border-border text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                        }`}
                        title={zenMode ? t("chat.exitZenMode") : t("chat.zenMode")}
                      >
                        {zenMode ? t("chat.exitZenMode") : t("chat.zenMode")}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="chat-simple-thread-bar">
                  <button
                    onClick={() => openSimpleSidebar()}
                    className="chat-simple-thread-sidebar xl:hidden!"
                    aria-expanded={simpleSidebarOpen} aria-controls="chat-simple-history-sidebar"
                    aria-label={t("chat.title")}
                    title={t("chat.title")}
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                    </svg>
                  </button>
                  <h2 className="chat-simple-thread-title truncate">
                    {activeChat ? activeChat.title : t("tab.chat")}
                  </h2>
                  {!zenMode && contextTrigger}
                  {!zenMode && <BranchManager branches={branches} activeBranchId={activeBranchId} disabled={chatGenerationBusy} simple onSelect={setActiveBranchId} onRename={renameBranch} onDelete={removeBranch} />}
                  <div className="flex-1" />
                  <div className="chat-simple-thread-actions">
                    {chatGenerationBusy && (
                      <button onClick={handleAbort} aria-label={t("chat.stop")} title={t("chat.stop")}
                        className="chat-simple-thread-action-btn is-danger">
                        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <rect x="6" y="6" width="12" height="12" rx="1" />
                        </svg>
                        <span>{t("chat.stop")}</span>
                      </button>
                    )}
                    <button onClick={handleRegenerate}
                      disabled={chatGenerationBusy || !activeChat || messages.length === 0}
                      className="chat-simple-thread-action-btn" aria-label={t("chat.regenerate")} title={t("chat.regenerate")}>
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h4.586M20 20v-5h-4.586M4.93 9A8 8 0 0119.07 9M19.07 15A8 8 0 014.93 15" />
                      </svg>
                      <span>{t("chat.regenerate")}</span>
                    </button>
                    <SimpleChatActionsMenu
                      compressDisabled={chatGenerationBusy || !activeChat || messages.length < 4}
                      compressing={compressing}
                      exportDisabled={!activeChat}
                      exporting={exportingChat}
                      onCompress={handleCompress}
                      onExport={() => { void handleExportChatJson(); }}
                      novelDisabled={!activeChat || chatGenerationBusy || messages.length === 0}
                      creatingNovel={novelBridge.creating}
                      onNovel={() => { if (activeChat) void novelBridge.start(activeChat.id, activeBranchId); }}
                    />
                  </div>
                </div>
              )}
            </div>
            )}

            {errorText && (
              <div className={`mb-3 flex items-center gap-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 ${simpleModeActive ? "chat-simple-inline-alert" : ""}`}>
                <span className="text-xs text-danger">{errorText}</span>
                <button onClick={() => setErrorText("")} className="ml-auto text-danger hover:text-danger/80">
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}

            {/* Multi-character bar */}
            {!zenMode && chatCharacters.length > 0 && (!simpleModeActive || !simpleHomeState) && (
              <div className="chat-multi-bar mb-3">
                <div className="chat-multi-bar-row">
                  <div className="chat-multi-bar-chars">
                    {chatCharacters.map((ch) => (
                      <div
                        key={ch.id}
                        className={`chat-multi-bar-chip ${draggingCharacterId === ch.id ? "is-dragging" : ""}`}
                        draggable={chatCharacters.length > 1 && !chatGenerationBusy}
                        onDragStart={(e) => {
                          setDraggingCharacterId(ch.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragOver={(e) => {
                          if (!draggingCharacterId || draggingCharacterId === ch.id) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (!draggingCharacterId || draggingCharacterId === ch.id) return;
                          void reorderCharactersInChat(draggingCharacterId, ch.id);
                          setDraggingCharacterId(null);
                        }}
                        onDragEnd={() => setDraggingCharacterId(null)}
                        onClick={() => {
                          if (chatCharacters.length > 1 && !chatGenerationBusy) {
                            void handleNextTurn(ch.name);
                          }
                        }}
                        title={chatCharacters.length > 1 ? `${t("chat.nextTurn")}: ${ch.name}` : ch.name}
                      >
                        <AvatarBadge
                          name={ch.name}
                          src={resolveApiAssetUrl(ch.avatarUrl)}
                          className="h-5 w-5 rounded-full"
                          fallbackClassName="bg-accent-subtle text-[9px] font-bold text-accent"
                        />
                        <span className="truncate">{ch.name}</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void removeCharacterFromChat(ch.id);
                          }}
                          className="chat-multi-bar-chip-remove"
                          title={t("chat.removeCharacter")}
                        >
                          <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ))}
                    <button
                      onClick={() => {
                        if (simpleModeActive) openSimpleSidebar(true);
                        openEditMultiCharPicker();
                      }}
                      className="chat-multi-bar-add"
                      title={t("chat.multiChar")}
                    >
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                      </svg>
                    </button>
                  </div>
                  {chatCharacters.length > 1 && (
                    <AutoConversationControl
                      turns={autoConversationConfig.turns}
                      onTurns={(next) => setAutoConversationConfig((current) => ({ ...current, turns: next }))}
                      running={autoConvoRunning}
                      progress={autoConvoProgress}
                      disabled={chatGenerationBusy}
                      onStart={() => { void startAutoConversation(); }}
                      onStop={stopAutoConversation}
                    />
                  )}
                </div>
              </div>
            )}
            </div>

            {simpleModeActive && simpleHomeState && (
              <div className="chat-simple-hero">
                <div className="chat-simple-hero-eyebrow">{t("chat.title")}</div>
                <h2 className="chat-simple-hero-title">
                  {t("chat.startConvo")}
                </h2>
                <p className="chat-simple-hero-subtitle">{t("chat.startConvoDesc")}</p>
                {needsModel && !showModelSelector && <ModelSetupNotice hasProviders={providers.length > 0} onChooseModel={() => setShowModelSelector(true)} />}
              </div>
            )}

            <div
              ref={chatScrollRef}
              onScroll={(event) => {
                const scroller = event.currentTarget;
                const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
                shouldStickToBottomRef.current = distanceFromBottom < 120;
              }}
              style={{
                "--chat-simple-thread-chrome-height": `${simpleThreadChromeHeight}px`,
                "--chat-simple-bottom-chrome-height": `${simpleBottomChromeHeight}px`
              } as CSSProperties}
              className={`chat-scroll min-w-0 flex-1 space-y-1.5 overflow-y-auto rounded-lg border border-border-subtle bg-bg-primary p-3 ${simpleModeActive ? "chat-simple-scroll chat-simple-surface" : ""} ${simpleHomeState ? "chat-simple-scroll-home" : ""}`}
            >
              {messages.length === 0 && !streamingActiveChat && !simpleHomeState && (
                <EmptyState title={t("chat.startConvo")} description={t("chat.startConvoDesc")} />
              )}

              {visibleMessages.map((msg) => {
                if (isLegacyChatFailure(msg)) return (
                  <ChatGenerationFailure key={msg.id} error={msg.content} busy={chatGenerationBusy}
                    onRetry={!generationFailure && msg.id === visibleMessages[visibleMessages.length - 1]?.id ? () => { void handleRegenerate(); } : undefined} />
                );
                const relatedReasoningMessages = groupedToolsByParent.reasoningGrouped.get(msg.id) || [];
                const relatedToolMessages = groupedToolsByParent.toolGrouped.get(msg.id) || [];
                const reasoningPanelOpen = reasoningPanelsExpanded[msg.id] === true;
                const toolPanelOpen = toolPanelsExpanded[msg.id] === true;
                const inlineReasoning = msg.role === "assistant"
                  ? parseInlineReasoning(msg.content)
                  : { content: msg.content, reasoning: "" };
                const reasoningText = [inlineReasoning.reasoning]
                  .concat(relatedReasoningMessages.map((item) => String(item.payload.result || "").trim()))
                  .filter(Boolean)
                  .join("\n\n");
                const displayReasoningText = normalizeReasoningDisplayText(reasoningText);
                const msgChar = msg.role === "assistant" ? getCharacterForMessage(msg) : null;
                const renderCharName = msgChar?.name || activeChatCharacter?.name;
                return (
                  <article key={msg.id}
                    className={`chat-message group min-w-0 max-w-[88%] px-3.5 py-2.5 text-sm leading-relaxed ${deletingMessageIds[msg.id] ? "is-deleting" : ""} ${
                      msg.role === "user"
                        ? "chat-message-user ml-auto bg-accent-subtle text-text-primary"
                        : "chat-message-assistant mr-auto border border-border-subtle bg-bg-secondary text-text-primary"
                    }`}>
                    <div className="chat-message-header mb-2 flex min-w-0 items-start gap-2.5">
                      {msgChar && (
                        <AvatarBadge
                          name={msg.characterName || msgChar.name || "?"}
                          src={resolveApiAssetUrl(msgChar.avatarUrl)}
                          className="h-8 w-8 shrink-0 rounded-full"
                          imageClassName="ring-1 ring-border-subtle"
                          fallbackClassName="bg-accent-subtle text-xs font-semibold text-accent"
                        />
                      )}
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        <span
                          className={`max-w-full truncate text-[10px] font-semibold uppercase tracking-wider ${
                            msgChar
                              ? "text-accent"
                              : msg.role === "user" && msg.characterName
                                ? "text-accent"
                                : "text-text-tertiary"
                          }`}
                        >
                          {msgChar
                            ? (msg.characterName || msgChar.name)
                            : msg.role === "user" && msg.characterName
                              ? msg.characterName
                              : (msg.role === "user" ? (activePersona?.name || t("chat.user")) : msg.role === "assistant" ? t("chat.assistant") : msg.role)}
                        </span>
                        <span className="chat-message-metadata inline-flex gap-1.5">
                          {msg.tokenCount > 0 && <span title={msg.generationStats ? t("context.output") : t("context.estimateHint")}><Badge>{msg.generationStats ? (msg.generationStats.tokenSource === "estimate" ? "≈" : "") : (msg.tokenCountSource === "tokenizer" ? "" : "≈")}{msg.generationStats?.outputTokens ?? msg.tokenCount} tok</Badge></span>}
                          {msg.role === "assistant" && messageTokensPerSecond[msg.id] && <Badge>{messageTokensPerSecond[msg.id]}</Badge>}
                        </span>
                      </div>
                    </div>

                    {editingId === msg.id ? (
                      <div>
                        <textarea value={editingValue} onChange={(e) => setEditingValue(e.target.value)}
                          className="h-28 w-full rounded-lg border border-border bg-bg-primary p-3 text-sm text-text-primary" />
                        <div className="mt-2 flex gap-2">
                          <button onClick={() => saveEdit(msg.id)}
                            className="rounded-md bg-accent px-3 py-1 text-xs font-semibold text-text-inverse hover:bg-accent-hover">{t("chat.save")}</button>
                          <button onClick={() => setEditingId(null)}
                            className="rounded-md border border-border px-3 py-1 text-xs text-text-secondary hover:bg-bg-hover">{t("chat.cancel")}</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {!zenMode && displayReasoningText && (
                          <div className="mb-2 rounded-md border border-border-subtle bg-bg-tertiary/80">
                            <button
                              onClick={() => {
                                setReasoningPanelsExpanded((prev) => ({ ...prev, [msg.id]: !reasoningPanelOpen }));
                              }}
                              className="flex w-full items-center justify-between px-2 py-1.5 text-left"
                            >
                              <span className="text-[11px] font-semibold text-text-secondary">{t("chat.reasoning")}</span>
                              <svg className={`h-3.5 w-3.5 text-text-tertiary transition-transform ${reasoningPanelOpen ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                              </svg>
                            </button>
                            {reasoningPanelOpen && (
                              <div className="border-t border-border-subtle px-2 py-2">
                                <div className="whitespace-pre-wrap wrap-break-word text-xs leading-relaxed text-text-secondary">{displayReasoningText}</div>
                              </div>
                            )}
                          </div>
                        )}
                        <div className="prose-chat" dangerouslySetInnerHTML={{
                          __html: renderContentWithFallback(
                            inPlaceTranslations[msg.id] || inlineReasoning.content,
                            renderCharName,
                            activePersona?.name || t("chat.user"),
                            securitySettings
                          )
                        }} onClick={handleRenderedContentClick} />
                        {inPlaceTranslations[msg.id] && (
                          <button onClick={() => setInPlaceTranslations((prev) => { const n = { ...prev }; delete n[msg.id]; return n; })}
                            className="mt-1 text-[10px] text-accent hover:underline">{t("chat.showOriginal")}</button>
                        )}
                        {translatedTexts[msg.id] && (
                          <div className="mt-2 rounded-md border border-border-subtle bg-bg-tertiary p-2">
                            <span className="mb-1 block text-[10px] font-semibold uppercase text-text-tertiary">{t("chat.translate")}</span>
                            <div className="prose-chat text-xs text-text-secondary" dangerouslySetInnerHTML={{
                              __html: renderContentWithFallback(translatedTexts[msg.id], renderCharName, activePersona?.name || t("chat.user"), securitySettings)
                            }} onClick={handleRenderedContentClick} />
                          </div>
                        )}
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2.5">
                            {msg.attachments.map((att, idx) => {
                              const key = `${msg.id}-att-${att.id || idx}`;
                              return (
                                <AttachmentCard
                                  key={key}
                                  cardKey={key}
                                  attachment={att}
                                  onPreview={previewAttachment}
                                  t={t}
                                />
                              );
                            })}
                          </div>
                        )}
                        {!zenMode && msg.ragSources && msg.ragSources.length > 0 && (
                          <div className="mt-2 rounded-md border border-border-subtle bg-bg-tertiary p-2">
                            <div className="mb-1 text-[10px] font-semibold uppercase text-text-tertiary">
                              {t("chat.ragRetrievedSources")} ({msg.ragSources.length})
                            </div>
                            <div className="space-y-1">
                              {msg.ragSources.map((source) => (
                                <div key={`${msg.id}-${source.chunkId}`} className="rounded border border-border-subtle bg-bg-primary px-2 py-1">
                                  <div className="text-[10px] font-medium text-text-secondary">{source.documentTitle}</div>
                                  <div className="mt-0.5 line-clamp-2 text-[10px] text-text-tertiary">{source.preview}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {!zenMode && relatedToolMessages.length > 0 && (
                          <div className="chat-tool-stack mt-2">
                            <button
                              onClick={() => {
                                setToolPanelsExpanded((prev) => ({ ...prev, [msg.id]: !toolPanelOpen }));
                              }}
                              className="chat-tool-stack-trigger"
                            >
                              <span className="text-[11px] font-semibold text-text-secondary">
                                {t("chat.toolCall")} ({relatedToolMessages.length})
                              </span>
                              <svg className={`h-3.5 w-3.5 text-text-tertiary transition-transform ${toolPanelOpen ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                              </svg>
                            </button>
                            {toolPanelOpen && (
                              <div className="chat-tool-stack-body">
                                {relatedToolMessages.map((item) => {
                                  const payload = item.payload;
                                  return (
                                    <div key={item.id} className="chat-tool-entry">
                                      <div className="chat-tool-entry-title">{payload.name}</div>
                                      <div className="chat-tool-entry-label">{t("chat.args")}</div>
                                      <pre className="tool-result-code is-compact">{payload.args || "{}"}</pre>
                                      <div className="chat-tool-entry-label">{t("chat.result")}</div>
                                      {renderToolResultPreview(payload.result, payload.resultSummary, payload.media)}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                        <PluginSlotMount
                          slotId="chat.message.bottom"
                          instanceKey={msg.id}
                          contextPayload={{
                            chatId: activeChat?.id || null,
                            branchId: activeBranchId,
                            messageId: msg.id,
                            role: msg.role,
                            characterId: msgChar?.id || null,
                            characterName: msg.characterName || null,
                            hasAttachments: (msg.attachments?.length || 0) > 0
                          }}
                        />
                      </>
                    )}

                    {!zenMode && msg.variants && msg.variants.count > 1 && msg.id === visibleMessages[visibleMessages.length - 1]?.id && (
                      <ReplyVariantSwitcher index={msg.variants.index} count={msg.variants.count}
                        disabled={chatGenerationBusy || switchingVariant} onSelect={(direction) => { void handleSelectVariant(msg.id, direction); }} />
                    )}
                    {!zenMode && !msg.id.startsWith("temp-") && (
                      <MessageActions
                        copyText={inPlaceTranslations[msg.id] || inlineReasoning.content}
                        busy={chatGenerationBusy}
                        alignEnd={msg.role === "user"}
                        onEdit={() => { setEditingId(msg.id); setEditingValue(msg.content); }}
                        onDelete={() => { void handleDelete(msg.id); }}
                        deleting={Boolean(deletingMessageIds[msg.id])}
                        onRegenerate={msg.role === "assistant" && msg.id === visibleMessages[visibleMessages.length - 1]?.id ? () => { void handleRegenerate(); } : undefined}
                        onFork={() => { void handleFork(msg.id); }}
                        onTranslateSide={() => { void handleTranslate(msg.id, false); }}
                        onTranslateInPlace={() => { void handleTranslate(msg.id, true); }}
                        translating={translatingId === msg.id}
                        tts={String(msg.content || "").trim() ? { loading: ttsLoadingId === msg.id, playing: ttsPlayingId === msg.id, onToggle: () => { void handleTts(msg.id); } } : undefined}
                        extra={<PluginActionBar location="chat.message" contextPayload={{
                          chatId: activeChat?.id || null, branchId: activeBranchId, messageId: msg.id, role: msg.role, characterName: msg.characterName || null
                        }} />}
                      />
                    )}
                  </article>
                );
              })}

              {streamingActiveChat && (
                <article className="chat-message chat-streaming mr-auto min-w-0 max-w-[88%] border border-accent-border bg-bg-secondary px-4 py-3 text-sm text-text-primary">
                  {(() => {
                    const streamChar = streamingCharacterName
                      ? (chatCharacters.find((item) => item.name === streamingCharacterName) ?? null)
                      : activeChatCharacter;
                    return (
                      <>
                  <div className="chat-message-header mb-1.5 flex min-w-0 items-start gap-2.5">
                    {(streamChar || !simpleModeActive) && <AvatarBadge
                      name={streamingCharacterName || streamChar?.name || t("chat.assistant")}
                      src={resolveApiAssetUrl(streamChar?.avatarUrl)}
                      className="h-8 w-8 shrink-0 rounded-full"
                      imageClassName="ring-1 ring-border-subtle"
                      fallbackClassName="bg-accent-subtle text-xs font-semibold text-accent"
                    />}
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span className="max-w-full truncate text-[10px] font-semibold uppercase tracking-wider text-accent">
                        {streamingCharacterName || streamChar?.name || t("chat.assistant")}
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                        <span className="text-[10px] text-accent">{t("chat.streaming")}</span>
                      </span>
                    </div>
                  </div>
                  {!zenMode && streamingReasoningCalls.length > 0 && (
                    <div className="mb-2 rounded-md border border-border-subtle bg-bg-tertiary/80">
                      <button
                        onClick={() => setStreamingReasoningExpanded((prev) => !prev)}
                        className="flex w-full items-center justify-between px-2 py-1.5 text-left"
                      >
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-text-secondary">
                          {streamingReasoningCalls.some((call) => call.status === "running") && (
                            <svg className="h-3 w-3 animate-spin text-text-tertiary" viewBox="0 0 24 24" fill="none">
                              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" className="opacity-30" />
                              <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                            </svg>
                          )}
                          {t("chat.reasoning")}
                        </span>
                        <svg className={`h-3.5 w-3.5 text-text-tertiary transition-transform ${streamingReasoningExpanded ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>
                      {streamingReasoningExpanded && (
                        <div className="border-t border-border-subtle px-2 py-2">
                          <div className="whitespace-pre-wrap wrap-break-word text-xs leading-relaxed text-text-secondary">
                            {streamingReasoningCalls.map((call) => String(call.result || "")).join("\n")}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="chat-stream-content chat-stream-live">
                    {streamText ? (
                      <div
                        className="prose-chat"
                        dangerouslySetInnerHTML={{ __html: streamingRenderedHtml }}
                        onClick={handleRenderedContentClick}
                      />
                    ) : (
                      <span className="chat-stream-placeholder" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                    )}
                  </div>
                  {!zenMode && streamingToolCalls.length > 0 && (
                    <div className="chat-tool-stack is-streaming mt-2">
                      <button
                        onClick={() => setStreamingToolsExpanded((prev) => !prev)}
                        className="chat-tool-stack-trigger"
                      >
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-text-secondary">
                          {streamingToolCalls.some((call) => call.status === "running") && (
                            <svg className="h-3 w-3 animate-spin text-warning" viewBox="0 0 24 24" fill="none">
                              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" className="opacity-30" />
                              <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                            </svg>
                          )}
                          {t("chat.toolCall")} ({streamingToolCalls.length})
                        </span>
                        <svg className={`h-3.5 w-3.5 text-text-tertiary transition-transform ${streamingToolsExpanded ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>
                      {streamingToolsExpanded && (
                        <div className="chat-tool-stack-body">
                          {streamingToolCalls.map((call) => (
                            (() => {
                              const parsedResult = parseToolResultDisplay(String(call.result || ""));
                              return (
                                <div key={call.callId} className="chat-tool-entry">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate text-[11px] font-semibold text-text-primary">{call.name}</span>
                                    {call.status === "running" ? (
                                      <span className="flex items-center gap-1 text-[10px] text-warning">
                                        <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                                          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" className="opacity-30" />
                                          <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                        </svg>
                                        {t("chat.running")}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-success">{t("chat.done")}</span>
                                    )}
                                  </div>
                                  <pre className="tool-result-code is-compact">{call.args || "{}"}</pre>
                                  {call.result && renderToolResultPreview(parsedResult.result, parsedResult.resultSummary, parsedResult.media)}
                                </div>
                              );
                            })()
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                      </>
                    );
                  })()}
                </article>
              )}

              {generationFailure && <ChatGenerationFailure error={generationFailure.error} busy={chatGenerationBusy} onContext={() => setContextManagerOpen(true)}
                onRetry={() => { void (generationFailure.characterName ? handleNextTurn(generationFailure.characterName) : handleRegenerate()); }} />}
              <div ref={messagesEndRef} />
            </div>

            <div
              ref={simpleBottomChromeRef}
              className={simpleModeActive && !simpleHomeState ? "chat-simple-bottom-chrome" : "chat-composer-stack"}
              {...composerFileDropProps}
            >
            {activeChat && !simpleHomeState && !input.trim() && (
              <ReplySuggestions {...replySuggestions}
                onPick={(text) => { setInput(text); window.requestAnimationFrame(() => textareaRef.current?.focus()); }}
                onRefresh={replySuggestions.refresh} onDismiss={replySuggestions.dismiss} />
            )}
            {attachments.length > 0 && (
              <div
                className={`list-animate mt-2 flex flex-wrap gap-1.5 ${simpleModeActive ? "chat-simple-attachments" : ""} ${simpleHomeState ? "is-home" : "is-docked"}`}
                style={simpleModeActive && simpleHomeState ? ({ ["--simple-home-composer-width"]: simpleHomeComposerWidth } as Record<string, string>) : undefined}
              >
                {attachments.map((att) => (
                  <AttachmentCard
                    key={att.id}
                    cardKey={att.id}
                    attachment={att}
                    compact
                    onPreview={previewAttachment}
                    onRemove={removeAttachment}
                    t={t}
                  />
                ))}
              </div>
            )}

            <div
              data-tour="chat-composer"
              className={`mt-2 ${simpleModeActive ? `chat-simple-composer ${simpleHomeState ? "is-home" : "is-docked"}` : "flex gap-2"}`}
              style={simpleModeActive && simpleHomeState ? ({ ["--simple-home-composer-width"]: simpleHomeComposerWidth } as Record<string, string>) : undefined}
            >
              <div className={`${simpleModeActive ? "chat-simple-composer-shell" : "relative flex-1"}${isFileDropActive ? " is-file-drop-active" : ""}`}>
                {isFileDropActive ? (
                  <div className="composer-file-drop-overlay" aria-hidden="true">
                    <span>{t("chat.dropFiles")}</span>
                  </div>
                ) : null}
                <textarea ref={textareaRef} value={input} onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onPaste={handleComposerPaste}
                  className={simpleModeActive
                    ? "chat-simple-textarea"
                    : "h-[80px] w-full resize-none rounded-xl border border-border bg-bg-primary px-4 py-2.5 pr-10 text-sm text-text-primary placeholder:text-text-tertiary"}
                  aria-label={t("chat.writeMessage")}
                  title={t("chat.placeholder")}
                  placeholder={simpleHomeState ? t(chatMode === "pure_chat" ? "chat.simplePlaceholderPure" : "chat.simplePlaceholder") : t(simpleModeActive ? "chat.writeMessage" : "chat.placeholder")} />
                {simpleModeActive && (
                  <div className="chat-simple-composer-bar">
                    <button onClick={() => fileInputRef.current?.click()} disabled={uploading}
                      className="chat-simple-bar-btn" title={t("chat.attachFile")}>
                      {uploading ? (
                        <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                        </svg>
                      ) : (
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                        </svg>
                      )}
                    </button>
                    <SimpleChatControls
                      contextPreview={contextMeter}
                      modelLabel={activeModelDisplayLabel}
                      modelTriggerRef={modelSelectorTriggerRef}
                      modelOpen={showModelSelector}
                      onModel={() => setShowModelSelector(previous => !previous)}
                      chatMode={chatMode}
                      chatModeDisabled={chatGenerationBusy}
                      onChatMode={(mode) => { setChatMode(mode); if (mode === "pure_chat") setSimpleSceneOpen(false); }}
                      reasoning={rpReasoningEnabled}
                      reasoningDisabled={chatGenerationBusy || savingRpReasoning}
                      onReasoning={() => { void toggleRpReasoning(); }}
                      contextOpen={simpleInspectorOpen}
                      onContext={() => { setSimpleSceneOpen(false); openSimpleInspector(); }}
                      sceneOpen={simpleSceneOpen}
                      onScene={() => { setShowModelSelector(false); setSimpleSceneOpen(previous => !previous); setSimpleInspectorOpen(false); }}
                    />
                    {!streamingActiveChat && activeBackgroundChatTask && (
                      <span className="chat-simple-bar-mode">{activeBackgroundChatTask.label}</span>
                    )}
                    <button onClick={chatGenerationBusy ? handleAbort : (hasDraftPayload ? handleSend : handleRegenerate)}
                      aria-label={chatGenerationBusy ? t("chat.stop") : hasDraftPayload ? t("chat.send") : t("chat.regenerate")}
                      disabled={uploading || (!chatGenerationBusy && !hasDraftPayload && !canResendLast)}
                      className={`chat-simple-send-btn ${chatGenerationBusy ? "is-stop" : ""}`}>
                      {chatGenerationBusy ? (
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <rect x="6" y="6" width="12" height="12" rx="1" />
                        </svg>
                      ) : (
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5m0 0l-7 7m7-7l7 7" />
                        </svg>
                      )}
                    </button>
                  </div>
                )}
                {simpleModeActive && showModelSelector && (
                  <div ref={modelSelectorRef} role="dialog" aria-label={t("chat.selectModel")} className="chat-simple-model-popover">
                    <div className="chat-simple-popover-header">
                      <div className="chat-simple-popover-heading">
                        <span className="chat-simple-popover-icon">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 6h14M8 12h8M10 18h4" />
                          </svg>
                        </span>
                        <div>
                          <div className="chat-simple-popover-title">{t("chat.selectModel")}</div>
                          <div className="chat-simple-popover-subtitle">{providers.find((provider) => provider.id === chatProviderId)?.name || t("settings.selectProvider")}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowModelSelector(false)}
                        className="chat-simple-popover-close"
                        aria-label={t("chat.cancel")}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                    <div className="chat-simple-model-current">
                      <div className="chat-simple-model-status-icon">
                        <span className={activeModelLabel ? "is-online" : ""} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="chat-simple-model-current-label">{t("settings.activeModel")}</div>
                        <div className="truncate text-sm font-medium text-text-primary" title={activeModelLabel || t("chat.noModel")}>
                          {activeModelDisplayLabel || t("chat.noModel")}
                        </div>
                      </div>
                    </div>
                    <div className="chat-simple-model-form">
                      {needsModel && <ModelSetupNotice compact hasProviders={providers.length > 0} />}
                      <label className="chat-simple-model-label">{t("settings.provider")}</label>
                      <select value={chatProviderId} disabled={activatingModel} onChange={(e) => setChatProviderId(e.target.value)}
                        className="chat-simple-model-select">
                        <option value="">{t("settings.selectProvider")}</option>
                        {providers.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                      </select>
                      <label className="chat-simple-model-label">{t("chat.model")}</label>
                      <select value={chatModelId} disabled={activatingModel || loadingModels || !chatProviderId} onChange={(e) => { void selectChatModel(e.target.value); }}
                        className="chat-simple-model-select">
                        <option value="">{chatProviderId ? t("settings.selectModel") : t("chat.selectProviderFirst")}</option>
                        {models.map((m) => (<option key={m.id} value={m.id}>{m.label || m.id}</option>))}
                      </select>
                      <SamplerPresetSelect presets={samplerPresets} samplerConfig={samplerConfig} disabled={chatGenerationBusy} variant="simple" onApply={(preset) => setSamplerConfig({ ...preset.samplerConfig })} />
                    </div>
                    <div className="chat-simple-model-footer">
                      <span className="text-[10px] text-text-tertiary">{loadingModels || activatingModel ? t("chat.loading") : t("chat.modelAppliesInstantly")}</span>
                      <button
                        type="button"
                        onClick={() => setShowModelSelector(false)}
                        className="chat-simple-popover-primary"
                      >
                        {t("chat.doneButton")}
                      </button>
                    </div>
                  </div>
                )}
                {!simpleModeActive && (
                  <>
                    <button onClick={() => fileInputRef.current?.click()} disabled={uploading}
                      className="absolute bottom-2 right-2 rounded-md p-1 text-text-tertiary hover:bg-bg-hover hover:text-text-secondary"
                      title={t("chat.attachFile")}>
                      {uploading ? (
                        <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                        </svg>
                      ) : (
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                        </svg>
                      )}
                    </button>
                  </>
                )}
                <input ref={fileInputRef} type="file" multiple onChange={handleFileUpload} className="hidden"
                  accept="image/*,.txt,.md,.json,.csv,.log,.xml,.html,.js,.ts,.py,.rb,.yaml,.yml,.pdf,.docx" />
              </div>
              {!simpleModeActive && (
                <button onClick={chatGenerationBusy ? handleAbort : (hasDraftPayload ? handleSend : handleRegenerate)}
                  disabled={uploading || (!chatGenerationBusy && !hasDraftPayload && !canResendLast)}
                  className={`flex h-[80px] w-[80px] flex-col items-center justify-center rounded-xl text-text-inverse ${
                    chatGenerationBusy
                      ? "bg-danger hover:bg-danger/80"
                      : "bg-accent hover:bg-accent-hover disabled:opacity-40"
                  }`}>
                  {chatGenerationBusy ? (
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <rect x="6" y="6" width="12" height="12" rx="1" />
                    </svg>
                  ) : (
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5m0 0l-7 7m7-7l7 7" />
                    </svg>
                  )}
                  <span className="mt-1 text-[10px] font-semibold">{chatGenerationBusy ? t("chat.stop") : (hasDraftPayload ? t("chat.send") : t("chat.resend"))}</span>
                </button>
              )}
            </div>
            <PluginSlotMount
              slotId="chat.composer.bottom"
              contextPayload={{
                chatId: activeChat?.id || null,
                branchId: activeBranchId,
                mode: chatMode,
                simpleMode: simpleModeActive,
                homeState: simpleHomeState,
                hasDraft: hasDraftPayload,
                attachmentCount: attachments.length
              }}
            />
            <PluginActionBar
              location="chat.composer"
              className="mt-2 flex flex-wrap items-center gap-1.5"
              contextPayload={{
                chatId: activeChat?.id || null,
                branchId: activeBranchId,
                mode: chatMode,
                simpleMode: simpleModeActive,
                homeState: simpleHomeState,
                input,
                attachmentCount: attachments.length
              }}
            />
            </div>
            {simpleModeActive && simpleHomeState && (
              <div className="chat-simple-quick-row">
                {(chatMode === "pure_chat" ? [
                  { label: t("chat.simpleQuickExplain"), value: t("chat.simplePromptExplain"), icon: "M12 3a6 6 0 00-3.5 10.9V17h7v-3.1A6 6 0 0012 3zM9 21h6M9 17h6" },
                  { label: t("chat.simpleQuickSummarize"), value: t("chat.simplePromptSummarize"), icon: "M5 6h14M5 12h10M5 18h6" },
                  { label: t("chat.simpleQuickBrainstorm"), value: t("chat.simplePromptBrainstorm"), icon: "M12 3v3m6.4-.4l-2.1 2.1M21 12h-3M5.6 5.6l2.1 2.1M3 12h3m6 3a3 3 0 100-6 3 3 0 000 6z" },
                  { label: t("chat.simpleQuickImprove"), value: t("chat.simplePromptImprove"), icon: "M4 19.5V15l10.8-10.8a2.1 2.1 0 013 3L7 18H4zM13.5 5.5l3 3" },
                  { label: t("chat.simpleQuickPlan"), value: t("chat.simplePromptPlan"), icon: "M5 6h11M5 12h7M5 18h9m4-1l2 2 3-4" }
                ] : [
                  { label: t("chat.simpleQuickWrite"), value: t("chat.simplePromptScene"), icon: "M4 19.5V15l10.8-10.8a2.1 2.1 0 013 3L7 18H4zM13.5 5.5l3 3" },
                  { label: t("chat.simpleQuickLearn"), value: t("chat.simplePromptCharacter"), icon: "M12 3L3 8l9 5 9-5-9-5zM5 11.5V16l7 4 7-4v-4.5" },
                  { label: t("chat.simpleQuickCode"), value: t("chat.simplePromptDialogue"), icon: "M8 9l-3 3 3 3m8-6l3 3-3 3m-2-9l-4 12" },
                  { label: t("chat.simpleQuickLife"), value: t("chat.simplePromptLore"), icon: "M12 3a6 6 0 00-3.5 10.9V17h7v-3.1A6 6 0 0012 3zM9 21h6M9 17h6" },
                  { label: t("chat.simpleQuickChoice"), value: t("chat.simplePromptChapter"), icon: "M5 6h11M5 12h7M5 18h9m4-1l2 2 3-4" }
                ]).map((item) => (
                  <button
                    key={item.label}
                    onClick={() => setInput(item.value)}
                    className="chat-simple-quick-chip"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
                    </svg>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        }
        right={(
          <>
            {simpleModeActive ? (
              <SimpleInspectorNavigation section={simpleInspectorSection} onSectionChange={setSimpleInspectorSection} onClose={() => openSimpleInspector(false)} />
            ) : (
              <PanelTitle>{t("inspector.title")}</PanelTitle>
            )}
            <div className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto ${simpleModeActive ? "chat-simple-inspector-scroll" : ""}`}>
            <div className="chat-inspector-section rounded-lg border border-border-subtle bg-bg-primary p-3">
              {simpleModeActive && simpleInspectorSection === "context" && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-text-secondary">{t("inspector.chatMode")}</label>
                  <select
                    value={chatMode}
                    aria-label={t("inspector.chatMode")}
                    onChange={(e) => setChatMode(e.target.value as ChatMode)}
                    className="chat-inspector-select w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="rp">{t("inspector.modeRp")}</option>
                    <option value="light_rp">{t("inspector.modeLightRp")}</option>
                    <option value="pure_chat">{t("inspector.modePureChat")}</option>
                  </select>
                </div>
              )}
              {simpleModeActive && simpleInspectorSection === "context" && (
                <ChatModeHint chatMode={chatMode} hasCharacter={chatCharacterIds.length > 0} onSwitchToPureChat={() => setChatMode("pure_chat")} className="mt-2" />
              )}
              <div className={simpleModeActive ? "mt-3" : ""} hidden={simpleModeActive && simpleInspectorSection !== "advanced"}>
                <ChatSystemPromptField
                  chatMode={chatMode}
                  rpPrompt={systemPromptBlock?.content || ""}
                  onRpPromptChange={setSystemPromptContent}
                  purePrompt={pureChatSystemPrompt}
                  onPurePromptChange={updatePureChatSystemPrompt}
                />
              </div>
            </div>

            <div hidden={simpleModeActive && simpleInspectorSection !== "context"} className="chat-inspector-section rounded-lg border border-border-subtle bg-bg-primary p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-text-primary">{t(simpleModeActive ? "chat.userPersona" : "chat.contextSetup")}</div>
                    {!simpleModeActive && <div className="mt-0.5 text-[11px] text-text-tertiary">{t("chat.userPersona")} / {t("chat.lorebook")} / RAG</div>}
                  </div>
                  <button
                    data-modal-trigger="persona"
                    onClick={() => setShowPersonaModal(true)}
                    className="rounded-md border border-border px-2.5 py-1 text-[11px] text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                  >
                    {t("chat.edit")}
                  </button>
                </div>

                <div className="chat-inspector-persona mt-3 rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2">
                  {!simpleModeActive && <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("chat.userPersona")}</div>}
                  <div className="mt-1 text-sm font-medium text-text-primary">{activePersona?.name || t("chat.user")}</div>
                  {(activePersonaPayload?.description || activePersonaPayload?.scenario || activePersonaPayload?.personality) && (
                    <div className="mt-1 line-clamp-2 text-[11px] text-text-tertiary">
                      {activePersonaPayload?.description || activePersonaPayload?.scenario || activePersonaPayload?.personality}
                    </div>
                  )}
                </div>

                <div className="mt-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="text-[10px] uppercase tracking-[0.08em] text-text-tertiary">{t("chat.lorebook")}</div>
                    {selectedLorebooks.length > 0 && <span className="text-[10px] text-text-tertiary">{selectedLorebooks.length}</span>}
                  </div>
                  <p className="mb-2 text-[11px] text-text-tertiary">{t("chat.lorebookSelectionHint")}</p>
                  <div className="space-y-1.5">
                    <button
                      onClick={() => { void saveLorebooksForChat([]); }}
                      className={`w-full rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors ${
                        selectedLorebooks.length === 0
                          ? "border-accent-border bg-accent-subtle text-text-primary"
                          : "border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover"
                      }`}
                    >
                      {t("chat.noLorebook")}
                    </button>
                    <div className="max-h-36 space-y-1 overflow-y-auto">
                      {lorebooks.map((book) => {
                        const checked = activeLorebookIds.includes(book.id);
                        return (
                          <label
                            key={book.id}
                            className={`chat-lorebook-option flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs transition-colors ${
                              checked
                                ? "border-accent-border bg-accent-subtle text-text-primary"
                                : "border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(event) => { void toggleLorebookForChat(book.id, event.target.checked); }}
                            />
                            <span className="min-w-0 flex-1 truncate">{book.name}</span>
                            <span className="chat-lorebook-entry-count">{t("chat.lorebookEntries").replace("{count}", String(book.entries.length))}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="chat-inspector-rag mt-3 rounded-lg border border-border-subtle bg-bg-secondary p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-text-primary">{t("chat.ragEnabled")}</div>
                      {chatRagEnabled && <div className="mt-0.5 text-[11px] text-text-tertiary">
                        {t("chat.ragTopK")}: {chatRagTopK}
                      </div>}
                    </div>
                    <input
                      type="checkbox"
                      aria-label={t("chat.ragEnabled")}
                      checked={chatRagEnabled}
                      onChange={(e) => { void updateChatRag(e.target.checked, chatRagCollectionIds); }}
                    />
                  </div>
                  <div className="mt-2 space-y-1" hidden={!chatRagEnabled}>
                    <div className="text-[10px] uppercase tracking-[0.08em] text-text-tertiary">{t("chat.ragCollections")}</div>
                    {chatRagCollectionsAvailable.length === 0 ? (
                      <p className="text-[10px] text-text-tertiary">{t("chat.ragNoCollections")}</p>
                    ) : (
                      chatRagCollectionsAvailable.map((collection) => {
                        const checked = chatRagCollectionIds.includes(collection.id);
                        return (
                          <label key={collection.id} className="flex items-center justify-between rounded-md border border-border bg-bg-primary px-2 py-1.5">
                            <span className="truncate text-[11px] text-text-secondary">{collection.name}</span>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const nextIds = e.target.checked
                                  ? [...chatRagCollectionIds, collection.id]
                                  : chatRagCollectionIds.filter((id) => id !== collection.id);
                                void updateChatRag(chatRagEnabled || e.target.checked, nextIds);
                              }}
                            />
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
            </div>

            <div hidden={simpleModeActive && simpleInspectorSection !== "advanced"}>
              <label className="mb-1.5 block text-xs font-medium text-text-secondary">{t("inspector.authorNote")}</label>
              <textarea
                value={authorNote}
                aria-label={t("inspector.authorNote")}
                onChange={(e) => setAuthorNote(e.target.value)}
                disabled={pureChatMode}
                className="h-20 w-full rounded-lg border border-border bg-bg-primary px-3 py-2 text-xs text-text-primary placeholder:text-text-tertiary disabled:opacity-50"
              />
              {pureChatMode && (
                <p className="mt-1 text-[10px] text-text-tertiary">{t("inspector.pureChatAuthorNoteDisabled")}</p>
              )}
            </div>

            <CharacterEngineCard chatId={activeChat?.id ?? null} branchId={activeBranchId} busy={chatGenerationBusy} historyRevision={messages}
              hidden={simpleModeActive && simpleInspectorSection !== "advanced"} pureChatMode={pureChatMode} />

            {!simpleModeActive && (
              <div>
                <div className="mb-1.5 flex items-center gap-2">
                  <button onClick={() => toggleSection("scene")}
                    className="flex min-w-0 flex-1 items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">
                    {t("inspector.sceneState")}
                    <svg className={`h-3 w-3 transition-transform ${inspectorSection.scene ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    data-modal-trigger="scene-controls"
                    onClick={openSceneControlsEditor}
                    className="rounded-md border border-border-subtle bg-bg-primary px-2.5 py-1 text-[10px] font-medium text-text-secondary hover:bg-bg-hover"
                  >
                    {t("chat.sceneControlsEdit")}
                  </button>
                </div>
                {inspectorSection.scene && (
                  <fieldset disabled={pureChatMode} className="space-y-2 disabled:opacity-50">
                    <div>
                      <label className="mb-1 block text-[10px] text-text-tertiary">{t("inspector.mood")}</label>
                      <input value={sceneState.mood}
                        onChange={(e) => setSceneState((prev) => ({ ...prev, mood: e.target.value }))}
                        className="w-full rounded-md border border-border bg-bg-primary px-2.5 py-1.5 text-xs text-text-primary" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] text-text-tertiary">{t("inspector.pacing")}</label>
                      <select value={sceneState.pacing}
                        onChange={(e) => setSceneState((prev) => ({ ...prev, pacing: e.target.value as "slow" | "balanced" | "fast" }))}
                        className="w-full rounded-md border border-border bg-bg-primary px-2.5 py-1.5 text-xs text-text-primary">
                        <option value="slow">{t("inspector.slow")}</option>
                        <option value="balanced">{t("inspector.balanced")}</option>
                        <option value="fast">{t("inspector.fast")}</option>
                      </select>
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label className="text-[10px] text-text-tertiary">{t("inspector.intensity")}</label>
                        <span className="text-[10px] font-medium text-text-secondary">
                          {Math.round(sceneState.intensity * 100)}% ({t(getSceneLevelTranslationKey("intensity", sceneState.intensity * 100))})
                        </span>
                      </div>
                      <input type="range" min={0} max={1} step={0.05} value={sceneState.intensity}
                        onChange={(e) => setSceneState((prev) => ({ ...prev, intensity: Number(e.target.value) }))}
                        className="scene-level-range w-full" />
                    </div>
                    {sceneFieldVisibility.dialogueStyle && (
                      <div>
                        <label className="mb-1 block text-[10px] text-text-tertiary">{t("inspector.dialogueStyle")}</label>
                        <select
                          value={sceneState.variables.dialogueStyle || "teasing"}
                          onChange={(e) => setSceneVariable("dialogueStyle", e.target.value)}
                          className="w-full rounded-md border border-border bg-bg-primary px-2.5 py-1.5 text-xs text-text-primary"
                        >
                          <option value="teasing">{t("inspector.dialogueStyleTeasing")}</option>
                          <option value="playful">{t("inspector.dialogueStylePlayful")}</option>
                          <option value="dominant">{t("inspector.dialogueStyleDominant")}</option>
                          <option value="tender">{t("inspector.dialogueStyleTender")}</option>
                          <option value="formal">{t("inspector.dialogueStyleFormal")}</option>
                          <option value="chaotic">{t("inspector.dialogueStyleChaotic")}</option>
                        </select>
                      </div>
                    )}
                    {[
                      { key: "initiative", label: t("inspector.initiative") },
                      { key: "descriptiveness", label: t("inspector.descriptiveness") },
                      { key: "unpredictability", label: t("inspector.unpredictability") },
                      { key: "emotionalDepth", label: t("inspector.emotionalDepth") }
                    ].filter((item) => sceneFieldVisibility[item.key as keyof typeof sceneFieldVisibility]).map((item) => {
                      const value = readSceneVarPercent(sceneState.variables, item.key, 60);
                      return (
                        <div key={item.key}>
                          <div className="mb-1 flex items-center justify-between">
                            <label className="text-[10px] text-text-tertiary">{item.label}</label>
                            <span className="text-[10px] font-medium text-text-secondary">
                              {value}% ({t(getSceneLevelTranslationKey(item.key as SceneLevelAxis, value))})
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={value}
                            onChange={(e) => setSceneVariablePercent(item.key, Number(e.target.value))}
                            className="scene-level-range w-full"
                          />
                        </div>
                      );
                    })}
                    {visibleCustomSceneFields.length > 0 && (
                      <div className="space-y-2 pt-1">
                        {visibleCustomSceneFields.map((field) => {
                          const key = `ext:${field.key}`;
                          const current = String(sceneState.variables?.[key] ?? "");
                          const value = current || field.defaultValue || "";
                          return (
                            <CustomSceneFieldInput
                              key={field.id}
                              field={field}
                              value={value}
                              onChange={(nextValue) => setSceneVariable(key, nextValue)}
                            />
                          );
                        })}
                      </div>
                    )}
                  </fieldset>
                )}
                {pureChatMode && inspectorSection.scene && (
                  <p className="mt-1 text-[10px] text-text-tertiary">{t("inspector.pureChatSceneDisabled")}</p>
                )}
              </div>
            )}

            {/* Sampler section — auto-saves */}
            <div hidden={simpleModeActive && simpleInspectorSection !== "advanced"}>
              <button onClick={() => toggleSection("sampler")}
                className="mb-1.5 flex w-full items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">
                <span className="flex items-center gap-1.5">
                  {t("inspector.sampler")}
                  {samplerSaved && <span className="text-[9px] font-normal text-success">({t("chat.samplerSaved")})</span>}
                </span>
                <svg className={`h-3 w-3 transition-transform ${inspectorSection.sampler ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {inspectorSection.sampler && (
                <div className="space-y-2 rounded-lg border border-border-subtle bg-bg-primary p-2">
                  {[
                    { key: "temperature" as const, label: t("inspector.temperature"), min: 0, max: 2 },
                    { key: "topP" as const, label: t("inspector.topP"), min: 0, max: 1 },
                    { key: "frequencyPenalty" as const, label: t("inspector.freqPenalty"), min: 0, max: 2 },
                    { key: "presencePenalty" as const, label: t("inspector.presPenalty"), min: 0, max: 2 }
                  ].map(({ key, label, min, max }) => (
                    <div key={key}>
                      <div className="mb-1 flex items-center justify-between">
                        <label className="text-[10px] text-text-tertiary">{label}</label>
                        <span className="text-[10px] font-medium text-text-secondary">{samplerConfig[key].toFixed(2)}</span>
                      </div>
                      <input type="range" min={min} max={max} step={0.05} value={samplerConfig[key]}
                        onChange={(e) => setSamplerConfig((p) => ({ ...p, [key]: Number(e.target.value) }))} className="w-full" />
                    </div>
                  ))}
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[10px] text-text-tertiary">{t("inspector.maxTokens")}</label>
                      <input type="number" value={samplerConfig.maxTokens}
                        onChange={(e) => setSamplerConfig((p) => ({ ...p, maxTokens: Number(e.target.value) }))}
                        className="w-20 rounded border border-border bg-bg-primary px-1.5 py-0.5 text-right text-[10px] text-text-primary" />
                    </div>
                  </div>
                  {activeProviderType === "koboldcpp" && (
                    <>
                      {[
                        { key: "topK" as const, label: "Top-K", min: 0, max: 300, step: 1 },
                        { key: "topA" as const, label: "Top-A", min: 0, max: 1, step: 0.01 },
                        { key: "minP" as const, label: "Min-P", min: 0, max: 1, step: 0.01 },
                        { key: "typical" as const, label: "Typical", min: 0, max: 1, step: 0.01 },
                        { key: "tfs" as const, label: "TFS", min: 0, max: 1, step: 0.01 },
                        { key: "nSigma" as const, label: "N-Sigma", min: 0, max: 1, step: 0.01 },
                        { key: "repetitionPenalty" as const, label: "Repetition Penalty", min: 0, max: 2, step: 0.01 }
                      ].map(({ key, label, min, max, step }) => (
                        <div key={key}>
                          <div className="mb-1 flex items-center justify-between">
                            <label className="text-[10px] text-text-tertiary">{label}</label>
                            <span className="text-[10px] font-medium text-text-secondary">{Number(samplerConfig[key] ?? 0).toFixed(2)}</span>
                          </div>
                          <input
                            type="range"
                            min={min}
                            max={max}
                            step={step}
                            value={Number(samplerConfig[key] ?? 0)}
                            onChange={(e) => setSamplerConfig((p) => ({ ...p, [key]: Number(e.target.value) }))}
                            className="w-full"
                          />
                        </div>
                      ))}
                      <div>
                        <div className="mb-1 flex items-center justify-between">
                          <label className="text-[10px] text-text-tertiary">{t("chat.memoryLabel")}</label>
                        </div>
                        <textarea
                          value={samplerConfig.koboldMemory || ""}
                          onChange={(e) => setSamplerConfig((p) => ({ ...p, koboldMemory: e.target.value }))}
                          className="h-20 w-full rounded border border-border bg-bg-primary px-2 py-1 text-[10px] text-text-primary"
                          placeholder={t("chat.memoryPlaceholder")}
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between">
                          <label className="text-[10px] text-text-tertiary">{t("chat.phraseBansLabel")}</label>
                        </div>
                        <input
                          type="text"
                          value={koboldBansInput}
                          onChange={(e) => setKoboldBansInput(e.target.value)}
                          onBlur={() => setSamplerConfig((p) => ({
                            ...p,
                            koboldBannedPhrases: parsePhraseBansInput(koboldBansInput)
                          }))}
                          className="w-full rounded border border-border bg-bg-primary px-2 py-1 text-[10px] text-text-primary"
                          placeholder={t("chat.phraseBansPlaceholder")}
                        />
                      </div>
                      <div className="flex items-center justify-between rounded border border-border-subtle bg-bg-secondary px-2 py-1.5">
                        <label className="text-[10px] text-text-tertiary">{t("chat.useDefaultBadwordsLabel")}</label>
                        <input
                          type="checkbox"
                          checked={samplerConfig.koboldUseDefaultBadwords === true}
                          onChange={(e) => setSamplerConfig((p) => ({ ...p, koboldUseDefaultBadwords: e.target.checked }))}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {simpleModeActive && simpleInspectorSection === "advanced" && <ChatRpPresets
              activePreset={activePreset} expanded={!presetsCollapsed} onToggle={() => setPresetsCollapsed(!presetsCollapsed)}
              onApply={(preset) => { void applyPreset(preset); }} />}
            <PluginSlotMount
              slotId="chat.inspector.bottom"
              contextPayload={{
                chatId: activeChat?.id || null,
                branchId: activeBranchId,
                mode: chatMode,
                simpleMode: simpleModeActive
              }}
            />
            </div>
          </>
        )}
      />
    {contextManagerOpen && activeChat && activeBranchId && <ContextManagerModal key={`${activeChat.id}:${activeBranchId}`} chatId={activeChat.id} branchId={activeBranchId} draft={input} attachments={attachments} userPersona={activePersonaPayload} busy={chatGenerationBusy} onClose={() => setContextManagerOpen(false)} />}
    </>
  );
}
