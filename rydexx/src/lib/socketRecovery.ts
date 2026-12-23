import type { Socket } from "socket.io-client";

// Transport failures already use the manager's backoff. A rejected namespace
// handshake leaves the socket inactive and needs a new token and connect().
const transient = new Set([
  "Socket authentication service unavailable",
  "Socket authorization unavailable",
  "Invalid or expired socket session",
]);

export function installRecovery(socket: Socket) {
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 1000;
  let pending = false;
  function clear() {
    clearTimeout(retry);
    retry = undefined;
  }
  function reset() {
    clear();
    pending = false;
    delay = 1000;
  }
  function resume() {
    if (!pending || !navigator.onLine || document.hidden) return;
    clear();
    pending = false;
    if (!socket.connected && !socket.active) socket.connect();
  }
  function rejected(error: Error) {
    if (socket.active || !transient.has(error.message)) {
      reset();
      return;
    }
    pending = true;
    if (retry) return;
    retry = setTimeout(resume, delay + Math.floor(Math.random() * 500));
    delay = Math.min(30000, delay * 2);
  }
  socket.on("connect_error", rejected);
  socket.on("connect", reset);
  socket.on("disconnect", reset);
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);
  return () => {
    reset();
    socket.off("connect_error", rejected);
    socket.off("connect", reset);
    socket.off("disconnect", reset);
    window.removeEventListener("online", resume);
    document.removeEventListener("visibilitychange", resume);
  };
}
