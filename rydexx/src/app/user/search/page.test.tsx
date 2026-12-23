import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import SearchPage from "./page";

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({push, replace}),
  useSearchParams: () => new URLSearchParams("pickup=A&drop=B&pickupLat=34&pickupLng=74&dropLat=34.02&dropLng=74&passengers=3&notes=gate"),
}));
vi.mock("next/dynamic", () => ({default: () => () => null}));
vi.mock("@/hooks/useNearbyVehicles", () => ({
  useNearbyVehicles: (_lat: number, _lng: number, type: string) => ({
    vehicles:[{_id:type,baseFare:30,perKmRate:10,etaMinutes:6}], nearbyCount:2, searchRadiusKm:5, areas:[],
  }),
}));

it("checks capacity and carries the selected vehicle and trip details to quote review", async () => {
  const request = vi.fn().mockResolvedValue(Response.json({quoteId:"quote"}));
  vi.stubGlobal("fetch",request);
  try {
    render(<SearchPage/>);
    fireEvent.click(screen.getByText("Bike"));
    fireEvent.click(screen.getByText("Review fare"));
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Auto"));
    expect(screen.getByText("Pickup in about 6 min")).toBeTruthy();
    fireEvent.click(screen.getByText("Edit"));
    expect(replace).toHaveBeenCalledWith(expect.stringContaining("vehicle=auto"));
    fireEvent.click(screen.getByText("Review fare"));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringContaining("/checkout?quoteId=quote")));
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({vehicleId:"auto", passengers:3,notes:"gate",pickupLat:34});
  } finally {
    vi.unstubAllGlobals();
  }
});
