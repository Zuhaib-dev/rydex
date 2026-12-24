import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import { createHmac } from "node:crypto";
import { io as Client, Socket as ClientSocket } from "socket.io-client";
import RedisMock from "ioredis-mock";

vi.mock("../src/services/fcm.js", () => ({ sendPushNotification: vi.fn() }));

vi.mock("ioredis", () => {
  return {
    Redis: class MockRedis extends RedisMock {
      constructor(options?: any) {
        super(options);
        (this as any).config = vi.fn().mockResolvedValue("OK");
        // ioredis-mock does not support GEOADD inside Lua.
        this.eval = vi.fn(async (_script, _keys, key, _geo, previous, next) => {
          if (((await this.get(key)) ?? "") !== previous) return 0;
          await this.set(key, next, "EX", 45);
          return 1;
        });
        (this as any).geoadd = vi.fn().mockResolvedValue(1);
        (this as any).zrem = vi.fn().mockResolvedValue(1);
      }
    }
  };
});

// Mock axios so that background API calls to Next.js (like cascade) are mocked, while local HTTP calls go through
vi.mock("axios", async (importOriginal) => {
  const actualAxios: any = await importOriginal();
  return {
    default: {
      ...actualAxios,
      post: vi.fn().mockImplementation((url: string, data: any, config: any) => {
        if (url.includes("/api/booking/") && url.includes("/cascade")) {
          return Promise.resolve({ data: { success: true } });
        }
        return actualAxios.post(url, data, config);
      }),
      get: vi.fn().mockImplementation((url: string, config: any) => {
        return actualAxios.get(url, config);
      }),
    },
  };
});

import axios from "axios";

let mongoServer: MongoMemoryReplSet;
let server: any;
let io: any;
let User: any;
let Booking: any;
let clientSocket: any;
let testPort: number;

const socketUrl = () => `http://127.0.0.1:${testPort}`;

function socketToken(userId: string) {
  const secret = process.env.SOCKET_INTERNAL_SECRET || "";
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + 60,
  })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function authenticatedSocket(userId: string) {
  return Client(socketUrl(), { auth: { token: socketToken(userId) } });
}

beforeAll(async () => {
  // 1. Setup in-memory MongoDB
  mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const uri = mongoServer.getUri();
  process.env.MONGODB_URL = uri;
  process.env.NODE_ENV = "test";
  process.env.PASS_SECRET_KEY = "ab".repeat(32);
  process.env.SOCKET_INTERNAL_SECRET = "test-socket-secret-key-123456";
  process.env.REDIS_URL = "redis://127.0.0.1:6379";
  await mongoose.connect(uri);
  
  // 2. Dynamically import server and models after environment setup
  const indexMod = await import("../index.ts");
  server = indexMod.server;
  io = indexMod.io;
  
  const userMod = await import("../models/user.models.js");
  User = userMod.default;
  const bookingMod = await import("../models/booking.models.js");
  Booking = bookingMod.default;

  // 3. Listen on a random free port
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      testPort = typeof address === "string" ? 8000 : address.port;
      resolve();
    });
  });
});

afterAll(async () => {
  // Clean up
  if (io) io.close();
  if (server) server.close();
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  vi.clearAllMocks();
  if (mongoose.connection.readyState === 1) {
    const collections = mongoose.connection.collections;
    for (const key in collections) {
      await collections[key].deleteMany({});
    }
  }
});

async function createBookingParticipants() {
  const rider = await User.create({
    name: "Test Rider",
    email: `rider-${new mongoose.Types.ObjectId()}@rydex.com`,
    role: "user",
  });
  const driver = await User.create({
    name: "Test Driver",
    email: `driver-${new mongoose.Types.ObjectId()}@rydex.com`,
    role: "partner",
    partnerStatus: "approved",
  });
  const booking = await Booking.create({
    user: rider._id,
    driver: driver._id,
    vehicle: new mongoose.Types.ObjectId(),
    status: "started",
  });
  return { rider, driver, booking };
}

