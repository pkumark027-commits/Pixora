import { io, type Socket } from "socket.io-client";
import { useSession } from "./store";

let connection: Socket | null = null;
let token: string | null = null;

export function connectSocket() {
  const accessToken = useSession.getState().accessToken;
  if (!accessToken) return null;
  if (connection?.connected && token === accessToken) return connection;
  connection?.disconnect();
  token = accessToken;
  const socketUrl = import.meta.env.VITE_SOCKET_URL?.trim() || "/";
  connection = io(socketUrl, { path: "/socket.io", autoConnect: true, auth: { token: accessToken } });
  return connection;
}

export function disconnectSocket() {
  connection?.disconnect();
  connection = null;
  token = null;
}
