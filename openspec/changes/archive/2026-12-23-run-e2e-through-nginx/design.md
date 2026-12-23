# Design

## Context

See [the proposal](proposal.md) for the motivation.

In production, `bin/start.sh` gives `$PORT` to nginx and `$PORT + 1` to the app. In CI, the `e2e` job starts `node src/index.js` on port 3001, and Playwright connects to it directly. The Bats tests run nginx in Docker with host networking, but their upstream is a Ruby stub.

A local trial on 2026-12-23 used the rendered template, `nginx:alpine` and the app from `c796dee`. It gave these results:

- The current OAuth spec passed through nginx without a change. It sent 13 requests in less than one second.
- Nginx closed the connection for the user agents `curl/8.5.0` and `Ruby` (status 444).
- The user agent `Codebar Planner/1.0` reached the token, userinfo and JWKS endpoints.
- An authorize request with production proxy headers returned a 302 redirect to `/login`.
- Nginx added `Server: nginx` to each response.

## Goals / Non-Goals

**Goals:** Use the same nginx template and the same port layout as production. Make a run that skips nginx fail in CI.

**Non-Goals:**

- Cloudflare, the Heroku router and the Heroku nginx build are not part of the test.
- The job does not run `bin/start.sh`. That script needs an nginx binary and the `mime.types` file on the host.
- HTTPS cookies stay in the scope of a different item in #128.

## Decisions

1. **Nginx takes port 3001 and the app takes port 3002.** The base URL, the trusted origins and the redirect URIs keep their defaults, so `playwright.config.js` does not change. The alternative is a new public port, which needs changes in each of those places.
2. **Nginx runs in `nginx:alpine` with `--network host`.** The Bats tests use the same image and network mode. The app sees nginx as a loopback peer, so the development route for magic links continues to work. With a bridge network, nginx cannot reach the app at `127.0.0.1` and returns 502. For the same reason, other machines can read the magic links through nginx if it listens on all interfaces. The local instructions bind nginx to `127.0.0.1`.
3. **A new file, `e2e/ingress.spec.js`, holds the ingress tests.** Each test makes sure that the response has `Server: nginx`, because the app does not send that header. The OAuth spec uses the same port, so this check also shows that nginx owns that port. The OAuth spec follows the address in the magic link. It makes sure that the link has the public origin, because cookies ignore the port and a link to the app port also signs the user in.
4. **The ingress tests always run in CI.** GitHub Actions sets `CI`, and the tests do not skip when it is set. In a local run, they skip unless `E2E_THROUGH_NGINX=1`, so `npm run e2e` continues to work against `npm run dev`. The alternative is to require nginx for all local runs, but local setup on macOS uses Apple Container and has no nginx step.
5. **The planner tests use responses that need no session.** The JWKS endpoint returns 200, the token endpoint returns `invalid_grant` and the userinfo endpoint returns 401 with `invalid_request`. Each response comes from the app, so it shows that nginx passed the request. `test/integration/` already covers a full token exchange without nginx.
6. **The readiness check sends a browser user agent and has an explicit failure.** Nginx drops the default curl user agent. The current loop continues to the tests after 30 failed attempts. The new loop stops the job and prints both logs. Each attempt has a limit of 2 seconds, so a stalled app cannot hold the job. The loop requires status 200, because `curl -f` also accepts a redirect. It also requires `Server: nginx` in the response, so the job stops before the tests if nginx is not on the public port.

## Risks / Trade-offs

- **The rate limit can reject test requests.** Nginx permits 10 requests per second with a burst of 20 for each IP address. A full local run, with the readiness check, sent 20 requests. Nginx accepts 21 at once, so the run passes with almost no space for more tests. → Keep the total at 20 or less. If more tests are necessary, add a delay between the spec files. Do not change the limit in the template for the tests.
- **The proxy header test does not show that nginx forwards the header values.** The app uses a fixed base URL, so its response is the same if nginx drops them. → The test shows only that such requests get a normal response, as #128 asks.
- **The planner user agent is a copy of a value in another repository.** If the planner changes it, this test does not fail. → A comment in the test names the source file in `codebar/planner`.
- **The nginx version in CI can differ from the version on Heroku.** → The Bats tests have the same limit. This change does not remove it.
