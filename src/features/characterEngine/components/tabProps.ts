import type { CeInspectorPayload } from "../../../shared/types/characterEngine";

export interface CeTabProps {
  chatId: string;
  branchId: string | null;
  characterId: string;
  data: CeInspectorPayload;
  busy: boolean;
  /** Replace the payload with a server response. */
  onData: (data: CeInspectorPayload) => void;
  /** Re-read the payload (after record edits that return no payload). */
  reload: () => Promise<void>;
  onError: (message: string) => void;
}
