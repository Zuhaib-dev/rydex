import mongoose, { Schema } from "mongoose";

const schema = new Schema({
  orderId: { type: String, required: true, unique: true },
  user: { type: Schema.Types.ObjectId, required: true },
  purpose: { type: String, enum: ["ride", "wallet", "pass"], required: true },
  amount: { type: Number, required: true, min: 1 }, // INR paise
  bookingId: { type: Schema.Types.ObjectId, unique: true, sparse: true },
  paymentId: { type: String, unique: true, sparse: true },
  outcome: { type: String, enum: ["confirmed", "credited", "issued", "refunded"] },
}, { timestamps: true });

export default mongoose.models.PaymentOrder || mongoose.model("PaymentOrder", schema);
