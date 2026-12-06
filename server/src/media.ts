import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { del, head } from "@vercel/blob";
import type { Express } from "express";
import { config } from "./config.js";
import { HttpError } from "./middleware.js";

export type MediaPurpose = "avatar" | "post" | "story" | "reel" | "message";

const imageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const videoTypes = ["video/mp4", "video/webm", "video/quicktime"];
const extensions: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov"
};
const mediaDirectory = path.resolve(config.MEDIA_DIR);

function allowedTypes(purpose: MediaPurpose) {
  if (purpose === "avatar" || purpose === "post") return imageTypes;
  if (purpose === "reel") return videoTypes;
  return [...imageTypes, ...videoTypes];
}

function maxSize(purpose: MediaPurpose) {
  return purpose === "avatar" || purpose === "post" ? 10 * 1024 * 1024 : 150 * 1024 * 1024;
}

export async function storeLocalUpload(file: Express.Multer.File, purpose: MediaPurpose) {
  if (process.env.VERCEL) {
    throw new HttpError(400, "Upload media using Pixora's secure media uploader.");
  }
  const filename = `${purpose}-${randomUUID()}${extensions[file.mimetype] ?? ".bin"}`;
  const filePath = path.join(mediaDirectory, filename);
  await fs.writeFile(filePath, file.buffer, { flag: "wx" });
  return `/uploads/${filename}`;
}

export async function validateBlobUpload(
  value: unknown,
  userId: string,
  purpose: MediaPurpose
) {
  if (typeof value !== "string" || value.length > 2000) {
    throw new HttpError(400, "Upload the media again before publishing.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, "Upload the media again before publishing.");
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".blob.vercel-storage.com")) {
    throw new HttpError(400, "Media must be uploaded to Pixora's storage.");
  }

  let blob;
  try {
    blob = await head(value);
  } catch (error) {
    if (error instanceof Error && error.name === "BlobNotFoundError") {
      throw new HttpError(400, "Uploaded media was not found. Please upload it again.");
    }
    throw new HttpError(503, "Pixora media storage is temporarily unavailable.");
  }

  const prefix = `users/${userId}/${purpose}/`;
  if (blob.url !== value || !blob.pathname.startsWith(prefix)) {
    throw new HttpError(403, "You can only publish media you uploaded.");
  }
  if (!allowedTypes(purpose).includes(blob.contentType) || blob.size > maxSize(purpose)) {
    throw new HttpError(415, "The uploaded file type or size is not allowed.");
  }
  return blob.url;
}

export async function deleteStoredMedia(value: string) {
  let url: URL;
  try {
    url = new URL(value, config.CLIENT_ORIGIN);
  } catch {
    return;
  }
  const clientOrigin = new URL(config.CLIENT_ORIGIN);
  if (url.origin === clientOrigin.origin && url.pathname.startsWith("/uploads/")) {
    const filename = path.basename(url.pathname);
    const filePath = path.resolve(mediaDirectory, filename);
    if (path.dirname(filePath) === mediaDirectory) await fs.rm(filePath, { force: true });
    return;
  }

  if (url.protocol === "https:" && url.hostname.endsWith(".blob.vercel-storage.com")) {
    await del(value);
  }
}
