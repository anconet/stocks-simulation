# Simulation service API

The service replays historical Alpaca SIP trades and quotes. It replaces the
former Yahoo-candle playback API. It does not authenticate clients or restrict
WebSocket origins; do not expose it publicly without access controls.

## WebSocket

Connect to `/ws` or `/stream` and send JSON text commands. The clock and active
symbol are shared among connections. Stocks-alpaca uses this protocol; the
frontend accesses simulation through stocks-alpaca rather than directly.

### Set or reset the clock

```json
{"type":"setup","start":"2026-01-02T14:30:00.000Z"}
```

`start` is a UTC timestamp with seconds and up to millisecond precision. It
must not be in the future. Setup stops the active symbol and clears all
subscriptions. Every connected client receives:

```json
{"type":"setup","start":"2026-01-02T14:30:00.000Z"}
```

The clock advances at real-time speed, including while no symbol is subscribed
and while data is loading. Clients can request its current value:

```json
{"type":"status"}
```

The response contains the current clock time and active symbol, or `null` if
the clock has not been configured or there is no active symbol:

```json
{"type":"status","time":"2026-01-02T14:30:01.000Z","symbol":"AAPL"}
```

### Subscribe and unsubscribe

```json
{"type":"subscribe","symbol":"AAPL","trades":true,"quotes":true}
```

Both `trades` and `quotes` are required booleans; at least one must be true.
Symbols are normalized to uppercase. A subscribe command adds the requested
channels to this connection's subscriptions; it does not remove other
channels. The response echoes the requested channels:

```json
{"type":"subscribed","symbol":"AAPL","trades":true,"quotes":true}
```

Only one symbol is active globally. Subscribing to a different symbol stops
the previous symbol and clears its subscriptions for every connection. Every
client receives `{"type":"symbol_changed","symbol":"MSFT"}`. The new
subscription starts at the current simulation time, without resetting it.

To unsubscribe selected channels, send:

```json
{"type":"unsubscribe","trades":true,"quotes":false}
```

Omitting both channel fields unsubscribes this connection from both channels.
The response reports its remaining subscriptions:

```json
{"type":"unsubscribed","trades":false,"quotes":true}
```

When no connections remain subscribed, playback stops but the clock continues.
Closing a connection removes its subscriptions. Reset, symbol change, and
unsubscribe cancel no-longer-needed historical requests.

### Market-data events

The service fetches trades and quotes directly from Alpaca in bounded time
windows, following all pages. Both channels are fetched while a symbol is
active; each client receives only its subscribed channels. Records are merged
in timestamp order, with trades first for identical timestamps. Records due
while data loads are sent immediately to catch up; subsequent events are
scheduled against the simulation clock. Each connection is sent events with
timestamps at or after its subscription time.

While playback is active, the service also sends progress watermarks:

```json
{"type":"progress","symbol":"AAPL","time":"2026-01-02T14:30:10.000Z"}
```

No subsequently emitted event for that playback has a timestamp earlier than
the watermark. Progress advances only through data already fetched and
processed, so it can lag behind the simulation clock during loading or
catch-up. Consumers can use it to finalize simulated bars without closing them
ahead of delayed events.

```json
{"type":"trade","symbol":"AAPL","timestamp":"2026-01-02T14:30:01.123456789Z","data":{"t":"2026-01-02T14:30:01.123456789Z","p":100.5,"s":100,"x":"Q","z":"C","c":["@"],"i":"9007199254740993"}}
{"type":"quote","symbol":"AAPL","timestamp":"2026-01-02T14:30:01.234567890Z","data":{"t":"2026-01-02T14:30:01.234567890Z","bp":100.4,"bs":1,"bx":"Q","ap":100.5,"as":1,"ax":"Q","z":"C","c":[]}}
```

`data` contains the corresponding Alpaca historical record. The trade ID `i`
is encoded as a decimal string to preserve its exact value. Timestamps retain
Alpaca's precision. Stocks-alpaca is responsible for normalizing these events
and aggregating bars.

### Errors

Errors are sent as `{"type":"error","error":"..."}`. Invalid commands do not
change the simulation. If a historical request or playback fails, playback
stops, all subscriptions are cleared, and the error is sent to every
connected client. The clock continues and clients can retry subscribing.
HTTP 429 and insufficient SIP access are reported as errors; the service does
not retry them automatically.

## Configuration and HTTP

Set `ALPACA_API_KEY` and `ALPACA_API_SECRET` for historical SIP access. Recent
data may require an Alpaca subscription. `PORT` defaults to 3000.

`GET /` returns a welcome message. `GET /health` reports whether the HTTP
service is running; it does not check Alpaca availability.
