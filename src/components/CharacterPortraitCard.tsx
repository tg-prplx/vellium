import { useState, type CSSProperties, type ReactNode } from "react";

/** Stable hue per name, so a card without art still gets its own color. */
export function portraitHue(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return Math.abs(hash) % 360;
}

/**
 * Character as a portrait: the art fills the card, the name sits on a shade at
 * the bottom. The whole card is one button; extra actions sit beside it (never
 * inside), so there are no nested buttons.
 */
export function CharacterPortraitCard({
  name,
  description,
  tags = [],
  imageSrc,
  size = "lg",
  openLabel,
  onOpen,
  actions,
  disabled
}: {
  name: string;
  description?: string;
  tags?: string[];
  imageSrc?: string | null;
  size?: "lg" | "sm";
  /** Accessible name of the main action, e.g. "Open Lira". */
  openLabel: string;
  onOpen: () => void;
  actions?: ReactNode;
  disabled?: boolean;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = Boolean(imageSrc) && !imageFailed;
  const initial = (name.trim().charAt(0) || "?").toUpperCase();
  const style = { "--portrait-hue": String(portraitHue(name)) } as CSSProperties;

  return (
    <article className={`portrait-card is-${size}${showImage ? "" : " is-fallback"}`} style={style}>
      <button type="button" className="portrait-card-open" onClick={onOpen} disabled={disabled} aria-label={openLabel} title={openLabel}>
        {showImage ? (
          <img className="portrait-card-image" src={imageSrc!} alt="" loading="lazy" draggable={false} onError={() => setImageFailed(true)} />
        ) : (
          <span className="portrait-card-initial" aria-hidden="true">{initial}</span>
        )}
        <span className="portrait-card-shade" aria-hidden="true" />
        <span className="portrait-card-copy">
          <strong>{name}</strong>
          {description ? <span className="portrait-card-description">{description}</span> : null}
        </span>
      </button>
      {tags.length > 0 && size === "lg" ? (
        <span className="portrait-card-tags" aria-hidden="true">
          {tags.slice(0, 2).map((tag) => <span key={tag}>{tag}</span>)}
        </span>
      ) : null}
      {actions ? <div className="portrait-card-actions">{actions}</div> : null}
    </article>
  );
}
