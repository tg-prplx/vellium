export type TourRect = {
  top: number;
  left: number;
  width: number;
  height: number;
};

export type TourArea = {
  top: number;
  left: number;
  right: number;
  bottom: number;
};

export type TourCardPlacement = {
  top: number;
  left: number;
  width: number;
  side: "right" | "left" | "bottom" | "top" | "center" | "overlay";
};

type PlacementOptions = {
  preferredWidth: number;
  minWidth: number;
  height: number;
  gap?: number;
  margin?: number;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(min, max), Math.max(min, value));
}

/**
 * Clips a padded element rect to the visible workspace. Returns null when nothing of it is visible.
 */
export function clipTourRect(rect: TourRect, area: TourArea, padding: number): TourRect | null {
  const top = Math.max(area.top, rect.top - padding);
  const left = Math.max(area.left, rect.left - padding);
  const bottom = Math.min(area.bottom, rect.top + rect.height + padding);
  const right = Math.min(area.right, rect.left + rect.width + padding);
  if (bottom - top < 2 || right - left < 2) return null;
  return { top, left, width: right - left, height: bottom - top };
}

/**
 * Places the tour card next to the highlighted target without covering it. Side placements may
 * narrow the card down to `minWidth`, so a centered element still leaves room on its left or right.
 * When the target leaves no room anywhere, the card is pinned to the bottom-right corner.
 */
export function placeTourCard(target: TourRect | null, area: TourArea, options: PlacementOptions): TourCardPlacement {
  const gap = options.gap ?? 16;
  const margin = options.margin ?? 14;
  const areaWidth = area.right - area.left - margin * 2;
  const preferredWidth = Math.max(0, Math.min(options.preferredWidth, areaWidth));
  const minWidth = Math.min(options.minWidth, preferredWidth);
  const height = options.height;
  const minTop = area.top + margin;
  const maxTop = area.bottom - height - margin;

  if (!target) {
    return {
      width: preferredWidth,
      left: area.left + (area.right - area.left - preferredWidth) / 2,
      top: clamp(area.top + (area.bottom - area.top - height) / 2, minTop, maxTop),
      side: "center"
    };
  }

  const targetRight = target.left + target.width;
  const targetBottom = target.top + target.height;
  const fitsVertically = height <= area.bottom - area.top - margin * 2;
  const sideTop = clamp(target.top, minTop, maxTop);
  const centeredLeft = (width: number) => clamp(target.left + target.width / 2 - width / 2, area.left + margin, area.right - width - margin);

  const spaceRight = area.right - margin - targetRight - gap;
  if (fitsVertically && spaceRight >= minWidth) {
    const width = Math.min(preferredWidth, spaceRight);
    return { width, left: targetRight + gap, top: sideTop, side: "right" };
  }

  const spaceLeft = target.left - gap - area.left - margin;
  if (fitsVertically && spaceLeft >= minWidth) {
    const width = Math.min(preferredWidth, spaceLeft);
    return { width, left: target.left - gap - width, top: sideTop, side: "left" };
  }

  if (targetBottom + gap + height <= area.bottom - margin) {
    return { width: preferredWidth, left: centeredLeft(preferredWidth), top: targetBottom + gap, side: "bottom" };
  }

  if (target.top - gap - height >= minTop) {
    return { width: preferredWidth, left: centeredLeft(preferredWidth), top: target.top - gap - height, side: "top" };
  }

  return {
    width: preferredWidth,
    left: area.right - preferredWidth - margin,
    top: clamp(maxTop, minTop, maxTop),
    side: "overlay"
  };
}
