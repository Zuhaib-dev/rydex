import mongoose,{Schema} from "mongoose";

// One record per closed IST day. Store paise and the immutable review snapshot.
const schema = new Schema({
  driver:{type:Schema.Types.ObjectId,ref:"User",required:true},
  day:{type:String,required:true},
  net:{type:Number,required:true},
  snapshot:{type:String,required:true},
  status:{type:String,enum:["pending","approved","settled","rejected"],default:"pending"},
  reviewedBy:{type:Schema.Types.ObjectId,ref:"User"},
  reviewedAt:Date,
  settledBy:{type:Schema.Types.ObjectId,ref:"User"},
  settledAt:Date,
  reference:{type:String,unique:true,sparse:true},
  reason:String,
},{timestamps:true});
schema.index({driver:1,day:1},{unique:true});
schema.index({status:1,createdAt:1});
export default mongoose.models.Settlement || mongoose.model("Settlement",schema);
