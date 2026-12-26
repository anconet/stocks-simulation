# Stock playback API

The server listens on port 3000 by default. It provides a WebSocket API for
replaying historical candles and HTTP endpoints for basic status checks. The
API has no authentication or WebSocket origin restriction; do not expose it
publicly without appropriate access controls.

## WebSocket `/stream`

Connect to `ws://localhost:3000/stream` (or `/ws`). Use `wss://` when connecting
through an HTTPS reverse proxy. The path must match exactly; query strings are
not accepted. Messages in both directions are JSON.

### Subscribe

After the connection opens, send:

```json
{
  "type": "subscribe",
  "symbol": "AAPL",
  "interval": "1 minute",
  "start": "2026-11-30T14:30:00.000Z",
  "end": "2026-11-30T21:00:00.000Z",
  "playbackSpeedUp": true
}
```

| Field | Required | Description |
| --- | --- | --- |
| `type` | Yes | Must be `subscribe`. |
| `symbol` | Yes | Stock symbol, 1–20 characters: letters, digits, `.`, `/`, or `-`; the first character must be a letter or digit. The server converts it to uppercase. |
| `interval` | Yes | `10 second`, `1 minute`, `1 hour`, or `1 day`. |
| `start` | Yes | Start date-time, inclusive. |
| `end` | Yes | End date-time, inclusive and not earlier than `start`. |
| `playbackSpeedUp` | No | When `true`, send one candle every 10 seconds; otherwise use the requested interval. Only the boolean `true` enables speed-up. |

Send dates as UTC ISO 8601 strings, for example with `Date.toISOString()`.
The server parses date strings using JavaScript's `Date` constructor and
converts them to UTC before requesting historical data. Availability depends
on Yahoo Finance; older one-minute data and some ranges may be unavailable.

The server also accepts `ticker`, `stockTicker`, or `stock` in place of
`symbol`; `startTime` or `startDateTime` in place of `start`; `endTime` or
`endDateTime` in place of `end`; and `speedUp` or `speedup` in place of
`playbackSpeedUp`. Prefer the field names in the example. For intervals,
`10s`, `10 sec`, `10 seconds`, `1m`, `1 min`, `1 minutes`, `1h`, `1 hr`,
`1 hours`, `1d`, and `1 days` are also accepted, ignoring case and surrounding
whitespace. Underscores and hyphens are treated as spaces.

The server immediately acknowledges a valid command, before fetching candles:

```json
{
  "type": "subscribed",
  "symbol": "AAPL",
  "interval": "1 minute",
  "start": "2026-11-30T14:30:00.000Z",
  "end": "2026-11-30T21:00:00.000Z",
  "playbackSpeedUp": true
}
```

An acknowledgement does not guarantee that the historical-data request will
succeed or return any candles.

### Candle messages and playback

Once the fetch completes, the first available candle is sent immediately.
Each message contains a `candle` object:

```json
{
  "type": "candle",
  "candle": {
    "t": "2026-11-30T14:30:00.000Z",
    "o": 100,
    "h": 101,
    "l": 99,
    "c": 100.5,
    "v": 1000,
    "n": null,
    "vw": null
  }
}
```

`t` is the UTC candle timestamp; `o`, `h`, `l`, `c`, and `v` are open,
high, low, close, and volume. Yahoo does not provide trade count (`n`) or
volume-weighted average price (`vw`), so these are `null`.

The historical service supplies **one-minute candles**. Currently, `10 second`
changes the playback interval but does not produce ten-second candles.
`1 hour` and `1 day` aggregate the available one-minute candles into UTC
hour and calendar-day buckets; the first and last buckets can be partial.
Without speed-up, messages are spaced by the selected interval, regardless of
gaps between historical timestamps. With speed-up, they are spaced by 10
seconds.

When playback finishes, the server sends:

```json
{ "type": "completed" }
```

For a nonempty result, completion is sent one playback interval after the last
candle. For an empty result, it is sent immediately after the fetch completes.

### Unsubscribe and connection lifecycle

Send `{ "type": "unsubscribe" }` to stop the currently scheduled playback
timer. The server responds with `{ "type": "unsubscribed" }`. The alternative
`{ "command": "unsubscribe" }` is also accepted. Closing the WebSocket clears
the currently scheduled timer.

**Current limitation:** unsubscribe and a new subscription do not cancel an
in-flight historical-data request. Its candles or an error may still arrive
after an unsubscribe or a newer subscription, and overlapping requests can
produce interleaved playback. To reliably start a fresh stream, close the
connection and open a new one.

### Errors

Errors are sent as JSON messages; the server does not close the connection
solely for these errors:

```json
{ "type": "error", "error": "Invalid subscription" }
```

- `Invalid JSON command`: the message could not be parsed as JSON.
- `Invalid subscription`: the command type or a required field is invalid.
- `Historicals request failed with status <status>`: the historical service
  returned an unsuccessful HTTP response.
- `Historicals returned an invalid response`: the response did not contain a
  `bars` array.
- Other error text can be returned for network or response parsing failures.

### Browser example

```js
const protocol = location.protocol === "https:" ? "wss:" : "ws:";
const socket = new WebSocket(`${protocol}//${location.host}/stream`);

socket.addEventListener("open", () => {
  socket.send(JSON.stringify({
    type: "subscribe",
    symbol: "AAPL",
    interval: "1 minute",
    start: "2026-11-30T14:30:00.000Z",
    end: "2026-11-30T21:00:00.000Z",
    playbackSpeedUp: true,
  }));
});

socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.type === "candle") {
    console.log(message.candle);
  } else if (message.type === "error") {
    console.error(message.error);
  } else if (message.type === "completed") {
    socket.close();
  }
});
```

This example assumes the page and API share an origin; use the API host instead
of `location.host` if they are deployed separately. Choose a date range
available from Yahoo Finance.

## HTTP endpoints

- `GET /` returns `{"message":"Hello from the Node.js server!"}`.
- `GET /health` returns `{"status":"ok"}`. This does not check the historical
  service's availability.
- Unknown HTTP paths return `404`.
