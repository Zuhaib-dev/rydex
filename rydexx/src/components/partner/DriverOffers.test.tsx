import { expect,it,vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { OfferCard, Offers, remaining, useOffers } from "./DriverOffers";

const push = vi.fn();
vi.mock("next/navigation",()=>({useRouter:()=>({push})}));
vi.mock("next-auth/react",()=>({useSession:()=>({data:{user:{role:"partner",id:"driver"}}})}));
vi.mock("@/lib/socket",()=>({getSocket:()=>({on:vi.fn(),off:vi.fn()})}));
const offer = {_id:"ride",driverAssignedAt:new Date().toISOString(),fare:200,vehicleType:"car",pickupAddress:"A",dropAddress:"B"};
function Preview() {
  const state = useOffers(true);
  return <Offers.Provider value={state}>{state.offers[0] && <OfferCard offer={state.offers[0]}/>}</Offers.Provider>;
}

it("uses the assignment time and expires at the cutoff",()=>{
  const start = Date.parse(offer.driverAssignedAt);
  expect(remaining(offer,start+39001)).toBe(1);
  expect(remaining(offer,start+40000)).toBe(0);
});
it("sends only one acceptance and navigates after confirmation",async()=>{
  const request = vi.fn(async (url:string)=>url.endsWith("/accept") ? Response.json({success:true}) :
    Response.json({bookings:[offer],serverTime:Date.parse(offer.driverAssignedAt)}));
  vi.stubGlobal("fetch",request);
  const view = render(<Preview/>);
  try {
    const button = await view.findByText("Accept ride");
    await act(async()=>{fireEvent.click(button);fireEvent.click(button);});
    expect(request.mock.calls.filter(([url])=>url.endsWith("/accept"))).toHaveLength(1);
    expect(push).toHaveBeenCalledWith("/partner/active-ride");
  } finally {view.unmount();vi.unstubAllGlobals();}
});
