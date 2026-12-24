This is a general repo for stock related simluations

## Run the stream and historicals services

The root Compose files start both services on a shared network. Docker Compose
2.24.4 or newer is required. Check out `stocks-yahoo` alongside this repository
as `../stocks-yahoo` before starting.

```sh
git submodule update --init --recursive
npm ci --prefix stream
npm ci --prefix ../stocks-yahoo
docker compose up --build
```

The default configuration runs both services with Nodemon. To select a
configuration explicitly:

```sh
docker compose -f compose.Development.yaml up --build
# Or:
docker compose -f compose.Production.yaml up --build
```

Production runs Node.js directly; restart the containers after source changes.

Stream listens on port 3000 by default; set `PORT` to change it. Historicals
is exposed on host port 3001 by default; set `HISTORICALS_PORT` to change
that port. Stream connects to `http://historicals:3000` on the Compose
network; `HISTORICALS_URL` can override that address if needed.

Both services mount their source, `node_modules`, and `package.json` from the
host read-only. Install development dependencies for Nodemon and ensure any
native dependencies are compatible with the containers' Linux Alpine
environment and architecture.

/stream
- A simulation of streaming stocks from a service.
- Pulls historical data.
- Plays the historical data out on a websocket to a front end.

/orders
- Simulates placing buy sell Limit orders.
- Requires front end to specify
    - Which stream service are we using?
        - This local streamer?
        - Alpaca
        - Etc...

