import dns from "node:dns";
import app, { connectDatabase } from "./app.js";
import { config } from "./config.js";
import mongoose from "mongoose";

try {
  dns.setServers(config.DNS_SERVERS);
  const database = await connectDatabase();
  const server = app.listen(config.PORT, () => {
    console.log(`Pixora API listening on port ${config.PORT} (database: ${database.mode})`);
  });
  const shutdown = () => {
    server.close(() => {
      void mongoose.disconnect().finally(() => database.stop());
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (error) {
  const category = error instanceof Error && /authentication failed|bad auth|not authorized/i.test(error.message)
    ? "authentication or authorization failure"
    : error instanceof Error && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|server selection|network/i.test(error.message)
      ? "network or server-selection failure"
      : "unexpected database failure";
  console.error(`Database startup failed: ${category}. Check the MongoDB settings in the API environment.`);
  process.exitCode = 1;
}
