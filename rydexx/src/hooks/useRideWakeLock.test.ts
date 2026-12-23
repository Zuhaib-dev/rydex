import {renderHook, act} from "@testing-library/react";
import {expect, it, vi} from "vitest";
import {useRideWakeLock} from "./useRideWakeLock";

it("releases a pending screen lock even if the ride ends first", async () => {
  let grant!: () => void;
  const release = vi.fn();
  const request = vi.fn(() => new Promise(resolve => {grant = () => resolve({release});}));
  vi.stubGlobal("navigator", {wakeLock:{request}});
  const hook = renderHook((active:boolean) => useRideWakeLock(active), {initialProps:false});
  try {
    expect(request).not.toHaveBeenCalled();
    hook.rerender(true);
    hook.rerender(false);
    await act(async () => grant());
    expect(release).toHaveBeenCalledTimes(1);
  } finally {hook.unmount(); vi.unstubAllGlobals();}
});
