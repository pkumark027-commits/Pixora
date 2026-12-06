import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import jwt from "jsonwebtoken";
import type { MediaPurpose } from "../../server/src/media.js";

const rules: Record<MediaPurpose, { types: string[]; maxSize: number }> = {
  avatar: { types: ["image/jpeg", "image/png", "image/webp", "image/gif"], maxSize: 10 * 1024 * 1024 },
  post: { types: ["image/jpeg", "image/png", "image/webp", "image/gif"], maxSize: 10 * 1024 * 1024 },
  story: {
    types: ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"],
    maxSize: 150 * 1024 * 1024
  },
  reel: { types: ["video/mp4", "video/webm", "video/quicktime"], maxSize: 150 * 1024 * 1024 },
  message: {
    types: ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"],
    maxSize: 150 * 1024 * 1024
  }
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The media upload could not be authorized.";
}

export default async function handler(request: Request) {
  try {
    const { config } = await import("../../server/src/config.js");
    const body = await request.json() as HandleUploadBody;
    const response = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        if (!clientPayload) throw new Error("Please sign in before uploading media.");
        const payload = JSON.parse(clientPayload) as { accessToken?: unknown; purpose?: unknown };
        if (typeof payload.accessToken !== "string" || typeof payload.purpose !== "string" || !Object.hasOwn(rules, payload.purpose)) {
          throw new Error("The media upload request is invalid.");
        }

        let token: jwt.JwtPayload;
        try {
          token = jwt.verify(payload.accessToken, config.JWT_ACCESS_SECRET) as jwt.JwtPayload;
        } catch {
          throw new Error("Your session has expired. Please sign in again.");
        }
        if (typeof token.sub !== "string") throw new Error("Please sign in before uploading media.");

        const purpose = payload.purpose as MediaPurpose;
        const expectedPrefix = `users/${token.sub}/${purpose}/`;
        if (!pathname.startsWith(expectedPrefix) || pathname.slice(expectedPrefix.length).includes("/")) {
          throw new Error("The media upload path is invalid.");
        }

        return {
          allowedContentTypes: rules[purpose].types,
          maximumSizeInBytes: rules[purpose].maxSize,
          addRandomSuffix: true,
          ...(purpose === "story" ? { ttlDays: 2 } : {}),
          tokenPayload: JSON.stringify({ userId: token.sub, purpose })
        };
      }
    });

    return Response.json(response);
  } catch (error) {
    if (error instanceof Error && error.name === "ZodError") {
      console.error("Pixora API environment configuration is incomplete.");
      return Response.json(
        { error: "Pixora's API is not configured. Add the required environment variables in Vercel." },
        { status: 503 }
      );
    }
    return Response.json({ error: errorMessage(error) }, { status: 400 });
  }
}
