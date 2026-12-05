import { randomUUID, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import multer from "multer";
import { z } from "zod";
import { config } from "./config.js";
import {
  Comment, Conversation, EmailToken, Follow, Like, LoginHistory, Message, ModerationReview, Notification, Post, Reel, Relationship,
  Report, SavedPost, Session, Story, StoryReaction, StoryView, User
} from "./models.js";
import { asyncRoute, errorHandler, HttpError, requireAuth, type AuthRequest } from "./middleware.js";
import { createNotification, registerFeatures } from "./features.js";
import { checkBullying, checkUploadedText, createModerationReview } from "./moderation.js";
import type { Server } from "socket.io";
import { sendAccountEmail } from "./mailer.js";

const app = express();
let socketServer: Server | null = null;
type DatabaseMode = "atlas" | "local-mongo" | "local-fallback";
let databaseMode: DatabaseMode = "atlas";
export function attachSocketServer(server: Server) {
  socketServer = server;
}
const mediaPath = path.resolve(config.MEDIA_DIR);
fs.mkdirSync(mediaPath, { recursive: true });

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: config.CLIENT_ORIGIN, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use("/uploads", express.static(mediaPath, { maxAge: "1d", immutable: false }));
app.get("/api/health", (_req, res) => res.json({ status: "ok", database: databaseMode }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const passwordSchema = z.string().min(8).max(72).refine((password) => Buffer.byteLength(password, "utf8") <= 72);
const userSchema = z.object({
  username: z.string().trim().min(3).max(24).regex(/^[a-zA-Z0-9._]+$/),
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  name: z.string().trim().min(1).max(60)
});
const profileSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  bio: z.string().trim().max(160).optional(),
  website: z.string().trim().max(200).optional(),
  isPrivate: z.boolean().optional(),
  avatar: z.string().optional()
});
const visibleModerationStatus = { $in: ["approved", null] };

const refreshCookie = {
  httpOnly: true,
  secure: config.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/api/auth",
  maxAge: config.REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000
};

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function publicUser(user: { _id: mongoose.Types.ObjectId; username: string; name: string; bio: string; website: string; avatar: string; isPrivate: boolean; role?: string; isVerified?: boolean }) {
  return {
    id: user._id.toString(),
    username: user.username,
    name: user.name,
    bio: user.bio,
    website: user.website,
    avatar: user.avatar,
    isPrivate: user.isPrivate,
    role: user.role ?? "user",
    isVerified: user.isVerified ?? false
  };
}

async function createSession(userId: string, res: express.Response, recordLogin = false) {
  const jti = randomUUID();
  const refresh = jwt.sign({ sub: userId, jti }, config.JWT_REFRESH_SECRET, { expiresIn: `${config.REFRESH_TOKEN_DAYS}d` });
  const session = await Session.create({
    user: userId,
    tokenHash: hashToken(refresh),
    expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_DAYS * 86400000)
  });
  if (recordLogin) {
    try {
      await LoginHistory.create({ userId });
    } catch (error) {
      await session.deleteOne();
      throw error;
    }
  }
  res.cookie("pixora_refresh", refresh, refreshCookie);
  return jwt.sign({ sub: userId }, config.JWT_ACCESS_SECRET, { expiresIn: config.ACCESS_TOKEN_TTL as jwt.SignOptions["expiresIn"] });
}

