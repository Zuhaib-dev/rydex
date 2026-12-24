import React from "react";
import { act, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import PartnerLiveTracker, { useActiveRideTracking } from "./PartnerLiveTracker";

const publish = vi.fn();
const availability = vi.fn();
let online = false;
let hasFix = true;
const socket = {
  connected: true, on: vi.fn(), off: vi.fn(), emit: vi.fn(),
  timeout: () => ({emit: (event: string, data: unknown, ack?: (err: null, ok: boolean) => void) => {
    if (event === "partner-heartbeat" && typeof data === "function") return data(null,false);
    availability(data);
    ack?.(null,true);
  }}),
  volatile: {emit: publish},
};
vi.mock("@/lib/socket", () => ({ getSocket: () => socket }));
vi.mock("@/lib/chatEffects", () => ({}));
vi.mock("next-auth/react", () => ({useSession: () => ({
  status: "authenticated", data: {user: {id: "driver", role: "partner"}},
})}));
vi.mock("@/hooks/useDriverAvailability", () => ({useDriverAvailability: () => ({online})}));
vi.mock("@/hooks/useSharedLocation", () => ({useSharedLocation: (enabled: boolean) => ({
  position: enabled && hasFix ? {timestamp: Date.now(), coords: {latitude:34, longitude:74, accuracy:5}} : null,
  speedKmh: 10, headingDegrees: 20,
})}));

function Trip({active}: {active: boolean}) {
  useActiveRideTracking(active);
  return null;
}

it("only publishes while an offline driver has a live trip", () => {
  const view = (active: boolean) => <PartnerLiveTracker><Trip active={active} /></PartnerLiveTracker>;
  const page = render(view(false));
  try {
    expect(publish).not.toHaveBeenCalled();
    page.rerender(view(true));
    expect(publish).toHaveBeenCalledWith("update-location", expect.objectContaining({latitude:34, longitude:74}));
    page.rerender(view(false));
    expect(publish).toHaveBeenCalledTimes(1);
  } finally {
    page.unmount();
  }
});

it("pauses dispatch until GPS is ready and again when the fix expires", () => {
  online = true;
  hasFix = false;
  publish.mockClear();
  const view = () => <PartnerLiveTracker><Trip active={false}/></PartnerLiveTracker>;
  const page = render(view());
  try {
    expect(availability).toHaveBeenLastCalledWith({available:false});
    expect(publish).not.toHaveBeenCalled();
    hasFix = true;
    page.rerender(view());
    expect(availability).toHaveBeenLastCalledWith({available:true});
    expect(publish).toHaveBeenCalledTimes(1);
    hasFix = false;
    page.rerender(view());
    expect(availability).toHaveBeenLastCalledWith({available:false});
    expect(publish).toHaveBeenCalledTimes(1);
  } finally {
    page.unmount();
    online = false;
    hasFix = true;
  }
});

it("reconfirms availability on a failed heartbeat only with a fresh location", () => {
  vi.useFakeTimers();
  online = true;
  availability.mockClear();
  const page = render(<PartnerLiveTracker><Trip active={false}/></PartnerLiveTracker>);
  try {
    expect(availability).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(15000));
    expect(availability).toHaveBeenCalledTimes(2);
    expect(availability).toHaveBeenLastCalledWith({available:true});
    act(() => vi.advanceTimersByTime(15000));
    expect(availability).toHaveBeenCalledTimes(2);
  } finally {
    page.unmount();
    online = false;
    vi.useRealTimers();
  }
});
