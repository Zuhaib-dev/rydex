import mongoose from "mongoose";
import { redisPub } from "./redis.js";

export async function connectDatabase() {
  const mongoUrl = process.env.MONGODB_URL;
  if (!mongoUrl) {
    throw new Error("MONGODB_URL env is not set!");
  }
  
  await mongoose.connect(mongoUrl);
  console.log("MongoDB connected successfully.");

  // Other workers may still serve connected drivers. Presence expiry and
  // cleanStaleDrivers own cleanup, including after a rolling restart.
  // Enable Redis keyspace event notifications for key expiration (Ex)
  try {
    await redisPub.config("SET", "notify-keyspace-events", "Ex");
    console.log("Redis keyspace events notifications configured successfully.");
  } catch (error: any) {
    console.error("Failed to configure Redis keyspace events:", error.message);
  }
}
