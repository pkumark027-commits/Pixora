import type { Request, Response } from "express";
import app, { connectDatabase } from "../server/src/app.js";

export default async function handler(request: Request, response: Response) {
  try {
    await connectDatabase();
  } catch {
    console.error("Pixora API could not connect to its database.");
    response.status(503).json({ error: "Pixora's database is temporarily unavailable." });
    return;
  }

  return app(request, response);
}
