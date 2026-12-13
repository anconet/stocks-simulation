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

The entry point [index.ts](src/index.ts) starts the HTTP server created by
[server.ts](src/server.ts). HTTP routes are defined in [app.ts](src/app.ts),
and [websocket.ts](src/websocket.ts) handles WebSocket connections and playback.
See the [API specification](src/api.spec.md) for the frontend API.

For a production-style local run, use `npm run build` followed by
`npm start`. Tests live alongside the source files and can be run with
`npm test`.

## Run with Docker Compose

The development and production Compose files share the settings in
`compose.yaml`. Run the following installation commands from the `stream`
directory before using any Compose configuration:

```sh
npm ci
npm ci --prefix stocks-yahoo/historicals
```

The default `docker compose up --build` runs both services with their default
development commands.

### Development

```sh
docker compose -f compose.Development.yaml up --build
```

Both development containers run the source with Nodemon and restart when
TypeScript files change. Both services need development dependencies installed
on the host for Nodemon.

### Production

```sh
docker compose -f compose.Production.yaml up --build
```

Both production containers set `NODE_ENV=production` and run the source with
Node.js directly, without Nodemon. Restart the containers to pick up source
changes.

Both configurations mount each service's `src`, `node_modules`, and
`package.json` read-only; neither image is standalone. Host dependencies with
native components must be compatible with the container's Linux Alpine
environment and architecture.

Visit <http://localhost:3000/> or <http://localhost:3000/health>. To change
the host and container port, set `PORT` in `.env` or the shell environment
before starting Compose. The shell environment takes precedence over `.env`.
The historicals service is available on host port 3001 by default; set
`HISTORICALS_PORT` to change it.
Compose passes `PORT` to the container; other `.env` values are not passed
automatically. Local `.env` files are not included in the image.

Stop the server with Ctrl+C, then use the same `-f` option with
`docker compose -f compose.Development.yaml down` or
`docker compose -f compose.Production.yaml down` to remove the container and
network.