const auth = express.Router();
auth.post("/register", authLimiter, asyncRoute(async (req, res) => {
  const input = userSchema.parse(req.body);
  const user = await User.create({
    username: input.username.toLowerCase(),
    email: input.email.toLowerCase(),
    passwordHash: await bcrypt.hash(input.password, 12),
    name: input.name
  });
  const accessToken = await createSession(user._id.toString(), res);
  res.status(201).json({ accessToken, user: publicUser(user) });
}));
auth.post("/login", authLimiter, asyncRoute(async (req, res) => {
  const input = z.object({
    identifier: z.string().trim().min(1).max(254).optional(),
    email: z.string().trim().min(1).max(254).optional(),
    password: z.string().min(1)
  }).refine((value) => Boolean(value.identifier || value.email), {
    path: ["identifier"],
    message: "Enter an email address or username."
  }).parse(req.body);
  const identifier = (input.identifier ?? input.email ?? "").toLowerCase();
  const user = await User.findOne({
    $or: [{ email: identifier }, { username: identifier }]
  }).select("+passwordHash");
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new HttpError(401, "Email or password is incorrect.");
  }
  const accessToken = await createSession(user._id.toString(), res, true);
  res.json({ accessToken, user: publicUser(user) });
}));
auth.get("/login-history", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const entries = await LoginHistory.find({ userId: req.userId }).sort({ createdAt: -1 }).limit(50).select("userId createdAt");
  res.json({
    loginHistory: entries.map((entry) => ({
      id: entry._id.toString(),
      userId: entry.userId.toString(),
      loggedInAt: entry.createdAt.toISOString()
    }))
  });
}));
auth.post("/forgot-password", authLimiter, asyncRoute(async (req, res) => {
  const email = z.string().email().parse(req.body.email).toLowerCase();
  const user = await User.findOne({ email }).select("_id email");
  if (user) {
    const token = randomBytes(32).toString("base64url");
    await EmailToken.deleteMany({ user: user._id, kind: "reset-password" });
    await EmailToken.create({
      user: user._id,
      tokenHash: hashToken(token),
      kind: "reset-password",
      expiresAt: new Date(Date.now() + 30 * 60 * 1000)
    });
    await sendAccountEmail(user.email, "Reset your Pixora password", `Use this link within 30 minutes to reset your password:\n\n${config.CLIENT_ORIGIN}/?reset=${encodeURIComponent(token)}\n\nIf you did not request this, you can ignore this message.`);
  }
  res.json({ message: "If an account exists for that email, a reset link has been sent." });
}));
auth.post("/reset-password", authLimiter, asyncRoute(async (req, res) => {
  const input = z.object({ token: z.string().min(20), password: passwordSchema }).parse(req.body);
  const token = await EmailToken.findOne({ tokenHash: hashToken(input.token), kind: "reset-password", expiresAt: { $gt: new Date() } });
  if (!token) throw new HttpError(400, "This password reset link is invalid or has expired.");
  await User.updateOne({ _id: token.user }, { $set: { passwordHash: await bcrypt.hash(input.password, 12) } });
  await Promise.all([
    EmailToken.deleteMany({ user: token.user }),
    Session.deleteMany({ user: token.user })
  ]);
  res.json({ message: "Password updated. Please sign in again." });
}));
auth.post("/email-verification", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const user = await User.findById(req.userId).select("email isVerified");
  if (!user) throw new HttpError(404, "Account not found.");
  if (user.isVerified) return res.json({ message: "Your email is already verified." });
  const token = randomBytes(32).toString("base64url");
  await EmailToken.deleteMany({ user: user._id, kind: "verify-email" });
  await EmailToken.create({
    user: user._id,
    tokenHash: hashToken(token),
    kind: "verify-email",
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
  });
  await sendAccountEmail(user.email, "Verify your Pixora email", `Verify your account within 24 hours:\n\n${config.CLIENT_ORIGIN}/?verify=${encodeURIComponent(token)}`);
  res.json({ message: "We sent you a verification link." });
}));
auth.post("/verify-email", asyncRoute(async (req, res) => {
  const tokenValue = z.string().min(20).parse(req.body.token);
  const token = await EmailToken.findOne({ tokenHash: hashToken(tokenValue), kind: "verify-email", expiresAt: { $gt: new Date() } });
  if (!token) throw new HttpError(400, "This verification link is invalid or has expired.");
  await User.updateOne({ _id: token.user }, { $set: { isVerified: true } });
  await EmailToken.deleteMany({ user: token.user, kind: "verify-email" });
  res.json({ message: "Email verified. Thanks for being here." });
}));
auth.patch("/password", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const input = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }).parse(req.body);
  const user = await User.findById(req.userId).select("+passwordHash");
  if (!user || !(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
    throw new HttpError(401, "Your current password is incorrect.");
  }
  user.passwordHash = await bcrypt.hash(input.newPassword, 12);
  await user.save();
  await Session.deleteMany({ user: user._id });
  const accessToken = await createSession(user._id.toString(), res);
  res.json({ accessToken, user: publicUser(user) });
}));
auth.post("/refresh", asyncRoute(async (req, res) => {
  const token = req.cookies.pixora_refresh as string | undefined;
  if (!token) throw new HttpError(401, "Please sign in to continue.");
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.JWT_REFRESH_SECRET) as jwt.JwtPayload;
  } catch {
    throw new HttpError(401, "Your session has expired. Please sign in again.");
  }
  if (typeof payload.sub !== "string") throw new HttpError(401, "Invalid session.");
  const session = await Session.findOne({ user: payload.sub, tokenHash: hashToken(token) });
  if (!session) throw new HttpError(401, "This session is no longer active.");
  await session.deleteOne();
  const user = await User.findById(payload.sub);
  if (!user) throw new HttpError(401, "Account no longer exists.");
  const accessToken = await createSession(user._id.toString(), res);
  res.json({ accessToken, user: publicUser(user) });
}));
auth.post("/logout", asyncRoute(async (req, res) => {
  const token = req.cookies.pixora_refresh as string | undefined;
  if (token) await Session.deleteOne({ tokenHash: hashToken(token) });
  res.clearCookie("pixora_refresh", { ...refreshCookie, maxAge: undefined });
  res.status(204).end();
}));
auth.get("/me", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const user = await User.findById(req.userId);
  if (!user) throw new HttpError(404, "Account not found.");
  res.json({ user: publicUser(user) });
}));
auth.delete("/account", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const userId = new mongoose.Types.ObjectId(req.userId);
  const [posts, stories, reels, conversations] = await Promise.all([
    Post.find({ author: userId }).select("_id image"),
    Story.find({ author: userId }).select("_id mediaUrl"),
    Reel.find({ author: userId }).select("_id videoUrl"),
    Conversation.find({ members: userId }).select("_id")
  ]);
  const postIds = posts.map((post) => post._id);
  const storyIds = stories.map((story) => story._id);
  const reelIds = reels.map((reel) => reel._id);
  const conversationIds = conversations.map((conversation) => conversation._id);

  await Promise.all([
    Comment.deleteMany({ $or: [{ author: userId }, { post: { $in: postIds } }] }),
    Like.deleteMany({ $or: [{ user: userId }, { post: { $in: postIds } }] }),
    Follow.deleteMany({ $or: [{ follower: userId }, { following: userId }] }),
    StoryView.deleteMany({ $or: [{ viewer: userId }, { story: { $in: storyIds } }] }),
    StoryReaction.deleteMany({ $or: [{ sender: userId }, { story: { $in: storyIds } }] }),
    ModerationReview.deleteMany({ author: userId }),
    EmailToken.deleteMany({ user: userId }),
    LoginHistory.deleteMany({ userId }),
    Message.deleteMany({ $or: [{ sender: userId }, { conversation: { $in: conversationIds } }] }),
    Conversation.deleteMany({ members: userId }),
    Notification.deleteMany({ $or: [{ recipient: userId }, { actor: userId }] }),
    Relationship.deleteMany({ $or: [{ owner: userId }, { target: userId }] }),
    SavedPost.deleteMany({ $or: [{ user: userId }, { post: { $in: [...postIds, ...reelIds] } }] }),
    Report.deleteMany({ $or: [{ reporter: userId }, { target: userId }] }),
    Story.deleteMany({ author: userId }),
    Reel.deleteMany({ author: userId }),
    Post.deleteMany({ author: userId }),
    Session.deleteMany({ user: userId }),
    User.deleteOne({ _id: userId })
  ]);

  const mediaUrls = [
    ...posts.map((post) => post.image),
    ...stories.map((story) => story.mediaUrl),
    ...reels.map((reel) => reel.videoUrl)
  ];
  await Promise.all(mediaUrls.map(async (url) => {
    const name = path.basename(url);
    const file = path.resolve(mediaPath, name);
    if (path.dirname(file) === mediaPath) await fs.promises.rm(file, { force: true });
  }));
  res.clearCookie("pixora_refresh", { ...refreshCookie, maxAge: undefined });
  res.status(204).end();
}));
app.use("/api/auth", auth);

const profileUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, mediaPath),
    filename: (_req, file, callback) => {
      const extension = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif"
      }[file.mimetype] ?? ".img";
      callback(null, `avatar-${randomUUID()}${extension}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
      return callback(new HttpError(415, "Choose a JPG, PNG, GIF or WebP image."));
    }
    callback(null, true);
  }
});

const users = express.Router();
users.patch("/me", requireAuth, profileUpload.single("avatar"), asyncRoute(async (req: AuthRequest, res) => {
  const body = {
    ...req.body,
    isPrivate: req.body.isPrivate === "true" ? true : req.body.isPrivate === "false" ? false : req.body.isPrivate
  };
  const updates = profileSchema.parse(body);
  if (req.file) updates.avatar = `/uploads/${req.file.filename}`;
  const existing = await User.findById(req.userId).select("avatar");
  const user = await User.findByIdAndUpdate(req.userId, { $set: updates }, { new: true, runValidators: true });
  if (!user) throw new HttpError(404, "Account not found.");
  if (req.file && existing?.avatar?.startsWith("/uploads/")) {
    const oldFile = path.resolve(mediaPath, path.basename(existing.avatar));
    if (path.dirname(oldFile) === mediaPath) await fs.promises.rm(oldFile, { force: true });
  }
  res.json({ user: publicUser(user) });
}));
users.get("/suggested", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const following = await Follow.find({ follower: req.userId }).distinct("following");
  const blocked = await Relationship.find({
    kind: "block",
    $or: [{ owner: req.userId }, { target: req.userId }]
  });
  const excludedIds = blocked.map((item) => item.owner.toString() === req.userId ? item.target : item.owner);
  const usersList = await User.find({ _id: { $ne: req.userId, $nin: [...following, ...excludedIds] } })
    .select("username name bio avatar isPrivate")
    .sort({ createdAt: -1 }).limit(8);
  res.json({ users: usersList.map(publicUser) });
}));
users.get("/follow-requests", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const requests = await Follow.find({ following: req.userId, status: "pending" })
    .populate("follower", "username name avatar");
  res.json({ requests: requests.map((follow) => ({
    id: follow._id.toString(),
    user: follow.follower
  })) });
}));
users.get("/:username/:list", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const list = z.enum(["followers", "following"]).parse(req.params.list);
  const profile = await User.findOne({ username: req.params.username.toLowerCase() }).select("_id isPrivate");
  if (!profile) throw new HttpError(404, "Profile not found.");
  if (await Relationship.exists({
    kind: "block",
    $or: [{ owner: req.userId, target: profile._id }, { owner: profile._id, target: req.userId }]
  })) throw new HttpError(404, "Profile not found.");
  if (profile.isPrivate && profile._id.toString() !== req.userId) {
    const accepted = await Follow.exists({ follower: req.userId, following: profile._id, status: "accepted" });
    if (!accepted) throw new HttpError(403, "Follow this private account to view its community.");
  }
  const relationships = list === "followers"
    ? await Follow.find({ following: profile._id, status: "accepted" }).sort({ createdAt: -1 }).limit(200).populate("follower", "username name bio avatar isPrivate")
    : await Follow.find({ follower: profile._id, status: "accepted" }).sort({ createdAt: -1 }).limit(200).populate("following", "username name bio avatar isPrivate");
  const people = relationships.map((item) => list === "followers" ? item.follower : item.following);
  res.json({ users: people.map((person) => publicUser(person)) });
}));
users.post("/follow-requests/:id", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const action = z.object({ action: z.enum(["accept", "decline"]) }).parse(req.body).action;
  const request = await Follow.findOne({ _id: req.params.id, following: req.userId, status: "pending" });
  if (!request) throw new HttpError(404, "Follow request not found.");
  if (action === "accept") {
    request.status = "accepted";
    await request.save();
    await createNotification({
      recipient: request.follower.toString(),
      actor: req.userId!,
      kind: "follow",
      message: "accepted your follow request."
    }, socketServer);
  } else {
    await request.deleteOne();
  }
  res.json({ status: action === "accept" ? "accepted" : "declined" });
}));
users.get("/:username", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const user = await User.findOne({ username: req.params.username.toLowerCase() }).select("username name bio website avatar isPrivate");
  if (!user) throw new HttpError(404, "Profile not found.");
  if (await Relationship.exists({
    kind: "block",
    $or: [{ owner: req.userId, target: user._id }, { owner: user._id, target: req.userId }]
  })) throw new HttpError(404, "Profile not found.");
  const [followersCount, followingCount, postsCount, reelsCount, relation] = await Promise.all([
    Follow.countDocuments({ following: user._id, status: "accepted" }),
    Follow.countDocuments({ follower: user._id, status: "accepted" }),
    Post.countDocuments({ author: user._id, moderationStatus: visibleModerationStatus }),
    Reel.countDocuments({ author: user._id, moderationStatus: visibleModerationStatus }),
    req.userId ? Follow.findOne({ follower: req.userId, following: user._id }) : null
  ]);
  const isOwner = req.userId === user._id.toString();
  const canView = !user.isPrivate || isOwner || relation?.status === "accepted";
  const posts = canView ? await Post.find({ author: user._id, moderationStatus: visibleModerationStatus }).sort({ createdAt: -1 }).limit(30)
    .populate("author", "username name avatar") : [];
  const reels = canView ? await Reel.find({ author: user._id, moderationStatus: visibleModerationStatus }).sort({ createdAt: -1 }).limit(30)
    .populate("author", "username name avatar") : [];
  res.json({
    user: publicUser(user),
    stats: { followers: followersCount, following: followingCount, posts: postsCount, reels: reelsCount },
    followStatus: isOwner ? "self" : relation?.status ?? "none",
    posts,
    reels
  });
}));
users.post("/:id/follow", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  if (req.params.id === req.userId) throw new HttpError(400, "You cannot follow yourself.");
  const target = await User.findById(req.params.id);
  if (!target) throw new HttpError(404, "Profile not found.");
  if (await Relationship.exists({
    kind: "block",
    $or: [{ owner: req.userId, target: target._id }, { owner: target._id, target: req.userId }]
  })) throw new HttpError(404, "Profile not found.");
  const existing = await Follow.findOne({ follower: req.userId, following: target._id });
  if (existing) {
    await existing.deleteOne();
    return res.json({ status: "none" });
  }
  const status = target.isPrivate ? "pending" : "accepted";
  await Follow.create({ follower: req.userId, following: target._id, status });
  await createNotification({
    recipient: target._id.toString(),
    actor: req.userId!,
    kind: status === "pending" ? "follow_request" : "follow",
    message: status === "pending" ? "sent you a follow request." : "started following you."
  }, socketServer);
  res.status(201).json({ status });
}));
app.use("/api/users", users);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, mediaPath),
    filename: (_req, file, callback) => {
      const extension = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif"
      }[file.mimetype] ?? ".img";
      callback(null, `${randomUUID()}${extension}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
      return callback(new HttpError(415, "Choose a JPG, PNG, GIF or WebP image."));
    }
    callback(null, true);
  }
});

