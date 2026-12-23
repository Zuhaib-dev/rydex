// @vitest-environment node
import { it, expect, vi, beforeAll, afterAll } from "vitest";
import { shiftStart } from "@/lib/driverShift";
import { GET } from "./route";
import Booking from "@/models/booking.model";
import Vehicle from "@/models/vehicle.model";
import mongoose from "mongoose";
import {MongoMemoryServer} from "mongodb-memory-server";
const driver = new mongoose.Types.ObjectId();
const user = {id:String(driver),role:"partner"};
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await Booking.init();
});
afterAll(async () => {await mongoose.disconnect(); await db.stop();});
vi.mock("@/lib/db",()=>({default:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:()=>({user})}));
vi.mock("@/models/user.model",()=>({default:{findById:()=>({select:()=>({lean:()=>({_id:driver,activeVehicleId:"v",partnerStatus:"approved"})})})}}));
vi.mock("@/models/vehicle.model",()=>({default:{findOne:vi.fn(()=>({select:()=>({lean:()=>null})}))}}));
it("rolls over at local midnight",()=>{
  expect(shiftStart(Date.parse("2026-01-01T18:30:00Z")).toISOString()).toBe("2026-01-01T18:30:00.000Z");
  expect(shiftStart(Date.parse("2026-01-01T18:29:59Z")).toISOString()).toBe("2025-12-31T18:30:00.000Z");
});
it("separates driver earnings from cash fares and scopes both queries",async()=>{
  expect(await (await GET()).json()).toMatchObject({trips:0,cash:0,earned:0});
  const ride = {driver, status:"completed", completedAt:new Date(), paymentStatus:"cash", fare:100, partnerAmount:90};
  await Booking.collection.insertMany([
    ride, {...ride,paymentStatus:"paid",partnerAmount:180}, {...ride,paymentStatus:"pass",partnerAmount:0},
    {...ride,driver:new mongoose.Types.ObjectId()}, {...ride,status:"cancelled"},
    {...ride,paymentStatus:"pending"}, {...ride,completedAt:new Date(0)},
  ]);
  expect(await (await GET()).json()).toMatchObject({trips:3,cash:100,earned:270,vehicle:null});
  expect(Vehicle.findOne).toHaveBeenCalledWith(expect.objectContaining({owner:user.id,_id:"v",status:"approved"}));
  user.role="user";
  expect((await GET()).status).toBe(403);
});
