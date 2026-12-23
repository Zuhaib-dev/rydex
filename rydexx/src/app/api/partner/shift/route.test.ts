// @vitest-environment node
import { it, expect, vi } from "vitest";
import { shiftStart } from "@/lib/driverShift";
import { GET } from "./route";
import Booking from "@/models/booking.model";
import Vehicle from "@/models/vehicle.model";
const user = {id:"driver",role:"partner"};
vi.mock("@/lib/db",()=>({default:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:()=>({user})}));
vi.mock("@/models/user.model",()=>({default:{findById:()=>({select:()=>({lean:()=>({activeVehicleId:"v",partnerStatus:"approved"})})})}}));
vi.mock("@/models/vehicle.model",()=>({default:{findOne:vi.fn(()=>({select:()=>({lean:()=>null})}))}}));
vi.mock("@/models/booking.model",()=>({default:{find:vi.fn(()=>({select:()=>({lean:()=>[
  {paymentStatus:"cash",fare:100,partnerAmount:90},{paymentStatus:"paid",fare:200,partnerAmount:180},
]})}))}}));
it("rolls over at local midnight",()=>{
  expect(shiftStart(Date.parse("2026-01-01T18:30:00Z")).toISOString()).toBe("2026-01-01T18:30:00.000Z");
  expect(shiftStart(Date.parse("2026-01-01T18:29:59Z")).toISOString()).toBe("2025-12-31T18:30:00.000Z");
});
it("separates driver earnings from cash fares and scopes both queries",async()=>{
  expect(await (await GET()).json()).toMatchObject({trips:2,cash:100,earned:270,vehicle:null});
  expect(Booking.find).toHaveBeenCalledWith(expect.objectContaining({driver:"driver",status:"completed",completedAt:{$gte:expect.any(Date)}}));
  expect(Vehicle.findOne).toHaveBeenCalledWith(expect.objectContaining({owner:"driver",_id:"v",status:"approved"}));
  user.role="user";
  expect((await GET()).status).toBe(403);
});
