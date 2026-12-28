import { afterEach, describe, expect, it, vi } from "vitest";
import { historicalEvents, timestampNanoseconds } from "./historical.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("historical SIP events", () => {
  it("paginates without losing exact trade IDs or timestamp precision", async () => {
    vi.stubEnv("ALPACA_API_KEY", "test-key");
    vi.stubEnv("ALPACA_API_SECRET", "test-secret");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(
        '{"trades":{"AAPL":[{"t":"2026-01-02T10:00:00.000000001Z","p":10,"s":1,"x":"Q","z":"C","c":["@"],"i":9007199254740993}]},"next_page_token":"next"}',
      ))
      .mockResolvedValueOnce(Response.json({
        trades: { AAPL: [{ t: "2026-01-02T10:00:00.000000002Z", p: 11, s: 1, x: "Q", z: "C", c: [], i: 42 }] },
        next_page_token: null,
      }));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    const events = [];
    for await (const event of historicalEvents(
      "trades", "AAPL", "2026-01-02T10:00:00.000Z", "2026-01-02T10:00:01.000Z", signal,
    )) events.push(event);

    expect(events.map((event) => event.data.i)).toEqual(["9007199254740993", "42"]);
    expect(timestampNanoseconds(events[1]!.timestamp) - timestampNanoseconds(events[0]!.timestamp)).toBe(1n);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, options] = fetchMock.mock.calls[1]!;
    expect(new URL(String(url)).searchParams.get("page_token")).toBe("next");
    expect(new URL(String(url)).searchParams.get("feed")).toBe("sip");
    expect(new Headers(options.headers).get("APCA-API-KEY-ID")).toBe("test-key");
    expect(options.signal).toBe(signal);
  });

  it("rejects repeated pagination tokens instead of returning incomplete data", async () => {
    vi.stubEnv("ALPACA_API_KEY", "test-key");
    vi.stubEnv("ALPACA_API_SECRET", "test-secret");
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() =>
      Promise.resolve(Response.json({ quotes: {}, next_page_token: "same" }))));
    const collect = async () => {
      for await (const _event of historicalEvents(
        "quotes", "AAPL", "2026-01-02T10:00:00.000Z", "2026-01-02T10:00:01.000Z",
        new AbortController().signal,
      )) { /* consume pages */ }
    };
    await expect(collect()).rejects.toThrow("invalid pagination token");
  });
});
