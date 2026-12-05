export function WriterEmptyProjectActions({
  busy,
  createLabel,
  importLabel,
  onCreate,
  onImport
}: {
  busy: boolean;
  createLabel: string;
  importLabel: string;
  onCreate: () => void;
  onImport: () => void;
}) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={onCreate}
        className="vellium-button vellium-button-primary"
      >
        {createLabel}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onImport}
        className="vellium-button vellium-button-secondary"
      >
        {importLabel}
      </button>
    </div>
  );
}
