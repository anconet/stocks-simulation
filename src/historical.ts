type Channel = "trades" | "quotes";

export type MarketEvent = {
  type: "trade" | "quote";
  symbol: string;
  timestamp: string;
  data: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function timestampNanoseconds(value: string): bigint {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  if (!match) throw new Error("Invalid UTC timestamp");
  const seconds = Date.parse(`${match[1]}Z`);
  if (!Number.isFinite(seconds) || new Date(seconds).toISOString().slice(0, 19) !== match[1]) {
    throw new Error("Invalid UTC timestamp");
  }
  return BigInt(seconds) * 1_000_000n + BigInt((match[2] ?? "").padEnd(9, "0"));
}

function parseResponse(text: string): unknown {
  return JSON.parse(text, (key: string, value: unknown, ...extra: unknown[]) => {
    if (key !== "i" || typeof value !== "number") return value;
    const context = extra[0];
    if (!isRecord(context) || typeof context.source !== "string" || !/^\d+$/.test(context.source)) {
      throw new Error("Alpaca returned an invalid trade ID");
    }
    return context.source;
  });
}

function validateEvent(channel: Channel, symbol: string, value: unknown): MarketEvent {
  if (!isRecord(value) || typeof value.t !== "string") {
    throw new Error("Alpaca returned invalid market data");
  }
  timestampNanoseconds(value.t);
  const fields = channel === "trades" ? ["p", "s"] : ["bp", "bs", "ap", "as"];
  if (!fields.every((field) => typeof value[field] === "number" && Number.isFinite(value[field]))) {
    throw new Error("Alpaca returned invalid market data");
  }
  const exchanges = channel === "trades" ? ["x"] : ["bx", "ax"];
  if (!exchanges.every((field) => typeof value[field] === "string") ||
      typeof value.z !== "string" || !Array.isArray(value.c) ||
      !value.c.every((condition: unknown) => typeof condition === "string")) {
    throw new Error("Alpaca returned invalid market data");
  }
  if (channel === "trades" && (typeof value.i !== "string" || !/^\d+$/.test(value.i))) {
    throw new Error("Alpaca returned an invalid trade ID");
  }
  return { type: channel === "trades" ? "trade" : "quote", symbol, timestamp: value.t, data: value };
}

export async function* historicalEvents(
  channel: Channel,
  symbol: string,
  start: string,
  end: string,
  signal: AbortSignal,
): AsyncGenerator<MarketEvent> {
  const key = process.env.ALPACA_API_KEY;
  const secret = process.env.ALPACA_API_SECRET;
  if (!key || !secret) throw new Error("ALPACA_API_KEY and ALPACA_API_SECRET are required");
  const startNs = timestampNanoseconds(start);
  const endNs = timestampNanoseconds(end);
  const tokens = new Set<string>();
  let token: string | null = null;
  let previous: bigint | undefined;

  do {
    const url = new URL(`https://data.alpaca.markets/v2/stocks/${channel}`);
    url.search = new URLSearchParams({
      symbols: symbol, feed: "sip", start, end, sort: "asc", limit: "1000",
      ...(token !== null ? { page_token: token } : {}),
    }).toString();
    const response = await fetch(url, {
      headers: { "APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret },
      signal,
    });
    if (!response.ok) throw new Error(`Alpaca ${channel} request failed with status ${response.status}`);
    const body = parseResponse(await response.text());
    if (!isRecord(body) || !isRecord(body[channel]) ||
        !("next_page_token" in body) ||
        (body.next_page_token !== null && typeof body.next_page_token !== "string")) {
      throw new Error(`Alpaca returned an invalid ${channel} response`);
    }
    const values = body[channel][symbol] ?? [];
    if (!Array.isArray(values)) throw new Error(`Alpaca returned invalid ${channel}`);
    for (const value of values) {
      signal.throwIfAborted();
      const event = validateEvent(channel, symbol, value);
      const time = timestampNanoseconds(event.timestamp);
      if (time < startNs || time > endNs || (previous !== undefined && time < previous)) {
        throw new Error(`Alpaca returned out-of-range or unordered ${channel}`);
      }
      previous = time;
      yield event;
    }
    token = body.next_page_token;
    if (token !== null) {
      if (!token || tokens.has(token)) throw new Error("Alpaca returned an invalid pagination token");
      tokens.add(token);
    }
  } while (token !== null);
}
