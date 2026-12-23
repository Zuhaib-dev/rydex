import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import BookPage from "./page";

const push = vi.fn();
vi.mock("next/navigation", () => ({useSearchParams: () => new URLSearchParams(), useRouter: () => ({push})}));
vi.mock("react-redux", () => ({useSelector: () => ({mobileNumber:"9876543210"})}));
vi.mock("@/lib/mapConfig", () => ({OLA_MAPS_API_KEY:""}));
vi.mock("@/components/WeatherWidget", () => ({default: () => null}));
vi.mock("next/dynamic", () => ({default: () =>
  function Pins({onPin}: {onPin: (type: string, lat: number, lng: number) => void}) {
    return <>
      <button onClick={() => onPin("pickup",34,74)}>Start</button>
      <button onClick={() => onPin("drop",34.2,74.1)}>End</button>
      <button onClick={() => onPin("pickup",34.005,74.009)}>Move</button>
    </>;
  }
}));

it("uses the moved pin even without geocoding and invalidates it after manual edits", () => {
  render(<BookPage />);
  for (const action of ["Start","End","Move","See rides and prices"]) fireEvent.click(screen.getByText(action));
  const url = new URL(push.mock.calls[0][0], "http://localhost");
  expect(url.pathname).toBe("/user/search");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    pickupLat:"34.005",pickupLng:"74.009",dropLat:"34.2",dropLng:"74.1",vehicle:"car",
  });
  fireEvent.change(screen.getByLabelText("Pickup"), {target:{value:"different"}});
  fireEvent.click(screen.getByText("See rides and prices"));
  expect(push).toHaveBeenCalledTimes(1);
});
