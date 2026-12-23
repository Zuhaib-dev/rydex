import { render,fireEvent,screen,waitFor } from "@testing-library/react";
import { afterEach,it,expect,vi } from "vitest";
import { ActionBar } from "./ActionBar";

afterEach(()=>vi.unstubAllGlobals());
it("keeps the send action available when sending a pickup code fails",async()=>{
  const onTransition = vi.fn();
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({message:"Wait 30 seconds"},{status:429})));
  render(<ActionBar rideId="ride" status="confirmed" onExpand={vi.fn()} onRefresh={vi.fn()} onTransition={onTransition}/>);
  fireEvent.click(screen.getByText(/At pickup/));
  expect((await screen.findByRole("alert")).textContent).toContain("Wait 30 seconds");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(onTransition).not.toHaveBeenCalled();
});
it.each(["pickup","drop"])("only advances %s after verification",async leg=>{
  const drop = leg==="drop";
  const next = drop ? "completed" : "started";
  const onTransition = vi.fn();
  const request = vi.fn().mockResolvedValueOnce(Response.json({success:true}))
    .mockResolvedValueOnce(Response.json({message:"Invalid code"},{status:400}))
    .mockResolvedValueOnce(Response.json({success:true,status:next}));
  vi.stubGlobal("fetch",request);
  render(<ActionBar rideId="ride" status={drop ? "started":"confirmed"} onExpand={vi.fn()} onRefresh={vi.fn()} onTransition={onTransition}/>);
  fireEvent.click(screen.getByText(drop ? /At destination/ : /At pickup/));
  const input = await screen.findByRole("textbox");
  fireEvent.change(input,{target:{value:"1234"}});
  const button=screen.getByText(drop?"Verify drop-off":"Start ride");
  fireEvent.click(button);
  await screen.findByText("Invalid code");
  expect(onTransition).not.toHaveBeenCalledWith(next);
  fireEvent.click(button);
  await waitFor(()=>expect(onTransition).toHaveBeenCalledWith(next));
  expect(request.mock.calls[2][0]).toBe("/api/partner/bookings/verify-"+leg+"-otp");
});
