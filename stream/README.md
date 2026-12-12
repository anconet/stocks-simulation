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

For a production-style local run, use `npm run build` followed by
`npm start`. Tests live alongside the source files and can be run with
`npm test`.

## Run with Docker Compose

The development and production Compose files share the settings in
`compose.yaml`. The default `docker compose up --build` also runs the
development configuration.

### Development

```sh
npm ci
docker compose -f compose.Development.yaml up --build
```

The development container runs the source with Nodemon and restarts when
TypeScript files change. Install dependencies on the host first, including
development dependencies for Nodemon.

### Production

```sh
npm ci
docker compose -f compose.Production.yaml up --build
```

The production container sets `NODE_ENV=production` and runs the source with
Node.js directly, without Nodemon. Restart the container to pick up source
changes.

Both configurations mount the host's `src`, `node_modules`, and `package.json`
read-only instead of copying them into the image; neither is a standalone
image. Host dependencies with native components must be compatible with the
container's Linux Alpine environment and architecture.

Visit <http://localhost:3000/> or <http://localhost:3000/health>. To change
the host and container port, set `PORT` in `.env` or the shell environment
before starting Compose. The shell environment takes precedence over `.env`.
Compose passes `PORT` to the container; other `.env` values are not passed
automatically. Local `.env` files are not included in the image.

Stop the server with Ctrl+C, then use the same `-f` option with
`docker compose -f compose.Development.yaml down` or
`docker compose -f compose.Production.yaml down` to remove the container and
network.