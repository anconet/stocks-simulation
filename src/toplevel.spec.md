# Stocks simulation

## Purpose

The service simulates live market data by replaying historical Alpaca SIP
quotes and trades over a WebSocket to stocks-alpaca. It fetches the historical
data directly from the Alpaca REST API using credentials configured for
stocks-simulation. Credentials are not sent from the frontend.

The new simulation replaces the existing Yahoo-candle simulation API and
frontend simulation page.

## Simulation setup and clock

- The frontend connects to the stocks-alpaca WebSocket and selects simulation
  mode. Mode selection is global: all connected clients switch together.
- The frontend supplies a simulation start date and time in US Eastern time.
  The rest of the system uses UTC.
- Stocks-alpaca connects to stocks-simulation and sends the simulation start
  date and time. Stocks-simulation serves a WebSocket for this connection.
- There is one shared simulation clock. Any connected client may change the
  symbol or reset the simulation time for all clients.
- The clock advances at real-time speed, including while no symbol is
  subscribed and while historical data is loading. The simulation can continue
  until the present; what happens after reaching the present is not specified.
- When a historical request finishes, events that became due while the data
  was loading are sent immediately to catch up. Subsequent events are played
  at real-time speed.
- If historical data cannot be fetched or playback fails, stop and report an
  error.

## Subscriptions and playback

- After setup, stocks-simulation accepts quote and trade subscriptions for a
  symbol. Only one symbol runs at a time.
- The frontend requests quotes, trades, 10-second bars, and one-minute bars
  from stocks-alpaca.
- Stocks-alpaca subscribes to quotes and trades from stocks-simulation.
  Stocks-simulation fetches the historical SIP data and replays it to
  stocks-alpaca as live data.
- Stocks-alpaca aggregates trades into 10-second and one-minute bars. It must
  also aggregate live trades into one-minute bars.
- Stocks-simulation needs to implement only the WebSocket interfaces required
  by stocks-alpaca, in addition to the simulation setup command.

## Stopping and changing symbols

- The frontend can stop streaming a symbol or close its WebSocket to
  stocks-alpaca. Stocks-alpaca then unsubscribes from the symbol's trades and
  quotes on stocks-simulation.
- Starting a new symbol does not restart the simulation. Stocks-simulation
  fetches its data starting at the current simulation time.
- Resetting the simulation stops the current symbol, sets a new simulation
  start time, and waits for a new symbol subscription.
