import { expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import RideChat from "./RideChat";

const socket = vi.hoisted(() => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn(), connected: true }));
const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/socket", () => ({ getSocket: () => socket }));
vi.mock("axios", () => ({ default: { post } }));
vi.mock("@/lib/chatEffects", () => ({ playNotificationSound: vi.fn(), triggerHapticFeedback: vi.fn() }));

it("isolates rides, deduplicates delivery and marks messages only in a visible conversation", async () => {
  const notify = vi.fn();
  post.mockResolvedValue({ data: { messages: [] } });
  const scroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  const panel = (chatOpen: boolean) => <RideChat rideId="a" currentRole="user" chatOpen={chatOpen} onNewMessage={notify}/>;
  const view = render(panel(false));
  try {
    const incoming = socket.on.mock.calls.find(([event]) => event === "chat-message")![1];
    const msg = { rideId: "a", _id: "one", sender: "driver", text: "At the gate", createdAt: new Date() };
    await act(async () => {
      incoming({ ...msg, rideId: "b" });
      incoming(msg);
      incoming(msg);
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
    view.rerender(panel(true));
    await waitFor(() => expect(socket.emit).toHaveBeenCalledWith("chat-read", { rideId: "a", sender: "user" }));
    view.rerender(panel(false));
    await act(async () => incoming({ ...msg, _id: "two" }));
    expect(post.mock.calls.filter(([url]) => url === "/api/chat/read")).toHaveLength(1);
    view.rerender(panel(true));
    const input = view.getByLabelText("Ride message") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Outside" } });
    post.mockRejectedValueOnce(new Error("Disconnected"));
    const logging = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => fireEvent.click(view.getByLabelText("Send message")));
    logging.mockRestore();
    expect(input.value).toBe("Outside");
    expect(view.getByRole("alert").textContent).toContain("unconfirmed");
  } finally {
    view.unmount();
    Element.prototype.scrollIntoView = scroll;
    vi.restoreAllMocks();
  }
});
