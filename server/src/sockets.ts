import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import type { Server } from "socket.io";
import { config } from "./config.js";
import { Conversation, Relationship } from "./models.js";

export function configureSockets(io: Server) {
  const onlineCounts = new Map<string, number>();
  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (typeof token !== "string") return next(new Error("Authentication required."));
    try {
      const payload = jwt.verify(token, config.JWT_ACCESS_SECRET) as jwt.JwtPayload;
      if (typeof payload.sub !== "string") return next(new Error("Invalid session."));
      socket.data.userId = payload.sub;
      next();
    } catch {
      next(new Error("Your session has expired."));
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    const count = (onlineCounts.get(userId) ?? 0) + 1;
    onlineCounts.set(userId, count);
    socket.join(`user:${userId}`);
    if (count === 1) void broadcastPresence(io, userId, true);
    socket.on("conversation:join", async (conversationId: unknown, acknowledge?: (result: { ok: boolean }) => void) => {
      if (typeof conversationId !== "string" || !mongoose.isValidObjectId(conversationId)) {
        acknowledge?.({ ok: false });
        return;
      }
      const conversation = await Conversation.findOne({ _id: conversationId, members: userId }).select("_id members");
      if (!conversation) {
        acknowledge?.({ ok: false });
        return;
      }
      const members = conversation.members as unknown as mongoose.Types.ObjectId[];
      const peerId = members.find((member) => member.toString() !== userId);
      if (!peerId || await Relationship.exists({
        kind: "block",
        $or: [{ owner: userId, target: peerId }, { owner: peerId, target: userId }]
      })) {
        acknowledge?.({ ok: false });
        return;
      }
      socket.join(`conversation:${conversationId}`);
      acknowledge?.({ ok: true });
    });
    socket.on("conversation:leave", (conversationId: unknown) => {
      if (typeof conversationId === "string" && mongoose.isValidObjectId(conversationId)) {
        socket.leave(`conversation:${conversationId}`);
      }
    });
    socket.on("typing", async (payload: unknown) => {
      if (!payload || typeof payload !== "object" || !("conversationId" in payload)) return;
      const conversationId = (payload as { conversationId: unknown }).conversationId;
      if (typeof conversationId !== "string" || !mongoose.isValidObjectId(conversationId)) return;
      const conversation = await Conversation.findOne({ _id: conversationId, members: userId }).select("_id");
      if (conversation && socket.rooms.has(`conversation:${conversationId}`)) {
        socket.to(`conversation:${conversationId}`).emit("typing", { conversationId, userId });
      }
    });
    socket.on("disconnect", () => {
      const current = onlineCounts.get(userId) ?? 1;
      if (current <= 1) {
        onlineCounts.delete(userId);
        void broadcastPresence(io, userId, false);
      } else {
        onlineCounts.set(userId, current - 1);
      }
    });
  });
}

async function broadcastPresence(io: Server, userId: string, online: boolean) {
  const conversations = await Conversation.find({ members: userId }).select("members");
  const peers = new Set<string>();
  for (const conversation of conversations) {
    const members = conversation.members as unknown as mongoose.Types.ObjectId[];
    for (const member of members) {
      if (member.toString() !== userId) peers.add(member.toString());
    }
  }
  for (const peer of peers) io.to(`user:${peer}`).emit("presence:update", { userId, online });
}