describe("WebSocket Realtime Integration Tests", () => {
  it("limits availability refreshes to signed nearby searches, without exposing coordinates", async () => {
    const { notifyNearby } = await import("../src/services/notifications.js");
    const user = await User.create({name: "Search", email: "search@example.com", role: "user"});
    const clients = [authenticatedSocket(String(user._id)), authenticatedSocket(String(user._id)), Client(socketUrl())];
    const events = clients.map(() => vi.fn());
    try {
      await Promise.all(clients.map((client, i) => new Promise<void>(resolve => {
        client.on("driver-availability-updated", events[i]);
        client.once("connect", () => {
          client.emit("watch-nearby", { latitude: 34.001, longitude: 74 });
          if (i === 1) client.emit("watch-nearby", { latitude: 30, longitude: 72 });
          resolve();
        });
      })));
      await new Promise(done => setTimeout(done, 100));
      notifyNearby("location", [73.999, 33.999]);
      notifyNearby("location", [73.999, 33.999]);
      await new Promise(done => setTimeout(done, 2800));
      expect(events[0]).toHaveBeenCalledTimes(1);
      expect(events[0]).toHaveBeenCalledWith({reason: "location", at: expect.any(Number)});
      expect(events[1]).not.toHaveBeenCalled();
      expect(events[2]).not.toHaveBeenCalled();
    } finally {
      clients.forEach(client => client.disconnect());
    }
  });

  it("requires a new availability handshake after presence cleanup", async () => {
    const {redisPub} = await import("../src/services/redis.js");
    const {cleanStaleDrivers} = await import("../src/services/cron.js");
    const driver = await User.create({name:"Resume", email:"resume@example.test",
      role:"partner", partnerStatus:"approved"});
    const client = authenticatedSocket(String(driver._id));
    const heartbeat = () => client.timeout(2500).emitWithAck("partner-heartbeat");
    const toggle = (available: boolean) => client.timeout(2500).emitWithAck("partner-availability",{available});
    try {
      expect(await toggle(true)).toBe(true);
      expect(await heartbeat()).toBe(true);
      await redisPub.del("presence:driver:" + driver._id);
      expect(await heartbeat()).toBe(false);
      await cleanStaleDrivers();
      expect(await heartbeat()).toBe(false);
      expect(await toggle(true)).toBe(true);
      expect(await heartbeat()).toBe(true);
      expect(await toggle(false)).toBe(true);
      expect(await heartbeat()).toBe(false);
      expect(await User.findById(driver._id)).toMatchObject({isOnline:false,isPartnerAvailable:false});
    } finally { client.disconnect(); }
  });

  it("keeps an explicit offline choice across identity refreshes", async () => {
    const driver = await User.create({name: "Offline", email: "off@example.com",
      role: "partner", partnerStatus: "approved", isOnline: true, isPartnerAvailable: true});
    const client = authenticatedSocket(String(driver._id));
    try {
      client.emit("partner-availability", {available: true});
      client.emit("partner-availability", {available: false});
      client.emit("partner-availability", {available: true});
      expect(await client.timeout(2500).emitWithAck("partner-availability", {available: false})).toBe(true);
      client.emit("identity", String(driver._id));
      await new Promise(done => setTimeout(done, 150));
      expect(await User.findById(driver._id)).toMatchObject({isOnline: false, isPartnerAvailable: false});
    } finally {
      client.disconnect();
    }
  });

  it("should update driver socketId and status on identity event", () => {
    return new Promise<void>(async (resolve, reject) => {
      try {
        // Create user in in-memory DB
        const staleLocationAt = new Date(Date.now() - 120_000);
        const testUser = await User.create({
          name: "Test Driver",
          email: "driver@rydex.com",
          role: "partner",
          isOnline: false,
          partnerStatus: "approved",
          lastLocationAt: staleLocationAt,
        });

        // Connect socket client
        clientSocket = authenticatedSocket(testUser._id.toString());

        clientSocket.on("connect", () => {
          // Emit identity event to link socket to user
          clientSocket.emit("identity", testUser._id.toString());
          clientSocket.emit("partner-availability", { available: true });

          // Verify status was updated in database
          setTimeout(async () => {
            try {
              const dbUser = await User.findById(testUser._id);
              expect(dbUser.isOnline).toBe(true);
              expect(dbUser.socketId).toBe(clientSocket.id);
              expect(dbUser.isPartnerAvailable).toBe(true);
              expect(dbUser.lastLocationAt?.getTime()).toBe(staleLocationAt.getTime());

              clientSocket.on("disconnect", () => {
                void (async () => {
                  try {
                    for (let attempt = 0; attempt < 40; attempt++) {
                      const afterDisconnect = await User.findById(testUser._id);
                      if (afterDisconnect.socketId == null) {
                        expect(afterDisconnect.isOnline).toBe(true);
                        expect(afterDisconnect.isPartnerAvailable).toBe(true);
                        resolve();
                        return;
                      }
                      await new Promise((done) => setTimeout(done, 25));
                    }
                    throw new Error("Socket disconnect cleanup did not finish");
                  } catch (err) {
                    reject(err);
                  }
                })();
              });
              clientSocket.disconnect();
            } catch (err) {
              clientSocket.disconnect();
              reject(err);
            }
          }, 300);
        });

        clientSocket.on("connect_error", (err: any) => {
          reject(err);
        });
      } catch (err) {
        reject(err);
      }
    });
  });

  it("should relay chat messages within the booking room", () => {
    return new Promise<void>(async (resolve, reject) => {
      let clientSocket1: ClientSocket, clientSocket2: ClientSocket;
      try {
        const { rider, driver, booking } = await createBookingParticipants();
        const bookingId = booking._id.toString();

        clientSocket1 = authenticatedSocket(rider._id.toString());
        clientSocket1.on("connect", () => {
          clientSocket2 = authenticatedSocket(driver._id.toString());
          clientSocket2.on("connect", () => {
            clientSocket1.emit("identity", rider._id.toString());
            clientSocket2.emit("identity", driver._id.toString());
            let joinedCount = 0;
            const handleJoined = (joined: boolean) => {
              try {
                expect(joined).toBe(true);
                joinedCount++;
                if (joinedCount !== 2) return;
                clientSocket2.on("chat-message", (msg: any) => {
                  try {
                    expect(msg.text).toBe("Hello Driver!");
                    expect(msg.sender).toBe("user");

                    let disconnectedCount = 0;
                    const onDisconnect = () => {
                      disconnectedCount++;
                      if (disconnectedCount === 2) {
                        setTimeout(resolve, 100);
                      }
                    };
                    clientSocket1.on("disconnect", onDisconnect);
                    clientSocket2.on("disconnect", onDisconnect);

                    clientSocket1.disconnect();
                    clientSocket2.disconnect();
                  } catch (err) {
                    clientSocket1.disconnect();
                    clientSocket2.disconnect();
                    reject(err);
                  }
                });

                clientSocket1.emit("chat-message", {
                  rideId: bookingId,
                  text: "Hello Driver!",
                  sender: "user",
                });
              } catch (err) {
                clientSocket1.disconnect();
                clientSocket2.disconnect();
                reject(err);
              }
            };
            clientSocket1.emit("join-booking", bookingId, handleJoined);
            clientSocket2.emit("join-booking", bookingId, handleJoined);
          });
        });
      } catch (err) {
        reject(err);
      }
    });
  });

  it("should trigger cascade timer if driver ignores booking", async () => {
    vi.useFakeTimers();
    try {
      const bookingId = new mongoose.Types.ObjectId().toString();
      const driverId = new mongoose.Types.ObjectId().toString();

      await User.create({
        _id: driverId,
        name: "Test Driver",
        email: "driver@example.com",
        role: "partner",
      });

      const response = await axios.post(`${socketUrl()}/emit`, {
        userId: driverId,
        event: "new-booking",
        data: {
          _id: bookingId,
          driver: driverId,
        },
      }, {
        headers: { "x-socket-secret": process.env.SOCKET_INTERNAL_SECRET || "" }
      });

      expect(response.data.success).toBe(true);

      // Fast-forward 40 seconds
      vi.advanceTimersByTime(40000);

      // Yield to let the async callback execute the fetch call
      await new Promise(resolve => process.nextTick(resolve));
      await new Promise(resolve => process.nextTick(resolve));

      const mockPost = axios.post;
      const calls = vi.mocked(mockPost).mock.calls as any[][];
      
      const cascadeCall = calls.find(call => 
        call[0].includes(`/api/booking/${bookingId}/cascade`)
      );
      
      expect(cascadeCall).toBeDefined();
      expect(cascadeCall![1].driverId).toBe(driverId);

    } finally {
      vi.useRealTimers();
    }
  });

  it("should throttle location updates exceeding the rate limit", () => {
    return new Promise<void>(async (resolve, reject) => {
      let tempClientSocket: any;
      try {
        const testDriver = await User.create({
          name: "Throttled Driver",
          email: "throttled@rydex.com",
          role: "partner",
          isOnline: false,
          partnerStatus: "approved",
        });

        const spy = vi.spyOn(User, "findOne");

        tempClientSocket = authenticatedSocket(testDriver._id.toString());
        tempClientSocket.on("connect", () => {
          tempClientSocket.emit("identity", testDriver._id.toString());
          tempClientSocket.emit("partner-availability", { available: true }, () => {
            spy.mockClear();
            // Send 12 rapid updates
            for (let i = 0; i < 12; i++) {
              tempClientSocket.emit("update-location", { latitude: 10 + i, longitude: 20 + i });
            }

            // Wait for socket server to process all events
            setTimeout(() => {
              try {
                // Only ten requests should reach the account check.
                expect(spy).toHaveBeenCalledTimes(10);
                
                tempClientSocket.on("disconnect", () => {
                  setTimeout(() => {
                    spy.mockRestore();
                    resolve();
                  }, 100);
                });
                tempClientSocket.disconnect();
              } catch (err) {
                tempClientSocket.disconnect();
                spy.mockRestore();
                reject(err);
              }
            }, 400);
          });
        });
      } catch (err) {
        reject(err);
      }
    });
  });

  it("settles a ride once when two different passes are scanned", async () => {
    const { rider, driver, booking } = await createBookingParticipants();
    const Pass = (await import("../models/pass.models.js")).default;
    const { PassTokenService } = await import("../src/services/passToken.service.js");
    await Booking.updateOne({ _id: booking._id }, { status: "awaiting_payment", paymentStatus: "pass" });
    const client = authenticatedSocket(String(driver._id));
    const bookingId = String(booking._id);
    const passes = await Pass.create([1, 2].map(() => ({
      userId: rider._id, type: "Test", balance: 2, expiresAt: new Date(Date.now() + 60000),
    })));
    const success = vi.fn();
    const failure = vi.fn();
    try {
      client.on("validation:success", success);
      client.on("validation:failure", failure);
      for (const pass of passes) {
        const token = PassTokenService.generateToken(String(rider._id), String(pass._id));
        client.emit("verify-pass", { bookingId, token });
      }
      await vi.waitFor(() => {
        expect(success).toHaveBeenCalledTimes(1);
        expect(failure).toHaveBeenCalledTimes(1);
      }, { timeout: 3000 });
      expect(await Pass.countDocuments({ balance: 1 })).toBe(1);
      expect((await Booking.findById(bookingId)).status).toBe("completed");
    } finally { client.disconnect(); }
  });

  it("rejects suspended accounts before joining private rooms", async () => {
    const user = await User.create({ name: "Blocked", role: "user", email: "blocked@example.com", isPartnerBlocked: true });
    const client = authenticatedSocket(String(user._id));
    try {
      const error = await new Promise<Error>(resolve => client.once("connect_error", resolve));
      expect(error.message).toContain("suspended");
    } finally { client.disconnect(); }
  });

  it("only relays a current driver's location while the ride is live", async () => {
    const { driver, rider, booking } = await createBookingParticipants();
    const from = authenticatedSocket(String(driver._id));
    const to = authenticatedSocket(String(rider._id));
    const bookingId = String(booking._id);
    const received = vi.fn();
    try {
      to.on("driver-location", received);
      const join = (client: typeof from) => new Promise<boolean>(resolve => client.emit("join-booking", bookingId, resolve));
      expect(await Promise.all([join(from), join(to)])).toEqual([true, true]);
      const fix = { bookingId, latitude: 34, longitude: 74, status: "completed", at: Date.now() };
      from.emit("driver-location-update", fix);
      await vi.waitFor(() => expect(received).toHaveBeenCalledWith(expect.objectContaining({ status: "started" })));
      from.emit("update-location", { ...fix, at: fix.at - 500 });
      await new Promise(resolve => setTimeout(resolve, 70));
      expect(received).toHaveBeenCalledTimes(1);
      to.emit("leave-booking", bookingId);
      expect(await join(to)).toBe(true);
      await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(2));
      expect(received.mock.calls[1][0].sequence).toBe(received.mock.calls[0][0].sequence);
      received.mockClear();
      await Booking.updateOne({ _id: bookingId }, { status: "completed" });
      await new Promise(resolve => setTimeout(resolve, 450));
      from.emit("driver-location-update", { ...fix, at: Date.now() });
      expect(await join(from)).toBe(false);
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(received).not.toHaveBeenCalled();
    } finally { from.disconnect(); to.disconnect(); }
  });

  it("should disconnect active socket connection when blocked event is posted to /emit", () => {
    return new Promise<void>(async (resolve, reject) => {
      let activeClientSocket: any;
      let timeoutId: any;
      let innerTimeoutId: any;
      try {
        const testUser = await User.create({
          name: "Soon Blocked",
          email: "soonblocked@rydex.com",
          role: "user",
        });

        activeClientSocket = authenticatedSocket(testUser._id.toString());
        activeClientSocket.on("connect", () => {
          activeClientSocket.emit("identity", testUser._id.toString());
        });

        innerTimeoutId = setTimeout(async () => {
          try {
            // Verify user was linked to a socket
            const dbUser = await User.findById(testUser._id);
            expect(dbUser.socketId).toBe(activeClientSocket.id);

            const disconnectPromise = new Promise<void>((res) => {
              activeClientSocket.on("disconnect", () => res());
            });

            activeClientSocket.on("blocked", (data: any) => {
              expect(data.message).toContain("suspended");
            });

            // Post a blocked event to /emit
            await axios.post(`${socketUrl()}/emit`, {
              userId: testUser._id.toString(),
              event: "blocked",
              data: { message: "Your account is suspended." }
            }, {
              headers: { "x-socket-secret": process.env.SOCKET_INTERNAL_SECRET || "" }
            });

            // Wait for client to be disconnected
            await disconnectPromise;

            clearTimeout(timeoutId);
            setTimeout(resolve, 50);
          } catch (err) {
            clearTimeout(timeoutId);
            reject(err);
          }
        }, 300);

        timeoutId = setTimeout(() => {
          clearTimeout(innerTimeoutId);
          activeClientSocket.disconnect();
          reject(new Error("Active socket was not disconnected by /emit blocked event"));
        }, 2000);
      } catch (err) {
        clearTimeout(timeoutId);
        clearTimeout(innerTimeoutId);
        reject(err);
      }
    });
  });

  it("should relay chat-typing events within the booking room", () => {
    return new Promise<void>(async (resolve, reject) => {
      let clientSocket1: ClientSocket, clientSocket2: ClientSocket;
      try {
        const { rider, driver, booking } = await createBookingParticipants();
        const bookingId = booking._id.toString();

        clientSocket1 = authenticatedSocket(rider._id.toString());
        clientSocket1.on("connect", () => {
          clientSocket2 = authenticatedSocket(driver._id.toString());
          clientSocket2.on("connect", () => {
            clientSocket1.emit("identity", rider._id.toString());
            clientSocket2.emit("identity", driver._id.toString());
            let joinedCount = 0;
            const handleJoined = (joined: boolean) => {
              try {
                expect(joined).toBe(true);
                joinedCount++;
                if (joinedCount !== 2) return;
              clientSocket2.on("chat-typing", (data: any) => {
                try {
                  expect(data.rideId).toBe(bookingId);
                  expect(data.sender).toBe("user");
                  expect(data.isTyping).toBe(true);
                  
                  clientSocket1.disconnect();
                  clientSocket2.disconnect();
                  resolve();
                } catch (err) {
                  clientSocket1.disconnect();
                  clientSocket2.disconnect();
                  reject(err);
                }
              });

              clientSocket1.emit("chat-typing", {
                rideId: bookingId,
                sender: "user",
                isTyping: true,
              });
              } catch (err) {
                clientSocket1.disconnect();
                clientSocket2.disconnect();
                reject(err);
              }
            };
            clientSocket1.emit("join-booking", bookingId, handleJoined);
            clientSocket2.emit("join-booking", bookingId, handleJoined);
          });
        });
      } catch (err) {
        reject(err);
      }
    });
  });

  it("should relay chat-read events within the booking room", () => {
    return new Promise<void>(async (resolve, reject) => {
      let clientSocket1: ClientSocket, clientSocket2: ClientSocket;
      try {
        const { rider, driver, booking } = await createBookingParticipants();
        const bookingId = booking._id.toString();

        clientSocket1 = authenticatedSocket(rider._id.toString());
        clientSocket1.on("connect", () => {
          clientSocket2 = authenticatedSocket(driver._id.toString());
          clientSocket2.on("connect", () => {
            clientSocket1.emit("identity", rider._id.toString());
            clientSocket2.emit("identity", driver._id.toString());
            let joinedCount = 0;
            const handleJoined = (joined: boolean) => {
              try {
                expect(joined).toBe(true);
                joinedCount++;
                if (joinedCount !== 2) return;
              clientSocket2.on("chat-read", (data: any) => {
                try {
                  expect(data.rideId).toBe(bookingId);
                  expect(data.sender).toBe("user");
                  
                  clientSocket1.disconnect();
                  clientSocket2.disconnect();
                  resolve();
                } catch (err) {
                  clientSocket1.disconnect();
                  clientSocket2.disconnect();
                  reject(err);
                }
              });

              clientSocket1.emit("chat-read", {
                rideId: bookingId,
                sender: "user",
              });
              } catch (err) {
                clientSocket1.disconnect();
                clientSocket2.disconnect();
                reject(err);
              }
            };
            clientSocket1.emit("join-booking", bookingId, handleJoined);
            clientSocket2.emit("join-booking", bookingId, handleJoined);
          });
        });
      } catch (err) {
        reject(err);
      }
    });
  });

  it("checks database and Redis readiness separately from liveness", async () => {
    const clients = await import("../src/services/redis.js");
    const redis = [clients.redisPub,clients.redisSub,clients.socketPub,clients.socketSub];
    const originals = redis.map(client => Object.getOwnPropertyDescriptor(client,"status"));
    const ping = vi.spyOn(clients.redisPub,"ping").mockResolvedValue("PONG");
    try {
      for (const client of redis) Object.defineProperty(client,"status",{value:"ready",configurable:true});
      const checks = await Promise.all([fetch(socketUrl()+"/ready"),fetch(socketUrl()+"/ready")]);
      expect(checks.map(r => r.status)).toEqual([200,200]);
      expect(ping).toHaveBeenCalledTimes(1);
      await new Promise(resolve => setTimeout(resolve,2100));
      ping.mockRejectedValueOnce(new Error("private connection error"));
      const failed = await fetch(socketUrl()+"/ready");
      expect(failed.status).toBe(503);
      expect(await failed.json()).toEqual({ready:false});
      expect((await fetch(socketUrl()+"/health")).status).toBe(200);
    } finally {
      ping.mockRestore();
      redis.forEach((client,i) => {
        if (originals[i]) Object.defineProperty(client,"status",originals[i]!);
        else Reflect.deleteProperty(client,"status");
      });
    }
  });

  it("preserves other workers' active drivers when a worker starts", async () => {
    const {connectDatabase} = await import("../src/services/db.js");
    const {redisPub} = await import("../src/services/redis.js");
    const driver = await User.create({
      name:"Live Driver", email:"live@example.test", role:"partner",
      isOnline:true, isPartnerAvailable:true, socketId:"other-worker",
    });
    const del = vi.spyOn(redisPub, "del");
    try {
      await connectDatabase();
      expect(del).not.toHaveBeenCalledWith("driver:locations:active");
      expect(await User.findById(driver._id).lean()).toMatchObject({
        isOnline:true, isPartnerAvailable:true, socketId:"other-worker",
      });
    } finally {del.mockRestore();}
  });

  it("should clean up stale drivers with expired presence in Redis", async () => {
    const driver = await User.create({
      name: "Stale Driver Joe",
      email: "stalejoe@rydex.com",
      role: "partner",
      partnerStatus: "approved",
      isOnline: true,
      isPartnerAvailable: true,
      mobileNumber: "9988776600",
      location: { type: "Point", coordinates: [74.0, 34.0] },
    });

    const { cleanStaleDrivers } = await import("../src/services/cron.js");
    const { redisPub } = await import("../src/services/redis.js");

    await redisPub.del(`presence:driver:${driver._id}`);

    await cleanStaleDrivers();

    const updatedDriver = await User.findById(driver._id);
    expect(updatedDriver.isOnline).toBe(false);
    expect(updatedDriver.isPartnerAvailable).toBe(false);
    expect(updatedDriver.socketId).toBeNull();
  });

  it("should NOT clean up active drivers who have presence in Redis", async () => {
    const driver = await User.create({
      name: "Active Driver Bob",
      email: "activebob@rydex.com",
      role: "partner",
      partnerStatus: "approved",
      isOnline: true,
      isPartnerAvailable: true,
      mobileNumber: "9988776611",
      location: { type: "Point", coordinates: [74.0, 34.0] },
    });

    const { cleanStaleDrivers } = await import("../src/services/cron.js");
    const { redisPub } = await import("../src/services/redis.js");

    await redisPub.set(`presence:driver:${driver._id}`, "online", "EX", 60);

    await cleanStaleDrivers();

    const updatedDriver = await User.findById(driver._id);
    expect(updatedDriver.isOnline).toBe(true);
    expect(updatedDriver.isPartnerAvailable).toBe(true);

    await redisPub.del(`presence:driver:${driver._id}`);
  });
});

