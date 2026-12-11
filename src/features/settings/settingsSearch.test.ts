import { describe, expect, it } from "vitest";
import type { TranslationKey } from "../../shared/i18n";
import { en } from "../../shared/locales/en";
import {
  buildSettingsSearchEntries,
  searchSettingsEntries
} from "./settingsSearch";

const entries = buildSettingsSearchEntries((key: TranslationKey) => en[key]);

describe("settings search", () => {
  it("indexes every settings section with unique result ids", () => {
    const ids = entries.map((entry) => entry.id);

    expect(entries.filter((entry) => entry.kind === "section").length).toBeGreaterThan(30);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("only suggests desktop themes in desktop Simple Mode", () => {
    const desktop = buildSettingsSearchEntries((key) => en[key], false, true);
    expect(searchSettingsEntries(entries, "dotted")).toHaveLength(0);
    expect(searchSettingsEntries(entries, "Femme Soule")).toHaveLength(0);
    for (const query of ["dotted", "точечная", "Femme Soule", "graphite", "графит"]) {
      expect(searchSettingsEntries(desktop, query)[0]).toMatchObject({
        sectionId: "settings-general", targetLabel: en["settings.themeMode"]
      });
    }
  });

  it("finds a specific slider and keeps its navigation target", () => {
    const [result] = searchSettingsEntries(entries, "background blur");

    expect(result).toMatchObject({
      kind: "setting",
      category: "interface",
      sectionId: "settings-wallpaper",
      label: "Background blur",
      targetLabel: "Background blur"
    });
  });

  it("matches localized aliases independently of the active locale", () => {
    const [result] = searchSettingsEntries(entries, "размытие фона");

    expect(result).toMatchObject({
      category: "interface",
      sectionId: "settings-wallpaper",
      targetLabel: "Background blur"
    });
  });

  it("supports multi-word intent searches for reasoning controls", () => {
    const [result] = searchSettingsEntries(entries, "reasoning context");

    expect(result).toMatchObject({
      category: "context",
      sectionId: "settings-chat-behaviour",
      label: "Keep reasoning in context"
    });
  });

  it("indexes operation-specific endpoint and speech timeouts", () => {
    expect(searchSettingsEntries(entries, "model discovery timeout")[0]).toMatchObject({
      category: "generation",
      sectionId: "settings-runtime-tuning",
      label: "Endpoint discovery timeout (seconds)"
    });
    expect(searchSettingsEntries(entries, "распознавание речи таймаут")[0]).toMatchObject({
      category: "generation",
      sectionId: "settings-runtime-tuning",
      label: "Speech recognition timeout (seconds)"
    });
    expect(searchSettingsEntries(entries, "backend startup timeout")[0]).toMatchObject({
      category: "backends",
      sectionId: "settings-managed-backends",
      label: "Startup timeout (seconds)"
    });
  });

  it("routes general interface controls to the section that owns them", () => {
    const [result] = searchSettingsEntries(entries, "text size");

    expect(result).toMatchObject({
      category: "interface",
      sectionId: "settings-text-language",
      targetLabel: "Text Size"
    });
  });

  it("finds character-state routing and independent engine controls in translated searches", () => {
    expect(searchSettingsEntries(entries, "角色状态模型")[0]).toMatchObject({
      category: "characterEngine", sectionId: "settings-character-model"
    });
    expect(searchSettingsEntries(entries, "скорость развития личности")[0]).toMatchObject({
      category: "characterEngine", sectionId: "settings-character-tuning"
    });
    expect(searchSettingsEntries(entries, "enable memory consolidation")[0]).toMatchObject({
      category: "characterEngine", sectionId: "settings-character-engine"
    });
    expect(searchSettingsEntries(entries, "entity overlap")[0]).toMatchObject({
      category: "characterEngine", sectionId: "settings-character-retrieval"
    });
  });

  it("shows sections as the compact default view", () => {
    expect(searchSettingsEntries(entries, "")).toHaveLength(18);
    expect(searchSettingsEntries(entries, "").every((entry) => entry.kind === "section")).toBe(true);
  });

  it("finds the winter controls in every locale and hides their targets outside winter", () => {
    const winter = buildSettingsSearchEntries((key) => en[key], true);
    for (const query of ["winter theme", "зимняя тема", "冬日主题", "冬のテーマ", "snowfall", "снегопад", "飘雪"]) {
      expect(searchSettingsEntries(winter, query)[0]).toMatchObject({ category: "interface", sectionId: "settings-winter" });
    }
    const summer = buildSettingsSearchEntries((key) => en[key], false);
    expect(summer.some((entry) => entry.sectionId === "settings-winter")).toBe(false);
  });
});
