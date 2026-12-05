import { useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren, type ReactNode } from "react";
import { IconButton } from "./IconButton";

type MobilePanel = "left" | "center" | "right";

type MobilePanelTabs = {
  left: string;
  center: string;
  right?: string;
  ariaLabel?: string;
};

export function ThreePanelLayout({
  left,
  center,
  right,
  layout = "three",
  hideRight = false,
  className = "",
  leftClassName = "",
  centerClassName = "",
  rightClassName = "",
  leftId,
  rightId,
  leftAriaLabel,
  rightAriaLabel,
  panelBackdrop,
  leftInert = false,
  rightInert = false,
  threeColumnLayoutClassName = "xl:grid-cols-[272px_minmax(480px,1fr)_320px]",
  twoColumnLayoutClassName = "xl:grid-cols-[272px_minmax(480px,1fr)]",
  mobileTabs,
  mobileSelectionKey
}: {
  left: ReactNode;
  center: ReactNode;
  right: ReactNode;
  layout?: "three" | "center";
  hideRight?: boolean;
  className?: string;
  leftClassName?: string;
  centerClassName?: string;
  rightClassName?: string;
  leftId?: string;
  rightId?: string;
  leftAriaLabel?: string;
  rightAriaLabel?: string;
  panelBackdrop?: ReactNode;
  leftInert?: boolean;
  rightInert?: boolean;
  threeColumnLayoutClassName?: string;
  twoColumnLayoutClassName?: string;
  mobileTabs?: MobilePanelTabs;
  mobileSelectionKey?: string | null;
}) {
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>("left");
  const leftPanelRef = useRef<HTMLElement>(null);
  const rightPanelRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const panel = leftPanelRef.current;
    if (!panel) return;
    if (leftInert) panel.setAttribute("inert", "");
    else panel.removeAttribute("inert");
  }, [leftInert]);

  useLayoutEffect(() => {
    const panel = rightPanelRef.current;
    if (!panel) return;
    if (rightInert) panel.setAttribute("inert", "");
    else panel.removeAttribute("inert");
  }, [rightInert]);

  useEffect(() => {
    if (mobileTabs && mobileSelectionKey) setMobilePanel("center");
  }, [mobileSelectionKey]);

  const rootClass = `three-panel-layout grid h-full min-w-0 ${className}`.trim();
  const wrapMobileLayout = (layoutNode: ReactNode) => {
    if (!mobileTabs) return layoutNode;
    const tabs: Array<{ id: MobilePanel; label: string }> = [
      { id: "left", label: mobileTabs.left },
      { id: "center", label: mobileTabs.center }
    ];
    if (!hideRight && mobileTabs.right) tabs.push({ id: "right", label: mobileTabs.right });
    return (
      <div className="three-panel-responsive-shell">
        <div className="three-panel-mobile-tabs" role="tablist" aria-label={mobileTabs.ariaLabel || mobileTabs.left}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mobilePanel === tab.id}
              className={mobilePanel === tab.id ? "is-active" : ""}
              onClick={() => setMobilePanel(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {layoutNode}
      </div>
    );
  };

  if (layout === "center") {
    return wrapMobileLayout(
      <div className={`${rootClass} grid-cols-1`} data-mobile-panel={mobileTabs ? "center" : undefined}>
        <section data-mobile-pane="center" className={`panel-shell ui-panel-shell flex min-h-0 min-w-0 flex-col p-4 ${centerClassName}`.trim()}>{center}</section>
      </div>
    );
  }

  if (hideRight) {
    return wrapMobileLayout(
      <div className={`${rootClass} is-two-column grid-cols-1 gap-4 ${twoColumnLayoutClassName}`.trim()} data-mobile-panel={mobileTabs ? mobilePanel : undefined}>
        {panelBackdrop}
        <aside ref={leftPanelRef} id={leftId} aria-label={leftAriaLabel} data-mobile-pane="left" className={`panel-shell ui-panel-shell flex min-h-0 min-w-0 flex-col p-4 ${leftClassName}`.trim()}>{left}</aside>
        <section data-mobile-pane="center" className={`panel-shell ui-panel-shell flex min-h-0 min-w-0 flex-col p-4 ${centerClassName}`.trim()}>{center}</section>
      </div>
    );
  }

  return wrapMobileLayout(
    <div className={`${rootClass} grid-cols-1 gap-4 ${threeColumnLayoutClassName}`.trim()} data-mobile-panel={mobileTabs ? mobilePanel : undefined}>
      {panelBackdrop}
      <aside ref={leftPanelRef} id={leftId} aria-label={leftAriaLabel} data-mobile-pane="left" className={`panel-shell ui-panel-shell flex min-h-0 min-w-0 flex-col p-4 ${leftClassName}`.trim()}>{left}</aside>
      <section data-mobile-pane="center" className={`panel-shell ui-panel-shell flex min-h-0 min-w-0 flex-col p-4 ${centerClassName}`.trim()}>{center}</section>
      <aside ref={rightPanelRef} id={rightId} aria-label={rightAriaLabel} data-mobile-pane="right" aria-hidden={rightInert || undefined} className={`panel-shell ui-panel-shell flex min-h-0 min-w-0 flex-col p-4 ${rightClassName}`.trim()}>{right}</aside>
    </div>
  );
}

