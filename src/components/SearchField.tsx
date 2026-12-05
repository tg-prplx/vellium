import type { KeyboardEvent, ReactNode, RefObject } from "react";

/** The one search box used above lists (characters, chats, books, …). Escape clears it. */
export function SearchField({ value, onChange, placeholder, clearLabel, inputRef, trailing, className = "" }: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  clearLabel: string;
  inputRef?: RefObject<HTMLInputElement>;
  /** Small text after the input, e.g. a "3/12" match count. */
  trailing?: ReactNode;
  className?: string;
}) {
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && value) {
      event.preventDefault();
      event.stopPropagation();
      onChange("");
    }
  }

  return (
    <label className={`ui-search-field ${className}`.trim()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.1-5.15a6.25 6.25 0 11-12.5 0 6.25 6.25 0 0112.5 0z" />
      </svg>
      <input ref={inputRef} value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={handleKeyDown}
        placeholder={placeholder} aria-label={placeholder} />
      {trailing ? <span className="ui-search-field-trailing">{trailing}</span> : null}
      {value ? (
        <button type="button" onClick={() => { onChange(""); inputRef?.current?.focus(); }} aria-label={clearLabel}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      ) : null}
    </label>
  );
}
