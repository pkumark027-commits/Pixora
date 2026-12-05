import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { config } from "../src/config.js";
import { User } from "../src/models.js";

const password = "PixoraDemo123!";
const demoAccounts = [
  { username: "pixora_demo", email: "demo@pixora.local", name: "Pixora Demo", role: "user" },
  { username: "pixora_demo_01", email: "demo01@pixora.local", name: "Demo Explorer", role: "user" },
  { username: "pixora_demo_02", email: "demo02@pixora.local", name: "Demo Photographer", role: "user" },
  { username: "pixora_demo_03", email: "demo03@pixora.local", name: "Demo Traveler", role: "user" },
  { username: "pixora_demo_04", email: "demo04@pixora.local", name: "Demo Artist", role: "user" },
  { username: "pixora_moderator", email: "moderator@pixora.local", name: "Pixora Demo Moderator", role: "admin" }
] as const;

const uri = new URL(config.MONGODB_URI);
if (config.NODE_ENV === "production" || !["localhost", "127.0.0.1", "::1"].includes(uri.hostname)) {
  throw new Error("The demo account can only be created in a non-production environment using a local MongoDB host.");
}

try {
  await mongoose.connect(config.MONGODB_URI, {
    ...(config.MONGODB_DB_NAME ? { dbName: config.MONGODB_DB_NAME } : {}),
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000
  });

  const existingUsers = await Promise.all(demoAccounts.map((account) => User.findOne({
    $or: [{ username: account.username }, { email: account.email }]
  }).select("+passwordHash")));

  for (const [index, account] of demoAccounts.entries()) {
    const existingUser = existingUsers[index];
    if (existingUser && (
      existingUser.username !== account.username
      || existingUser.email !== account.email
      || existingUser.role !== account.role
      || !await bcrypt.compare(password, existingUser.passwordHash)
    )) {
      throw new Error(`A different user already uses ${account.username} or ${account.email}; no accounts were changed.`);
    }
  }

  const passwordHash = await bcrypt.hash(password, 12);
  for (const [index, account] of demoAccounts.entries()) {
    if (existingUsers[index]) {
      console.log("Already exists:", account.username);
      continue;
    }
    await User.create({ ...account, passwordHash });
    console.log("Created local demo account:", account.username);
  }

  console.log("Local demo sign-in password for all accounts:", password);
  for (const account of demoAccounts) console.log(`${account.email} (${account.role})`);
} finally {
  await mongoose.disconnect();
}
