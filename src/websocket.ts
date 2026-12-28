import type { Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { historicalEvents, timestampNanoseconds, type MarketEvent } from "./historical.ts";

type Subscriptions = { trades?: bigint; quotes?: bigint };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function send(socket: WebSocket, message: object): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(message), (error) => {
    if (error) console.error("Simulation WebSocket send error:", error.message);
  });
}

function sendEvent(socket: WebSocket, event: MarketEvent, signal: AbortSignal): Promise<void> {
  if (socket.readyState !== WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      signal.removeEventListener("abort", finish);
      resolve();
    };
    signal.addEventListener("abort", finish, { once: true });
    socket.send(JSON.stringify(event), (error) => {
      if (error) {
        console.error("Simulation WebSocket send error:", error.message);
        socket.terminate();
      }
      finish();
    });
  });
}

export function attachWebSocketServer(server: Server): WebSocketServer {
  const sockets = new Map<WebSocket, Subscriptions>();
  const webSocketServer = new WebSocketServer({ noServer: true });
  let baseTime: number | undefined;
  let baseClock = 0;
  let symbol: string | undefined;
  let playback: AbortController | undefined;

  function currentTime(): number {
    if (baseTime === undefined) throw new Error("Simulation is not configured");
    return baseTime + Math.floor(performance.now() - baseClock);
  }

  function broadcast(message: object): void {
    for (const socket of sockets.keys()) send(socket, message);
  }

  function stopPlayback(): void {
    playback?.abort();
    playback = undefined;
    symbol = undefined;
  }

  function clearSubscriptions(): void {
    for (const socket of sockets.keys()) sockets.set(socket, {});
  }

  function hasSubscriptions(): boolean {
    return [...sockets.values()].some((value) => value.trades !== undefined || value.quotes !== undefined);
  }

  function failPlayback(controller: AbortController, error: unknown): void {
    if (controller.signal.aborted || playback !== controller) return;
    console.error("Simulation playback failed:", error);
    stopPlayback();
    clearSubscriptions();
    broadcast({ type: "error", error: error instanceof Error ? error.message : "Simulation playback failed" });
  }

  async function play(activeSymbol: string, start: number, controller: AbortController): Promise<void> {
    const signal = controller.signal;
    let cursor = start;
    let progress = Math.floor(start / 1000) * 1000;

    async function waitFor(time: number): Promise<void> {
      for (;;) {
        signal.throwIfAborted();
        const now = currentTime();
        const safe = Math.floor(Math.min(now, time) / 1000) * 1000;
        if (safe > progress) {
          progress = safe;
          broadcast({ type: "progress", symbol: activeSymbol, time: new Date(progress).toISOString() });
        }
        if (now >= time) return;
        await delay(Math.min(time - now, 1000), undefined, { signal });
      }
    }

    try {
      for (;;) {
        signal.throwIfAborted();
        const now = Date.now();
        if (cursor >= now - 1000) {
          await delay(1000, undefined, { signal });
          continue;
        }
        const next = Math.min(cursor + 60_000, now + 1);
        const startTime = new Date(cursor).toISOString();
        const endTime = new Date(next - 1).toISOString().replace("Z", "999999Z");
        const trades = historicalEvents("trades", activeSymbol, startTime, endTime, signal);
        const quotes = historicalEvents("quotes", activeSymbol, startTime, endTime, signal);
        try {
          let [trade, quote] = await Promise.all([trades.next(), quotes.next()]);
          while (!trade.done || !quote.done) {
            signal.throwIfAborted();
            const useTrade = quote.done || (!trade.done &&
              timestampNanoseconds(trade.value.timestamp) <= timestampNanoseconds(quote.value.timestamp));
            const event: MarketEvent = useTrade ? trade.value : quote.value;
            await waitFor(Number(timestampNanoseconds(event.timestamp) / 1_000_000n));
            const eventTime = timestampNanoseconds(event.timestamp);
            const channel = event.type === "trade" ? "trades" : "quotes";
            const sends: Promise<void>[] = [];
            for (const [socket, subscriptions] of sockets) {
              const subscribed = subscriptions[channel];
              if (subscribed !== undefined && eventTime >= subscribed) sends.push(sendEvent(socket, event, signal));
            }
            await Promise.all(sends);
            if (useTrade) trade = await trades.next();
            else quote = await quotes.next();
          }
        } catch (error) {
          failPlayback(controller, error);
          throw error;
        } finally {
          await Promise.all([trades.return(undefined), quotes.return(undefined)]);
        }
        cursor = next;
        await waitFor(cursor);
      }
    } catch (error) {
      failPlayback(controller, error);
    }
  }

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
    sockets.set(socket, {});
    socket.on("error", (error) => console.error("Simulation WebSocket error:", error.message));
    socket.on("close", () => {
      sockets.delete(socket);
      if (!hasSubscriptions()) stopPlayback();
    });
    socket.on("message", (raw, binary) => {
      let command: unknown;
      try {
        if (binary) throw new Error("Binary messages are not supported");
        command = JSON.parse(raw.toString());
      } catch {
        send(socket, { type: "error", error: "Invalid JSON command" });
        return;
      }
      if (!isRecord(command) || typeof command.type !== "string") {
        send(socket, { type: "error", error: "Invalid command" });
        return;
      }
      if (command.type === "setup") {
        if (typeof command.start !== "string" ||
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(command.start)) {
          send(socket, { type: "error", error: "A UTC start time is required" });
          return;
        }
        let start: number;
        try {
          start = Number(timestampNanoseconds(command.start) / 1_000_000n);
        } catch {
          send(socket, { type: "error", error: "Invalid UTC start time" });
          return;
        }
        if (start > Date.now()) {
          send(socket, { type: "error", error: "Start time cannot be in the future" });
          return;
        }
        stopPlayback();
        clearSubscriptions();
        baseTime = start;
        baseClock = performance.now();
        broadcast({ type: "setup", start: new Date(start).toISOString() });
        return;
      }
      if (command.type === "status") {
        send(socket, {
          type: "status",
          time: baseTime === undefined ? null : new Date(currentTime()).toISOString(),
          symbol: symbol ?? null,
        });
        return;
      }
      if (command.type === "unsubscribe") {
        if ((command.trades !== undefined && typeof command.trades !== "boolean") ||
            (command.quotes !== undefined && typeof command.quotes !== "boolean")) {
          send(socket, { type: "error", error: "Invalid unsubscribe command" });
          return;
        }
        const subscriptions = sockets.get(socket) ?? {};
        if (command.trades === undefined && command.quotes === undefined) {
          delete subscriptions.trades;
          delete subscriptions.quotes;
        } else {
          if (command.trades === true) delete subscriptions.trades;
          if (command.quotes === true) delete subscriptions.quotes;
        }
        sockets.set(socket, subscriptions);
        if (!hasSubscriptions()) stopPlayback();
        send(socket, {
          type: "unsubscribed",
          trades: subscriptions.trades !== undefined,
          quotes: subscriptions.quotes !== undefined,
        });
        return;
      }
      if (command.type !== "subscribe" || baseTime === undefined ||
          typeof command.symbol !== "string" || !/^[A-Za-z0-9][A-Za-z0-9./-]{0,19}$/.test(command.symbol) ||
          typeof command.trades !== "boolean" || typeof command.quotes !== "boolean" ||
          (!command.trades && !command.quotes)) {
        send(socket, { type: "error", error: "Invalid subscription or simulation not configured" });
        return;
      }
      const newSymbol = command.symbol.toUpperCase();
      if (symbol !== undefined && symbol !== newSymbol) {
        stopPlayback();
        clearSubscriptions();
        broadcast({ type: "symbol_changed", symbol: newSymbol });
      }
      const start = currentTime();
      const subscriptions = sockets.get(socket) ?? {};
      if (command.trades && subscriptions.trades === undefined) subscriptions.trades = BigInt(start) * 1_000_000n;
      if (command.quotes && subscriptions.quotes === undefined) subscriptions.quotes = BigInt(start) * 1_000_000n;
      sockets.set(socket, subscriptions);
      send(socket, { type: "subscribed", symbol: newSymbol, trades: command.trades, quotes: command.quotes });
      if (!playback) {
        symbol = newSymbol;
        playback = new AbortController();
        void play(newSymbol, start, playback);
      }
    });
  });

  return webSocketServer;
}
