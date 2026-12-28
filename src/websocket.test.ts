import { once } from "node:events";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { createAppServer } from "./server.ts";

type Message = Record<string, unknown>;

describe("simulation WebSocket", () => {
  let server: Server;
  let baseUrl: string;
  let sockets: WebSocket[];

  beforeEach(async () => {
    vi.stubEnv("ALPACA_API_KEY", "test-key");
    vi.stubEnv("ALPACA_API_SECRET", "test-secret");
    sockets = [];
    server = createAppServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Server did not bind");
    baseUrl = `ws://127.0.0.1:${address.port}/ws`;
  });

  afterEach(async () => {
    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.CLOSED) {
        socket.terminate();
        await once(socket, "close");
      }
    }
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function connect() {
    const socket = new WebSocket(baseUrl);
    sockets.push(socket);
    const messages: Message[] = [];
    socket.on("message", (data) => messages.push(JSON.parse(data.toString()) as Message));
    await once(socket, "open");
    return { socket, messages };
  }

  async function waitFor(messages: Message[], type: string, count = 1) {
    await vi.waitFor(() => {
      expect(messages.filter((message) => message.type === type).length).toBeGreaterThanOrEqual(count);
    }, { timeout: 2000, interval: 10 });
  }

  it("merges trades and quotes in timestamp order and catches up after loading", async () => {
    const fetchMock = vi.fn(async (input: URL) => {
      const channel = input.pathname.endsWith("/trades") ? "trades" : "quotes";
      const start = Date.parse(input.searchParams.get("start")!);
      const timestamp = new Date(start + (channel === "quotes" ? 10 : 20)).toISOString();
      const entry = channel === "trades"
        ? { t: timestamp, p: 100, s: 1, i: 123, x: "Q", z: "C", c: ["@"] }
        : { t: timestamp, bp: 99, bs: 1, ap: 100, as: 1, bx: "Q", ax: "Q", z: "C", c: [] };
      await new Promise((resolve) => setTimeout(resolve, 80));
      return Response.json({ [channel]: { AAPL: [entry] }, next_page_token: null });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { socket, messages } = await connect();
    socket.send(JSON.stringify({ type: "setup", start: "2020-01-02T14:30:00Z" }));
    await waitFor(messages, "setup");
    socket.send(JSON.stringify({ type: "subscribe", symbol: "aapl", trades: true, quotes: true }));
    await waitFor(messages, "trade");

    expect(messages.filter((message) => message.type === "quote" || message.type === "trade")
      .map((message) => message.type)).toEqual(["quote", "trade"]);
    expect(messages.find((message) => message.type === "trade")).toMatchObject({
      symbol: "AAPL", data: { i: "123", p: 100 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url]) => url.searchParams.get("feed") === "sip")).toBe(true);
  });

  it("waits for future events on the simulation clock", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      const channel = url.pathname.endsWith("/trades") ? "trades" : "quotes";
      const timestamp = new Date(Date.parse(url.searchParams.get("start")!) + 250).toISOString();
      const entries = channel === "trades"
        ? [{ t: timestamp, p: 100, s: 1, i: 123, x: "Q", z: "C", c: [] }]
        : [];
      return Response.json({ [channel]: { AAPL: entries }, next_page_token: null });
    }));
    const { socket, messages } = await connect();
    socket.send(JSON.stringify({ type: "setup", start: "2020-01-02T14:30:00Z" }));
    await waitFor(messages, "setup");
    let receivedAt = 0;
    socket.on("message", (data) => {
      if ((JSON.parse(data.toString()) as Message).type === "trade") receivedAt = performance.now();
    });
    const sentAt = performance.now();
    socket.send(JSON.stringify({ type: "subscribe", symbol: "AAPL", trades: true, quotes: false }));
    await waitFor(messages, "trade");
    expect(receivedAt - sentAt).toBeGreaterThanOrEqual(230);
  });

  it("does not advance replay progress ahead of delayed catch-up events", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      const channel = url.pathname.endsWith("/trades") ? "trades" : "quotes";
      const timestamp = new Date(Date.parse(url.searchParams.get("start")!) + 1100).toISOString();
      const entries = channel === "trades"
        ? [{ t: timestamp, p: 100, s: 1, i: 123, x: "Q", z: "C", c: ["@"] }]
        : [];
      await new Promise((resolve) => setTimeout(resolve, 1300));
      return Response.json({ [channel]: { AAPL: entries }, next_page_token: null });
    }));
    const { socket, messages } = await connect();
    socket.send(JSON.stringify({ type: "setup", start: "2020-01-02T14:30:00Z" }));
    await waitFor(messages, "setup");
    socket.send(JSON.stringify({ type: "subscribe", symbol: "AAPL", trades: true, quotes: true }));
    await waitFor(messages, "subscribed");
    await new Promise((resolve) => setTimeout(resolve, 1050));
    expect(messages.some((message) => message.type === "progress")).toBe(false);
    await waitFor(messages, "trade");
    const trade = messages.find((message) => message.type === "trade")!;
    const beforeTrade = messages.slice(0, messages.indexOf(trade)).filter((message) => message.type === "progress");
    expect(beforeTrade.length).toBeGreaterThan(0);
    expect(beforeTrade.every((message) => Date.parse(String(message.time)) <= Date.parse(String(trade.timestamp)))).toBe(true);
  });

  it("keeps a shared clock and cancels stale requests on reset", async () => {
    const aborted: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn((_url: URL, options: { signal: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        aborted.push(options.signal);
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      })));
    const first = await connect();
    const second = await connect();
    first.socket.send(JSON.stringify({ type: "setup", start: "2020-01-02T14:30:00Z" }));
    await waitFor(second.messages, "setup");
    first.socket.send(JSON.stringify({ type: "subscribe", symbol: "AAPL", trades: true, quotes: true }));
    await waitFor(first.messages, "subscribed");
    await vi.waitFor(() => expect(aborted).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 40));
    second.socket.send(JSON.stringify({ type: "status" }));
    await waitFor(second.messages, "status");
    const status = second.messages.find((message) => message.type === "status")!;
    expect(Date.parse(String(status.time))).toBeGreaterThan(Date.parse("2020-01-02T14:30:00Z"));
    expect(status.symbol).toBe("AAPL");
    second.socket.send(JSON.stringify({ type: "setup", start: "2020-01-03T14:30:00Z" }));
    await waitFor(first.messages, "setup", 2);
    await vi.waitFor(() => expect(aborted.every((signal) => signal.aborted)).toBe(true));
    expect(first.messages.some((message) => message.type === "trade" || message.type === "quote")).toBe(false);
    second.socket.send(JSON.stringify({ type: "status" }));
    await waitFor(second.messages, "status", 2);
    const resetStatus = second.messages.filter((message) => message.type === "status")[1]!;
    expect(resetStatus.symbol).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 40));
    second.socket.send(JSON.stringify({ type: "status" }));
    await waitFor(second.messages, "status", 3);
    const idleStatus = second.messages.filter((message) => message.type === "status")[2]!;
    expect(Date.parse(String(idleStatus.time))).toBeGreaterThan(Date.parse(String(resetStatus.time)));
  });

  it("switches the shared symbol without restarting the clock", async () => {
    const requests: { symbol: string; start: number; signal: AbortSignal }[] = [];
    vi.stubGlobal("fetch", vi.fn((url: URL, options: { signal: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        requests.push({
          symbol: url.searchParams.get("symbols")!,
          start: Date.parse(url.searchParams.get("start")!),
          signal: options.signal,
        });
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      })));
    const first = await connect();
    const second = await connect();
    first.socket.send(JSON.stringify({ type: "setup", start: "2020-01-02T14:30:00Z" }));
    await waitFor(first.messages, "setup");
    first.socket.send(JSON.stringify({ type: "subscribe", symbol: "AAPL", trades: true, quotes: true }));
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 40));
    second.socket.send(JSON.stringify({ type: "subscribe", symbol: "MSFT", trades: true, quotes: true }));
    await waitFor(first.messages, "symbol_changed");
    await vi.waitFor(() => expect(requests).toHaveLength(4));
    expect(requests.slice(0, 2).every((request) => request.signal.aborted)).toBe(true);
    expect(requests.slice(2).every((request) => request.symbol === "MSFT")).toBe(true);
    expect(requests[2]!.start).toBeGreaterThan(requests[0]!.start);
  });

  it("stops and reports an upstream failure", async () => {
    let otherSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((url: URL, options: { signal: AbortSignal }) => {
      if (url.pathname.endsWith("/trades")) return Promise.resolve(new Response("", { status: 403 }));
      otherSignal = options.signal;
      return new Promise<Response>((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      });
    }));
    const { socket, messages } = await connect();
    socket.send(JSON.stringify({ type: "setup", start: "2020-01-02T14:30:00Z" }));
    await waitFor(messages, "setup");
    socket.send(JSON.stringify({ type: "subscribe", symbol: "AAPL", trades: true, quotes: true }));
    await waitFor(messages, "error");
    expect(messages.find((message) => message.type === "error")?.error).toContain("status 403");
    expect(otherSignal?.aborted).toBe(true);
    socket.send(JSON.stringify({ type: "status" }));
    await waitFor(messages, "status");
    expect(messages.find((message) => message.type === "status")?.symbol).toBeNull();
  });
});