const posts = express.Router();
posts.get("/", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const mode = req.query.mode === "discover" ? "discover" : "following";
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined;
  const limit = Math.min(Math.max(Number(req.query.limit) || 12, 1), 30);
  let authorIds: mongoose.Types.ObjectId[] | null = null;
  if (mode === "following") {
    const followedIds = await Follow.find({ follower: req.userId, status: "accepted" }).distinct("following");
    authorIds = [new mongoose.Types.ObjectId(req.userId), ...followedIds];
  }
  const filter: Record<string, unknown> = { moderationStatus: visibleModerationStatus };
  const blocked = await Relationship.find({
    kind: "block",
    $or: [{ owner: req.userId }, { target: req.userId }]
  });
  const excludedIds = blocked.map((item) =>
    item.owner.toString() === req.userId ? item.target : item.owner
  );
  const mutedIds = await Relationship.find({ owner: req.userId, kind: "mute" }).distinct("target");
  if (authorIds) filter.author = { $in: authorIds };
  else filter.author = { $in: await User.find({ isPrivate: false }).distinct("_id") };
  filter.author = { ...(filter.author as object), $nin: [...excludedIds, ...mutedIds] };
  if (cursor) {
    if (!mongoose.isValidObjectId(cursor)) throw new HttpError(400, "Invalid feed cursor.");
    const cursorPost = await Post.findOne({ _id: cursor, moderationStatus: visibleModerationStatus }).select("createdAt");
    if (cursorPost) filter.$or = [
      { createdAt: { $lt: cursorPost.createdAt } },
      { createdAt: cursorPost.createdAt, _id: { $lt: cursorPost._id } }
    ];
  }
  const results = await Post.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1)
    .populate("author", "username name avatar");
  const hasMore = results.length > limit;
  const page = results.slice(0, limit);
  const ids = page.map((post) => post._id);
  const likedIds = await Like.find({ user: req.userId, post: { $in: ids } }).distinct("post");
  const likedSet = new Set(likedIds.map((id) => id.toString()));
  res.json({
    posts: page.map((post) => ({ ...post.toObject(), likedByMe: likedSet.has(post._id.toString()) })),
    nextCursor: hasMore ? page[page.length - 1]?._id.toString() ?? null : null
  });
}));
posts.post("/", requireAuth, upload.single("image"), asyncRoute(async (req: AuthRequest, res) => {
  if (!req.file) throw new HttpError(400, "Choose an image to publish.");
  const caption = z.string().trim().max(2200).parse(req.body.caption ?? "");
  const hashtags = Array.from(new Set((caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.slice(1).toLowerCase())));
  const moderation = await checkUploadedText(caption, req.file.path);
  const post = await Post.create({
    author: req.userId,
    caption,
    image: `/uploads/${req.file.filename}`,
    hashtags,
    moderationStatus: moderation.flagged ? "pending" : "approved"
  });
  if (moderation.flagged) {
    await createModerationReview({
      targetType: "post",
      targetId: post._id.toString(),
      author: req.userId!,
      categories: moderation.categories,
      scores: moderation.scores
    }, async () => {
      await post.deleteOne();
      await fs.promises.rm(req.file!.path, { force: true });
    });
  }
  await post.populate("author", "username name avatar");
  res.status(201).json({
    post: { ...post.toObject(), likedByMe: false },
    pendingReview: moderation.flagged
  });
}));
posts.patch("/:id", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const caption = z.string().trim().max(2200).parse(req.body.caption);
  const post = await Post.findOne({ _id: req.params.id, author: req.userId, moderationStatus: visibleModerationStatus });
  if (!post) throw new HttpError(404, "Post not found.");
  const moderation = await checkBullying(caption);
  const previous = {
    caption: post.caption,
    hashtags: post.hashtags,
    moderationStatus: post.moderationStatus
  };
  post.caption = caption;
  post.hashtags = Array.from(new Set((caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.slice(1).toLowerCase())));
  post.moderationStatus = moderation.flagged ? "pending" : "approved";
  await post.save();
  if (moderation.flagged) {
    await createModerationReview({
      targetType: "post",
      targetId: post._id.toString(),
      author: req.userId!,
      categories: moderation.categories,
      scores: moderation.scores
    }, async () => {
      post.caption = previous.caption;
      post.hashtags = previous.hashtags;
      post.moderationStatus = previous.moderationStatus;
      await post.save();
    });
  }
  await post.populate("author", "username name avatar");
  res.json({ post, pendingReview: moderation.flagged });
}));
posts.delete("/:id", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const post = await Post.findOneAndDelete({ _id: req.params.id, author: req.userId });
  if (!post) throw new HttpError(404, "Post not found.");
  await Promise.all([
    Comment.deleteMany({ post: post._id }),
    Like.deleteMany({ post: post._id }),
    SavedPost.deleteMany({ post: post._id })
  ]);
  const file = path.resolve(mediaPath, path.basename(post.image));
  if (path.dirname(file) === mediaPath) await fs.promises.rm(file, { force: true });
  res.status(204).end();
}));
posts.post("/:id/like", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const post = await Post.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus }).populate<{ author: { isPrivate: boolean; _id: mongoose.Types.ObjectId } }>("author", "isPrivate");
  if (!post) throw new HttpError(404, "Post not found.");
  if (await Relationship.exists({
    kind: "block",
    $or: [{ owner: req.userId, target: post.author._id }, { owner: post.author._id, target: req.userId }]
  })) throw new HttpError(404, "Post not found.");
  if (post.author.isPrivate && post.author._id.toString() !== req.userId) {
    const access = await Follow.exists({ follower: req.userId, following: post.author._id, status: "accepted" });
    if (!access) throw new HttpError(403, "Follow this private account to interact with its posts.");
  }
  const existing = await Like.findOne({ post: post._id, user: req.userId });
  if (existing) {
    await existing.deleteOne();
    await Post.updateOne({ _id: post._id }, { $inc: { likesCount: -1 } });
    return res.json({ liked: false });
  }
  await Like.create({ post: post._id, user: req.userId });
  await Post.updateOne({ _id: post._id }, { $inc: { likesCount: 1 } });
  await createNotification({
    recipient: post.author._id.toString(),
    actor: req.userId!,
    kind: "like",
    targetId: post._id,
    message: "liked your post."
  }, socketServer);
  res.json({ liked: true });
}));
posts.get("/:id/comments", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const post = await Post.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus }).populate<{ author: { _id: mongoose.Types.ObjectId; isPrivate: boolean } }>("author", "isPrivate");
  if (!post) throw new HttpError(404, "Post not found.");
  if (await Relationship.exists({
    kind: "block",
    $or: [{ owner: req.userId, target: post.author._id }, { owner: post.author._id, target: req.userId }]
  })) throw new HttpError(404, "Post not found.");
  if (post.author.isPrivate) {
    const access = req.userId === post.author._id.toString() || await Follow.exists({
      follower: req.userId, following: post.author._id, status: "accepted"
    });
    if (!access) throw new HttpError(403, "This account is private.");
  }
  const comments = await Comment.find({ post: post._id, moderationStatus: visibleModerationStatus }).sort({ createdAt: 1 }).limit(100)
    .populate("author", "username name avatar");
  res.json({ comments });
}));
posts.post("/:id/comments", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const text = z.string().trim().min(1).max(1000).parse(req.body.text);
  const post = await Post.findOne({ _id: req.params.id, moderationStatus: visibleModerationStatus }).populate<{ author: { _id: mongoose.Types.ObjectId; isPrivate: boolean } }>("author", "isPrivate");
  if (!post) throw new HttpError(404, "Post not found.");
  if (await Relationship.exists({
    kind: "block",
    $or: [{ owner: req.userId, target: post.author._id }, { owner: post.author._id, target: req.userId }]
  })) throw new HttpError(404, "Post not found.");
  if (post.author.isPrivate && post.author._id.toString() !== req.userId) {
    const access = await Follow.exists({ follower: req.userId, following: post.author._id, status: "accepted" });
    if (!access) throw new HttpError(403, "Follow this private account to interact with its posts.");
  }
  const moderation = await checkBullying(text);
  const comment = await Comment.create({
    post: post._id,
    author: req.userId,
    text,
    moderationStatus: moderation.flagged ? "pending" : "approved"
  });
  if (moderation.flagged) {
    await createModerationReview({
      targetType: "comment",
      targetId: comment._id.toString(),
      author: req.userId!,
      categories: moderation.categories,
      scores: moderation.scores
    }, async () => {
      await comment.deleteOne();
    });
  }
  await comment.populate("author", "username name avatar");
  if (!moderation.flagged) {
    await Post.updateOne({ _id: post._id }, { $inc: { commentsCount: 1 } });
    await createNotification({
      recipient: post.author._id.toString(),
      actor: req.userId!,
      kind: "comment",
      targetId: post._id,
      message: "commented on your post."
    }, socketServer);
  }
  res.status(201).json({ comment, pendingReview: moderation.flagged });
}));
app.use("/api/posts", posts);

