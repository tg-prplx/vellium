import type { Scene } from "../../shared/types/contracts";

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function groupScenesByChapter(scenes: readonly Scene[]): Map<string, Scene[]> {
  const grouped = new Map<string, Scene[]>();
  for (const scene of scenes) {
    const chapterScenes = grouped.get(scene.chapterId);
    if (chapterScenes) chapterScenes.push(scene);
    else grouped.set(scene.chapterId, [scene]);
  }
  return grouped;
}
