import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { retryLocation, useSharedLocation } from "./useSharedLocation";

function setup() {
  vi.useFakeTimers();
  const geo = {
    watchPosition: vi.fn().mockReturnValue(1),
    getCurrentPosition: vi.fn(),
    clearWatch: vi.fn(),
  };
  vi.stubGlobal("navigator", {geolocation: geo});
  const hook = renderHook(() => useSharedLocation());
  const [accept, fail] = geo.watchPosition.mock.calls[0];
  return {geo, hook, accept, fail};
}
function fix(accuracy = 10) {
  return {timestamp: Date.now(), coords: {latitude:34, longitude:74, accuracy}};
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("refreshes stationary GPS before expiry even when the first fix arrives late", () => {
  const {geo, hook, accept} = setup();
  const second = renderHook(() => useSharedLocation());
  try {
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    geo.getCurrentPosition.mockImplementation(done => done(fix()));
    act(() => {
      vi.advanceTimersByTime(2000);
      accept(fix());
      vi.advanceTimersByTime(15000);
    });
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(hook.result.current.position?.timestamp).toBe(Date.now());
    expect(second.result.current.position).toBe(hook.result.current.position);
  } finally { second.unmount(); hook.unmount(); }
  expect(geo.clearWatch).toHaveBeenCalledTimes(1);
});

it("explains coarse readings and ignores callbacks from a replaced watch", () => {
  const {geo, hook, accept, fail} = setup();
  try {
    act(() => accept(fix(850)));
    expect(hook.result.current.position).toBeNull();
    expect(hook.result.current.error?.message).toContain("850 m");
    act(() => retryLocation());
    act(() => geo.watchPosition.mock.calls[1][0](fix()));
    act(() => fail({code:1}));
    expect(hook.result.current.position).toBeTruthy();
    expect(hook.result.current.error).toBeNull();
  } finally { hook.unmount(); }
});

it("keeps fresh GPS through temporary errors but expires it and respects permission revocation", () => {
  const {hook, accept, fail} = setup();
  try {
    act(() => {accept(fix()); fail({code:3});});
    expect(hook.result.current.position).toBeTruthy();
    act(() => vi.advanceTimersByTime(20000));
    expect(hook.result.current.position).toBeNull();
    act(() => accept(fix()));
    act(() => fail({code:1}));
    expect(hook.result.current.position).toBeNull();
    expect(hook.result.current.error?.code).toBe(1);
  } finally { hook.unmount(); }
});

it("skips hidden fallback polls and refreshes once on resume", () => {
  const {geo, hook, accept} = setup();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  try {
    act(() => {accept(fix()); vi.advanceTimersByTime(16000);});
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    for (let i=0; i<2; i++) {
      document.dispatchEvent(new Event("visibilitychange"));
      act(() => vi.advanceTimersByTime(1));
    }
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  } finally {hidden.mockRestore(); hook.unmount();}
});
