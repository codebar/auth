# Development

## Prerequisites

1. Install [Apple Container](https://github.com/apple/container)
2. Start the container service:

   ```sh
   container system start
   ```

## Running the app

The app automatically starts the Postgres container if needed:

```sh
npm run dev
```

Or manually manage the container:

```sh
npm run test:pg:start   # Start Postgres container
npm run test:pg:stop    # Stop Postgres container
npm run test:pg:status  # Check container status
```

## Environment

Copy `.envrc-dist` to `.envrc` and add your GitHub OAuth credentials:

```sh
cp .envrc-dist .envrc
# Edit .envrc to add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET
# then: source .envrc  (or use direnv/mise to load it)
```

The default `DATABASE_URL` points to the local Postgres container.

## Database

Run migrations after pulling new changes:

```sh
npm run db:migrate
```

## Testing

Tests automatically start the Postgres container if it's not running:

```sh
npm test
```

### End-to-end tests through nginx

In CI, the end-to-end tests send their requests through nginx, as in production. In a local run, `npm run e2e` connects to the app directly and skips the tests in `e2e/ingress.spec.js`.

To run all the tests through nginx on Linux, install Docker and Ruby. Make sure that `DATABASE_URL` points to a migrated database and that ports 3001 and 3002 are free. Then run the script that CI uses:

```sh
npx playwright install chromium-headless-shell
scripts/e2e-nginx.sh
```

The script starts nginx and the app, runs the tests, and stops both. If a step fails, it prints the nginx and application logs.

Nginx permits 10 requests per second with a burst of 20 for each address. If you add tests and get 503 responses, the tests exceed that limit.
