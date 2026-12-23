import React from "react";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import PartnerLiveTracker, { useActiveRideTracking } from "./PartnerLiveTracker";

const publish = vi.fn();
const socket = {
  connected: true, on: vi.fn(), off: vi.fn(), emit: vi.fn(),
  timeout: () => ({emit: (_event: string, _data: unknown, ack: (err: null, ok: boolean) => void) => ack(null,true)}),
  volatile: {emit: publish},
};
vi.mock("@/lib/socket", () => ({ getSocket: () => socket }));
vi.mock("@/lib/chatEffects", () => ({}));
vi.mock("next-auth/react", () => ({useSession: () => ({
  status: "authenticated", data: {user: {id: "driver", role: "partner"}},
})}));
vi.mock("@/hooks/useDriverAvailability", () => ({useDriverAvailability: () => ({online: false})}));
vi.mock("@/hooks/useSharedLocation", () => ({useSharedLocation: (enabled: boolean) => ({
  position: enabled ? {timestamp: Date.now(), coords: {latitude:34, longitude:74, accuracy:5}} : null,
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
