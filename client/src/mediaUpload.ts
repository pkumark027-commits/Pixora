import { api } from "./api";
import { useSession } from "./store";

export type MediaPurpose = "avatar" | "post" | "story" | "reel" | "message";

export async function uploadMedia(file: File, purpose: MediaPurpose) {
  const session = useSession.getState();
  if (!session.user || !session.accessToken) throw new Error("Please sign in before uploading media.");

  await api.get("/auth/me");
  const accessToken = useSession.getState().accessToken;
  if (!accessToken) throw new Error("Please sign in before uploading media.");

  const safeName = file.name.normalize("NFKC").replace(/[^\w.-]/g, "_").slice(-120) || "upload";
  const pathname = `users/${session.user.id}/${purpose}/${crypto.randomUUID()}-${safeName}`;
  const { upload } = await import("@vercel/blob/client");
  const blob = await upload(pathname, file, {
    access: "public",
    handleUploadUrl: "/api/blob/upload",
    clientPayload: JSON.stringify({ accessToken, purpose })
  });
  return blob.url;
}
