// ⚠️  OpenTelemetry MUST be imported first — before any other modules —
// so that auto-instrumentation patches are applied before they load.
import { startTracing } from "./src/tracing.js";
startTracing();

import mongoose from "mongoose";
import express, { Request, Response } from "express";
import http from "http";
import dotenv from "dotenv";
import { Server } from "socket.io";
import axios from "axios";
import { createAdapter } from "@socket.io/redis-adapter";
import User from "./models/user.models.js";
import { redisPub, redisSub, socketPub, socketSub } from "./src/services/redis.js";
import { connectDatabase } from "./src/services/db.js";
import { logSocketEvent, setIoForLogging } from "./src/services/logger.js";
import { setIoForNotifications } from "./src/services/notifications.js";
import { activeTimers } from "./src/services/timers.js";
import { startCronServices } from "./src/services/cron.js";
import { requireSocketSecret } from "./src/middleware/auth.js";
import { setupRedisSub } from "./src/handlers/redisSub.js";
import { setupSocketHandlers } from "./src/handlers/socket.js";
import { sendPushNotification } from "./src/services/fcm.js";
import { trace, context, propagation, SpanStatusCode } from "@opentelemetry/api";

dotenv.config();

const app = express();
app.use(express.json());

// Extract W3C traceparent/tracestate headers from rydexx so every incoming
// HTTP request continues the same distributed trace (not a new root span).
app.use((req, res, next) => {
  const extracted = propagation.extract(context.active(), req.headers);
  context.with(extracted, next);
});
const server = http.createServer(app);
const port = process.env.PORT || 8000;

// Mongoose & Database cleanup
if (process.env.NODE_ENV !== "test") {
  await connectDatabase();
}

const normalizeOrigin = (origin: string | undefined) => origin?.replace(/\/+$/, "");
const allowedOrigins = [
  process.env.NEXT_BASE_URL,
  process.env.CLIENT_URL,
  "https://rydexx.netlify.app",
  "http://localhost:3000",
]
  .filter(Boolean)
  .map(normalizeOrigin);

