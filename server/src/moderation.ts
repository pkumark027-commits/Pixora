import { z } from "zod";
import { config } from "./config.js";
import { HttpError } from "./middleware.js";
import { ModerationReview } from "./models.js";
import { deleteStoredMedia } from "./media.js";

const responseSchema = z.object({
  results: z.array(z.object({
    categories: z.record(z.string(), z.boolean()),
    category_scores: z.record(z.string(), z.number())
  })).min(1)
});

const bullyingCategories = [
  "harassment",
  "harassment/threatening",
  "hate",
  "hate/threatening"
] as const;

export type ModerationTargetType = "post" | "comment" | "story" | "story-reaction" | "reel" | "message";

export async function checkBullying(text: string) {
  if (!text.trim()) return { flagged: false, categories: [], scores: {} as Record<string, number> };
  if (!config.OPENAI_API_KEY) {
    throw new HttpError(503, "Text moderation is not configured. Set OPENAI_API_KEY on the server before publishing text.");
  }

  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ model: "omni-moderation-latest", input: text }),
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new HttpError(503, "Text moderation is temporarily unavailable; your content was not submitted.");
  }

  if (!response.ok) {
    throw new HttpError(503, "Text moderation is temporarily unavailable; your content was not submitted.");
  }
  const parsed = responseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new HttpError(503, "Text moderation returned an invalid response; your content was not submitted.");
  }

  const result = parsed.data.results[0];
  const categories = bullyingCategories.filter((category) => result.categories[category] === true);
  return {
    flagged: categories.length > 0,
    categories,
    scores: Object.fromEntries(categories.map((category) => [category, result.category_scores[category] ?? 0]))
  };
}

export async function checkUploadedText(text: string, mediaUrl: string) {
  try {
    return await checkBullying(text);
  } catch (error) {
    await deleteStoredMedia(mediaUrl);
    throw error;
  }
}

export async function createModerationReview(input: {
  targetType: ModerationTargetType;
  targetId: string;
  author: string;
  categories: readonly string[];
  scores: Record<string, number>;
}, rollback?: () => Promise<void>) {
  try {
    await ModerationReview.findOneAndUpdate(
      { targetType: input.targetType, targetId: input.targetId },
      {
        $set: {
          author: input.author,
          categories: [...input.categories],
          scores: input.scores,
          status: "pending",
          reviewer: null,
          reviewedAt: null
        }
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (rollback) await rollback();
    throw error;
  }
}
