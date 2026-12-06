import "dotenv/config";
import { createHmac } from "node:crypto";
import { z } from "zod";

const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default(process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:5173"),
  MONGODB_URI: z.string().trim().min(1).optional(),
  MONGODB_DB_NAME: z.string().trim().min(1).optional(),
  BLOB_READ_WRITE_TOKEN: z.string().trim().min(1).optional(),
  JWT_SECRET: z.string().min(24).optional(),
  JWT_ACCESS_SECRET: z.string().min(24).optional(),
  JWT_REFRESH_SECRET: z.string().min(24).optional(),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().positive().default(30),
  MEDIA_DIR: z.string().default("uploads"),
  DNS_SERVERS: z.string().default("8.8.8.8,8.8.4.4").transform((value) =>
    value.split(",").map((server) => server.trim()).filter(Boolean)
  ),
  LOCAL_DATABASE_FALLBACK: z.stringbool().default(false),
  LOCAL_DATABASE_PATH: z.string().default(".pixora-local-db"),
  LOCAL_DATABASE_NAME: z.string().default("pixora"),
  OPENAI_API_KEY: z.string().optional().transform((value) => value?.trim() || undefined),
  EMAIL_USER: z.string().email().optional(),
  EMAIL_PASS: z.string().optional()
}).superRefine((env, context) => {
  if (!env.JWT_SECRET && !env.JWT_ACCESS_SECRET) {
    context.addIssue({
      code: "custom",
      path: ["JWT_SECRET"],
      message: "Set JWT_SECRET or JWT_ACCESS_SECRET."
    });
  }
  if (env.NODE_ENV === "production") {
    if (!env.MONGODB_URI) {
      context.addIssue({
        code: "custom",
        path: ["MONGODB_URI"],
        message: "Set MONGODB_URI in production."
      });
    } else if (!/^mongodb(?:\+srv)?:\/\//i.test(env.MONGODB_URI)) {
      context.addIssue({
        code: "custom",
        path: ["MONGODB_URI"],
        message: "Set a valid MongoDB URI in production."
      });
    } else {
      let hostname: string | undefined;
      try {
        hostname = new URL(env.MONGODB_URI).hostname.toLowerCase();
      } catch {
        context.addIssue({
          code: "custom",
          path: ["MONGODB_URI"],
          message: "Set a valid MongoDB URI in production."
        });
      }
      if (hostname && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname)) {
        context.addIssue({
          code: "custom",
          path: ["MONGODB_URI"],
          message: "Use a remote MongoDB URI in production."
        });
      }
    }
    if (!env.MONGODB_DB_NAME) {
      context.addIssue({
        code: "custom",
        path: ["MONGODB_DB_NAME"],
        message: "Set MONGODB_DB_NAME in production."
      });
    }
    if (!env.BLOB_READ_WRITE_TOKEN) {
      context.addIssue({
        code: "custom",
        path: ["BLOB_READ_WRITE_TOKEN"],
        message: "Connect a Vercel Blob store and set BLOB_READ_WRITE_TOKEN in production."
      });
    }
  }
}).transform((env) => {
  const accessSecret = env.JWT_ACCESS_SECRET ?? env.JWT_SECRET ?? "";
  const refreshSecret = env.JWT_REFRESH_SECRET ?? createHmac("sha256", accessSecret)
    .update("pixora:refresh-token-signing-key")
    .digest("hex");
  return {
    ...env,
    MONGODB_URI: env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/pixora",
    JWT_ACCESS_SECRET: accessSecret,
    JWT_REFRESH_SECRET: refreshSecret
  };
});

export const config = configSchema.parse(process.env);
