import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Application, Response } from "express";
import { Router } from "express";
import type { Server } from "socket.io";
import mongoose from "mongoose";
import multer from "multer";
import { z } from "zod";
import { config } from "./config.js";
import {
  Comment, Conversation, Follow, Message, ModerationReview, Notification, Post, Reel, Relationship,
  Report, SavedPost, Story, StoryReaction, StoryView, UsageSummary, User
} from "./models.js";
import { asyncRoute, HttpError, requireAuth, type AuthRequest } from "./middleware.js";
import { checkBullying, checkUploadedText, createModerationReview, type ModerationTargetType } from "./moderation.js";

type SocketServer = Server | null;
const mediaDirectory = path.resolve(config.MEDIA_DIR);
fs.mkdirSync(mediaDirectory, { recursive: true });
const visibleModerationStatus = { $in: ["approved", null] };

const mediaTypes: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov"
};

const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, mediaDirectory),
    filename: (_req, file, callback) => callback(null, `${randomUUID()}${mediaTypes[file.mimetype] ?? ".bin"}`)
  }),
  limits: { fileSize: 150 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!mediaTypes[file.mimetype]) return callback(new HttpError(415, "Choose a supported image or video."));
    callback(null, true);
  }
});

function emitToUser(io: SocketServer, userId: string, event: string, payload: unknown) {
  io?.to(`user:${userId}`).emit(event, payload);
}

async function notify(io: SocketServer, input: {
  recipient: string;
  actor: string;
  kind: "follow" | "follow_request" | "like" | "comment" | "story_reply" | "message" | "mention";
  targetId?: mongoose.Types.ObjectId;
  message: string;
}) {
  if (input.recipient === input.actor) return;
  const notification = await Notification.create(input);
  await notification.populate("actor", "username name avatar");
  const date = new Date().toISOString().slice(0, 10);
  const [quietMode, muted] = await Promise.all([
    UsageSummary.exists({ user: input.recipient, date, quietMode: true }),
    Relationship.exists({ owner: input.recipient, target: input.actor, kind: "mute" })
  ]);
  if (!quietMode && !muted) emitToUser(io, input.recipient, "notification:new", notification);
}

async function assertVisible(viewerId: string, ownerId: string, isPrivate: boolean) {
  const blocked = await Relationship.exists({
    kind: "block",
    $or: [
      { owner: viewerId, target: ownerId },
      { owner: ownerId, target: viewerId }
    ]
  });
  if (blocked) throw new HttpError(404, "This content is unavailable.");
  if (isPrivate && viewerId !== ownerId) {
    const accepted = await Follow.exists({ follower: viewerId, following: ownerId, status: "accepted" });
    if (!accepted) throw new HttpError(403, "Follow this private account to view this content.");
  }
}

