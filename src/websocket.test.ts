import { once } from "node:events";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { createAppServer } from "./server.ts";

describe("WebSocket server", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createAppServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Server did not bind to a TCP port");
    }
    baseUrl = `ws://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it.each(["/stream", "/ws"])("sends candle data only inside the candle object on %s", async (path) => {
    const candle = {
      t: "2026-11-30T14:30:00.000Z",
      o: 100, h: 101, l: 99, c: 100.5, v: 1000, n: null, vw: null,
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ bars: [candle] }), { status: 200 }),
    );
    const socket = new WebSocket(`${baseUrl}${path}`);

    try {
      await once(socket, "open");
      const candleMessage = new Promise<unknown>((resolve, reject) => {
        socket.on("error", reject);
        socket.on("message", (data) => {
          const message: unknown = JSON.parse(data.toString());
          if (typeof message === "object" && message !== null && "type" in message) {
            if (message.type === "candle") resolve(message);
            if (message.type === "error") reject(new Error(JSON.stringify(message)));
          }
        });
      });
      socket.send(JSON.stringify({
        type: "subscribe",
        symbol: "AAPL",
        interval: "1 minute",
        start: "2026-11-30T14:30:00.000Z",
        end: "2026-11-30T21:00:00.000Z",
        playbackSpeedUp: true,
      }));

      expect(await candleMessage).toEqual({ type: "candle", candle });
      expect(fetchMock).toHaveBeenCalledWith(
        `${(process.env.HISTORICALS_URL ?? "http://localhost:3001").replace(/\/$/, "")}/candles`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: "AAPL", start: "2026-11-30T14:30:00.000Z", end: "2026-11-30T21:00:00.000Z",
          }),
        },
      );
    } finally {
      socket.close();
      await once(socket, "close");
      fetchMock.mockRestore();
    }
  });
});
