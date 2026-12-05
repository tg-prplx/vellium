import { useI18n, type TranslationKey } from "../../../shared/i18n";
import type { NovelConfig } from "../../../shared/types/novels";
import type { SetupFieldsProps } from "./SetupFields";

type Field = "pacing" | "explicitness" | "initiative";
const OPTIONS: Record<Field, readonly string[]> = {
  pacing: ["slow", "normal", "fast"],
  explicitness: ["prompt", "tame", "suggestive", "explicit"],
  initiative: ["reactive", "normal", "proactive"],
};
const DEFAULTS: Record<Field, string> = { pacing: "normal", explicitness: "prompt", initiative: "normal" };

/** Story style without editing the prompt: pace, openness and character
 * initiative. Each is added to the system prompt, custom or default. */
export function NovelStyleControls({ config, patch }: SetupFieldsProps) {
  const { t } = useI18n();
  return <div className="novel-form-grid novel-style-controls">
    {(Object.keys(OPTIONS) as Field[]).map((field) => {
      const value = (config[field] || DEFAULTS[field]) as string;
      return <label key={field} className="novel-field"><span>{t(`novel.${field}`)}</span>
        <select aria-label={t(`novel.${field}`)} value={value} onChange={(e) => patch({ [field]: e.target.value } as Partial<NovelConfig>)}>
          {OPTIONS[field].map((option) => <option key={option} value={option}>{t(`novel.${field}.${option}` as TranslationKey)}</option>)}
        </select>
        <p>{t(`novel.${field}Hint.${value}` as TranslationKey)}</p>
      </label>;
    })}
  </div>;
}
