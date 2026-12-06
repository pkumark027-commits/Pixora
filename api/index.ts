import type { Request, Response } from "express";

export default async function handler(request: Request, response: Response) {
  const requestUrl = new URL(request.url, `https://${request.headers.host ?? "localhost"}`);
  const rewrittenPath = requestUrl.searchParams.get("__pixora_path");
  if (rewrittenPath !== null) {
    requestUrl.searchParams.delete("__pixora_path");
    request.url = `/api/${rewrittenPath}${requestUrl.search}`;
  }

  let api;
  try {
    api = await import("../server/src/app.js");
  } catch (error) {
    if (error instanceof Error && error.name === "ZodError") {
      console.error("Pixora API environment configuration is incomplete.");
      response.status(503).json({ error: "Pixora's API is not configured. Add the required environment variables in Vercel." });
      return;
    }
    throw error;
  }

  try {
    await api.connectDatabase();
  } catch {
    console.error("Pixora API could not connect to its database.");
    response.status(503).json({ error: "Pixora's database is temporarily unavailable." });
    return;
  }

  return api.default(request, response);
}
