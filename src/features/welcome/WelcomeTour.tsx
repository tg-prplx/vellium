import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../shared/i18n";
import { clipTourRect, placeTourCard, type TourRect } from "./tourPlacement";
import { buildChatTourSteps, type TourStepDefinition } from "./chatTourSteps";

export const WELCOME_TOUR_STORAGE_KEY = "vellium:welcome-tour:v1";
export const CHAT_TOUR_STORAGE_KEY = "vellium:chat-tour:v1";
export const WELCOME_TOUR_START_EVENT = "welcome-tour-start";

/** "welcome" covers the whole app; "chat" walks through the controls of an open chat. */
export type TourVariant = "welcome" | "chat";

const TOUR_STORAGE_KEYS: Record<TourVariant, string> = {
  welcome: WELCOME_TOUR_STORAGE_KEY,
  chat: CHAT_TOUR_STORAGE_KEY
};

type TourNavigation = {
  tab?: string;
  settingsCategory?: string;
  settingsSectionId?: string;
};

type WelcomeTourProps = {
  open: boolean;
  variant?: TourVariant;
  onClose: () => void;
  onNavigate: (navigation: TourNavigation) => void;
};

type TourStep = TourStepDefinition;

const SPOTLIGHT_PADDING = 8;
const CARD_PREFERRED_WIDTH = 420;
const CARD_MIN_WIDTH = 300;
const CARD_HEIGHT_ESTIMATE = 300;
// Screens lazy-load and settings smooth-scroll to their section, so the target is re-measured
// every frame for a short, bounded window after each step change.
const TARGET_TRACKING_MS = 1200;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function sameRect(a: TourRect | null, b: TourRect | null) {
  if (!a || !b) return a === b;
  return Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5
    && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

function findVisibleTarget(selectors: string[] | undefined) {
  for (const selector of selectors ?? []) {
    const match = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((candidate) => {
      const rect = candidate.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    });
    if (match) return match;
  }
  return null;
}

function formatLabel(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
  ));
}

export function hasCompletedWelcomeTour(variant: TourVariant = "welcome") {
  try {
    return window.localStorage.getItem(TOUR_STORAGE_KEYS[variant]) === "completed";
  } catch {
    return false;
  }
}

export function markWelcomeTourCompleted(variant: TourVariant = "welcome") {
  try {
    window.localStorage.setItem(TOUR_STORAGE_KEYS[variant], "completed");
  } catch {
    // The tour still works when storage is disabled; it will simply appear next launch.
  }
}

