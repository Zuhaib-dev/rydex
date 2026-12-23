import { act, renderHook } from "@testing-library/react";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { useNearbyVehicles } from "./useNearbyVehicles";

const socket = Object.assign(new EventEmitter(), { connected: true });
vi.mock("@/lib/socket", () => ({getSocket: () => socket}));

it("ignores superseded responses and merges nearby refreshes", async () => {
  vi.useFakeTimers();
  let finish!: (response: Response) => void;
  const response = (type: string) => Response.json({success:true, vehicles:[type], nearbyCount:1});
  const fetcher = vi.fn().mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
    .mockImplementation(() => Promise.resolve(response("bike")));
  vi.stubGlobal("fetch", fetcher);
  const hook = renderHook((type: string) => useNearbyVehicles<string>(34,74,type,true), {initialProps:"car"});
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  try {
    await tick(1);
    hook.rerender("bike");
    await tick(1);
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
    finish(response("car"));
    await tick(5000);
    expect(hook.result.current.vehicles).toEqual(["bike"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    socket.emit("driver-availability-updated");
    socket.emit("driver-availability-updated");
    await tick(260);
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally {
    hook.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
  expect(socket.listenerCount("driver-availability-updated")).toBe(0);
});

it("recovers an empty search after a missed driver notification", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({success:true,vehicles:[],nearbyCount:0}))
    .mockResolvedValueOnce(Response.json({success:true,vehicles:["car"],nearbyCount:1}));
  vi.stubGlobal("fetch",fetcher);
  const hook = renderHook(() => useNearbyVehicles<string>(34,74,"car",true));
  try {
    await act(async () => {await vi.advanceTimersByTimeAsync(1);});
    expect(hook.result.current.nearbyCount).toBe(0);
    await act(async () => {await vi.advanceTimersByTimeAsync(5000);});
    expect(hook.result.current.vehicles).toEqual(["car"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    hook.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
