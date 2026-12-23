import { act, renderHook } from "@testing-library/react";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { useRideSocket } from "./useRideSocket";

const socket = Object.assign(new EventEmitter(), { connected: true, io: new EventEmitter() });
vi.mock("@/lib/socket", () => ({ getSocket: () => socket }));

it("orders ride fixes, expires stale GPS, isolates rides and releases listeners", () => {
  vi.useFakeTimers();
  const hook = renderHook((bookingId: string) => useRideSocket({ bookingId }), { initialProps: "one" });
  try {
    const fix = { bookingId: "one", sequence: 5, at: Date.now(), latitude: 34, longitude: 74 };
    act(() => {
      socket.emit("driver-location", fix);
      socket.emit("driver-location", { ...fix, sequence: 4, at: fix.at + 500, latitude: 34.0001 });
      socket.emit("driver-location", { ...fix, sequence: 6, at: fix.at - 500 });
      socket.emit("driver-location", { ...fix, bookingId: "two", at: fix.at + 400 });
    });
    expect(hook.result.current).toMatchObject({isLive: true, driverPosition: [34,74], lastLocationAt: fix.at});
    act(() => { socket.emit("disconnect"); socket.io.emit("reconnect_attempt"); });
    expect(hook.result.current.connectionStatus).toBe("reconnecting");
    act(() => { vi.advanceTimersByTime(20000); socket.emit("connect"); });
    expect(hook.result.current.driverPosition).toBeNull();
    act(() => { socket.emit("driver-location", { ...fix, sequence: 7, at: Date.now() }); });
    expect(hook.result.current.isLive).toBe(true);
    hook.rerender("two");
    expect(hook.result.current.driverPosition).toBeNull();
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
  expect(socket.listenerCount("driver-location")).toBe(0);
  expect(socket.io.listenerCount("reconnect_attempt")).toBe(0);
});