/** Header of a panel: title, optional item count, and the panel's actions on the right. */
export function PanelTitle({ children, action, count }: PropsWithChildren<{ action?: ReactNode; count?: number }>) {
  return (
    <div className="panel-header">
      <h2 className="panel-header-title">
        <span>{children}</span>
        {typeof count === "number" ? <span className="panel-header-count">{count}</span> : null}
      </h2>
      {action ? <div className="panel-header-actions">{action}</div> : null}
    </div>
  );
}

export function PanelCloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <IconButton label={label} onClick={onClick} className="simple-panel-close" icon={
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  } />;
}

export function Badge({ children, variant = "default" }: PropsWithChildren<{ variant?: "default" | "accent" | "warning" | "danger" | "success" }>) {
  return <span className={`ui-badge badge-pop${variant === "default" ? "" : ` is-${variant}`}`}>{children}</span>;
}

export function EmptyState({ title, description, action, icon, compact = false }: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`ui-empty-state empty-state-float${compact ? " is-compact" : ""}`}>
      {icon ? <div className="ui-empty-state-icon" aria-hidden="true">{icon}</div> : null}
      <div className="ui-empty-state-title">{title}</div>
      {description ? <div className="ui-empty-state-desc">{description}</div> : null}
      {action ? <div className="ui-empty-state-actions">{action}</div> : null}
    </div>
  );
}

const NOTICE_ICONS = {
  info: "M12 16v-4m0-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  success: "M5 13l4 4L19 7",
  warning: "M12 9v3.5m0 3.5h.01M10.3 4.2L2.6 17.5A2 2 0 004.3 20.5h15.4a2 2 0 001.7-3L13.7 4.2a2 2 0 00-3.4 0z",
  danger: "M12 9v3.5m0 3.5h.01M10.3 4.2L2.6 17.5A2 2 0 004.3 20.5h15.4a2 2 0 001.7-3L13.7 4.2a2 2 0 00-3.4 0z"
} as const;

/** Inline message inside a panel or settings group: hints, warnings, unavailable features. */
export function Notice({ tone = "info", title, children, action }: PropsWithChildren<{
  tone?: keyof typeof NOTICE_ICONS;
  title?: ReactNode;
  action?: ReactNode;
}>) {
  return (
    <div className={`ui-notice is-${tone}`} role={tone === "danger" || tone === "warning" ? "alert" : undefined}>
      <svg className="ui-notice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d={NOTICE_ICONS[tone]} />
      </svg>
      <div className="ui-notice-body">
        {title ? <div className="ui-notice-title">{title}</div> : null}
        {children ? <div className="ui-notice-text">{children}</div> : null}
      </div>
      {action ? <div className="ui-notice-action">{action}</div> : null}
    </div>
  );
}