function uploads(router: Router, base: string, getSocket: () => SocketServer) {
  router.get("/stories", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const following = await Follow.find({ follower: req.userId, status: "accepted" }).distinct("following");
    const blocked = await Relationship.find({
      kind: "block",
      $or: [{ owner: req.userId }, { target: req.userId }]
    });
    const blockedIds = blocked.map((item) =>
      item.owner.toString() === req.userId ? item.target : item.owner
    );
    const authors = await User.find({
      _id: { $nin: [...blockedIds, ...await Relationship.find({ owner: req.userId, kind: "mute" }).distinct("target")] },
      $or: [{ isPrivate: false }, { _id: { $in: [req.userId, ...following] } }]
    }).distinct("_id");
    const stories = await Story.find({
      author: { $in: authors },
      expiresAt: { $gt: new Date() },
      moderationStatus: visibleModerationStatus
    })
      .sort({ createdAt: 1 }).populate("author", "username name avatar isPrivate");
    const followingSet = new Set([req.userId, ...following.map((id) => id.toString())]);
    const visibleStories = stories.filter((story) =>
      story.audience === "public" || followingSet.has(story.author._id.toString())
    );
    const viewed = await StoryView.find({ viewer: req.userId, story: { $in: visibleStories.map((story) => story._id) } }).distinct("story");
    const viewedSet = new Set(viewed.map((id) => id.toString()));
    res.json({ stories: visibleStories.map((story) => ({ ...story.toObject(), viewed: viewedSet.has(story._id.toString()) })) });
  }));
  router.post("/stories", requireAuth, mediaUpload.single("media"), asyncRoute(async (req: AuthRequest, res) => {
    if (!req.file || !req.file.mimetype.startsWith("image/") && !req.file.mimetype.startsWith("video/")) {
      throw new HttpError(400, "Choose an image or video for your story.");
    }
    const audience = z.enum(["followers", "public"]).default("followers").parse(req.body.audience);
    const caption = z.string().trim().max(500).default("").parse(req.body.caption ?? "");
    const moderation = await checkUploadedText(caption, req.file.path);
    const user = await User.findById(req.userId).select("isPrivate");
    const story = await Story.create({
      author: req.userId,
      mediaUrl: `${base}/uploads/${req.file.filename}`,
      mediaType: req.file.mimetype.startsWith("video/") ? "video" : "image",
      caption,
      moderationStatus: moderation.flagged ? "pending" : "approved",
      audience,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    if (moderation.flagged) {
      await createModerationReview({
        targetType: "story",
        targetId: story._id.toString(),
        author: req.userId!,
        categories: moderation.categories,
        scores: moderation.scores
      }, async () => {
        await story.deleteOne();
        await fs.promises.rm(req.file!.path, { force: true });
      });
    }
    await story.populate("author", "username name avatar");
    res.status(201).json({ story, ownerIsPrivate: Boolean(user?.isPrivate), pendingReview: moderation.flagged });
  }));
  router.post("/stories/:id/view", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const story = await Story.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus }).populate<{ author: { _id: mongoose.Types.ObjectId; isPrivate: boolean } }>("author", "isPrivate");
    if (!story || story.expiresAt <= new Date()) throw new HttpError(404, "Story has expired.");
    await assertVisible(req.userId!, story.author._id.toString(), story.author.isPrivate || story.get("audience") !== "public");
    await StoryView.updateOne({ story: story._id, viewer: req.userId }, { $setOnInsert: { story: story._id, viewer: req.userId } }, { upsert: true });
    res.json({ viewed: true });
  }));
  router.get("/stories/:id/views", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const story = await Story.findOne({ _id: req.params.id, author: req.userId });
    if (!story) throw new HttpError(404, "Story not found.");
    const views = await StoryView.find({ story: story._id }).sort({ createdAt: -1 }).limit(200)
      .populate("viewer", "username name avatar");
    res.json({ views });
  }));
  router.post("/stories/:id/reaction", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const input = z.object({
      emoji: z.string().max(16).default(""),
      text: z.string().trim().max(500).default("")
    }).parse(req.body);
    if (!input.emoji && !input.text) throw new HttpError(400, "Add a reaction or write a reply.");
    const story = await Story.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus })
      .populate<{ author: { _id: mongoose.Types.ObjectId; isPrivate: boolean } }>("author", "isPrivate");
    if (!story || story.expiresAt <= new Date()) throw new HttpError(404, "Story has expired.");
    await assertVisible(req.userId!, story.author._id.toString(), story.author.isPrivate || story.audience !== "public");
    const moderation = await checkBullying(input.text);
    const reaction = await StoryReaction.create({
      story: story._id,
      sender: req.userId,
      ...input,
      moderationStatus: moderation.flagged ? "pending" : "approved"
    });
    if (moderation.flagged) {
      await createModerationReview({
        targetType: "story-reaction",
        targetId: reaction._id.toString(),
        author: req.userId!,
        categories: moderation.categories,
        scores: moderation.scores
      }, async () => {
        await reaction.deleteOne();
      });
    } else {
      await notify(getSocket(), {
        recipient: story.author._id.toString(),
        actor: req.userId!,
        kind: "story_reply",
        targetId: story._id,
        message: input.text ? `replied to your story: “${input.text.slice(0, 120)}”` : `reacted ${input.emoji} to your story.`
      });
    }
    res.status(201).json({ reaction, pendingReview: moderation.flagged });
  }));

  router.get("/reels", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const following = await Follow.find({ follower: req.userId, status: "accepted" }).distinct("following");
    const blocked = await Relationship.find({ kind: "block", $or: [{ owner: req.userId }, { target: req.userId }] });
    const blockedIds = blocked.map((item) => item.owner.toString() === req.userId ? item.target : item.owner);
    const publicUsers = await User.find({ isPrivate: false, _id: { $nin: blockedIds } }).distinct("_id");
    const authors = Array.from(new Map([...publicUsers, ...following, new mongoose.Types.ObjectId(req.userId)]
      .map((id) => [id.toString(), id])).values());
    const reels = await Reel.find({ author: { $in: authors }, moderationStatus: visibleModerationStatus }).sort({ createdAt: -1 }).limit(30)
      .populate("author", "username name avatar");
    res.json({ reels });
  }));
  router.post("/reels", requireAuth, mediaUpload.single("video"), asyncRoute(async (req: AuthRequest, res) => {
    if (!req.file || !req.file.mimetype.startsWith("video/")) throw new HttpError(400, "Choose a video to publish.");
    const caption = z.string().trim().max(2200).default("").parse(req.body.caption ?? "");
    const hashtags = Array.from(new Set((caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.slice(1).toLowerCase())));
    const moderation = await checkUploadedText(caption, req.file.path);
    const reel = await Reel.create({
      author: req.userId,
      videoUrl: `${base}/uploads/${req.file.filename}`,
      caption,
      hashtags,
      moderationStatus: moderation.flagged ? "pending" : "approved"
    });
    if (moderation.flagged) {
      await createModerationReview({
        targetType: "reel",
        targetId: reel._id.toString(),
        author: req.userId!,
        categories: moderation.categories,
        scores: moderation.scores
      }, async () => {
        await reel.deleteOne();
        await fs.promises.rm(req.file!.path, { force: true });
      });
    }
    await reel.populate("author", "username name avatar");
    res.status(201).json({ reel, pendingReview: moderation.flagged });
  }));
  router.patch("/reels/:id", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const id = z.string().refine(mongoose.isValidObjectId, "Invalid reel id").parse(req.params.id);
    const caption = z.string().trim().max(2200).parse(req.body.caption);
    const reel = await Reel.findOne({ _id: id, author: req.userId, moderationStatus: visibleModerationStatus });
    if (!reel) throw new HttpError(404, "Reel not found.");
    const moderation = await checkBullying(caption);
    const previous = {
      caption: reel.caption,
      hashtags: reel.hashtags,
      moderationStatus: reel.moderationStatus
    };
    reel.caption = caption;
    reel.hashtags = Array.from(new Set((caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.slice(1).toLowerCase())));
    reel.moderationStatus = moderation.flagged ? "pending" : "approved";
    await reel.save();
    if (moderation.flagged) {
      await createModerationReview({
        targetType: "reel",
        targetId: reel._id.toString(),
        author: req.userId!,
        categories: moderation.categories,
        scores: moderation.scores
      }, async () => {
        reel.caption = previous.caption;
        reel.hashtags = previous.hashtags;
        reel.moderationStatus = previous.moderationStatus;
        await reel.save();
      });
    }
    await reel.populate("author", "username name avatar");
    res.json({ reel, pendingReview: moderation.flagged });
  }));
  router.delete("/reels/:id", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const id = z.string().refine(mongoose.isValidObjectId, "Invalid reel id").parse(req.params.id);
    const reel = await Reel.findOneAndDelete({ _id: id, author: req.userId });
    if (!reel) throw new HttpError(404, "Reel not found.");
    await Promise.all([
      SavedPost.deleteMany({ post: reel._id, targetModel: "Reel" }),
      ModerationReview.deleteMany({ targetType: "reel", targetId: reel._id })
    ]);
    const file = path.resolve(mediaDirectory, path.basename(reel.videoUrl));
    if (path.dirname(file) === mediaDirectory) await fs.promises.rm(file, { force: true });
    res.status(204).end();
  }));
  router.post("/reels/:id/view", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const reel = await Reel.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus }).populate<{ author: { _id: mongoose.Types.ObjectId; isPrivate: boolean } }>("author", "isPrivate");
    if (!reel) throw new HttpError(404, "Reel not found.");
    await assertVisible(req.userId!, reel.author._id.toString(), reel.author.isPrivate);
    const updated = await Reel.findByIdAndUpdate(reel._id, { $inc: { viewsCount: 1 } }, { new: true });
    res.json({ viewsCount: updated?.viewsCount ?? reel.viewsCount + 1 });
  }));
  router.post("/reels/:id/like", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const reel = await Reel.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus }).populate<{ author: { _id: mongoose.Types.ObjectId; isPrivate: boolean } }>("author", "isPrivate");
    if (!reel) throw new HttpError(404, "Reel not found.");
    await assertVisible(req.userId!, reel.author._id.toString(), reel.author.isPrivate);
    const existing = await SavedPost.findOne({ user: req.userId, post: reel._id, kind: "reel-like" });
    if (existing) {
      await existing.deleteOne();
      await Reel.updateOne({ _id: reel._id, likesCount: { $gt: 0 } }, { $inc: { likesCount: -1 } });
      return res.json({ liked: false });
    }
    await SavedPost.create({ user: req.userId, post: reel._id, targetModel: "Reel", kind: "reel-like" });
    await Reel.updateOne({ _id: reel._id }, { $inc: { likesCount: 1 } });
    res.json({ liked: true });
  }));
}

