import { useEffect, useState } from "react";

// Keep a closing surface around just for its CSS exit. Reopening cancels removal
// and reverses the existing transition instead of remounting the controls.
export function useExitPresence(open: boolean, enabled: boolean) {
  const [retained, setRetained] = useState(false);
  useEffect(() => {
    if (!enabled || !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
      setRetained(false);
    } else if (open) {
      setRetained(true);
    } else if (retained) {
      const timer = window.setTimeout(() => setRetained(false), 180);
      return () => window.clearTimeout(timer);
    }
  }, [open, enabled, retained]);
  return open || (enabled && retained);
}
