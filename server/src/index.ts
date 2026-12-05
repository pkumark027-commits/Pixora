import { createServer } from "node:http";
import dns from "node:dns";
import app, { connectDatabase } from "./app.js";
import { config } from "./config.js";
import { Server } from "socket.io";
import { attachSocketServer } from "./app.js";
import { configureSockets } from "./sockets.js";
import mongoose from "mongoose";

try {
  dns.setServers(config.DNS_SERVERS);
  const database = await connectDatabase();
  const server = createServer(app);
  const io = new Server(server, {
    cors: { origin: config.CLIENT_ORIGIN, credentials: true },
    maxHttpBufferSize: 1e6
  });
  configureSockets(io);
  attachSocketServer(io);
  server.listen(config.PORT, () => {
    console.log(`Pixora API listening on http://localhost:${config.PORT} (database: ${database.mode})`);
  });
  const shutdown = () => {
    server.close(() => {
      void mongoose.disconnect().finally(() => database.stop());
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (error) {
  console.error("Could not connect to MongoDB:", error);
  process.exitCode = 1;
}