function messaging(router: Router, getSocket: () => SocketServer) {
  router.get("/conversations", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const conversations = await Conversation.find({ members: req.userId })
      .sort({ lastMessageAt: -1 }).limit(50)
      .populate("members", "username name avatar")
      .populate("lastMessage");
    const visible = await Promise.all(conversations.map(async (conversation) => {
      const members = conversation.members as unknown as Array<{ _id: mongoose.Types.ObjectId }>;
      const peer = members.find((member) => member._id.toString() !== req.userId);
      if (!peer) return null;
      const blocked = await Relationship.exists({
        kind: "block",
        $or: [{ owner: req.userId, target: peer._id }, { owner: peer._id, target: req.userId }]
      });
      if (blocked) return null;
      const unreadCount = await Message.countDocuments({
        conversation: conversation._id,
        sender: { $ne: req.userId },
        readAt: null,
        deletedAt: null,
        moderationStatus: visibleModerationStatus
      });
      return { ...conversation.toObject(), peer, unreadCount };
    }));
    res.json({ conversations: visible.filter(Boolean) });
  }));
  router.post("/conversations", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const peerId = z.string().refine(mongoose.isValidObjectId, "Invalid profile id").parse(req.body.userId);
    if (peerId === req.userId) throw new HttpError(400, "You cannot message yourself.");
    const peer = await User.findById(peerId).select("isPrivate");
    if (!peer) throw new HttpError(404, "Profile not found.");
    await assertVisible(req.userId!, peerId, peer.isPrivate);
    const existing = await Conversation.findOne({ members: { $all: [req.userId, peerId], $size: 2 } });
    const conversation = existing ?? await Conversation.create({ members: [req.userId, peerId] });
    await conversation.populate("members", "username name avatar");
    res.status(existing ? 200 : 201).json({ conversation });
  }));
  router.get("/conversations/:id/messages", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const conversation = await Conversation.findOne({ _id: req.params.id, members: req.userId });
    if (!conversation) throw new HttpError(404, "Conversation not found.");
    const members = conversation.members as unknown as mongoose.Types.ObjectId[];
    const peerId = members.find((id) => id.toString() !== req.userId)?.toString();
    if (peerId) await assertVisible(req.userId!, peerId, false);
    const before = typeof req.query.before === "string" && mongoose.isValidObjectId(req.query.before)
      ? await Message.findById(req.query.before).select("createdAt") : null;
    const filter: Record<string, unknown> = {
      conversation: conversation._id,
      deletedAt: null,
      moderationStatus: visibleModerationStatus
    };
    if (before) filter.createdAt = { $lt: before.createdAt };
    const messages = await Message.find(filter).sort({ createdAt: -1 }).limit(50)
      .populate("sender", "username name avatar");
    res.json({ messages: messages.reverse() });
  }));
  router.post("/conversations/:id/messages", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const text = z.string().trim().max(4000).default("").parse(req.body.text ?? "");
    const mediaUrl = z.string().max(500).default("").parse(req.body.mediaUrl ?? "");
    if (!text && !mediaUrl) throw new HttpError(400, "Write a message or attach media.");
    const conversation = await Conversation.findOne({ _id: req.params.id, members: req.userId });
    if (!conversation) throw new HttpError(404, "Conversation not found.");
    const members = conversation.members as unknown as mongoose.Types.ObjectId[];
    const peerId = members.find((id) => id.toString() !== req.userId)?.toString();
    if (!peerId) throw new HttpError(400, "Conversation has no recipient.");
    await assertVisible(req.userId!, peerId, false);
    const moderation = await checkBullying(text);
    const message = await Message.create({
      conversation: conversation._id,
      sender: req.userId,
      text,
      mediaUrl,
      moderationStatus: moderation.flagged ? "pending" : "approved"
    });
    if (moderation.flagged) {
      await createModerationReview({
        targetType: "message",
        targetId: message._id.toString(),
        author: req.userId!,
        categories: moderation.categories,
        scores: moderation.scores
      }, async () => {
        await message.deleteOne();
      });
      res.status(201).json({ pendingReview: true });
      return;
    }
    const io = getSocket();
    await message.populate("sender", "username name avatar");
    conversation.lastMessage = message._id;
    conversation.lastMessageAt = message.createdAt;
    await conversation.save();
    io?.to(`conversation:${conversation._id}`).emit("message:new", message);
    await notify(io, { recipient: peerId, actor: req.userId!, kind: "message", targetId: conversation._id, message: text || "Sent an attachment." });
    emitToUser(io, peerId, "conversation:updated", { conversationId: conversation._id, senderId: req.userId });
    res.status(201).json({ message, pendingReview: false });
  }));
  router.post("/conversations/:id/read", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const conversation = await Conversation.findOne({ _id: req.params.id, members: req.userId });
    if (!conversation) throw new HttpError(404, "Conversation not found.");
    const result = await Message.updateMany({
      conversation: conversation._id,
      sender: { $ne: req.userId },
      readAt: null,
      moderationStatus: visibleModerationStatus
    }, { $set: { readAt: new Date() } });
    const io = getSocket();
    io?.to(`conversation:${conversation._id}`).emit("messages:read", { userId: req.userId, count: result.modifiedCount });
    res.json({ read: result.modifiedCount });
  }));
}

