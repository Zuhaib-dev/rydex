import { Schema, models, model } from "mongoose";

const schema = new Schema({
  booking: { type: Schema.Types.ObjectId, required: true },
  reporter: { type: Schema.Types.ObjectId, required: true },
  category: { type: String, required: true, enum: ["safety", "fare", "cancellation"] },
  details: { type: String, required: true, maxlength: 1200 },
  reviewedBy: Schema.Types.ObjectId,
  resolution: { type: String, maxlength: 600 },
  resolvedAt: Date,
}, { timestamps: true });

schema.index({ booking: 1, reporter: 1, category: 1 }, { unique: true, partialFilterExpression: { resolvedAt: null } });
schema.index({ resolvedAt: 1, createdAt: 1 });
export default models.RideReport || model("RideReport", schema);
