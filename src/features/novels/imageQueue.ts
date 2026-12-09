import type { NovelAsset, NovelIllustration, NovelStory } from "../../shared/types/novels";

export type NovelImage = NovelIllustration | NovelAsset;

/** Render order matches the server: backgrounds, sprites, then scene frames. */
export function novelImageQueue(story: NovelStory): NovelImage[] {
  const queue: NovelImage[] = [];
  for (const key in story.backgrounds) queue.push(story.backgrounds[key]);
  for (const key in story.sprites) queue.push(story.sprites[key]);
  for (const scene of story.scenes) {
    for (const frame of scene.illustrations) queue.push(frame);
  }
  return queue;
}

/** Find a result without allocating a flattened copy of the entire image queue. */
export function findNovelImage(story: NovelStory, id: string): NovelImage | undefined {
  for (const key in story.backgrounds) {
    const image = story.backgrounds[key];
    if (image.id === id) return image;
  }
  for (const key in story.sprites) {
    const image = story.sprites[key];
    if (image.id === id) return image;
  }
  for (const scene of story.scenes) {
    for (const frame of scene.illustrations) {
      if (frame.id === id) return frame;
    }
  }
}
