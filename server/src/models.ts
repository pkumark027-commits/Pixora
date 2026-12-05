import mongoose, { Schema, type InferSchemaType } from "mongoose";

const userSchema = new Schema({
  username: { type: String, required: true, unique: true, lowercase: true, trim: true, minlength: 3, maxlength: 24 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  bio: { type: String, default: "", maxlength: 160 },
  website: { type: String, default: "", maxlength: 200 },
  avatar: { type: String, default: "" },
  isPrivate: { type: Boolean, default: false },
  isVerified: { type: Boolean, default: false },
  role: { type: String, enum: ["user", "admin"], default: "user" }
}, { timestamps: true });

const sessionSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { timestamps: true });

const loginHistorySchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });
loginHistorySchema.index({ userId: 1, createdAt: -1 });

const emailTokenSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  kind: { type: String, enum: ["verify-email", "reset-password"], required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { timestamps: true });

const postSchema = new Schema({
  author: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  caption: { type: String, default: "", maxlength: 2200 },
  moderationStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "approved", index: true },
  image: { type: String, required: true },
  mediaType: { type: String, enum: ["image", "video"], default: "image" },
  hashtags: [{ type: String, lowercase: true }],
  likesCount: { type: Number, default: 0 },
  commentsCount: { type: Number, default: 0 }
}, { timestamps: true });
postSchema.index({ createdAt: -1, _id: -1 });
postSchema.index({ author: 1, createdAt: -1 });
postSchema.index({ hashtags: 1, createdAt: -1 });

const commentSchema = new Schema({
  post: { type: Schema.Types.ObjectId, ref: "Post", required: true, index: true },
  author: { type: Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, required: true, maxlength: 1000 },
  moderationStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "approved", index: true }
}, { timestamps: true });
commentSchema.index({ post: 1, createdAt: 1 });

const likeSchema = new Schema({
  post: { type: Schema.Types.ObjectId, ref: "Post", required: true },
  user: { type: Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });
likeSchema.index({ post: 1, user: 1 }, { unique: true });

const followSchema = new Schema({
  follower: { type: Schema.Types.ObjectId, ref: "User", required: true },
  following: { type: Schema.Types.ObjectId, ref: "User", required: true },
  status: { type: String, enum: ["pending", "accepted"], required: true }
}, { timestamps: true });
followSchema.index({ follower: 1, following: 1 }, { unique: true });
followSchema.index({ following: 1, status: 1 });

const storySchema = new Schema({
  author: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  mediaUrl: { type: String, required: true },
  mediaType: { type: String, enum: ["image", "video"], required: true },
  caption: { type: String, default: "", maxlength: 500 },
  moderationStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "approved", index: true },
  audience: { type: String, enum: ["followers", "public"], default: "followers" },
  expiresAt: { type: Date, required: true, index: { expires: 0 } }
}, { timestamps: true });
storySchema.index({ author: 1, expiresAt: 1 });

const storyViewSchema = new Schema({
  story: { type: Schema.Types.ObjectId, ref: "Story", required: true },
  viewer: { type: Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });
storyViewSchema.index({ story: 1, viewer: 1 }, { unique: true });

const storyReactionSchema = new Schema({
  story: { type: Schema.Types.ObjectId, ref: "Story", required: true, index: true },
  sender: { type: Schema.Types.ObjectId, ref: "User", required: true },
  emoji: { type: String, default: "" },
  text: { type: String, default: "", maxlength: 500 },
  moderationStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "approved", index: true }
}, { timestamps: true });

const reelSchema = new Schema({
  author: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  videoUrl: { type: String, required: true },
  caption: { type: String, default: "", maxlength: 2200 },
  moderationStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "approved", index: true },
  hashtags: [{ type: String, lowercase: true }],
  viewsCount: { type: Number, default: 0 },
  likesCount: { type: Number, default: 0 }
}, { timestamps: true });
reelSchema.index({ createdAt: -1, _id: -1 });
reelSchema.index({ author: 1, createdAt: -1 });
reelSchema.index({ hashtags: 1, createdAt: -1 });

const notificationSchema = new Schema({
  recipient: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  actor: { type: Schema.Types.ObjectId, ref: "User", required: true },
  kind: { type: String, enum: ["follow", "follow_request", "like", "comment", "story_reply", "message", "mention"], required: true },
  targetId: { type: Schema.Types.ObjectId },
  message: { type: String, required: true, maxlength: 240 },
  readAt: { type: Date, default: null }
}, { timestamps: true });
notificationSchema.index({ recipient: 1, createdAt: -1 });

const conversationSchema = new Schema({
  members: [{ type: Schema.Types.ObjectId, ref: "User", required: true }],
  lastMessage: { type: Schema.Types.ObjectId, ref: "Message", default: null },
  lastMessageAt: { type: Date, default: Date.now }
}, { timestamps: true });
conversationSchema.index({ members: 1, lastMessageAt: -1 });