export function resetWelcomeTourProgress() {
  try {
    window.localStorage.removeItem(WELCOME_TOUR_STORAGE_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

export function WelcomeTour({ open, variant = "welcome", onClose, onNavigate }: WelcomeTourProps) {
  const { t, locale } = useI18n();
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<TourRect | null>(null);
  const [workspaceTop, setWorkspaceTop] = useState(0);
  const [cardHeight, setCardHeight] = useState(CARD_HEIGHT_ESTIMATE);
  // The card mounts only after the step's first target measurement, so it appears in place
  // instead of flashing at the center and sliding over.
  const [measuredStepId, setMeasuredStepId] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const surfaceRef = useRef<HTMLDivElement>(null);

  const steps = useMemo<TourStep[]>(() => variant === "chat" ? buildChatTourSteps(t) : [
    {
      id: "welcome",
      title: t("tour.welcomeTitle"),
      description: t("tour.welcomeDesc"),
      icon: "M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3zm6 11l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14z"
    },
    {
      id: "chat",
      title: t("tour.chatTitle"),
      description: t("tour.chatDesc"),
      tab: "chat",
      target: ["[data-tour='chat-composer']", ".chat-simple-center-panel"],
      icon: "M8 12h.01M12 12h.01M16 12h.01M21 12c0 4-4 7-9 7a11 11 0 01-4-.75L3 19l1.2-3.2A7 7 0 013 12c0-4 4-7 9-7s9 3 9 7z"
    },
    {
      id: "characters",
      title: t("tour.charactersTitle"),
      description: t("tour.charactersDesc"),
      tab: "characters",
      target: [".character-gallery-grid", ".app-main .three-panel-layout > aside"],
      icon: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
    },
    {
      id: "forge",
      title: t("tour.forgeTitle"),
      description: t("tour.forgeDesc"),
      tab: "character-forge",
      target: [".charforge-editor-panel", ".charforge-shell"],
      icon: "M12 3v2m6.4.6L17 7M21 12h-2M5 12H3m4-5L5.6 5.6M9 18h6m-5 3h4m-5.5-7.5a5 5 0 117 0c-.9.7-1.5 1.7-1.5 2.5h-4c0-.8-.6-1.8-1.5-2.5z"
    },
    {
      id: "knowledge",
      title: t("tour.knowledgeTitle"),
      description: t("tour.knowledgeDesc"),
      tab: "knowledge",
      target: [".app-main .three-panel-layout > aside"],
      icon: "M3 7a2 2 0 012-2h4.5a2 2 0 011.6.8l1.8 2.4H19a2 2 0 012 2v7a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"
    },
    {
      id: "settings",
      title: t("tour.settingsTitle"),
      description: t("tour.settingsDesc"),
      tab: "settings",
      settingsCategory: "connection",
      settingsSectionId: "settings-active-model",
      target: [".settings-sidebar"],
      icon: "M10.3 4.3c.4-1.8 2.9-1.8 3.4 0a1.7 1.7 0 002.6 1.1c1.5-.9 3.3.8 2.3 2.3a1.7 1.7 0 001.1 2.6c1.8.4 1.8 2.9 0 3.4a1.7 1.7 0 00-1.1 2.6c.9 1.5-.8 3.3-2.3 2.3a1.7 1.7 0 00-2.6 1.1c-.4 1.8-2.9 1.8-3.4 0a1.7 1.7 0 00-2.6-1.1c-1.5.9-3.3-.8-2.3-2.3a1.7 1.7 0 00-1.1-2.6c-1.8-.4-1.8-2.9 0-3.4a1.7 1.7 0 001.1-2.6c-.9-1.5.8-3.3 2.3-2.3a1.7 1.7 0 002.6-1.1zM12 15a3 3 0 100-6 3 3 0 000 6z"
    },
    {
      id: "connect",
      title: t("tour.connectTitle"),
      description: t("tour.connectDesc"),
      tab: "settings",
      settingsCategory: "connection",
      settingsSectionId: "settings-active-model",
      target: ["#settings-active-model"],
      icon: "M13.8 10.2a4 4 0 010 5.6l-3 3a4 4 0 01-5.6-5.6l1.5-1.5m3.5-1.5a4 4 0 010-5.6l3-3a4 4 0 015.6 5.6l-1.5 1.5"
    },
    {
      id: "local",
      title: t("tour.localTitle"),
      description: t("tour.localDesc"),
      tab: "settings",
      settingsCategory: "backends",
      settingsSectionId: "settings-llama-cpp",
      target: ["#settings-llama-cpp"],
      icon: "M5 4h14a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1zm0 8h14a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6a1 1 0 011-1zM8 8h.01M8 16h.01"
    },
    {
      id: "memory",
      title: t("tour.memoryTitle"),
      description: t("tour.memoryDesc"),
      tab: "settings",
      settingsCategory: "context",
      settingsSectionId: "settings-context-window",
      target: ["#settings-context-window"],
      icon: "M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
    },
    {
      id: "personalize",
      title: t("tour.personalizeTitle"),
      description: t("tour.personalizeDesc"),
      tab: "settings",
      settingsCategory: "interface",
      settingsSectionId: "settings-wallpaper",
      target: ["#settings-wallpaper"],
      icon: "M4 16l4.6-4.6a2 2 0 012.8 0L16 16m-2-2 1.6-1.6a2 2 0 012.8 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2zM15 8h.01"
    },
    {
      id: "done",
      title: t("tour.doneTitle"),
      description: t("tour.doneDesc"),
      icon: "M5 13l4 4L19 7"
    }
  ], [locale, variant]);

  const step = steps[stepIndex] ?? steps[0];
  const isLastStep = stepIndex === steps.length - 1;
  const cardReady = measuredStepId === step.id;

  useLayoutEffect(() => {
    if (!open) return;
    const syncLayout = () => {
      const toolbar = document.querySelector<HTMLElement>(".app-shell > .app-header, .app-shell > .app-navigation-shell > .app-header");
      setWorkspaceTop(toolbar ? Math.max(0, Math.round(toolbar.getBoundingClientRect().bottom)) : 0);
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    syncLayout();
    window.addEventListener("resize", syncLayout);
    return () => window.removeEventListener("resize", syncLayout);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
  }, [open, variant]);

  useEffect(() => {
    if (!open) return;
    onNavigate(step);
    setTargetRect(null);

    const measure = () => {
      const element = findVisibleTarget(step.target);
      const next = element
        ? clipTourRect(element.getBoundingClientRect(), {
            top: workspaceTop + 6,
            left: 6,
            right: window.innerWidth - 6,
            bottom: window.innerHeight - 6
          }, SPOTLIGHT_PADDING)
        : null;
      setTargetRect((current) => (sameRect(current, next) ? current : next));
      setMeasuredStepId(step.id);
    };

    let frame = 0;
    const trackUntil = performance.now() + TARGET_TRACKING_MS;
    const track = () => {
      measure();
      if (performance.now() < trackUntil) frame = window.requestAnimationFrame(track);
    };
    frame = window.requestAnimationFrame(track);

    let pending = 0;
    const scheduleMeasure = () => {
      window.cancelAnimationFrame(pending);
      pending = window.requestAnimationFrame(measure);
    };
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("scroll", scheduleMeasure, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(pending);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
    };
  }, [open, step, onNavigate, workspaceTop]);

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!open || !cardReady || !surface) return;
    const syncHeight = () => setCardHeight(surface.offsetHeight || CARD_HEIGHT_ESTIMATE);
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(surface);
    return () => observer.disconnect();
  }, [open, cardReady, step.id]);

  useEffect(() => {
    if (open && cardReady) surfaceRef.current?.focus({ preventScroll: true });
  }, [open, cardReady, step.id]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        markWelcomeTourCompleted(variant);
        onClose();
      } else if (event.key === "ArrowRight" && !isLastStep) {
        event.preventDefault();
        setStepIndex((current) => Math.min(steps.length - 1, current + 1));
      } else if (event.key === "ArrowLeft" && stepIndex > 0) {
        event.preventDefault();
        setStepIndex((current) => Math.max(0, current - 1));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isLastStep, onClose, open, stepIndex, steps.length, variant]);

  if (!open) return null;

  const placement = placeTourCard(targetRect, {
    top: workspaceTop,
    left: 0,
    right: viewport.width,
    bottom: viewport.height
  }, {
    preferredWidth: CARD_PREFERRED_WIDTH,
    minWidth: CARD_MIN_WIDTH,
    height: cardHeight
  });
  const originX = targetRect
    ? placement.side === "right" ? 0 : placement.side === "left" ? 100
      : clamp(((targetRect.left + targetRect.width / 2 - placement.left) / placement.width) * 100, 8, 92)
    : 50;
  const originY = placement.side === "bottom" ? 0 : placement.side === "top" ? 100 : 50;
  const cardStyle = {
    width: placement.width,
    left: placement.left,
    top: placement.top - workspaceTop,
    "--tour-origin-x": `${originX}%`,
    "--tour-origin-y": `${originY}%`
  } as CSSProperties;

  const finish = () => {
    markWelcomeTourCompleted(variant);
    onNavigate({ tab: "chat" });
    onClose();
  };

  const skip = () => {
    markWelcomeTourCompleted(variant);
    onClose();
  };

  return createPortal(
    <div className="welcome-tour-layer" style={{ top: workspaceTop }}>
      {targetRect ? (
        <div
          className="welcome-tour-spotlight"
          style={{
            top: targetRect.top - workspaceTop,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height
          }}
        />
      ) : <div className="welcome-tour-dimmer" />}

      {cardReady ? (
        <div
          key={step.id}
          ref={surfaceRef}
          className="welcome-tour-card"
          style={cardStyle}
          role="dialog"
          aria-modal="true"
          aria-label={step.title}
          tabIndex={-1}
        >
          <div className="welcome-tour-card-accent" />
          <header className="welcome-tour-card-header">
            <div className="welcome-tour-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d={step.icon} />
              </svg>
            </div>
            <button type="button" className="welcome-tour-skip" onClick={skip}>{t("tour.skip")}</button>
          </header>

          <div className="welcome-tour-copy">
            <div className="welcome-tour-kicker">{formatLabel(t("tour.step"), { current: stepIndex + 1, total: steps.length })}</div>
            <h2>{step.title}</h2>
            <p>{step.description}</p>
          </div>

          <div
            className="welcome-tour-progress"
            aria-label={t("tour.progress")}
            style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
          >
            {steps.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className={index === stepIndex ? "is-active" : index < stepIndex ? "is-complete" : ""}
                onClick={() => setStepIndex(index)}
                aria-label={formatLabel(t("tour.goToStep"), { step: index + 1 })}
                aria-current={index === stepIndex ? "step" : undefined}
              />
            ))}
          </div>

          <footer className="welcome-tour-actions">
            <button
              type="button"
              className="welcome-tour-back"
              onClick={() => setStepIndex((current) => Math.max(0, current - 1))}
              disabled={stepIndex === 0}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" /></svg>
              {t("tour.back")}
            </button>
            <button
              type="button"
              className="welcome-tour-next"
              onClick={isLastStep ? finish : () => setStepIndex((current) => Math.min(steps.length - 1, current + 1))}
            >
              {isLastStep ? t("tour.finish") : t("tour.next")}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" /></svg>
            </button>
          </footer>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
