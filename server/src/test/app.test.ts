import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import request from "supertest";
import { LoginHistory, Reel, User } from "../models.js";

process.env.NODE_ENV = "test";
process.env.CLIENT_ORIGIN = "http://localhost:5173";
process.env.JWT_ACCESS_SECRET = "test-access-secret-that-is-long-enough";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-that-is-long-enough";
process.env.MEDIA_DIR = path.join(os.tmpdir(), `pixora-test-${process.pid}`);
process.env.OPENAI_API_KEY = "test-key-not-real";

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input) !== "https://api.openai.com/v1/moderations") return originalFetch(input, init);
  const body = JSON.parse(String(init?.body)) as { input: string };
  if (body.input.includes("MODERATION_UNAVAILABLE_TEST")) return new Response(null, { status: 503 });
  const flagged = body.input.includes("MODERATION_FLAGGED_TEST");
  return new Response(JSON.stringify({
    results: [{
      categories: {
        harassment: flagged,
        "harassment/threatening": false,
        hate: false,
        "hate/threatening": false
      },
      category_scores: {
        harassment: flagged ? 0.99 : 0.01,
        "harassment/threatening": 0,
        hate: 0,
        "hate/threatening": 0
      }
    }]
  }), { status: 200, headers: { "Content-Type": "application/json" } });
};

const { default: app } = await import("../app.js");
const database = await MongoMemoryServer.create();

