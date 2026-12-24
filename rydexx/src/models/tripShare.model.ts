import { Schema, model, models } from "mongoose";

const schema = new Schema({
  booking: { type: Schema.Types.ObjectId, required: true, unique: true },
  digest: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

export default models.TripShare || model("TripShare", schema);
