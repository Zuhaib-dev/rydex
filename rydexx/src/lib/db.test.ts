// @vitest-environment node
import {expect, it, vi} from "vitest";
import mongoose from "mongoose";
import connectDb from "./db";

it("shares concurrent connection attempts and retries after an initial failure", async () => {
  const connect = vi.spyOn(mongoose, "connect")
    .mockRejectedValueOnce(new Error("temporary outage"))
    .mockResolvedValue(mongoose);
  try {
    const attempts = await Promise.allSettled([connectDb(),connectDb()]);
    expect(attempts.map(a => a.status)).toEqual(["rejected","rejected"]);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(await connectDb()).toBe(mongoose);
    expect(await connectDb()).toBe(mongoose);
    expect(connect).toHaveBeenCalledTimes(2);
  } finally {connect.mockRestore();}
});