function privacyAndNotifications(router: Router) {
  router.get("/notifications", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const notifications = await Notification.find({ recipient: req.userId }).sort({ createdAt: -1 }).limit(60)
      .populate("actor", "username name avatar");
    const unreadCount = await Notification.countDocuments({ recipient: req.userId, readAt: null });
    res.json({ notifications, unreadCount });
  }));
  router.patch("/notifications/read", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const ids = z.array(z.string().refine(mongoose.isValidObjectId)).max(100).optional().parse(req.body.ids);
    const filter: Record<string, unknown> = { recipient: req.userId, readAt: null };
    if (ids?.length) filter._id = { $in: ids };
    const result = await Notification.updateMany(filter, { $set: { readAt: new Date() } });
    res.json({ updated: result.modifiedCount });
  }));
  router.post("/relationships/:id", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const targetId = z.string().refine(mongoose.isValidObjectId).parse(req.params.id);
    if (targetId === req.userId) throw new HttpError(400, "You cannot change your own relationship.");
    if (!await User.exists({ _id: targetId })) throw new HttpError(404, "Profile not found.");
    const action = z.enum(["block", "unblock", "mute", "unmute", "restrict", "unrestrict"]).parse(req.body.action);
    const kind = action.replace(/^(un)/, "") as "block" | "mute" | "restrict";
    if (action.startsWith("un")) {
      await Relationship.deleteOne({ owner: req.userId, target: targetId, kind });
    } else {
      await Relationship.updateOne(
        { owner: req.userId, target: targetId, kind },
        { $setOnInsert: { owner: req.userId, target: targetId, kind } },
        { upsert: true }
      );
      if (kind === "block") {
        await Follow.deleteMany({ $or: [{ follower: req.userId, following: targetId }, { follower: targetId, following: req.userId }] });
      }
    }
    res.json({ action, active: !action.startsWith("un") });
  }));
  router.get("/relationships", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const relationships = await Relationship.find({ owner: req.userId })
      .populate("target", "username name avatar").sort({ updatedAt: -1 });
    res.json({ relationships });
  }));
  router.post("/reports", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const input = z.object({
      targetType: z.enum(["user", "post", "reel", "message"]),
      target: z.string().refine(mongoose.isValidObjectId),
      reason: z.enum(["spam", "harassment", "nudity", "violence", "other"]),
      details: z.string().trim().max(1000).default("")
    }).parse(req.body);
    const model = { user: User, post: Post, reel: Reel, message: Message }[input.targetType];
    if (!await model.exists({ _id: input.target })) throw new HttpError(404, "Content not found.");
    const report = await Report.findOneAndUpdate(
      { reporter: req.userId, targetType: input.targetType, target: input.target },
      { $setOnInsert: { ...input, reporter: req.userId } },
      { upsert: true, new: true, runValidators: true }
    );
    res.status(201).json({ report });
  }));

  router.get("/settings", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const date = new Date().toISOString().slice(0, 10);
    const [user, usage] = await Promise.all([
      User.findById(req.userId).select("isPrivate role"),
      UsageSummary.findOne({ user: req.userId, date })
    ]);
    res.json({ isPrivate: user?.isPrivate ?? false, role: user?.role, usage: usage ?? { seconds: 0, reminderMinutes: 60, quietMode: false, autoplay: true } });
  }));
  router.patch("/settings", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const input = z.object({
      isPrivate: z.boolean().optional(),
      reminderMinutes: z.number().int().min(1).max(1440).optional(),
      quietMode: z.boolean().optional(),
      autoplay: z.boolean().optional()
    }).parse(req.body);
    if (input.isPrivate !== undefined) await User.updateOne({ _id: req.userId }, { $set: { isPrivate: input.isPrivate } });
    const date = new Date().toISOString().slice(0, 10);
    const usage = await UsageSummary.findOneAndUpdate(
      { user: req.userId, date },
      { $set: Object.fromEntries(Object.entries(input).filter(([key]) => key !== "isPrivate")) },
      { new: true, upsert: true, runValidators: true }
    );
    res.json({ isPrivate: input.isPrivate, usage });
  }));
  router.post("/usage/heartbeat", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const seconds = z.number().int().min(0).max(300).parse(req.body.seconds);
    const date = new Date().toISOString().slice(0, 10);
    const usage = await UsageSummary.findOneAndUpdate(
      { user: req.userId, date },
      { $inc: { seconds } },
      { new: true, upsert: true, runValidators: true }
    );
    res.json({ seconds: usage.seconds });
  }));
  router.post("/saved/:id", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, "Invalid post id.");
    const post = await Post.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus });
    if (!post) throw new HttpError(404, "Post not found.");
    await assertVisible(req.userId!, post.author.toString(), Boolean((await User.findById(post.author).select("isPrivate"))?.isPrivate));
    const saved = await SavedPost.findOne({ user: req.userId, post: post._id, kind: "post-save" });
    if (saved) {
      await saved.deleteOne();
      return res.json({ saved: false });
    }
    await SavedPost.create({ user: req.userId, post: post._id, kind: "post-save" });
    res.json({ saved: true });
  }));
  router.get("/saved", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
    const saved = await SavedPost.find({ user: req.userId, kind: "post-save", targetModel: "Post" }).sort({ createdAt: -1 }).limit(60)
      .populate({
        path: "post",
        match: { moderationStatus: visibleModerationStatus },
        populate: { path: "author", select: "username name avatar isPrivate" }
      });
    const visible = [];
    for (const item of saved) {
      const post = item.post as unknown as { author?: { _id: mongoose.Types.ObjectId; isPrivate: boolean } } | null;
      if (!post?.author) continue;
      try {
        await assertVisible(req.userId!, post.author._id.toString(), post.author.isPrivate);
        visible.push(item.post);
      } catch {
        continue;
      }
    }
    res.json({ posts: visible });
  }));
}

