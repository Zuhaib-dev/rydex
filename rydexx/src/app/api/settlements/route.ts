import {auth} from "@/lib/auth";
import connectDb from "@/lib/db";
import {shiftStart} from "@/lib/driverShift";
import {summarizeTrips,type TripEntry} from "@/lib/settlement";
import Booking from "@/models/booking.model";
import Settlement from "@/models/settlement.model";
import User from "@/models/user.model";
import mongoose from "mongoose";

const fail=(error:string,status=400)=>Response.json({error},{status});
const ok=(data:unknown)=>Response.json(data,{headers:{"Cache-Control":"private, no-store"}});
const dayMs=86400000;

async function actor(){
  const user=(await auth())?.user;
  if(!user?.id || !["partner","admin"].includes(user.role)) return null;
  await connectDb();
  const admin=user.role==="admin";
  if(!await User.exists({_id:user.id,role:user.role,...(admin?{}:{partnerStatus:"approved",isPartnerBlocked:{$ne:true}})})) return null;
  return {id:user.id,admin};
}

async function statement(driver:string, day:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const start=new Date(day+"T00:00:00+05:30");
  if(!Number.isFinite(start.getTime()) || new Date(+start+19800000).toISOString().slice(0,10)!==day || +start>+shiftStart(Date.now())) return null;
  const rides=await Booking.find({driver,status:"completed",paymentStatus:{$in:["paid","pass","cash"]},
    completedAt:{$gte:start,$lt:new Date(+start+dayMs)}})
    .select("completedAt fare adminCommission partnerAmount paymentStatus paymentMethod").sort({_id:1}).lean();
  const rows:TripEntry[]=rides.map(b=>({
    id:String(b._id),completedAt:b.completedAt!.toISOString(),
    method:b.paymentStatus==="cash"?"cash":b.paymentMethod??b.paymentStatus,
    gross:Math.round(b.fare*100),commission:Math.round(b.adminCommission*100),earned:Math.round(b.partnerAmount*100),
  }));
  return {rows,totals:summarizeTrips(rows),closed:+start<+shiftStart(Date.now())};
}

export async function GET(req:Request){
  const user=await actor();
  if(!user)return fail("Access denied",403);
  const params=new URL(req.url).searchParams;
  if(user.admin){
    const requests=await Settlement.find({status:{$in:["pending","approved"]}})
      .sort({createdAt:1}).limit(100).populate("driver","name").lean();
    return ok({requests:requests.map(({snapshot,...request})=>({...request,rows:JSON.parse(snapshot)}))});
  }
  const day=params.get("day")??"";
  const data=await statement(user.id,day);
  if(!data)return fail("Choose a valid day");
  const request=await Settlement.findOne({driver:user.id,day}).select("status reference reason net").lean();
  return ok({...data,request});
}

export async function POST(req:Request){
  const user=await actor();
  if(!user)return fail("Access denied",403);
  const body=await req.json().catch(()=>null);
  if(!body)return fail("Invalid request");
  await Settlement.init();
  try{
    if(!user.admin){
      if(body.action!=="request" || typeof body.day!=="string")return fail("Access denied",403);
      const data=await statement(user.id,body.day);
      if(!data?.closed || data.totals.exceptions || !data.totals.net)return fail("Only reconciled days with a balance can be submitted",409);
      const entry=await Settlement.create({driver:user.id,day:body.day,net:data.totals.net,snapshot:JSON.stringify(data.rows)});
      return ok({status:entry.status});
    }
    if(!mongoose.isObjectIdOrHexString(body.id) || !["approve","reject","settle"].includes(body.action))return fail("Invalid action");
    const entry=await Settlement.findById(body.id);
    if(!entry || String(entry.driver)===user.id)return fail("Invalid request",403);
    const settle=body.action==="settle",reject=body.action==="reject";
    if(!reject){
      const latest=await statement(String(entry.driver),entry.day);
      if(!latest?.closed || latest.totals.net!==entry.net || latest.totals.exceptions ||
          JSON.stringify(latest.rows)!==entry.snapshot)return fail("Statement changed. Review the trip records.",409);
    }
    if(reject && (typeof body.reason!=="string" || !body.reason.trim() || body.reason.length>240))return fail("Provide a reason");
    if(settle && (typeof body.reference!=="string" || !/^[a-z0-9_-]{6,80}$/i.test(body.reference)))return fail("Enter a valid transfer reference");
    const update=settle?{status:"settled",reference:body.reference.toUpperCase(),settledBy:user.id,settledAt:new Date()}:
      {status:reject?"rejected":"approved",reviewedBy:user.id,reviewedAt:new Date(),...(reject?{reason:body.reason.trim()}:{})};
    const result=await Settlement.updateOne({_id:entry._id,status:settle?"approved":"pending"},{$set:update});
    return result.modifiedCount?ok({status:update.status}):fail("Already processed. Refresh the list.",409);
  }catch(error){
    if(error instanceof mongoose.mongo.MongoServerError && error.code===11000)return fail("Day or transfer reference already recorded",409);
    throw error;
  }
}
