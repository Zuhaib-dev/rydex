// @vitest-environment node
import {it,expect,vi} from "vitest";
import {MongoMemoryServer} from "mongodb-memory-server";
import mongoose,{Types} from "mongoose";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import {applyCommissionSplit} from "@/lib/commissionSplit";
import {GET,POST} from "./route";

const driver=new Types.ObjectId(), admin=new Types.ObjectId();
let user={id:String(driver),role:"partner"};
vi.mock("@/lib/auth",()=>({auth:()=>({user})}));
vi.mock("@/lib/db",()=>({default:vi.fn()}));

it("allocates every paise exactly once",()=>{
  for(let n=0;n<1000;n++){
    const {partnerAmount,adminCommission}=applyCommissionSplit(n/100);
    expect(Math.round(partnerAmount*100)+Math.round(adminCommission*100)).toBe(n);
  }
});
it("reconciles driver cash and enforces one reviewed transfer per day",async()=>{
  const db=await MongoMemoryServer.create();
  try{
    await mongoose.connect(db.getUri());
    await User.collection.insertMany([{_id:driver,role:"partner",partnerStatus:"approved",email:"d@example.test"},{_id:admin,role:"admin",email:"a@example.test"}]);
    const trip={driver,status:"completed",completedAt:new Date("2025-04-15T12:00Z"),fare:100,partnerAmount:90,adminCommission:10,paymentStatus:"cash"};
    await Booking.collection.insertMany([trip,{...trip,paymentStatus:"paid"},{...trip,driver:admin},{...trip,status:"cancelled"}]);
    const day="2025-04-15";
    const url="http://localhost/api/settlements?day="+day;
    const post=(data:object)=>POST(new Request(url,{method:"POST",body:JSON.stringify(data)}));
    const get=async()=>(await GET(new Request(url))).json();
    expect((await get()).totals).toMatchObject({trips:2,cash:10000,earned:18000,net:8000});
    const request=()=>post({action:"request",day,net:900000});
    expect((await Promise.all([request(),request()])).map(r=>r.status).sort()).toEqual([200,409]);
    const id=(await get()).request._id;
    expect((await post({action:"approve",id})).status).toBe(403);
    user={id:String(admin),role:"admin"};
    expect((await get()).requests[0].net).toBe(8000);
    const settle=()=>post({action:"settle",id,reference:"transfer-1"});
    expect((await settle()).status).toBe(409);
    await Booking.updateMany({driver},{$set:{fare:101}});
    expect((await post({action:"approve",id})).status).toBe(409);
    await Booking.updateMany({driver},{$set:{fare:100}});
    expect((await post({action:"approve",id})).status).toBe(200);
    expect((await settle()).status).toBe(200);
    expect((await settle()).status).toBe(409);
    user={id:String(driver),role:"partner"};
    expect((await get()).request.status).toBe("settled");
  } finally {await mongoose.disconnect();await db.stop();}
});