interface ModeratedContent {
  text: string;
  mediaUrl?: string;
}

async function loadModeratedContent(type: ModerationTargetType, ids: mongoose.Types.ObjectId[]): Promise<Map<string, ModeratedContent>> {
  switch (type) {
    case "post": {
      const documents = await Post.find({ _id: { $in: ids } }).select("_id caption image");
      return new Map(documents.map((document): [string, ModeratedContent] => [document._id.toString(), { text: document.caption, mediaUrl: document.image }]));
    }
    case "comment": {
      const documents = await Comment.find({ _id: { $in: ids } }).select("_id text");
      return new Map(documents.map((document): [string, ModeratedContent] => [document._id.toString(), { text: document.text }]));
    }
    case "story": {
      const documents = await Story.find({ _id: { $in: ids } }).select("_id caption mediaUrl");
      return new Map(documents.map((document): [string, ModeratedContent] => [document._id.toString(), { text: document.caption, mediaUrl: document.mediaUrl }]));
    }
    case "story-reaction": {
      const documents = await StoryReaction.find({ _id: { $in: ids } }).select("_id text emoji");
      return new Map(documents.map((document): [string, ModeratedContent] => [document._id.toString(), { text: document.text || document.emoji }]));
    }
    case "reel": {
      const documents = await Reel.find({ _id: { $in: ids } }).select("_id caption videoUrl");
      return new Map(documents.map((document): [string, ModeratedContent] => [document._id.toString(), { text: document.caption, mediaUrl: document.videoUrl }]));
    }
    case "message": {
      const documents = await Message.find({ _id: { $in: ids } }).select("_id text");
      return new Map(documents.map((document): [string, ModeratedContent] => [document._id.toString(), { text: document.text }]));
    }
  }
}

