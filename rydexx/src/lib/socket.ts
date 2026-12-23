import { io, Socket } from "socket.io-client"

import { installRecovery } from "./socketRecovery"

let socket:Socket|null=null
const SOCKET_SERVER =
  process.env.NEXT_PUBLIC_SOCKET_SERVER || "https://rydex-nurn.onrender.com";

export const getSocket=()=>{
if(!socket){
    socket=io(SOCKET_SERVER.replace(/\/+$/, ""), {
        transports: ["websocket", "polling"],
        tryAllTransports: true,
        auth: (callback) => {
            fetch("/api/socket-token", {
                credentials: "same-origin",
                signal: AbortSignal.timeout(10000),
                cache: "no-store",
            })
                .then(async (response) => {
                    // A signed-in user without a token must not silently become
                    // an anonymous socket: that would look connected but miss
                    // all booking and admin events. A 401 is expected for a
                    // public visitor; other failures should surface to Socket.IO.
                    if (response.status === 401) return callback({});
                    if (!response.ok) return callback({ socketAuthError: response.status });
                    const data = await response.json();
                    callback(data?.token ? { token: data.token } : { socketAuthError: "missing" });
                })
                .catch(() => callback({ socketAuthError: "unavailable" }));
        },
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 20000,
    })
    if (typeof window !== "undefined") installRecovery(socket)
}
return socket
}
