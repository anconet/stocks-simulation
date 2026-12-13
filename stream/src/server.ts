import { createServer } from "node:http";
import { app } from "./app.ts";
import { attachWebSocketServer } from "./websocket.ts";

export function createAppServer() {
  const server = createServer(app);
  attachWebSocketServer(server);
  return server;
}