async function updateModeratedContent(type: ModerationTargetType, id: mongoose.Types.ObjectId, status: "approved" | "rejected") {
  switch (type) {
    case "post": return Post.updateOne({ _id: id, moderationStatus: "pending" }, { $set: { moderationStatus: status } });
    case "comment": return Comment.updateOne({ _id: id, moderationStatus: "pending" }, { $set: { moderationStatus: status } });
    case "story": return Story.updateOne({ _id: id, moderationStatus: "pending" }, { $set: { moderationStatus: status } });
    case "story-reaction": return StoryReaction.updateOne({ _id: id, moderationStatus: "pending" }, { $set: { moderationStatus: status } });
    case "reel": return Reel.updateOne({ _id: id, moderationStatus: "pending" }, { $set: { moderationStatus: status } });
    case "message": return Message.updateOne({ _id: id, moderationStatus: "pending" }, { $set: { moderationStatus: status } });
  }
}

async function notifyApprovedContent(type: ModerationTargetType, id: mongoose.Types.ObjectId, io: SocketServer) {
  if (type === "comment") {
    const comment = await Comment.findById(id).populate<{ post: { _id: mongoose.Types.ObjectId; author: mongoose.Types.ObjectId } }>("post", "author");
    if (!comment) return;
    await Post.updateOne({ _id: comment.post._id }, { $inc: { commentsCount: 1 } });
    await notify(io, {
      recipient: comment.post.author.toString(),
      actor: comment.author.toString(),
      kind: "comment",
      targetId: comment.post._id,
      message: "commented on your post."
    });
  } else if (type === "story-reaction") {
    const reaction = await StoryReaction.findById(id).populate<{ story: { _id: mongoose.Types.ObjectId; author: mongoose.Types.ObjectId } }>("story", "author");
    if (!reaction) return;
    await notify(io, {
      recipient: reaction.story.author.toString(),
      actor: reaction.sender.toString(),
      kind: "story_reply",
      targetId: reaction.story._id,
      message: reaction.text
        ? `replied to your story: “${reaction.text.slice(0, 120)}”`
        : `reacted ${reaction.emoji} to your story.`
    });
  } else if (type === "message") {
    const message = await Message.findById(id).populate<{ sender: { _id: mongoose.Types.ObjectId } }>("sender", "username name avatar");
    if (!message) return;
    const conversation = await Conversation.findById(message.conversation);
    if (!conversation) return;
    const members = conversation.members as unknown as mongoose.Types.ObjectId[];
    const peerId = members.find((member) => member.toString() !== message.sender._id.toString());
    if (!peerId) return;
    conversation.lastMessage = message._id;
    conversation.lastMessageAt = message.createdAt;
    await conversation.save();
    io?.to(`conversation:${conversation._id}`).emit("message:new", message);
    await notify(io, {
      recipient: peerId.toString(),
      actor: message.sender._id.toString(),
      kind: "message",
      targetId: conversation._id,
      message: message.text || "Sent an attachment."
    });
    emitToUser(io, peerId.toString(), "conversation:updated", { conversationId: conversation._id, senderId: message.sender._id });
  }
}

