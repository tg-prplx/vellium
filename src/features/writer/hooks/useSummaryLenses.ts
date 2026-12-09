import { useEffect, useState } from "react";
import { api } from "../../../shared/api";
import { failBackgroundTask, finishBackgroundTask, startBackgroundTask } from "../../../shared/backgroundTasks";
import type { TranslationKey } from "../../../shared/i18n";
import type { WriterSummaryLens, WriterSummaryLensScope } from "../../../shared/types/contracts";
import type { LensPresetId } from "../types";

export const SUMMARY_LENS_PRESETS: Record<LensPresetId, { name: TranslationKey; prompt: TranslationKey }> = {
  characterArc: { name: "writing.lensPresetCharacterArc", prompt: "writing.lensPresetCharacterArcPrompt" },
  objectTracker: { name: "writing.lensPresetObjectTracker", prompt: "writing.lensPresetObjectTrackerPrompt" },
  settingEvolution: { name: "writing.lensPresetSettingEvolution", prompt: "writing.lensPresetSettingEvolutionPrompt" },
  timelineProgression: { name: "writing.lensPresetTimeline", prompt: "writing.lensPresetTimelinePrompt" },
  themeDevelopment: { name: "writing.lensPresetTheme", prompt: "writing.lensPresetThemePrompt" }
};

interface SummaryLensesOptions {
  projectId: string | null;
  selectedChapterId: string | null;
  selectedSceneId: string | null;
  t: (key: TranslationKey) => string;
  log: (message: string) => void;
}

export function useSummaryLenses({ projectId, selectedChapterId, selectedSceneId, t, log }: SummaryLensesOptions) {
  const [summaryLenses, setSummaryLenses] = useState<WriterSummaryLens[]>([]);
  const [lensNameDraft, setLensNameDraft] = useState("");
  const [lensPromptDraft, setLensPromptDraft] = useState("");
  const [lensScopeDraft, setLensScopeDraft] = useState<WriterSummaryLensScope>("project");
  const [lensTargetDraft, setLensTargetDraft] = useState("");
  const [lensBusyId, setLensBusyId] = useState<string | null>(null);
  const [lensOutputExpanded, setLensOutputExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (lensScopeDraft === "project") {
      if (lensTargetDraft) setLensTargetDraft("");
      return;
    }
    if (lensScopeDraft === "chapter" && !lensTargetDraft && selectedChapterId) {
      setLensTargetDraft(selectedChapterId);
      return;
    }
    if (lensScopeDraft === "scene" && !lensTargetDraft && selectedSceneId) {
      setLensTargetDraft(selectedSceneId);
    }
  }, [lensScopeDraft, lensTargetDraft, selectedChapterId, selectedSceneId]);

  function replaceSummaryLenses(lenses: WriterSummaryLens[]) {
    setSummaryLenses(lenses);
    setLensOutputExpanded(Object.fromEntries(lenses.map((lens) => [lens.id, false])));
  }

  function resetLensDraft() {
    setLensNameDraft("");
    setLensPromptDraft("");
    setLensScopeDraft("project");
    setLensTargetDraft("");
  }

  function applyLensPreset(presetId: LensPresetId) {
    const preset = SUMMARY_LENS_PRESETS[presetId];
    setLensNameDraft(t(preset.name));
    setLensPromptDraft(t(preset.prompt));
    setLensScopeDraft("project");
    setLensTargetDraft("");
  }

  async function createSummaryLens() {
    if (!projectId) return;
    const prompt = lensPromptDraft.trim();
    if (!prompt) {
      log(`${t("writing.logError")}: ${t("writing.lensPromptRequired")}`);
      return;
    }
    const targetId = lensScopeDraft === "project"
      ? null
      : (lensTargetDraft || (lensScopeDraft === "chapter" ? selectedChapterId : selectedSceneId) || null);
    try {
      const created = await api.writerSummaryLensCreate(projectId, {
        name: lensNameDraft.trim() || t("writing.lensDefaultName"),
        prompt,
        scope: lensScopeDraft,
        targetId
      });
      setSummaryLenses((prev) => [created, ...prev]);
      setLensOutputExpanded((prev) => ({ ...prev, [created.id]: false }));
      setLensNameDraft("");
      setLensPromptDraft("");
      log(`${t("writing.logLensCreated")}: ${created.name}`);
    } catch (err) {
      log(`${t("writing.logError")}: ${String(err)}`);
    }
  }

  async function runSummaryLens(lensId: string, force = false) {
    if (!projectId || lensBusyId) return;
    const lens = summaryLenses.find((item) => item.id === lensId);
    if (!lens) return;
    const taskId = startBackgroundTask({ scope: "writing", type: "summarize", label: `${t("writing.taskLensRun")}: ${lens.name}` });
    setLensBusyId(lensId);
    try {
      const result = await api.writerSummaryLensRun(projectId, lensId, force);
      setSummaryLenses((prev) => prev.map((item) => (item.id === lensId ? result.lens : item)));
      setLensOutputExpanded((prev) => ({ ...prev, [lensId]: true }));
      log(`${t("writing.logLensReady")}: ${result.lens.name}${result.cached ? ` (${t("writing.summaryCached")})` : ""}`);
      finishBackgroundTask(taskId, `${Math.round(result.sourceChars / 1000)}k`);
    } catch (err) {
      log(`${t("writing.logError")}: ${String(err)}`);
      failBackgroundTask(taskId, String(err));
    } finally {
      setLensBusyId(null);
    }
  }

  async function removeSummaryLens(lensId: string) {
    if (!projectId) return;
    if (!confirm(t("writing.confirmDeleteLens"))) return;
    try {
      await api.writerSummaryLensDelete(projectId, lensId);
      setSummaryLenses((prev) => prev.filter((item) => item.id !== lensId));
      setLensOutputExpanded((prev) => {
        const next = { ...prev };
        delete next[lensId];
        return next;
      });
      log(t("writing.logLensDeleted"));
    } catch (err) {
      log(`${t("writing.logError")}: ${String(err)}`);
    }
  }

  return {
    summaryLenses, replaceSummaryLenses, resetLensDraft,
    lensNameDraft, setLensNameDraft, lensPromptDraft, setLensPromptDraft,
    lensScopeDraft, setLensScopeDraft, lensTargetDraft, setLensTargetDraft,
    lensBusyId, lensOutputExpanded, setLensOutputExpanded,
    applyLensPreset, createSummaryLens, runSummaryLens, removeSummaryLens
  };
}
