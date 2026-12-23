import { EventEmitter } from "node:events";
import type { Socket } from "socket.io-client";
import { expect, it, vi } from "vitest";
import { installRecovery } from "./socketRecovery";

it("recovers rejected handshakes once without retrying blocked accounts or transport errors", () => {
  vi.useFakeTimers();
  const socket = Object.assign(new EventEmitter(), {active:false, connect:vi.fn()});
  const stop = installRecovery(socket as unknown as Socket);
  const fail = () => socket.emit("connect_error",new Error("Socket authorization unavailable"));
  try {
    fail();
    fail();
    vi.advanceTimersByTime(1500);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    fail();
    window.dispatchEvent(new Event("online"));
    expect(socket.connect).toHaveBeenCalledTimes(2);
    fail();
    socket.emit("connect");
    vi.runAllTimers();
    socket.emit("connect_error",new Error("Account unavailable or suspended"));
    vi.runAllTimers();
    socket.active = true;
    fail();
    vi.runAllTimers();
    expect(socket.connect).toHaveBeenCalledTimes(2);
  } finally {stop(); vi.useRealTimers();}
});
