import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/Button";
import { Notice } from "../../../components/Panels";
import type { TranslationKey } from "../../../shared/i18n";

/** Connect button for the Trace Engine preset. Leaving the form cancels a pending request. */
export function TraceEngineConnect({ connect, onConnected, disabled, t }: {
  connect: (options: { signal: AbortSignal; onCode: (userCode: string) => void }) => Promise<void>;
  onConnected: () => void;
  disabled: boolean;
  t: (key: TranslationKey) => string;
}) {
  const [connecting, setConnecting] = useState(false);
  const [userCode, setUserCode] = useState("");
  const [error, setError] = useState("");
  const attemptRef = useRef<AbortController | null>(null);

  useEffect(() => () => attemptRef.current?.abort(), []);

  async function start() {
    const attempt = new AbortController();
    attemptRef.current = attempt;
    setConnecting(true);
    setError("");
    try {
      await connect({ signal: attempt.signal, onCode: setUserCode });
      if (!attempt.signal.aborted) onConnected();
    } catch (cause) {
      if (!attempt.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (attemptRef.current === attempt) {
        setConnecting(false);
        setUserCode("");
      }
    }
  }

  return (
    <Notice
      tone={error ? "danger" : "info"}
      title={userCode ? <span className="font-mono text-base tracking-wider">{userCode}</span> : undefined}
      action={connecting
        ? <Button onClick={() => attemptRef.current?.abort()}>{t("chat.cancel")}</Button>
        : <Button variant="primary" onClick={() => { void start(); }} disabled={disabled}>{t("settings.traceEngineConnect")}</Button>}
    >
      {error || (userCode ? t("settings.traceEngineApprove") : connecting ? t("settings.traceEngineConnecting") : t("settings.traceEngineConnectDesc"))}
    </Notice>
  );
}
