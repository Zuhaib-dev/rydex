import { createCipheriv, randomBytes, randomInt } from "node:crypto";
import { auth } from "@/lib/auth";
import connectDb from "@/lib/db";
import User from "@/models/user.model";

// Token04 wire format from ZEGOCLOUD's zego_server_assistant Node SDK.
// Keep both the server secret and the unencrypted claims out of the browser.
function token04(appId: number, userId: string, room: string, secret: string) {
  const now = Math.floor(Date.now() / 1000);
  const expires = now + 900;
  const claims = JSON.stringify({
    app_id: appId, user_id: userId, ctime: now, expire: expires,
    nonce: randomInt(0, 2147483647),
    payload: JSON.stringify({ room_id: room, privilege: { 1: 1, 2: 1 }, stream_id_list: null }),
  });
  const iv = randomBytes(12).toString("hex").slice(0, 16);
  const cipher = createCipheriv("aes-256-cbc", Buffer.from(secret), iv);
  const encrypted = Buffer.concat([cipher.update(claims), cipher.final()]);
  const header = Buffer.alloc(28);
  header.writeBigInt64BE(BigInt(expires));
  header.writeUInt16BE(16, 8);
  header.write(iv, 10, 16);
  header.writeUInt16BE(encrypted.length, 26);
  return "04" + Buffer.concat([header, encrypted]).toString("base64");
}

export async function POST(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return Response.json({ message: "Unauthorized" }, { status: 401 });
  const room = (await req.json().catch(() => null))?.room;
  const match = typeof room === "string" && /^kyc-([a-f0-9]{24})-\d+$/.exec(room);
  if (!match || (user.role !== "admin" && match[1] !== user.id)) {
    return Response.json({ message: "Forbidden" }, { status: 403 });
  }
  await connectDb();
  const active = await User.exists({
    _id: match[1], role: "partner", isPartnerBlocked: { $ne: true },
    videoKycRoomId: room, videoKycStatus: "in_progress",
  });
  if (!active) return Response.json({ message: "Room unavailable" }, { status: 404 });
  const appId = Number(process.env.NEXT_PUBLIC_ZEGO_APP_ID);
  const secret = process.env.ZEGO_SERVER_SECRET;
  if (!Number.isSafeInteger(appId) || appId <= 0 || !secret || Buffer.byteLength(secret) !== 32) {
    return Response.json({ message: "Video service unavailable" }, { status: 503 });
  }
  return Response.json({ token: token04(appId, user.id, room, secret), userId: user.id, appId },
    { headers: { "Cache-Control": "private, no-store" } });
}