const messageSchema = new Schema({
  conversation: { type: Schema.Types.ObjectId, ref: "Conversation", required: true, index: true },
  sender: { type: Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, default: "", maxlength: 4000 },
  moderationStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "approved", index: true },
  mediaUrl: { type: String, default: "" },
  readAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null }
}, { timestamps: true });
messageSchema.index({ conversation: 1, createdAt: -1 });

const savedPostSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  post: { type: Schema.Types.ObjectId, required: true, refPath: "targetModel" },
  targetModel: { type: String, enum: ["Post", "Reel"], default: "Post" },
  kind: { type: String, enum: ["post-save", "reel-like"], default: "post-save" }
}, { timestamps: true });
savedPostSchema.index({ user: 1, post: 1, kind: 1 }, { unique: true });

const reportSchema = new Schema({
  reporter: { type: Schema.Types.ObjectId, ref: "User", required: true },
  targetType: { type: String, enum: ["user", "post", "reel", "message"], required: true },
  target: { type: Schema.Types.ObjectId, required: true },
  reason: { type: String, enum: ["spam", "harassment", "nudity", "violence", "other"], required: true },
  details: { type: String, default: "", maxlength: 1000 },
  status: { type: String, enum: ["open", "reviewing", "resolved", "dismissed"], default: "open" }
}, { timestamps: true });
reportSchema.index({ targetType: 1, target: 1, reporter: 1 }, { unique: true });
reportSchema.index({ status: 1, createdAt: -1 });

const relationshipSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: "User", required: true },
  target: { type: Schema.Types.ObjectId, ref: "User", required: true },
  kind: { type: String, enum: ["block", "mute", "restrict"], required: true }
}, { timestamps: true });
relationshipSchema.index({ owner: 1, target: 1, kind: 1 }, { unique: true });
relationshipSchema.index({ target: 1, kind: 1 });

const usageSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  date: { type: String, required: true },
  seconds: { type: Number, default: 0, min: 0 },
  reminderMinutes: { type: Number, default: 60, min: 1, max: 1440 },
  quietMode: { type: Boolean, default: false },
  autoplay: { type: Boolean, default: true }
}, { timestamps: true });
usageSchema.index({ user: 1, date: 1 }, { unique: true });

const moderationReviewSchema = new Schema({
  targetType: { type: String, enum: ["post", "comment", "story", "story-reaction", "reel", "message"], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true },
  author: { type: Schema.Types.ObjectId, ref: "User", required: true },
  categories: [{ type: String, required: true }],
  scores: { type: Map, of: Number, default: {} },
  status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
  reviewer: { type: Schema.Types.ObjectId, ref: "User", default: null },
  reviewedAt: { type: Date, default: null }
}, { timestamps: true });
moderationReviewSchema.index({ targetType: 1, targetId: 1 }, { unique: true });
moderationReviewSchema.index({ status: 1, createdAt: -1 });

export type UserDocument = InferSchemaType<typeof userSchema> & mongoose.Document;
export const User = mongoose.models.User ?? mongoose.model("User", userSchema);
export const Session = mongoose.models.Session ?? mongoose.model("Session", sessionSchema);
export const LoginHistory = mongoose.models.LoginHistory ?? mongoose.model("LoginHistory", loginHistorySchema);
export const EmailToken = mongoose.models.EmailToken ?? mongoose.model("EmailToken", emailTokenSchema);
export const Post = mongoose.models.Post ?? mongoose.model("Post", postSchema);
export const Comment = mongoose.models.Comment ?? mongoose.model("Comment", commentSchema);
export const Like = mongoose.models.Like ?? mongoose.model("Like", likeSchema);
export const Follow = mongoose.models.Follow ?? mongoose.model("Follow", followSchema);
export const Story = mongoose.models.Story ?? mongoose.model("Story", storySchema);
export const StoryView = mongoose.models.StoryView ?? mongoose.model("StoryView", storyViewSchema);
export const StoryReaction = mongoose.models.StoryReaction ?? mongoose.model("StoryReaction", storyReactionSchema);
export const Reel = mongoose.models.Reel ?? mongoose.model("Reel", reelSchema);
export const Notification = mongoose.models.Notification ?? mongoose.model("Notification", notificationSchema);
export const Conversation = mongoose.models.Conversation ?? mongoose.model("Conversation", conversationSchema);
export const Message = mongoose.models.Message ?? mongoose.model("Message", messageSchema);
export const SavedPost = mongoose.models.SavedPost ?? mongoose.model("SavedPost", savedPostSchema);
export const Report = mongoose.models.Report ?? mongoose.model("Report", reportSchema);
export const Relationship = mongoose.models.Relationship ?? mongoose.model("Relationship", relationshipSchema);
export const UsageSummary = mongoose.models.UsageSummary ?? mongoose.model("UsageSummary", usageSchema);
export const ModerationReview = mongoose.models.ModerationReview ?? mongoose.model("ModerationReview", moderationReviewSchema);
