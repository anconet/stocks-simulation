import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";

type Interval = "10 second" | "1 minute" | "1 hour" | "1 day";

type Candle = {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n: number | null;
  vw: number | null;
};

type Subscription = {
  symbol: string;
  interval: Interval;
  start: string;
  end: string;
  playbackSpeedUp: boolean;
};

const intervalMilliseconds: Record<Interval, number> = {
  "10 second": 10_000,
  "1 minute": 60_000,
  "1 hour": 3_600_000,
  "1 day": 86_400_000,
};

function normalizeInterval(value: unknown): Interval | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase()
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ");
  if (normalized === "10s" || normalized === "10 sec" || normalized === "10 second" || normalized === "10 seconds") {
    return "10 second";
  }
  if (normalized === "1m" || normalized === "1 min" || normalized === "1 minute" || normalized === "1 minutes") {
    return "1 minute";
  }
  if (normalized === "1h" || normalized === "1 hr" || normalized === "1 hour" || normalized === "1 hours") {
    return "1 hour";
  }
  if (normalized === "1d" || normalized === "1 day" || normalized === "1 days") {
    return "1 day";
  }
  return undefined;
}

function utcTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseSubscription(value: unknown): Subscription | undefined {
  if (!record(value) || value.type !== "subscribe") return undefined;
  const symbolValue = value.symbol ?? value.ticker ?? value.stockTicker ?? value.stock;
  if (typeof symbolValue !== "string" || !/^[A-Za-z0-9][A-Za-z0-9./-]{0,19}$/.test(symbolValue)) {
    return undefined;
  }
  const interval = normalizeInterval(value.interval);
  const start = utcTime(value.start ?? value.startTime ?? value.startDateTime);
  const end = utcTime(value.end ?? value.endTime ?? value.endDateTime);
  if (!interval || !start || !end || start > end) return undefined;

  const speedUp = value.playbackSpeedUp ?? value.speedUp ?? value.speedup;
  return {
    symbol: symbolValue.toUpperCase(),
    interval,
    start,
    end,
    playbackSpeedUp: speedUp === true,
  };
}

function aggregateCandles(candles: Candle[], interval: Interval): Candle[] {
  if (interval === "10 second" || interval === "1 minute") return candles;

  const duration = intervalMilliseconds[interval];
  const buckets = new Map<number, Candle[]>();
  for (const candle of candles) {
    const time = Date.parse(candle.t);
    if (!Number.isFinite(time)) continue;
    const bucket = Math.floor(time / duration) * duration;
    const bucketCandles = buckets.get(bucket) ?? [];
    bucketCandles.push(candle);
    buckets.set(bucket, bucketCandles);
  }

  return [...buckets.entries()].sort(([a], [b]) => a - b).map(([bucket, bucketCandles]) => {
    const first = bucketCandles[0];
    const last = bucketCandles[bucketCandles.length - 1];
    if (!first || !last) throw new Error("Invalid candle bucket");
    const volumes = bucketCandles.map((candle) => candle.v);
    return {
      t: new Date(bucket).toISOString(),
      o: first.o,
      h: Math.max(...bucketCandles.map((candle) => candle.h)),
      l: Math.min(...bucketCandles.map((candle) => candle.l)),
      c: last.c,
      v: volumes.reduce((total, volume) => total + volume, 0),
      n: null,
      vw: null,
    };
  });
}

async function fetchCandles(subscription: Subscription): Promise<Candle[]> {
  const baseUrl = (process.env.HISTORICALS_URL ?? "http://localhost:3001").replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/candles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      symbol: subscription.symbol,
      start: subscription.start,
      end: subscription.end,
    }),
  });
  if (!response.ok) {
    throw new Error(`Historicals request failed with status ${response.status}`);
  }
  const body: unknown = await response.json();
  if (!record(body) || !Array.isArray(body.bars)) {
    throw new Error("Historicals returned an invalid response");
  }
  const candles = body.bars.filter(record).filter((bar) =>
    typeof bar.t === "string" &&
    ["o", "h", "l", "c", "v"].every((key) =>
      typeof bar[key] === "number" && Number.isFinite(bar[key]),
    ),
  ) as Candle[];
  return aggregateCandles(candles, subscription.interval);
}

function sendJson(socket: WebSocket, message: object): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

export function attachWebSocketServer(server: Server): WebSocketServer {
  const webSocketServer = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    if (request.url !== "/stream" && request.url !== "/ws") {
      socket.destroy();
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit("connection", webSocket, request);
    });
  });

  webSocketServer.on("connection", (socket) => {
    let playbackTimer: NodeJS.Timeout | undefined;

    socket.on("close", () => {
      if (playbackTimer) clearTimeout(playbackTimer);
    });

    socket.on("message", (rawMessage) => {
      let command: unknown;
      try {
        command = JSON.parse(rawMessage.toString());
      } catch {
        sendJson(socket, { type: "error", error: "Invalid JSON command" });
        return;
      }

      if (record(command) && (command.type === "unsubscribe" || command.command === "unsubscribe")) {
        if (playbackTimer) clearTimeout(playbackTimer);
        sendJson(socket, { type: "unsubscribed" });
        return;
      }

      const subscription = parseSubscription(command);
      if (!subscription) {
        sendJson(socket, { type: "error", error: "Invalid subscription" });
        return;
      }

      if (playbackTimer) clearTimeout(playbackTimer);
      sendJson(socket, { type: "subscribed", ...subscription });

      void fetchCandles(subscription).then((candles) => {
        let index = 0;
        const playNext = (): void => {
          if (socket.readyState !== WebSocket.OPEN) return;
          const candle = candles[index++];
          if (!candle) {
            sendJson(socket, { type: "completed" });
            return;
          }
          sendJson(socket, { type: "candle", candle });
          const delay = subscription.playbackSpeedUp
            ? 10_000
            : intervalMilliseconds[subscription.interval];
          playbackTimer = setTimeout(playNext, delay);
        };
        playNext();
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Failed to fetch candles";
        sendJson(socket, { type: "error", error: message });
      });
    });
  });

  return webSocketServer;
}
