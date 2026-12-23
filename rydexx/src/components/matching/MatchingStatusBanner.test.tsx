import { act, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import MatchingStatusBanner, {mergeMatch} from "./MatchingStatusBanner";

it("resumes the current offer, expires without declaring cancellation, and resets on reassignment", () => {
  vi.useFakeTimers();
  const first = {driverAssignedAt: new Date(Date.now() - 30000).toISOString(), matchRadiusMeters:5000, dispatchEtaMinutes:4};
  const view = render(<MatchingStatusBanner match={first} delayed={false}/>);
  try {
    expect(view.getByText("10s remaining")).toBeTruthy();
    act(() => {vi.advanceTimersByTime(10000);});
    expect(view.getByText(/Checking for a driver/)).toBeTruthy();
    const next = mergeMatch(first, {driverAssignedAt:new Date().toISOString(),matchRadiusMeters:7000});
    expect(next.dispatchEtaMinutes).toBeUndefined();
    expect(mergeMatch(next,first)).toEqual(next);
    view.rerender(<MatchingStatusBanner match={next} delayed={false}/>);
    expect(view.getByText("40s remaining")).toBeTruthy();
    expect(view.getByText("7 km").getAttribute("aria-current")).toBe("step");
    view.rerender(<MatchingStatusBanner match={next} delayed/>);
    expect(view.getByText(/Connection interrupted/)).toBeTruthy();
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});