function admin(router: Router, getSocket: () => SocketServer) {
  router.use("/admin", requireAuth, asyncRoute(async (req: AuthRequest, _res: Response, next) => {
    const user = await User.findById(req.userId).select("role");
    if (user?.role !== "admin") throw new HttpError(403, "Administrator access is required.");
    next();
  }));
  router.get("/admin/overview", asyncRoute(async (_req, res) => {
    const [users, posts, stories, reels, reports, openReports, conversations, pendingModeration] = await Promise.all([
      User.countDocuments(), Post.countDocuments(), Story.countDocuments({ expiresAt: { $gt: new Date() } }),
      Reel.countDocuments(), Report.countDocuments(), Report.countDocuments({ status: "open" }),
      Conversation.countDocuments(), ModerationReview.countDocuments({ status: "pending" })
    ]);
    res.json({ users, posts, stories, reels, reports, openReports, conversations, pendingModeration });
  }));
  router.get("/admin/reports", asyncRoute(async (req, res) => {
    const reports = await Report.find({ status: req.query.status ?? "open" }).sort({ createdAt: -1 }).limit(100)
      .populate("reporter", "username name");
    const reportsWithContent = await Promise.all(reports.map(async (report) => {
      const targetType = z.enum(["user", "post", "reel", "message"]).parse(report.targetType);
      const model = { user: User, post: Post, reel: Reel, message: Message }[targetType];
      const targetContent = await model.findById(report.target).select("username caption text videoUrl image");
      return { ...report.toObject(), targetContent };
    }));
    res.json({ reports: reportsWithContent });
  }));
  router.get("/admin/moderation", asyncRoute(async (_req, res) => {
    const reviews = await ModerationReview.find({ status: "pending" })
      .sort({ createdAt: 1 }).limit(50).populate("author", "username name");
    const items: Array<Record<string, unknown> & { content: ModeratedContent }> = [];
    const order = new Map(reviews.map((review, index) => [review._id.toString(), index]));
    for (const type of ["post", "comment", "story", "story-reaction", "reel", "message"] as const) {
      const matching = reviews.filter((review) => review.targetType === type);
      if (!matching.length) continue;
      const contentById = await loadModeratedContent(type, matching.map((review) => review.targetId));
      for (const review of matching) {
        const content = contentById.get(review.targetId.toString());
        if (content) items.push({ ...review.toObject(), content });
      }
    }
    items.sort((left, right) => (order.get(String(left._id)) ?? 0) - (order.get(String(right._id)) ?? 0));
    res.json({ items });
  }));
  router.patch("/admin/moderation/:id", asyncRoute(async (req: AuthRequest, res) => {
    const status = z.enum(["approved", "rejected"]).parse(req.body.status);
    const review = await ModerationReview.findOneAndUpdate(
      { _id: req.params.id, status: "pending" },
      { $set: { status, reviewer: req.userId, reviewedAt: new Date() } },
      { new: true }
    );
    if (!review) throw new HttpError(404, "Moderation item not found.");

    try {
      const updated = await updateModeratedContent(review.targetType as ModerationTargetType, review.targetId, status);
      if (updated.matchedCount !== 1) throw new HttpError(404, "The original content no longer exists.");
    } catch (error) {
      await ModerationReview.updateOne(
        { _id: review._id, status },
        { $set: { status: "pending", reviewer: null, reviewedAt: null } }
      );
      throw error;
    }

    if (status === "approved") {
      await notifyApprovedContent(review.targetType as ModerationTargetType, review.targetId, getSocket());
    } else {
      const content = (await loadModeratedContent(review.targetType as ModerationTargetType, [review.targetId]))
        .get(review.targetId.toString());
      if (content?.mediaUrl) {
        const mediaPath = new URL(content.mediaUrl, config.CLIENT_ORIGIN).pathname;
        if (mediaPath.startsWith("/uploads/")) {
          const file = path.resolve(mediaDirectory, path.basename(mediaPath));
          if (path.dirname(file) === mediaDirectory) await fs.promises.rm(file, { force: true });
        }
      }
    }
    res.json({ review });
  }));
  router.patch("/admin/reports/:id", asyncRoute(async (req, res) => {
    const status = z.enum(["reviewing", "resolved", "dismissed"]).parse(req.body.status);
    const report = await Report.findByIdAndUpdate(req.params.id, { $set: { status } }, { new: true });
    if (!report) throw new HttpError(404, "Report not found.");
    res.json({ report });
  }));
}

export function registerFeatures(app: Application, getSocket: () => SocketServer, origin: string) {
  const router = Router();
  uploads(router, origin, getSocket);
  messaging(router, getSocket);
  privacyAndNotifications(router);
  admin(router, getSocket);
  app.use("/api", router);
}

export async function createNotification(input: Parameters<typeof notify>[1], io: SocketServer) {
  await notify(io, input);
}
