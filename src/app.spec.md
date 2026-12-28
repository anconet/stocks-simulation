# Simulation service requirements

The service implements the simulation below. Stocks-alpaca and the frontend
still need to be updated to use its protocol.

## Market-data simulation

- Accept a WebSocket connection from stocks-alpaca and a simulation setup
  command containing a UTC start date and time.
- Maintain one shared simulation clock that advances at real-time speed,
  including while no symbol is subscribed and while historical data loads.
- Accept trade and quote subscriptions for one symbol at a time. Fetch
  historical SIP trades and quotes directly from Alpaca using credentials
  configured on stocks-simulation, and replay them to stocks-alpaca as live
  data.
- Send events that became due while data was loading immediately to catch up,
  then continue playback at real-time speed.
- When a new symbol is selected, fetch its data starting at the current
  simulation time. Do not restart the clock.
- A simulation reset stops the current symbol, sets the new start time, and
  waits for a new subscription. Stopped, replaced, or reset subscriptions
  must not emit stale events from earlier requests.
- Stop playback and report an error if historical data cannot be fetched or
  playback fails.
- Implement only the Alpaca-like WebSocket interfaces needed by
  stocks-alpaca, along with simulation setup.

The frontend selects the globally shared market-data mode through
stocks-alpaca; it does not connect to this service directly. Stocks-alpaca
aggregates the trades into 10-second and one-minute bars.
See [toplevel.spec.md](toplevel.spec.md) and [api.spec.md](api.spec.md).

## Compose

The simulation service requires access to Alpaca's historical data API and
its own configured credentials. Yahoo historicals is not a dependency.
