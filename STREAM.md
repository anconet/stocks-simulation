# Simulation service

Node.js 24 or newer and npm are required for local development. Historical SIP
data requires Alpaca credentials and appropriate feed access.

```sh
npm ci
cp .env.example .env
# Set ALPACA_API_KEY and ALPACA_API_SECRET in .env.
npm run dev
```

The service listens on port 3000 by default. `PORT` changes the port;
environment variables take precedence over `.env`. Use `npm test` for tests
and `npm run build` followed by `npm start` for a production-style local run.
See the [API specification](src/api.spec.md) for the WebSocket protocol.

For Docker Compose, install dependencies on the host and configure credentials
as above. The default configuration uses Nodemon:

```sh
docker compose up --build
# Or explicitly:
docker compose -f compose.Development.yaml up --build
docker compose -f compose.Production.yaml up --build
```

Production runs Node.js directly. The containers mount `src`, `node_modules`,
and `package.json` from the host read-only; native dependencies must be
compatible with the Linux Alpine container. Use the same `-f` option with
`docker compose down` to stop the selected configuration.

The WebSocket does not authenticate clients or restrict origins; do not expose
it publicly without access controls. `/health` does not check Alpaca access.
