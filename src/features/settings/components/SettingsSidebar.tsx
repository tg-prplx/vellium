import type { TranslationKey } from "../../../shared/i18n";
import type { SettingsCategory, SettingsCategoryNavItem, SettingsSectionLink } from "../config";

interface SettingsSidebarProps {
  activeProviderName: string;
  activeModel: string;
  activeCategory: SettingsCategory;
  categoryNav: SettingsCategoryNavItem[];
  sections: SettingsSectionLink[];
  statusText: string;
  statusVariant: "info" | "success" | "error";
  onCategoryChange: (category: SettingsCategory) => void;
  onSectionClick: (sectionId: string) => void;
  onOpenSearch: () => void;
  t: (key: TranslationKey) => string;
}

/**
 * Settings navigation: search, the current model, categories, and the sections of the open
 * category (so long pages stay navigable without a second in-page menu).
 */
export function SettingsSidebar({
  activeProviderName,
  activeModel,
  activeCategory,
  categoryNav,
  sections,
  statusText,
  statusVariant,
  onCategoryChange,
  onSectionClick,
  onOpenSearch,
  t
}: SettingsSidebarProps) {
  const mainCategories = categoryNav.filter((category) => category.group === "main");
  const advancedCategories = categoryNav.filter((category) => category.group === "advanced");

  function renderCategory(category: SettingsCategoryNavItem) {
    const active = activeCategory === category.id;
    return (
      <div key={category.id}>
        <button
          type="button"
          onClick={() => onCategoryChange(category.id)}
          className={`settings-nav-item ${active ? "is-active" : ""}`}
          aria-current={active ? "page" : undefined}
          title={category.description}
        >
          <svg className="settings-nav-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d={category.icon} />
          </svg>
          <span className="min-w-0 flex-1 truncate">{category.label}</span>
        </button>
        {active && sections.length > 1 ? (
          <div className="settings-nav-sections">
            {sections.map((section) => (
              <button key={section.id} type="button" className="settings-nav-section" onClick={() => onSectionClick(section.id)}>
                {section.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <aside className="settings-sidebar">
      <button type="button" className="settings-sidebar-search" onClick={onOpenSearch}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.1-5.15a6.25 6.25 0 11-12.5 0 6.25 6.25 0 0112.5 0z" />
        </svg>
        <span>{t("settings.searchSettings")}</span>
        <kbd>⌘⇧P</kbd>
      </button>

      <button
        type="button"
        className={`settings-sidebar-model ${activeModel ? "is-ready" : "is-missing"}`}
        onClick={() => onCategoryChange("connection")}
        title={t("settings.activeModel")}
      >
        <span className="settings-sidebar-model-dot" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="settings-sidebar-model-name">{activeModel || t("settings.noActiveModel")}</span>
          {activeProviderName ? <span className="settings-sidebar-model-provider">{activeProviderName}</span> : null}
        </span>
      </button>

      <nav className="settings-sidebar-nav" aria-label={t("settings.settingsLabel")}>
        <div className="settings-nav-group-label">{t("settings.mainSettings")}</div>
        {mainCategories.map(renderCategory)}
        <div className="settings-nav-group-label">{t("settings.advancedSettings")}</div>
        {advancedCategories.map(renderCategory)}
      </nav>

      <div className={`settings-sidebar-footer is-${statusVariant}`} role="status" aria-live="polite">
        {statusText}
      </div>
    </aside>
  );
}
