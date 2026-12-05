import type { RefObject } from "react";
import { SearchField } from "../../../components/SearchField";
import { useI18n } from "../../../shared/i18n";

export function ChatHistorySearch({ query, onChange, inputRef }: {
  query: string; onChange: (query: string) => void; inputRef: RefObject<HTMLInputElement>;
}) {
  const { t } = useI18n();
  return (
    <SearchField
      className="chat-history-search"
      value={query}
      onChange={onChange}
      inputRef={inputRef}
      placeholder={t("chat.searchChats")}
      clearLabel={t("chat.clearSearch")}
    />
  );
}
