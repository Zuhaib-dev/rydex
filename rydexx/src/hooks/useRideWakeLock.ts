import { useEffect } from "react";

export function useRideWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined;
    let disposed = false;
    let requesting = false;
    async function sync() {
      if (document.hidden) {
        void lock?.release().catch(() => {});
        lock = undefined;
        return;
      }
      if (requesting || (lock && !lock.released)) return;
      requesting = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (disposed || document.hidden) await next.release();
        else lock = next;
      } catch {
        // Power-saving mode may deny the request. Retry on the next resume.
      } finally {
        requesting = false;
      }
    }
    void sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", sync);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