const search = express.Router();
search.get("/", requireAuth, asyncRoute(async (req: AuthRequest, res) => {
  const query = z.string().trim().min(1).max(80).parse(req.query.q).replace(/^#/, "");
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = new RegExp(escaped, "i");
  const blocked = await Relationship.find({
    kind: "block",
    $or: [{ owner: req.userId }, { target: req.userId }]
  });
  const excludedIds = blocked.map((item) => item.owner.toString() === req.userId ? item.target : item.owner);
  const usersResult = await User.find({
    _id: { $ne: req.userId, $nin: excludedIds },
    $or: [{ username: expression }, { name: expression }]
  }).select("username name bio avatar isPrivate").limit(8);
  const mutedIds = await Relationship.find({ owner: req.userId, kind: "mute" }).distinct("target");
  const publicUserIds = await User.find({
    isPrivate: false,
    _id: { $nin: [...excludedIds, ...mutedIds] }
  }).distinct("_id");
  const postsResult = await Post.find({
    author: { $in: publicUserIds },
    moderationStatus: visibleModerationStatus,
    $or: [{ caption: expression }, { hashtags: expression }]
  }).sort({ createdAt: -1 }).limit(12).populate("author", "username name avatar");
  res.json({ users: usersResult.map(publicUser), posts: postsResult });
}));
app.use("/api/search", search);

registerFeatures(app, () => socketServer, config.CLIENT_ORIGIN);
app.use((req, _res, next) => next(new HttpError(404, `No route for ${req.method} ${req.path}`)));
app.use(errorHandler);

export async function connectDatabase() {
  try {
    await mongoose.connect(config.MONGODB_URI, {
      ...(config.MONGODB_DB_NAME ? { dbName: config.MONGODB_DB_NAME } : {}),
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000
    });
    const hostname = new URL(config.MONGODB_URI).hostname;
    databaseMode = ["localhost", "127.0.0.1", "::1"].includes(hostname) ? "local-mongo" : "atlas";
    return { mode: databaseMode, stop: async () => undefined };
  } catch (connectionError) {
    if (connectionError instanceof Error && /authentication failed|bad auth|not authorized/i.test(connectionError.message)) {
      throw connectionError;
    }
    const hostname = new URL(config.MONGODB_URI).hostname;
    const isLocalMongo = ["localhost", "127.0.0.1", "::1"].includes(hostname);
    if (!config.LOCAL_DATABASE_FALLBACK || config.NODE_ENV === "production" || !isLocalMongo) throw connectionError;
    await mongoose.disconnect();
    const localPath = path.resolve(config.LOCAL_DATABASE_PATH);
    fs.mkdirSync(localPath, { recursive: true });
    const { MongoMemoryServer } = await import("mongodb-memory-server-core");
    const localDatabase = await MongoMemoryServer.create({
      instance: { dbPath: localPath, dbName: config.LOCAL_DATABASE_NAME, storageEngine: "wiredTiger" }
    });
    await mongoose.connect(localDatabase.getUri(config.LOCAL_DATABASE_NAME), { serverSelectionTimeoutMS: 8000 });
    databaseMode = "local-fallback";
    console.warn("The configured local MongoDB is unreachable. Pixora is using a persistent local development database; these records are not in Atlas.");
    return { mode: "local-fallback" as const, stop: async () => localDatabase.stop() };
  }
}

export default app;
