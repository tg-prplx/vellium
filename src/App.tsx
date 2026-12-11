import { LayoutMotion } from "./components/LayoutMotion";
import { useWorkspaceNavigation } from "./components/useWorkspaceNavigation";
import { useDesktopSimpleMode } from "./shared/useDesktopSimpleMode";
import { ThemeFeatureNotice } from "./components/ThemeFeatureNotice";
import { markThemesAnnounced, shouldAnnounceThemes } from "./shared/featureAnnouncements";
import { NovelFeatureNotice } from "./components/NovelFeatureNotice";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PluginActionBar, PluginActionModalHost, PluginActionToastHost, PluginFrame, PluginProvider, usePlugins } from "./features/plugins/PluginHost";
import { I18nContext, translations, useI18n, type Locale, type TranslationKey } from "./shared/i18n";
import { api } from "./shared/api";
import { TitleBar } from "./components/TitleBar";
import { ImmersiveNavigation } from "./components/ImmersiveNavigation";
import { TaskManager } from "./components/TaskManager";
import { UpdateNotification } from "./components/UpdateNotification";
import { normalizeDesktopTheme, type DisplaySettings } from "./shared/types/appearance";
import type { BackgroundTaskScope } from "./shared/backgroundTasks";
import type { AppSettings, PluginCatalog, PluginDescriptor } from "./shared/types/contracts";
import { hasCompletedWelcomeTour, resetWelcomeTourProgress, WelcomeTour, WELCOME_TOUR_START_EVENT, type TourVariant } from "./features/welcome/WelcomeTour";
import {
  applyStoredWallpaperTheme,
  applyWallpaperThemePalette,
  clearWallpaperTheme,
  generateWallpaperThemePalette,
  isWallpaperThemeEnabled,
  readWallpaperThemePalette,
  storeWallpaperThemePalette
} from "./shared/wallpaperTheme";
import { WinterSeason } from "./components/WinterSeason";
import { SettingsCommandPalette } from "./features/settings/components/SettingsCommandPalette";

const NovelsScreen = lazy(() => import("./features/novels/NovelsScreen").then((module) => ({ default: module.NovelsScreen })));
const ChatScreen = lazy(() => import("./features/chat/ChatScreen").then((module) => ({ default: module.ChatScreen })));
const LiveScreen = lazy(() => import("./features/live/LiveScreen").then((module) => ({ default: module.LiveScreen })));
const WritingScreen = lazy(() => import("./features/writer/WritingScreen").then((module) => ({ default: module.WritingScreen })));
const CharactersScreen = lazy(() => import("./features/characters/CharactersScreen").then((module) => ({ default: module.CharactersScreen })));
const PetsScreen = lazy(() => import("./features/pets/PetsScreen").then((module) => ({ default: module.PetsScreen })));
const LorebooksScreen = lazy(() => import("./features/lorebooks/LorebooksScreen").then((module) => ({ default: module.LorebooksScreen })));
const KnowledgeScreen = lazy(() => import("./features/knowledge/KnowledgeScreen").then((module) => ({ default: module.KnowledgeScreen })));
const SettingsScreen = lazy(() => import("./features/settings/SettingsScreen").then((module) => ({ default: module.SettingsScreen })));
const WelcomeScreen = lazy(() => import("./features/welcome/WelcomeScreen").then((module) => ({ default: module.WelcomeScreen })));

const CACHED_SCREEN_IDS = ["novels", "writing", "characters", "character-forge", "pets", "lorebooks", "knowledge", "settings"] as const;
type CachedScreenId = typeof CACHED_SCREEN_IDS[number];
const CORE_SCREEN_IDS = new Set<string>(["chat", "live", ...CACHED_SCREEN_IDS]);

const preloadScreenModules: Partial<Record<string, () => Promise<unknown>>> = {
  live: () => import("./features/live/LiveScreen"),
  novels: () => import("./features/novels/NovelsScreen"),
  writing: () => import("./features/writer/WritingScreen"),
  characters: () => import("./features/characters/CharactersScreen"),
  "character-forge": () => import("./features/writer/WritingScreen"),
  pets: () => import("./features/pets/PetsScreen"),
  lorebooks: () => import("./features/lorebooks/LorebooksScreen"),
  knowledge: () => import("./features/knowledge/KnowledgeScreen"),
  settings: () => import("./features/settings/SettingsScreen")
};

type AppTab = {
  id: string;
  label: string;
  icon: string;
  kind: "core" | "plugin";
  pluginUrl?: string;
  plugin?: PluginDescriptor;
};

/** One-line "what is this" under each navigation entry, so unfamiliar names explain themselves. */
const TAB_DESCRIPTION_KEYS: Partial<Record<string, TranslationKey>> = {
  chat: "tab.desc.chat",
  live: "tab.desc.live",
  writing: "tab.desc.writing",
  novels: "tab.desc.novels",
  characters: "tab.desc.characters",
  lorebooks: "tab.desc.lorebooks",
  knowledge: "tab.desc.knowledge",
  "character-forge": "tab.desc.character-forge",
  pets: "tab.desc.pets"
};