// Setup Socket.IO Server
const io = new Server(server, {
  cors: {
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(normalizeOrigin(origin))) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} is not allowed by Socket.IO CORS`));
    },
    methods: ["GET", "POST"],
  },
});

// Configure Socket.IO Redis Adapter for horizontal scalability
let adapterReady = false;
try {
  io.adapter(createAdapter(socketPub, socketSub));
  adapterReady = true;
  console.log("Socket.IO Redis Adapter configured successfully.");
} catch (error) {
  console.error("Failed to configure Socket.IO Redis Adapter:", error);
}

// Wire up Socket.IO reference to logging and notifications services
setIoForLogging(io);
setIoForNotifications(io);

// Setup handlers
setupRedisSub(handleEmitPayload);
setupSocketHandlers(io);

// Express HTTP Routes
app.get("/", (req: Request, res: Response) => {
  res.json({ success: true, service: "rydex-socket-server" });
});

app.get("/health", (req: Request, res: Response) => {
  res.json({ success: true, clientsCount: io.engine.clientsCount });
});

// Keep /health as liveness. Share probes so monitoring bursts cannot fan out
// into a database request per caller.
let probe: Promise<boolean> | undefined;
async function checkDependencies() {
  const db = mongoose.connection.db;
  if (!db || mongoose.connection.readyState !== 1 || !adapterReady ||
      [redisPub, redisSub, socketPub, socketSub].some(client => client.status !== "ready")) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.all([db.command({ping:1}, {timeoutMS:1500}), redisPub.ping()])
        .then(([mongo, redis]) => mongo.ok === 1 && redis === "PONG"),
      new Promise<boolean>(resolve => {timer = setTimeout(() => resolve(false), 2000);}),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

app.get("/ready", async (_req: Request, res: Response) => {
  probe ??= checkDependencies().finally(() => {
    setTimeout(() => {probe = undefined;}, 2000).unref();
  });
  const ready = await probe;
  res.set("Cache-Control", "no-store").status(ready ? 200 : 503).json({ready});
});

// Secure endpoint to broadcast to admins
app.post("/emit-admin", requireSocketSecret, (req: Request, res: Response) => {
  const { event = "admin-dashboard-update", data } = req.body ?? {};
  try {
    io.to("admin-dashboard").emit(event as any, data);
    res.json({ success: true });
  } catch (error) {
    console.error("Emit-admin handler error:", error);
    res.status(500).json({ success: false });
  }
});

// Internal helper helper to send message to room
function emitToBookingRoom(bookingId: string, event: string, data: any) {
  if (!bookingId) return;
  const room = `booking-${String(bookingId)}`;
  io.to(room).emit(event as any, data);
}

/**
 * Builds a contextual push notification payload for each booking event / status.
 * Returns { title, body, url } ready to pass to sendPushNotification().
 * Copy rule: human, casual, direct. No emojis. No corporate-speak.
 */
function buildPushContent(
  event: string,
  data: any,
  bookingRoomId?: string
): { title: string; body: string; url: string } {
  const rideUrl = bookingRoomId ? `/ride/${bookingRoomId}` : "/";
  const partnerUrl = "/partner/pending-requests";
  const notifUrl = data?.url ? String(data.url) : "/user/notifications";

  if (event === "new-notification") {
    return {
      title: data?.title || "hey, you got a message",
      body: data?.message || "something came in for you on rydex.",
      url: notifUrl,
    };
  }

  if (event === "new-booking") {
    const pickup = data?.pickupAddress
      ? `heading to ${String(data.pickupAddress).slice(0, 55)}`
      : "someone needs a ride nearby. tap to see the details.";
    return {
      title: "new ride request",
      body: pickup,
      url: partnerUrl,
    };
  }

  // booking-updated — map each status to casual human copy
  const status = data?.status ? String(data.status) : "";
  const statusMap: Record<string, { title: string; body: string; url: string }> = {
    awaiting_payment: {
      title: "driver's on the way",
      body: "your driver accepted the ride. open the app to choose how you're paying.",
      url: rideUrl,
    },
    confirmed: {
      title: "you're all set",
      body: "payment sorted, driver is heading to you now.",
      url: rideUrl,
    },
    arriving: {
      title: "almost there",
      body: "your driver is close. start making your way out.",
      url: rideUrl,
    },
    arrived: {
      title: "driver's outside",
      body: "they've reached the pickup spot. don't keep them waiting too long.",
      url: rideUrl,
    },
    started: {
      title: "ride started",
      body: "you're on the move. sit back.",
      url: rideUrl,
    },
    completed: {
      title: "ride done",
      body: "hope it was smooth. drop a rating when you get a sec.",
      url: rideUrl,
    },
    cancelled: {
      title: "ride got cancelled",
      body: "this one didn't go through. you can book again whenever you're ready.",
      url: "/user/book",
    },
    rejected: {
      title: "no drivers close by",
      body: "we looked but couldn't find anyone nearby. try again in a bit.",
      url: "/user/book",
    },
    expired: {
      title: "request timed out",
      body: "the driver didn't respond in time. we'll find you another one.",
      url: "/user/book",
    },
  };

  if (statusMap[status]) {
    return statusMap[status];
  }

  // Generic fallback
  return {
    title: "ride update",
    body: status ? `your booking is now ${status}.` : "something changed on your ride.",
    url: rideUrl,
  };
}


export async function handleEmitPayload(payload: {
  userId?: string;
  event: string;
  data: any;
  bookingId?: string;
}) {
  const { userId, event, data, bookingId: roomFromBody } = payload;
  const bookingRoomId = roomFromBody || data?.bookingId;

  // Emit to personal user room
  if (userId) {
    io.to(`user-${userId}`).emit(event as any, data);
    
    if (event === "blocked") {
      // Instantly disconnect local sockets in this room (also bypasses ioredis-mock limitations in tests)
      const userRoom = io.sockets.adapter.rooms.get(`user-${userId}`);
      if (userRoom) {
        for (const socketId of userRoom) {
          const socketToDisconnect = io.sockets.sockets.get(socketId);
          if (socketToDisconnect) socketToDisconnect.disconnect(true);
        }
      }
      // Disconnect all sockets in this user's room across ALL nodes via Redis adapter
      io.in(`user-${userId}`).disconnectSockets(true);
    }

    // Send Push Notification asynchronously (filter out spammy/noisy updates)
    const shouldSendPush =
      event === "new-booking" ||
      event === "new-notification" ||
      (event === "booking-updated" &&
        data?.status &&
        ["awaiting_payment", "confirmed", "arrived", "completed", "cancelled", "rejected"].includes(String(data.status)));

    if (shouldSendPush) {
      // Fire and forget to avoid blocking the HTTP response
      Promise.resolve().then(async () => {
        try {
          const targetUser = await User.findById(userId).select("activeSessions").lean();
          const sessionTokens = (targetUser?.activeSessions || [])
            .map((s: any) => s.fcmToken)
            .filter((t: any) => typeof t === "string" && t.trim().length > 0) as string[];

          const uniqueTokens = [...new Set(sessionTokens)];

          if (uniqueTokens.length > 0) {
            const { title, body, url } = buildPushContent(event, data, bookingRoomId);

            const pushResult = await sendPushNotification(uniqueTokens, title, body, {
              bookingId: String(bookingRoomId || ""),
              event,
              notificationId: data?._id ? String(data._id) : "",
              url,
            });

            if (pushResult.invalidTokens.length > 0) {
              await User.updateOne(
                { _id: userId },
                {
                  $pull: {
                    fcmTokens: { $in: pushResult.invalidTokens },
                    activeSessions: { fcmToken: { $in: pushResult.invalidTokens } }
                  }
                },
              );
            }
          }
        } catch (err) {
          console.error("Background push notification failed:", err);
        }
      });
    }
  }

  // Personal payloads can carry rider-only data. Never mirror them into
  // the shared ride room or to drivers who are no longer assigned.
  if (bookingRoomId && !userId) {
    emitToBookingRoom(bookingRoomId, event, data);
  }

  // Matchmaker queue countdown hook
  if (event === "new-booking" && data?._id && data?.driver) {
    const bookingId = String(data._id);
    const driverId = String(data.driver);

    // Clear any existing timers for this booking
    if (activeTimers.has(bookingId)) {
      clearTimeout(activeTimers.get(bookingId)!);
      activeTimers.delete(bookingId);
    }

    console.log(`Starting 40s matchmaker countdown for booking ${bookingId}, targeting driver ${driverId}`);

    // Primary: Redis key expiration (crash-resilient across server restarts)
    let redisTimerSet = false;
    try {
      await redisPub.set(`dispatch:timer:${bookingId}`, "1", "EX", 40);
      await redisPub.set(`dispatch:driver:${bookingId}`, driverId, "EX", 45);
      redisTimerSet = true;
      console.log(`[RedisDispatch] Set dispatch:timer:${bookingId} (40s TTL)`);
    } catch (err: any) {
      console.warn(`[RedisDispatch] Redis timer unavailable, using in-memory fallback:`, err.message);
    }

    // Fallback: in-memory setTimeout (works when Redis keyspace events unavailable)
    const timer = setTimeout(async () => {
      try {
        const cascadeLockKey = `cascade:lock:${bookingId}`;
        let lockAcquired = false;
        try {
          const result = await redisPub.set(cascadeLockKey, "1", "EX", 30, "NX");
          lockAcquired = result === "OK";
        } catch {
          lockAcquired = true;
        }

        if (!lockAcquired) {
          console.log(`[InMemoryTimer] Cascade already handled by Redis path for ${bookingId}. Skipping.`);
          return;
        }

        console.log(`[InMemoryTimer] Booking ${bookingId} dispatch timed out. Triggering cascade...`);
        const nextBaseUrl = process.env.NEXT_BASE_URL || "http://localhost:3000";
        const cascadeSecret = process.env.CASCADE_INTERNAL_SECRET;
        await axios.post(
          `${nextBaseUrl.replace(/\/+$/, "")}/api/booking/${bookingId}/cascade`,
          { driverId },
          {
            timeout: 10000,
            ...(cascadeSecret ? { headers: { "x-cascade-secret": cascadeSecret } } : {}),
          }
        );
      } catch (err: any) {
        console.warn(`[InMemoryTimer] Cascade error for booking ${bookingId}:`, err.message);
      } finally {
        if (activeTimers.get(bookingId) === timer) activeTimers.delete(bookingId);
      }
    }, 40000);

    activeTimers.set(bookingId, timer);
  } else if (event === "booking-updated" && data?.bookingId && data?.status) {
    const bookingId = String(data.bookingId);
    const status = String(data.status);

    if (!data.previousOffer && ["cancelled", "rejected", "expired", "completed"].includes(status)) {
      io.in(`booking-${bookingId}`).socketsLeave([`booking-${bookingId}`, `booking-driver-${bookingId}`]);
    }
    if (!data.previousOffer && status !== "requested" && activeTimers.has(bookingId)) {
      console.log(`Clearing matchmaking timer for booking ${bookingId} (status updated to ${status})`);
      clearTimeout(activeTimers.get(bookingId)!);
      activeTimers.delete(bookingId);
      redisPub.del(`dispatch:timer:${bookingId}`).catch(() => {});
      redisPub.del(`dispatch:driver:${bookingId}`).catch(() => {});
    }

    // Sync driver busy state in Redis
    const driverId = data.driver?._id ? String(data.driver._id) : (data.driver ? String(data.driver) : null);
    if (driverId) {
      const activeStatuses = ["awaiting_payment", "confirmed", "arriving", "arrived", "started"];
      try {
        if (activeStatuses.includes(status)) {
          await redisPub.set(`driver:busy:${driverId}`, "1", "EX", 86400); // 24 hours fallback
        } else {
          await redisPub.del(`driver:busy:${driverId}`);
        }
      } catch (err) {
        console.warn("[RedisDispatch] Failed to update driver busy state:", err);
      }
    }
  }
}

// Express route for booking and notification updates
app.post("/emit", requireSocketSecret, async (req: Request, res: Response) => {
  try {
    await handleEmitPayload(req.body);
    res.json({ success: true });
  } catch (error) {
    console.error("Emit handler error:", error);
    res.status(500).json({ success: false });
  }
});

// Warn loudly on startup if SOCKET_INTERNAL_SECRET is not set
if (!process.env.SOCKET_INTERNAL_SECRET) {
  console.warn(
    "\n⚠️  [SECURITY WARNING] SOCKET_INTERNAL_SECRET is not set.\n" +
    "   The /emit and /emit-admin endpoints are OPEN to the internet.\n" +
    "   Set SOCKET_INTERNAL_SECRET in your environment to secure them.\n"
  );
}

// Start cron and telemetry services
if (process.env.NODE_ENV !== "test") {
  startCronServices(io);
}

if (process.env.NODE_ENV !== "test") {
  server.listen(port, () => {
    console.log("server started at", port);
  });
}

export { app, server, io, redisPub, redisSub };
