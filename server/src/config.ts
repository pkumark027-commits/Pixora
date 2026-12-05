import "dotenv/config";
import { createHmac } from "node:crypto";
import { z } from "zod";

const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default("http://localhost:5173"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/pixora"),
  MONGODB_DB_NAME: z.string().trim().min(1).optional(),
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
}).transform((env) => {
  const accessSecret = env.JWT_ACCESS_SECRET ?? env.JWT_SECRET ?? "";
  const refreshSecret = env.JWT_REFRESH_SECRET ?? createHmac("sha256", accessSecret)
    .update("pixora:refresh-token-signing-key")
    .digest("hex");
  return {
    ...env,
    JWT_ACCESS_SECRET: accessSecret,
    JWT_REFRESH_SECRET: refreshSecret
  };
});

export const config = configSchema.parse(process.env);