before(async () => {
  await mongoose.connect(database.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await database.stop();
  fs.rmSync(process.env.MEDIA_DIR!, { recursive: true, force: true });
  globalThis.fetch = originalFetch;
});

test("account registration and sign-in accept email or username", async () => {
  const suffix = `${Date.now()}`;
  const account = {
    username: `Auth${suffix}`,
    email: ` Auth${suffix}@EXAMPLE.TEST `,
    password: "a-secure-test-password",
    name: " Auth Test "
  };
  const registration = await request(app).post("/api/auth/register").send(account);
  assert.equal(registration.status, 201);
  assert.ok(registration.body.accessToken);
  const unauthenticatedHistory = await request(app).get("/api/auth/login-history");
  assert.equal(unauthenticatedHistory.status, 401);
  assert.equal(registration.body.user.username, `auth${suffix}`);
  assert.equal(registration.body.user.name, "Auth Test");
  const createdUser = await User.findById(registration.body.user.id).select("+passwordHash");
  assert.equal(createdUser?.email, `auth${suffix}@example.test`);
  assert.notEqual(createdUser?.passwordHash, account.password);
  assert.ok(createdUser && await bcrypt.compare(account.password, createdUser.passwordHash));

  const overlongUtf8Password = await request(app).post("/api/auth/register").send({
    ...account,
    username: `utf8${suffix}`,
    email: `utf8${suffix}@example.test`,
    password: "🔒".repeat(19)
  });
  assert.equal(overlongUtf8Password.status, 400);

  const usernameLogin = await request(app).post("/api/auth/login").send({
    identifier: account.username.toUpperCase(),
    password: account.password
  });
  assert.equal(usernameLogin.status, 200);
  assert.equal(usernameLogin.body.user.username, account.username.toLowerCase());

  const emailLogin = await request(app).post("/api/auth/login").send({
    identifier: account.email.toUpperCase(),
    password: account.password
  });
  assert.equal(emailLogin.status, 200);

  const legacyEmailLogin = await request(app).post("/api/auth/login").send({
    email: account.email,
    password: account.password
  });
  assert.equal(legacyEmailLogin.status, 200);
  assert.equal(await LoginHistory.countDocuments({ userId: registration.body.user.id }), 3);
  const loginHistory = await request(app)
    .get("/api/auth/login-history")
    .set("Authorization", `Bearer ${registration.body.accessToken}`);
  assert.equal(loginHistory.status, 200);
  assert.equal(loginHistory.body.loginHistory.length, 3);
  assert.ok(loginHistory.body.loginHistory.every((entry: { userId: string }) => entry.userId === registration.body.user.id));

  const invalidPassword = await request(app).post("/api/auth/login").send({
    identifier: account.email,
    password: "incorrect-password"
  });
  assert.equal(invalidPassword.status, 401);
  assert.equal(await LoginHistory.countDocuments({ userId: registration.body.user.id }), 3);

  const duplicateRegistration = await request(app).post("/api/auth/register").send({
    ...account,
    username: `other${suffix}`
  });
  assert.equal(duplicateRegistration.status, 409);

  const duplicateUsername = await request(app).post("/api/auth/register").send({
    ...account,
    username: account.username.toLowerCase(),
    email: `different${suffix}@example.test`
  });
  assert.equal(duplicateUsername.status, 409);
});

test("auth, media posts, private follow approval, likes, and comments work end to end", async () => {
  const ownerAgent = request.agent(app);
  const visitorAgent = request.agent(app);
  const unique = `${Date.now()}`;

  const ownerResponse = await ownerAgent.post("/api/auth/register").send({
    username: `owner${unique}`,
    email: `owner${unique}@example.test`,
    password: "a-secure-test-password",
    name: "Post Owner"
  });
  assert.equal(ownerResponse.status, 201);
  assert.ok(ownerResponse.body.accessToken);
  assert.ok(ownerResponse.headers["set-cookie"]);

  const visitorResponse = await visitorAgent.post("/api/auth/register").send({
    username: `visitor${unique}`,
    email: `visitor${unique}@example.test`,
    password: "another-secure-test-password",
    name: "Profile Visitor"
  });
  assert.equal(visitorResponse.status, 201);

  const visitorToken = visitorResponse.body.accessToken as string;
  const ownerId = ownerResponse.body.user.id as string;

  const refreshed = await ownerAgent.post("/api/auth/refresh").send({});
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.body.accessToken);

  const externalMedia = await ownerAgent
    .post("/api/posts")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ imageUrl: "https://example.invalid/not-owned.png", caption: "" });
  assert.equal(externalMedia.status, 400);

  const privacyUpdate = await ownerAgent
    .patch("/api/users/me")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ isPrivate: true });
  assert.equal(privacyUpdate.status, 200);
  assert.equal(privacyUpdate.body.user.isPrivate, true);

  const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=", "base64");
  const postResponse = await ownerAgent
    .post("/api/posts")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .field("caption", "A tiny moment #pixora")
    .attach("image", tinyPng, { filename: "moment.png", contentType: "image/png" });
  assert.equal(postResponse.status, 201);
  const postId = postResponse.body.post._id as string;
  assert.equal(postResponse.body.post.hashtags[0], "pixora");

  const hiddenProfile = await visitorAgent
    .get(`/api/users/owner${unique}`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(hiddenProfile.status, 200);
  assert.equal(hiddenProfile.body.posts.length, 0);

  const hiddenFollowers = await visitorAgent
    .get(`/api/users/owner${unique}/followers`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(hiddenFollowers.status, 403);

  const blockedLike = await visitorAgent
    .post(`/api/posts/${postId}/like`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(blockedLike.status, 403);

  const followResponse = await visitorAgent
    .post(`/api/users/${ownerId}/follow`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(followResponse.status, 201);
  assert.equal(followResponse.body.status, "pending");

  const requestList = await ownerAgent
    .get("/api/users/follow-requests")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(requestList.status, 200);
  assert.equal(requestList.body.requests.length, 1);

  const acceptResponse = await ownerAgent
    .post(`/api/users/follow-requests/${requestList.body.requests[0].id}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ action: "accept" });
  assert.equal(acceptResponse.status, 200);

  const visibleProfile = await visitorAgent
    .get(`/api/users/owner${unique}`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(visibleProfile.body.posts.length, 1);

  const ownerFollowers = await visitorAgent
    .get(`/api/users/owner${unique}/followers`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(ownerFollowers.status, 200);
  assert.ok(ownerFollowers.body.users.some((person: { username: string }) => person.username === visitorResponse.body.user.username));

  const visitorFollowing = await visitorAgent
    .get(`/api/users/visitor${unique}/following`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(visitorFollowing.status, 200);
  assert.ok(visitorFollowing.body.users.some((person: { username: string }) => person.username === ownerResponse.body.user.username));

  const likeResponse = await visitorAgent
    .post(`/api/posts/${postId}/like`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(likeResponse.status, 200);
  assert.equal(likeResponse.body.liked, true);

  const commentResponse = await visitorAgent
    .post(`/api/posts/${postId}/comments`)
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ text: "Lovely moment." });
  assert.equal(commentResponse.status, 201);
  assert.equal(commentResponse.body.comment.text, "Lovely moment.");

  const storyResponse = await ownerAgent
    .post("/api/stories")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .field("caption", "A passing day")
    .attach("media", tinyPng, { filename: "story.png", contentType: "image/png" });
  assert.equal(storyResponse.status, 201);
  const storyId = storyResponse.body.story._id as string;
  const storyView = await visitorAgent
    .post(`/api/stories/${storyId}/view`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(storyView.status, 200);
  const storyReply = await visitorAgent
    .post(`/api/stories/${storyId}/reaction`)
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ emoji: "❤️" });
  assert.equal(storyReply.status, 201);

  const reelResponse = await ownerAgent
    .post("/api/reels")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .field("caption", "A short clip #day")
    .attach("video", Buffer.from("pixora-test-video"), { filename: "clip.mp4", contentType: "video/mp4" });
  assert.equal(reelResponse.status, 201);
  const reelId = reelResponse.body.reel._id as string;
  const reelProfile = await ownerAgent
    .get(`/api/users/owner${unique}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(reelProfile.body.stats.reels, 1);
  assert.equal(reelProfile.body.reels[0]._id, reelId);

  const rejectedReelUpdate = await visitorAgent
    .patch(`/api/reels/${reelId}`)
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ caption: "Not your reel." });
  assert.equal(rejectedReelUpdate.status, 404);
  const updatedReel = await ownerAgent
    .patch(`/api/reels/${reelId}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ caption: "Updated reel #pixora" });
  assert.equal(updatedReel.status, 200);
  assert.equal(updatedReel.body.reel.caption, "Updated reel #pixora");
  assert.deepEqual(updatedReel.body.reel.hashtags, ["pixora"]);

  const reelLike = await visitorAgent
    .post(`/api/reels/${reelId}/like`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(reelLike.status, 200);
  assert.equal(reelLike.body.liked, true);

  const conversationResponse = await visitorAgent
    .post("/api/conversations")
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ userId: ownerId });
  assert.equal(conversationResponse.status, 201);
  const conversationId = conversationResponse.body.conversation._id as string;
  const messageResponse = await visitorAgent
    .post(`/api/conversations/${conversationId}/messages`)
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ text: "Hello from the integration test." });
  assert.equal(messageResponse.status, 201);
  const inbox = await ownerAgent
    .get("/api/conversations")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(inbox.status, 200);
  assert.equal(inbox.body.conversations[0].unreadCount, 1);
  const readResponse = await ownerAgent
    .post(`/api/conversations/${conversationId}/read`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(readResponse.body.read, 1);

  const savedResponse = await visitorAgent
    .post(`/api/saved/${postId}`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(savedResponse.body.saved, true);
  const reportResponse = await visitorAgent
    .post("/api/reports")
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ targetType: "post", target: postId, reason: "other", details: "Test report." });
  assert.equal(reportResponse.status, 201);

  const usageResponse = await visitorAgent
    .post("/api/usage/heartbeat")
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ seconds: 30 });
  assert.equal(usageResponse.status, 200);
  assert.equal(usageResponse.body.seconds, 30);

  const notificationResponse = await ownerAgent
    .get("/api/notifications")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(notificationResponse.status, 200);
  assert.ok(notificationResponse.body.notifications.some((item: { kind: string }) => item.kind === "like"));

  await User.updateOne({ _id: ownerId }, { $set: { role: "admin" } });
  const pendingCommentResponse = await visitorAgent
    .post(`/api/posts/${postId}/comments`)
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ text: "MODERATION_FLAGGED_TEST: this message is held." });
  assert.equal(pendingCommentResponse.status, 201);
  assert.equal(pendingCommentResponse.body.pendingReview, true);
  const commentsBeforeReview = await visitorAgent
    .get(`/api/posts/${postId}/comments`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(commentsBeforeReview.body.comments.length, 1);

  const pendingPostResponse = await ownerAgent
    .post("/api/posts")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .field("caption", "MODERATION_FLAGGED_TEST: held post caption.")
    .attach("image", tinyPng, { filename: "pending-post.png", contentType: "image/png" });
  assert.equal(pendingPostResponse.status, 201);
  assert.equal(pendingPostResponse.body.pendingReview, true);
  const pendingPostId = pendingPostResponse.body.post._id as string;
  const visibleFeed = await visitorAgent
    .get("/api/posts?mode=following")
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(visibleFeed.body.posts.some((post: { _id: string }) => post._id === pendingPostId), false);

  const pendingStoryResponse = await ownerAgent
    .post("/api/stories")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .field("caption", "MODERATION_FLAGGED_TEST: held story caption.")
    .attach("media", tinyPng, { filename: "pending-story.png", contentType: "image/png" });
  assert.equal(pendingStoryResponse.status, 201);
  assert.equal(pendingStoryResponse.body.pendingReview, true);
  const pendingStoryId = pendingStoryResponse.body.story._id as string;
  const pendingStoryFile = path.join(process.env.MEDIA_DIR!, path.basename(new URL(pendingStoryResponse.body.story.mediaUrl, process.env.CLIENT_ORIGIN).pathname));
  const visibleStories = await visitorAgent
    .get("/api/stories")
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(visibleStories.body.stories.some((story: { _id: string }) => story._id === pendingStoryId), false);

  const pendingReelResponse = await ownerAgent
    .post("/api/reels")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .field("caption", "MODERATION_FLAGGED_TEST: held reel caption.")
    .attach("video", Buffer.from("pixora-test-video"), { filename: "pending-reel.mp4", contentType: "video/mp4" });
  assert.equal(pendingReelResponse.status, 201);
  assert.equal(pendingReelResponse.body.pendingReview, true);
  const pendingReelId = pendingReelResponse.body.reel._id as string;
  const visibleReels = await visitorAgent
    .get("/api/reels")
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(visibleReels.body.reels.some((reel: { _id: string }) => reel._id === pendingReelId), false);

  const reelMediaFile = path.join(process.env.MEDIA_DIR!, path.basename(new URL(reelResponse.body.reel.videoUrl, process.env.CLIENT_ORIGIN).pathname));
  const rejectedReelDelete = await visitorAgent
    .delete(`/api/reels/${reelId}`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(rejectedReelDelete.status, 404);
  const deletedReel = await ownerAgent
    .delete(`/api/reels/${reelId}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(deletedReel.status, 204);
  assert.equal(await Reel.findById(reelId), null);
  assert.equal(fs.existsSync(reelMediaFile), false);

  const pendingMessageResponse = await visitorAgent
    .post(`/api/conversations/${conversationId}/messages`)
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ text: "MODERATION_FLAGGED_TEST: held direct message." });
  assert.equal(pendingMessageResponse.status, 201);
  assert.equal(pendingMessageResponse.body.pendingReview, true);
  const messagesBeforeReview = await ownerAgent
    .get(`/api/conversations/${conversationId}/messages`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(messagesBeforeReview.body.messages.length, 1);

  const moderationQueue = await ownerAgent
    .get("/api/admin/moderation")
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(moderationQueue.status, 200);
  assert.equal(moderationQueue.body.items.length, 5);
  const pendingPost = moderationQueue.body.items.find((item: { targetType: string }) => item.targetType === "post");
  const pendingComment = moderationQueue.body.items.find((item: { targetType: string }) => item.targetType === "comment");
  const pendingStory = moderationQueue.body.items.find((item: { targetType: string }) => item.targetType === "story");
  const pendingReel = moderationQueue.body.items.find((item: { targetType: string }) => item.targetType === "reel");
  const pendingMessage = moderationQueue.body.items.find((item: { targetType: string }) => item.targetType === "message");
  assert.ok(pendingPost && pendingComment && pendingStory && pendingReel && pendingMessage);

  const rejectedPost = await ownerAgent
    .patch(`/api/admin/moderation/${pendingPost._id}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ status: "rejected" });
  assert.equal(rejectedPost.status, 200);
  const approvedComment = await ownerAgent
    .patch(`/api/admin/moderation/${pendingComment._id}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ status: "approved" });
  assert.equal(approvedComment.status, 200);
  const rejectedStory = await ownerAgent
    .patch(`/api/admin/moderation/${pendingStory._id}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ status: "rejected" });
  assert.equal(rejectedStory.status, 200);
  assert.equal(fs.existsSync(pendingStoryFile), false);
  const rejectedReel = await ownerAgent
    .patch(`/api/admin/moderation/${pendingReel._id}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ status: "rejected" });
  assert.equal(rejectedReel.status, 200);
  const approvedMessage = await ownerAgent
    .patch(`/api/admin/moderation/${pendingMessage._id}`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
    .send({ status: "approved" });
  assert.equal(approvedMessage.status, 200);
  const messagesAfterReview = await ownerAgent
    .get(`/api/conversations/${conversationId}/messages`)
    .set("Authorization", `Bearer ${refreshed.body.accessToken}`);
  assert.equal(messagesAfterReview.body.messages.length, 2);

  const unavailableComment = await visitorAgent
    .post(`/api/posts/${postId}/comments`)
    .set("Authorization", `Bearer ${visitorToken}`)
    .send({ text: "MODERATION_UNAVAILABLE_TEST" });
  assert.equal(unavailableComment.status, 503);
  const commentsAfterProviderFailure = await visitorAgent
    .get(`/api/posts/${postId}/comments`)
    .set("Authorization", `Bearer ${visitorToken}`);
  assert.equal(commentsAfterProviderFailure.body.comments.length, 2);
});
