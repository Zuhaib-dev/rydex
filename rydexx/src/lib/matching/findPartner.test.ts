// @vitest-environment node
import {it, expect, vi} from "vitest";
import mongoose from "mongoose";
import {MongoMemoryServer} from "mongodb-memory-server";
import Vehicle from "@/models/vehicle.model";
import User from "@/models/user.model";
import Booking from "@/models/booking.model";
import {findClosestEligiblePartner} from "./findPartner";
import {fetchDrivingRoute} from "../mapboxRouting";
vi.mock("../mapboxRouting", async importOriginal => ({
  ...await importOriginal<typeof import("../mapboxRouting")>(),fetchDrivingRoute:vi.fn()
}));
vi.mock("@/lib/redis",()=>({getRedisClient:()=>({set:async()=>"OK"})}));

it("routes only qualified dispatches, falls back on incomplete directions and accounts for missed offers",async()=>{
  const db=await MongoMemoryServer.create();
  try {
    await mongoose.connect(db.getUri());
    const ids: mongoose.Types.ObjectId[]=[];
    for (const i of [1,2,3]) {
      const id=new mongoose.Types.ObjectId(), vehicle=new mongoose.Types.ObjectId();
      ids.push(id);
      await Vehicle.create({_id:vehicle,owner:id,type:"car",vehicleNumber:"T"+i,vehicleModel:"Test",seatingCapacity:i+1,
        status:"approved",isActive:true,baseFare:20,perKmRate:10,waitingCharge:1});
      await User.create({_id:id,role:"partner",name:"D",email:i+"@test.example",partnerStatus:"approved",isOnline:true,
        isPartnerAvailable:true,activeVehicleId:vehicle,location:{type:"Point",coordinates:[74+i*.001,34]},lastLocationAt:new Date()});
    }
    const options={pickupCoordinates:[74,34] as [number,number],vehicleType:"car",radiusMeters:5000,passengers:3};
    expect((await findClosestEligiblePartner({...options,skipLock:true}))?.partnerId).toBe(String(ids[1]));
    expect(fetchDrivingRoute).not.toHaveBeenCalled();
    const route=(durationMinutes:number)=>({durationMinutes,distanceMeters:800} as NonNullable<Awaited<ReturnType<typeof fetchDrivingRoute>>>);
    vi.mocked(fetchDrivingRoute).mockResolvedValueOnce(route(9)).mockResolvedValueOnce(route(3));
    expect((await findClosestEligiblePartner(options))?.partnerId).toBe(String(ids[2]));
    vi.mocked(fetchDrivingRoute).mockResolvedValueOnce(route(9)).mockResolvedValueOnce(null);
    expect((await findClosestEligiblePartner(options))?.partnerId).toBe(String(ids[1]));
    await Booking.collection.insertMany([1,2].map(()=>({status:"rejected",updatedAt:new Date(),timedOutDrivers:[ids[1]]})));
    vi.mocked(fetchDrivingRoute).mockResolvedValue(route(4));
    expect((await findClosestEligiblePartner(options))?.partnerId).toBe(String(ids[2]));
  } finally {await mongoose.disconnect();await db.stop();}
});