function TabIcon({ path }: { path: string }) {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d={path} />
    </svg>
  );
}

function ScreenFallback() {
  return (
    <div className="flex h-full min-h-[240px] items-center justify-center rounded-2xl border border-border-subtle bg-bg-secondary/60">
      <div className="text-sm text-text-tertiary">Loading workspace...</div>
    </div>
  );
}

function AppContent({
  locale,
  desktopSimple,
  activeTab,
  setActiveTab
}: {
  locale: Locale;
  desktopSimple: boolean;
  activeTab: string;
  setActiveTab: (tab: string) => void;
}) {
  const { t } = useI18n();
  const { pluginTabs, catalogRevision } = usePlugins();
  const [pendingAgentThreadId, setPendingAgentThreadId] = useState<string | null>(null);
  const [pendingSettingsView, setPendingSettingsView] = useState<{
    category?: string;
    sectionId?: string;
    targetLabel?: string;
  } | null>(null);
  const [openNavGroup, setOpenNavGroup] = useState<string | null>(null);
  const [compactNavigation, setCompactNavigation] = useState(() => window.matchMedia("(max-width: 480px)").matches);
  const [visitedScreens, setVisitedScreens] = useState<Set<string>>(() => new Set(["chat"]));
  const preloadedScreensRef = useRef(new Set<string>());
  const navRef = useRef<HTMLElement | null>(null);
  const navEvents = useWorkspaceNavigation(navRef, desktopSimple, activeTab, setOpenNavGroup);

  const navigateToTab = useCallback((tabId: string) => {
    if (CORE_SCREEN_IDS.has(tabId)) {
      setVisitedScreens((current) => {
        if (current.has(tabId)) return current;
        const next = new Set(current);
        next.add(tabId);
        return next;
      });
    }
    setActiveTab(tabId);
  }, [setActiveTab]);

  useEffect(() => {
    if (!CACHED_SCREEN_IDS.includes(activeTab as CachedScreenId)) return;
    setVisitedScreens((current) => {
      if (current.has(activeTab)) return current;
      const next = new Set(current);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  const preloadScreen = useCallback((tabId: string) => {
    if (preloadedScreensRef.current.has(tabId)) return;
    const load = preloadScreenModules[tabId];
    if (!load) return;
    preloadedScreensRef.current.add(tabId);
    void load().catch(() => preloadedScreensRef.current.delete(tabId));
  }, []);

  // Settings is a direct destination. Resolve its local code between paints
  // without mounting it or starting its provider and settings requests.
  useEffect(() => {
    if (!desktopSimple || !window.requestIdleCallback) return;
    const id = window.requestIdleCallback(() => preloadScreen("settings"));
    return () => window.cancelIdleCallback(id);
  }, [desktopSimple, preloadScreen]);

  const coreTabs = useMemo<AppTab[]>(() => {
    return [
      { id: "chat", label: t("tab.chat"), icon: "M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z", kind: "core" },
      { id: "live", label: t("tab.live"), icon: "M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zm-7 8a7 7 0 0014 0M12 18v3m-4 0h8", kind: "core" },
      { id: "novels", label: t("novel.workspace"), icon: "M4 5c3-1 5-1 8 1 3-2 5-2 8-1v14c-3-1-5-1-8 1-3-2-5-2-8-1zM12 6v14", kind: "core" },
      { id: "writing", label: t("tab.writing"), icon: "M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z", kind: "core" },
      { id: "characters", label: t("tab.characters"), icon: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z", kind: "core" },
      { id: "character-forge", label: t("writing.characterForge"), icon: "M12 3v2m6.364.636l-1.414 1.414M21 12h-2M5 12H3m4.05-4.95L5.636 5.636M9 18h6m-5 3h4m-5.5-7.5a5 5 0 117 0c-.9.7-1.5 1.65-1.5 2.5h-4c0-.85-.6-1.8-1.5-2.5z", kind: "core" },
      { id: "pets", label: t("tab.pets"), icon: "M7.5 9.5C5.6 9.2 4 7.8 4 6.1c0-1.2.8-2.1 1.9-2.1 1.4 0 2.4 1.5 2.8 3.2M16.5 9.5c1.9-.3 3.5-1.7 3.5-3.4 0-1.2-.8-2.1-1.9-2.1-1.4 0-2.4 1.5-2.8 3.2M5.5 13.6C5.5 9.9 8.4 7 12 7s6.5 2.9 6.5 6.6c0 3.4-2.4 5.9-6.5 5.9s-6.5-2.5-6.5-5.9z", kind: "core" },
      { id: "lorebooks", label: t("tab.lorebooks"), icon: "M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5A4.5 4.5 0 003 9.5v9A4.5 4.5 0 017.5 14c1.746 0 3.332.477 4.5 1.253m0-9c1.168-.776 2.754-1.253 4.5-1.253A4.5 4.5 0 0121 9.5v9a4.5 4.5 0 00-4.5-4.5c-1.746 0-3.332.477-4.5 1.253", kind: "core" },
      { id: "knowledge", label: t("tab.knowledge"), icon: "M3 7a2 2 0 012-2h4.5a2 2 0 011.6.8l1.8 2.4H19a2 2 0 012 2v7a2 2 0 01-2 2H5a2 2 0 01-2-2V7z", kind: "core" },
      { id: "settings", label: t("tab.settings"), icon: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z", kind: "core" }
    ];
  }, [t]);

  const tabs = useMemo<AppTab[]>(() => {
    const pluginTabDefs = pluginTabs.map(({ plugin, tab }) => ({
      id: `plugin:${plugin.id}:${tab.id}`,
      label: tab.label,
      icon: "M11 3.055A9.004 9.004 0 1020.945 13H17a1 1 0 01-1-1V8.055A9.005 9.005 0 0011 3.055z",
      kind: "plugin" as const,
      pluginUrl: tab.url,
      plugin
    }));
    return [...coreTabs, ...pluginTabDefs];
  }, [coreTabs, pluginTabs]);

  useEffect(() => {
    if (tabs.some((tab) => tab.id === activeTab)) return;
    navigateToTab("chat");
  }, [tabs, activeTab, navigateToTab]);

  useEffect(() => {
    setOpenNavGroup(null);
  }, [activeTab]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 480px)");
    const syncCompactNavigation = () => {
      setCompactNavigation(media.matches);
      setOpenNavGroup(null);
    };
    syncCompactNavigation();
    media.addEventListener("change", syncCompactNavigation);
    return () => media.removeEventListener("change", syncCompactNavigation);
  }, []);

  useEffect(() => {
    if (!openNavGroup) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && !navRef.current?.contains(target)) setOpenNavGroup(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenNavGroup(null);
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openNavGroup]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string }>).detail;
      const threadId = typeof detail?.threadId === "string" ? detail.threadId.trim() : "";
      if (!threadId) return;
      setPendingAgentThreadId(threadId);
      setPendingSettingsView({ category: "legacy", sectionId: "settings-legacy" });
      navigateToTab("settings");
    };
    window.addEventListener("open-agents-thread", handler);
    return () => window.removeEventListener("open-agents-thread", handler);
  }, [navigateToTab]);

  useEffect(() => {
    const handler = (event: Event) => {
      const tabId = (event as CustomEvent<{ tabId?: unknown }>).detail?.tabId;
      if (typeof tabId === "string" && CORE_SCREEN_IDS.has(tabId)) navigateToTab(tabId);
    };
    window.addEventListener("open-app-tab", handler);
    return () => window.removeEventListener("open-app-tab", handler);
  }, [navigateToTab]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{
        category?: string;
        sectionId?: string;
        targetLabel?: string;
      }>).detail;
      if (detail?.category === "agents") {
        setPendingSettingsView({ category: "legacy", sectionId: "settings-legacy" });
        navigateToTab("settings");
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("open-legacy-view")), 0);
        return;
      }
      setPendingSettingsView({
        category: typeof detail?.category === "string" ? detail.category : undefined,
        sectionId: typeof detail?.sectionId === "string" ? detail.sectionId : undefined,
        targetLabel: typeof detail?.targetLabel === "string" ? detail.targetLabel : undefined
      });
      navigateToTab("settings");
    };
    window.addEventListener("open-settings-view", handler);
    return () => window.removeEventListener("open-settings-view", handler);
  }, [navigateToTab]);

  // Opening a navigation menu should not reconcile the entire message timeline.
  const chatActive = activeTab === "chat";
  const chatWorkspace = useMemo(() => <ChatScreen active={chatActive} />, [chatActive]);
  const liveWorkspace = useMemo(() => <LiveScreen />, []);
  const cachedScreens = useMemo<Record<CachedScreenId, React.ReactNode>>(() => ({
    novels: <NovelsScreen />,
    writing: <WritingScreen key="writing-books" initialWorkspaceMode="books" lockWorkspaceMode />,
    characters: <CharactersScreen />,
    "character-forge": <WritingScreen key="character-forge" initialWorkspaceMode="characters" lockWorkspaceMode />,
    pets: <PetsScreen />,
    lorebooks: <LorebooksScreen />,
    knowledge: <KnowledgeScreen />,
    settings: (
      <SettingsScreen
        initialCategory={pendingSettingsView?.category}
        initialSectionId={pendingSettingsView?.sectionId}
        initialTargetLabel={pendingSettingsView?.targetLabel}
        onInitialViewHandled={() => setPendingSettingsView(null)}
        initialLegacyAgentThreadId={pendingAgentThreadId}
        onInitialLegacyAgentThreadHandled={() => setPendingAgentThreadId(null)}
        isActive={activeTab === "settings"}
      />
    )
  }), [pendingSettingsView, pendingAgentThreadId, activeTab]);

  const pluginContent = useMemo(() => {
    if (CORE_SCREEN_IDS.has(activeTab)) return null;
    const pluginTab = tabs.find((tab) => tab.id === activeTab && tab.kind === "plugin");
    if (!pluginTab?.plugin || !pluginTab.pluginUrl) return null;
    return (
      <PluginFrame
        plugin={pluginTab.plugin}
        url={pluginTab.pluginUrl}
        activeTab={activeTab}
        locale={locale}
        defaultHeight={1200}
        instanceKey={`tab:${pluginTab.plugin.id}:${pluginTab.id}:${catalogRevision}`}
        className="plugin-tab-frame"
      />
    );
  }, [activeTab, tabs, locale, catalogRevision]);

  const isElectron = !!window.electronAPI;

  function openTaskScope(scope: BackgroundTaskScope) {
    if (scope === "data") {
      setPendingSettingsView({ category: "data", sectionId: "settings-data-backups" });
      navigateToTab("settings");
      return;
    }
    if (scope === "agents") {
      setPendingSettingsView({ category: "legacy", sectionId: "settings-legacy" });
      navigateToTab("settings");
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent("open-legacy-view", { detail: { view: "agents" } }));
      }, 0);
      return;
    }
    navigateToTab(scope);
  }

  const noDrag = isElectron
    ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
    : undefined;

  const brandNode = (
    <div className="app-brand flex items-center gap-2.5">
      <div className="app-brand-mark flex h-8 w-8 items-center justify-center rounded-xl bg-accent">
        <svg className="h-4 w-4 text-text-inverse" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
        </svg>
      </div>
      <span className="text-sm font-semibold text-text-primary">{t("app.name")}</span>
    </div>
  );

  const tabGroups = useMemo(() => {
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    const pick = (ids: string[]) => ids.flatMap((id) => {
      const tab = byId.get(id);
      return tab ? [tab] : [];
    });
    return [
      { id: "work", label: t("tab.groupWork"), tabs: pick(["chat", "live", "writing", "novels"]) },
      { id: "library", label: t("tab.groupLibrary"), tabs: pick(["characters", "lorebooks", "knowledge", "character-forge", "pets"]) },
      { id: "settings", label: t("tab.settings"), tabs: pick(["settings"]) },
      { id: "plugins", label: t("tab.groupPlugins"), tabs: tabs.filter((tab) => tab.kind === "plugin") }
    ].filter((group) => group.tabs.length > 0);
  }, [tabs]);

  const renderTabsNode = (mobile = false) => (
    <nav
      ref={navRef}
      {...navEvents}
      className={`app-nav ${mobile ? "app-mobile-nav" : ""} my-1.5 flex items-center gap-1 rounded-lg border border-border-subtle bg-bg-secondary p-1`}
      style={noDrag}
      aria-label={mobile || desktopSimple ? t("app.name") : undefined}
    >
      {desktopSimple && (
        <LayoutMotion layoutKey={activeTab} root={() => navRef.current?.parentElement ?? null}
          targets=".app-nav, .app-nav-group, .app-nav-chevron" />
      )}
      {tabGroups.map((group) => {
        const activeGroupTab = group.tabs.find((tab) => tab.id === activeTab);
        const triggerTab = activeGroupTab || group.tabs[0];
        const isGroupActive = Boolean(activeGroupTab);
        const isMenuOpen = openNavGroup === group.id;
        return (
          <div key={group.id} data-group={desktopSimple ? group.id : undefined} className={`app-nav-group ${isGroupActive ? "is-active" : ""} ${isMenuOpen ? "is-open" : ""}`}>
            <button
              type="button"
              aria-current={desktopSimple && isGroupActive ? "page" : undefined}
              aria-haspopup={group.tabs.length > 1 ? "menu" : undefined}
              aria-expanded={group.tabs.length > 1 ? isMenuOpen : undefined}
              aria-controls={group.tabs.length > 1 ? `app-nav-menu-${mobile ? "mobile-" : ""}${group.id}` : undefined}
              onClick={() => {
                if (group.tabs.length > 1) {
                  setOpenNavGroup((current) => current === group.id ? null : group.id);
                  return;
                }
                if (desktopSimple) setOpenNavGroup(null);
                preloadScreen(triggerTab.id);
                navigateToTab(triggerTab.id);
              }}
              onPointerEnter={() => {
                if (group.tabs.length === 1) preloadScreen(triggerTab.id);
              }}
              onFocus={() => {
                if (group.tabs.length === 1) preloadScreen(triggerTab.id);
              }}
              className={`app-tab-button app-nav-trigger flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                isGroupActive
                  ? "is-active bg-bg-hover text-text-primary"
                  : "text-text-tertiary hover:text-text-secondary"
              }`}
            >
              <TabIcon path={triggerTab.icon} />
              <span>{group.label}</span>
              {activeGroupTab && group.tabs.length > 1 && activeGroupTab.label !== group.label
                ? <span className="app-nav-current">{activeGroupTab.label}</span>
                : null}
              {group.tabs.length > 1 ? <span className="app-nav-chevron" aria-hidden="true">⌄</span> : null}
            </button>
            {group.tabs.length > 1 && (desktopSimple || isMenuOpen) ? (
              <div id={`app-nav-menu-${mobile ? "mobile-" : ""}${group.id}`} className="app-nav-menu" role="menu"
                aria-label={desktopSimple ? group.label : undefined} aria-hidden={!isMenuOpen || undefined}>
                <div className="app-nav-menu-label">{group.label}</div>
                {group.tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="menuitem"
                    tabIndex={desktopSimple ? -1 : undefined}
                    aria-current={desktopSimple && activeTab === tab.id ? "page" : undefined}
                    onPointerEnter={() => preloadScreen(tab.id)}
                    onFocus={() => preloadScreen(tab.id)}
                    onClick={(event) => {
                      if (desktopSimple) {
                        const parent = event.currentTarget.closest(".app-nav-group");
                        parent?.querySelector<HTMLButtonElement>(".app-nav-trigger")?.focus({ preventScroll: true });
                      }
                      navigateToTab(tab.id);
                      setOpenNavGroup(null);
                    }}
                    className={`app-nav-menu-item ${activeTab === tab.id ? "is-active" : ""}`}
                  >
                    <span className="app-nav-menu-icon"><TabIcon path={tab.icon} /></span>
                    <span className="app-nav-menu-copy">
                      <span className="app-nav-menu-title">{tab.label}</span>
                      {TAB_DESCRIPTION_KEYS[tab.id] ? <small className="app-nav-menu-desc">{t(TAB_DESCRIPTION_KEYS[tab.id] as TranslationKey)}</small> : null}
                    </span>
                    {activeTab === tab.id ? (
                      <svg className="app-nav-menu-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </nav>
  );

  const toolbarNode = (
    <div className="flex items-center gap-2" style={noDrag}>
      <TaskManager isElectron={isElectron} onOpenScope={openTaskScope} />
      <PluginActionBar location="app.toolbar" />
    </div>
  );

  return (
    <div data-simple-mode={desktopSimple || undefined} className={`app-shell flex h-full w-full flex-col overflow-hidden bg-bg-primary ${activeTab === "novels" ? "has-immersive-novel" : ""}`}>
      <ImmersiveNavigation active={activeTab === "novels"}>
      {isElectron ? (
        <TitleBar immersive={activeTab === "novels"}>
          <div className="app-header-inner flex w-full min-w-0 items-center px-7 py-1.5">
            <div className="app-header-layout grid w-full min-w-0 grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div className="app-header-brand justify-self-start" style={noDrag}>
                {brandNode}
              </div>
              <div className="app-header-nav min-w-0 justify-self-center">
                {!compactNavigation || activeTab === "novels" ? renderTabsNode() : null}
              </div>
              <div className="app-header-tools justify-self-end" style={noDrag}>
                {toolbarNode}
              </div>
            </div>
          </div>
        </TitleBar>
      ) : (
        <header className="app-header relative z-80 shrink-0 overflow-visible border-b border-border">
          <div className="app-header-inner flex w-full min-w-0 items-center px-7 py-4">
            <div className="app-header-layout grid w-full min-w-0 grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div className="app-header-brand justify-self-start">{brandNode}</div>
              <div className="app-header-nav min-w-0 justify-self-center">{!compactNavigation || activeTab === "novels" ? renderTabsNode() : null}</div>
              <div className="app-header-tools justify-self-end">{toolbarNode}</div>
            </div>
          </div>
        </header>
      )}
      </ImmersiveNavigation>

      <main className="app-main w-full flex-1 overflow-hidden p-4">
        <div className="tab-content-enter h-full">
          <div
            className={`app-screen-keepalive h-full ${activeTab === "chat" ? "is-active" : "is-hidden"}`}
            aria-hidden={activeTab === "chat" ? undefined : true}
          >
            <Suspense fallback={<ScreenFallback />}>{desktopSimple ? chatWorkspace : <ChatScreen active={chatActive} />}</Suspense>
          </div>
          <div
            className={`app-screen-keepalive h-full ${activeTab === "live" ? "is-active" : "is-hidden"}`}
            aria-hidden={activeTab === "live" ? undefined : true}
          >
            {activeTab === "live" ? <Suspense fallback={<ScreenFallback />}>{desktopSimple ? liveWorkspace : <LiveScreen />}</Suspense> : null}
          </div>
          {CACHED_SCREEN_IDS.map((tabId) => visitedScreens.has(tabId) || activeTab === tabId ? (
            <div
              key={tabId}
              className={`app-screen-keepalive h-full ${activeTab === tabId ? "is-active" : "is-hidden"}`}
              aria-hidden={activeTab === tabId ? undefined : true}
            >
              <Suspense fallback={<ScreenFallback />}>{cachedScreens[tabId]}</Suspense>
            </div>
          ) : null)}
          {pluginContent && activeTab !== "chat" ? (
            <Suspense fallback={<ScreenFallback />}>
              <div className="app-screen-keepalive is-active h-full">{pluginContent}</div>
            </Suspense>
          ) : null}
        </div>
      </main>
      {compactNavigation && activeTab !== "novels" ? renderTabsNode(true) : null}
      <SettingsCommandPalette
        desktopSimple={desktopSimple}
        onNavigate={(entry) => {
          setPendingSettingsView({
            category: entry.category,
            sectionId: entry.sectionId,
            targetLabel: entry.targetLabel
          });
          navigateToTab("settings");
        }}
      />
    </div>
  );
}

function AppWorkspace({ locale, desktopSimple }: { locale: Locale; desktopSimple: boolean }) {
  const [activeTab, setActiveTab] = useState<string>("chat");
  const [welcomeTourOpen, setWelcomeTourOpen] = useState(() => !hasCompletedWelcomeTour());
  // Pick one announcement per launch, even if the user later changes mode or resizes.
  const [announceThemes] = useState(() => shouldAnnounceThemes(desktopSimple));
  const [tourVariant, setTourVariant] = useState<TourVariant>("welcome");
  const welcomeTourOpenRef = useRef(welcomeTourOpen);
  welcomeTourOpenRef.current = welcomeTourOpen;

  useEffect(() => {
    // detail.variant picks the tour; detail.once skips a tour the user already finished or skipped.
    const startTour = (event: Event) => {
      const detail = (event as CustomEvent<{ variant?: unknown; once?: unknown } | undefined>).detail;
      const variant: TourVariant = detail?.variant === "chat" ? "chat" : "welcome";
      if (detail?.once === true && (welcomeTourOpenRef.current || hasCompletedWelcomeTour(variant)
        || document.querySelector(".theme-notice"))) return;
      setTourVariant(variant);
      setWelcomeTourOpen(true);
    };
    window.addEventListener(WELCOME_TOUR_START_EVENT, startTour);
    return () => window.removeEventListener(WELCOME_TOUR_START_EVENT, startTour);
  }, []);

  const handleTourNavigate = useCallback((navigation: {
    tab?: string;
    settingsCategory?: string;
    settingsSectionId?: string;
  }) => {
    if (navigation.tab) setActiveTab(navigation.tab);
    if (navigation.settingsCategory || navigation.settingsSectionId) {
      window.dispatchEvent(new CustomEvent("open-settings-view", {
        detail: {
          category: navigation.settingsCategory,
          sectionId: navigation.settingsSectionId
        }
      }));
    }
  }, []);

  return (
    <PluginProvider locale={locale} activeTab={activeTab}>
      <AppContent locale={locale} desktopSimple={desktopSimple} activeTab={activeTab} setActiveTab={setActiveTab} />
      <WelcomeTour
        open={welcomeTourOpen}
        variant={tourVariant}
        onClose={() => { setWelcomeTourOpen(false); setTourVariant("welcome"); }}
        onNavigate={handleTourNavigate}
      />
      {announceThemes
        ? <ThemeFeatureNotice enabled={desktopSimple && !welcomeTourOpen} />
        : <NovelFeatureNotice enabled={!welcomeTourOpen} onOpen={() => setActiveTab("novels")} />}
      <PluginActionModalHost />
      <PluginActionToastHost />
    </PluginProvider>
  );
}

let activeCustomThemeKeys: string[] = [];

function clearCustomThemeVariables() {
  const root = document.documentElement;
  for (const key of activeCustomThemeKeys) {
    root.style.removeProperty(key);
  }
  activeCustomThemeKeys = [];
}

type CustomTheme = { base: "dark" | "light"; variables: Record<string, string> };
let baseTheme: { theme: string; customTheme?: CustomTheme | null } = { theme: "dark" };

function applyTheme(theme: string, customTheme?: CustomTheme | null) {
  // Retain the resolved plugin palette across desktop/mobile resizes.
  baseTheme = { theme, customTheme };
  renderTheme();
}

let hasPersonalWallpaper = false;

function syncWallpaper(root: HTMLElement) {
  const personal = hasPersonalWallpaper && root.dataset.desktopTheme !== "femme-soule";
  root.dataset.simpleWallpaper = personal ? "active" : "none";
  applyStoredWallpaperTheme(personal, root);
}

function renderTheme() {
  const root = document.documentElement;
  const { theme, customTheme } = root.dataset.desktopTheme
    ? { theme: "dark", customTheme: null }
    : baseTheme;
  clearWallpaperTheme(root);
  clearCustomThemeVariables();
  root.classList.remove("theme-light", "theme-cream-rose");
  const effectiveTheme = theme === "custom"
    ? customTheme?.base ?? "dark"
    : theme === "cream-rose" ? "light" : theme;
  if (effectiveTheme === "light") {
    root.classList.add("theme-light");
  }
  if (theme === "cream-rose") {
    root.classList.add("theme-cream-rose");
  }
  if (theme === "custom" && customTheme) {
    for (const [key, value] of Object.entries(customTheme.variables)) {
      root.style.setProperty(key, value);
      activeCustomThemeKeys.push(key);
    }
  }
  syncWallpaper(root);
}

function findPluginTheme(catalog: PluginCatalog | null, pluginThemeId: string | null | undefined) {
  if (!catalog || !pluginThemeId) return null;
  for (const plugin of catalog.plugins) {
    for (const theme of plugin.themes) {
      if (`${plugin.id}:${theme.id}` === pluginThemeId) {
        return theme;
      }
    }
  }
  return null;
}

function applyDisplaySettings(settings: DisplaySettings) {
  const root = document.documentElement;
  const fontScale = Number(settings.fontScale);
  const safeFontScale = Number.isFinite(fontScale) ? Math.max(0.65, Math.min(1.5, fontScale)) : 1;
  const wallpaper = typeof settings.simpleModeWallpaper === "string" && settings.simpleModeWallpaper.startsWith("data:image/")
    ? settings.simpleModeWallpaper
    : "";
  const dim = Number(settings.simpleModeWallpaperDim);
  const blur = Number(settings.simpleModeWallpaperBlur);
  const position = settings.simpleModeWallpaperPosition === "top" || settings.simpleModeWallpaperPosition === "bottom"
    ? settings.simpleModeWallpaperPosition
    : "center";
  root.style.setProperty("--app-font-scale", String(safeFontScale));
  if (window.electronAPI?.setZoomFactor) {
    root.style.setProperty("--app-ui-scale", "1");
    void window.electronAPI.setZoomFactor(safeFontScale).catch(() => {
      root.style.setProperty("--app-ui-scale", String(safeFontScale));
    });
  } else {
    root.style.setProperty("--app-ui-scale", String(safeFontScale));
  }
  root.style.setProperty("--simple-wallpaper-image", wallpaper ? `url(${JSON.stringify(wallpaper)})` : "none");
  root.style.setProperty("--simple-wallpaper-dim", String(Number.isFinite(dim) ? Math.max(0.15, Math.min(0.9, dim)) : 0.6));
  root.style.setProperty("--simple-wallpaper-blur", `${Number.isFinite(blur) ? Math.max(0, Math.min(24, blur)) : 0}px`);
  root.style.setProperty("--simple-wallpaper-position", position);
  hasPersonalWallpaper = Boolean(wallpaper);
  syncWallpaper(root);
  root.dataset.density = settings.density === "compact" ? "compact" : "comfortable";
}

async function applyThemeFromSettings(settings: Pick<AppSettings, "theme" | "pluginThemeId">) {
  if (settings.theme !== "custom") {
    applyTheme(settings.theme ?? "dark");
    return;
  }
  try {
    const catalog = await api.pluginsList();
    applyTheme(settings.theme, findPluginTheme(catalog, settings.pluginThemeId));
  } catch {
    applyTheme("dark");
  }
}

function isSupportedLocale(value: unknown): value is Locale {
  return value === "en" || value === "ru" || value === "zh" || value === "ja";
}

export function App() {
  const [locale, setLocale] = useState<Locale>("en");
  const [initialSettings, setInitialSettings] = useState<AppSettings | null>(null);
  const [isBooting, setIsBooting] = useState(true);
  const isElectron = !!window.electronAPI;
  const desktopSimple = useDesktopSimpleMode(initialSettings?.alternateSimpleMode === true);
  const desktopTheme = desktopSimple && initialSettings?.onboardingCompleted
    ? normalizeDesktopTheme(initialSettings.desktopSimpleTheme) : null;

  useLayoutEffect(() => {
    const root = document.documentElement;
    if ((root.dataset.desktopTheme ?? null) === desktopTheme) return;
    if (desktopTheme) root.dataset.desktopTheme = desktopTheme;
    else delete root.dataset.desktopTheme;
    renderTheme();
    window.dispatchEvent(new Event("theme-change"));
  }, [desktopTheme]);

  useEffect(() => {
    Promise.all([api.settingsGet(), api.pluginsList().catch(() => null)]).then(([s, catalog]) => {
      setInitialSettings(s);
      applyTheme(s.theme ?? "dark", findPluginTheme(catalog, s.pluginThemeId));
      applyDisplaySettings(s);
      if (s.simpleModeWallpaper && isWallpaperThemeEnabled() && !readWallpaperThemePalette()) {
        void generateWallpaperThemePalette(s.simpleModeWallpaper).then((palette) => {
          storeWallpaperThemePalette(palette);
          applyWallpaperThemePalette(palette);
        }).catch(() => {});
      }
      if (isSupportedLocale(s.interfaceLanguage)) {
        setLocale(s.interfaceLanguage);
      }
    }).catch(() => {}).finally(() => setIsBooting(false));

    const handler = (e: Event) => {
      setLocale((e as CustomEvent).detail as Locale);
    };
    const themeHandler = (e: Event) => {
      const detail = (e as CustomEvent<AppSettings | string>).detail;
      if (typeof detail === "string") {
        applyTheme(detail);
        return;
      }
      if (detail && typeof detail === "object") {
        void applyThemeFromSettings(detail);
        if ("fontScale" in detail || "density" in detail) {
          applyDisplaySettings(detail);
        }
      }
    };
    const displayHandler = (e: Event) => {
      const detail = (e as CustomEvent<DisplaySettings>).detail;
      if (!detail || typeof detail !== "object") return;
      applyDisplaySettings(detail);
    };
    const onboardingResetHandler = (e: Event) => {
      const next = (e as CustomEvent<AppSettings>).detail;
      if (!next) return;
      resetWelcomeTourProgress();
      setInitialSettings(next);
      void applyThemeFromSettings(next);
      applyDisplaySettings(next);
      if (isSupportedLocale(next.interfaceLanguage)) {
        setLocale(next.interfaceLanguage);
      }
    };
    const settingsChangeHandler = (e: Event) => {
      const next = (e as CustomEvent<AppSettings>).detail;
      if (!next || typeof next !== "object") return;
      setInitialSettings(next);
    };
    window.addEventListener("locale-change", handler);
    window.addEventListener("theme-change", themeHandler);
    window.addEventListener("display-settings-change", displayHandler);
    window.addEventListener("onboarding-reset", onboardingResetHandler);
    window.addEventListener("settings-change", settingsChangeHandler);
    return () => {
      window.removeEventListener("locale-change", handler);
      window.removeEventListener("theme-change", themeHandler);
      window.removeEventListener("display-settings-change", displayHandler);
      window.removeEventListener("onboarding-reset", onboardingResetHandler);
      window.removeEventListener("settings-change", settingsChangeHandler);
    };
  }, []);

  async function completeOnboarding(patch: Partial<AppSettings>) {
    const updated = await api.settingsUpdate({ ...patch, onboardingCompleted: true });
    // A new installation already includes these themes.
    markThemesAnnounced();
    setInitialSettings(updated);
    await applyThemeFromSettings(updated);
    applyDisplaySettings(updated);
    if (isSupportedLocale(updated.interfaceLanguage)) {
      setLocale(updated.interfaceLanguage);
    }
  }

  return (
    <I18nContext.Provider value={locale}>
      {isBooting ? (
        <div className="flex h-screen w-screen items-center justify-center bg-bg-primary">
          <div className="text-sm text-text-tertiary">Loading...</div>
        </div>
      ) : initialSettings && !initialSettings.onboardingCompleted ? (
        <div className="app-shell flex h-screen w-screen flex-col overflow-hidden bg-bg-primary">
          {isElectron ? (
            <TitleBar>
              <div className="mx-auto flex w-full max-w-[1300px] items-center px-5 py-1">
                <div className="flex items-center gap-2.5" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
                    <svg className="h-4 w-4 text-text-inverse" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
                    </svg>
                  </div>
                  <span className="text-sm font-semibold text-text-primary">{translations[locale]["app.name"]}</span>
                  <span className="rounded-md border border-border-subtle bg-bg-secondary px-2 py-1 text-[10px] text-text-secondary">
                    {translations[locale]["welcome.setupBadge"]}
                  </span>
                </div>
              </div>
            </TitleBar>
          ) : null}
          <main className="flex-1 overflow-hidden">
            <Suspense fallback={<ScreenFallback />}>
              <WelcomeScreen
                initialSettings={initialSettings}
                onPreviewLocale={setLocale}
                onComplete={completeOnboarding}
              />
            </Suspense>
          </main>
        </div>
      ) : (
        <AppWorkspace locale={locale} desktopSimple={desktopSimple} />
      )}
      {initialSettings?.onboardingCompleted
        && initialSettings.checkForUpdates
        && !initialSettings.fullLocalMode
        ? <UpdateNotification />
        : null}
      {!desktopTheme && <WinterSeason />}
    </I18nContext.Provider>
  );
}
