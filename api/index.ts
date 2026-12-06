import type { Request, Response } from "express";
import app, { connectDatabase } from "../server/src/app.js";

export default async function handler(request: Request, response: Response) {
  const requestUrl = new URL(request.url, `https://${request.headers.host ?? "localhost"}`);
  const rewrittenPath = requestUrl.searchParams.get("__pixora_path");
  if (rewrittenPath !== null) {
    requestUrl.searchParams.delete("__pixora_path");
    request.url = `/api/${rewrittenPath}${requestUrl.search}`;
  }

  try {
    await connectDatabase();
  } catch {
    console.error("Pixora API could not connect to its database.");
    response.status(503).json({ error: "Pixora's database is temporarily unavailable." });
    return;
  }

  return app(request, response);
}
