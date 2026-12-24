# infraNodeJsGeneric

This is a generic NodeJs Docker.

Includes
* Basic server
* Typescript
* Vitest
* Nodemon
* dotenv
* express

## Requirements

Node.js 24 or newer and npm are required for local development. Docker and
Docker Compose are required to build and run the container with Compose.

## Run locally

```sh
npm ci
cp .env.example .env
npm run dev
```

The server listens on `0.0.0.0:3000` by default. Set `PORT` in `.env` or the
environment to change the port; environment variables take precedence.
`GET /` returns a welcome message and `GET /health` returns the server status.
Nodemon restarts the server when TypeScript files change.

Playback requires a separate historicals service. For local Node.js runs,
`HISTORICALS_URL` defaults to `http://localhost:3001`; set it to the service's
base URL if it is running elsewhere.
The historicals service must accept `POST /candles` with a JSON body containing
`symbol`, `start`, and `end`.

The entry point [index.ts](src/index.ts) starts the HTTP server created by
[server.ts](src/server.ts). HTTP routes are defined in [app.ts](src/app.ts),
and [websocket.ts](src/websocket.ts) handles WebSocket connections and playback.
See the [API specification](src/api.spec.md) for the frontend API.

For a production-style local run, use `npm run build` followed by
`npm start`. Tests live alongside the source files and can be run with
`npm test`.

## Run with Docker Compose

The development and production Compose files share the settings in
`compose.yaml`. Install stream dependencies from the `stream` directory before
using any Compose configuration:

```sh
npm ci
```

The default `docker compose up --build` runs the stream service with its
development command. The Compose files do not start historicals; the
surrounding deployment must provide it. The [repository root Compose files](../readme.md#run-the-stream-and-historicals-services)
start both services together.

Compose passes `HISTORICALS_URL` to the stream container, defaulting to
`http://historicals:3000`. That name works when a higher-level deployment
places a service named `historicals` on the same Docker network. Otherwise,
set `HISTORICALS_URL` to a URL reachable from the stream container. A separate
Compose project does not share the stream project's default network
automatically; the higher-level deployment must arrange connectivity.
`localhost` inside the stream container refers to that container, not the host.
The stream health endpoint does not check historicals availability.

### Development

```sh
docker compose -f compose.Development.yaml up --build
```

The development container runs the source with Nodemon and restarts when
TypeScript files change. Development dependencies must be installed on the
host for Nodemon.

### Production

```sh
docker compose -f compose.Production.yaml up --build
```

The production container sets `NODE_ENV=production` and runs the source with
Node.js directly, without Nodemon. Restart the container to pick up source
changes.

Both configurations mount the stream service's `src`, `node_modules`, and
`package.json` read-only; its image is not standalone. Host dependencies with
native components must be compatible with the container's Linux Alpine
environment and architecture.

Visit <http://localhost:3000/> or <http://localhost:3000/health>. To change
the host and container port, set `PORT` in `.env` or the shell environment
before starting Compose. The shell environment takes precedence over `.env`.
Compose passes `PORT` and `HISTORICALS_URL` to the container; other `.env`
values are not passed automatically. Local `.env` files are not included in
the image.

Stop the server with Ctrl+C, then use the same `-f` option with
`docker compose -f compose.Development.yaml down` or
`docker compose -f compose.Production.yaml down` to remove the container and
network.