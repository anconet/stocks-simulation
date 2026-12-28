This is a general repo for stock related simluations

## Run the simulation service

Docker Compose 2.24.4 or newer and Alpaca SIP credentials are required.

```sh
git submodule update --init --recursive
npm ci
cp .env.example .env
# Set ALPACA_API_KEY and ALPACA_API_SECRET in .env.
docker compose up --build
```

The default configuration runs the service with Nodemon. To select a
configuration explicitly:

```sh
docker compose -f compose.Development.yaml up --build
# Or:
docker compose -f compose.Production.yaml up --build
```

Production runs Node.js directly; restart the containers after source changes.

The stream listens on port 3000 by default; set `PORT` to change it. The
service fetches historical SIP trades and quotes directly from Alpaca.

The stream simulates live stock data by replaying historical data over a
WebSocket. See [STREAM.md](STREAM.md) for local and Compose setup.

/orders
- Simulates placing buy sell Limit orders.
- Requires front end to specify
    - Which stream service are we using?
        - This local streamer?
        - Alpaca
        - Etc...

