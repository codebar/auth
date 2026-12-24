# Tasks

**Goal:** Keep verification tokens out of production HTTP logs without changing sign-in.

**Constraints:** Use only synthetic tokens in log tests. Skip Tap coverage analysis per the coverage decision. Run the new regression tests before each logging change.

**References:** [Spec](specs/http-log-privacy/spec.md) and [design](design.md).

## 1. Nginx output

- [x] 1.1 Extend `nginx-edge-config` in `.github/workflows/ci.yml`. Use the rendered template and the existing `nginx:alpine` smoke container to test these cases:
  - With no upstream, send `GET /api/auth/magic-link/verify?token=synthetic-nginx-query&callbackURL=%2Fprofile`. Expect 502 and an access record with the method, path, protocol, and status. Assert that the request field has no query.
  - Send `GET /login?probe=synthetic-nginx-other` with a verification URL in `Referer`. Put `synthetic-nginx-referrer` in that URL. Expect a path-only access record for `/login`.
  - Collect both streams from `docker logs` before container teardown. Assert that none of the three markers appears. Run against the original template and make sure that the leak assertions fail.
- [x] 1.2 Update `config/nginx.conf.erb`. Write `auth_access` to stdout and set the HTTP error destination to `/dev/null`. Keep the main stderr destination. Run the rendered config syntax test and make sure that the smoke tests pass. Keep the existing route checks.
- [x] 1.3 Add a query pass-through case to the nginx smoke test. Run the container in host network mode on the Ubuntu runner. Start a temporary HTTP stub on loopback port 3001 after the no-upstream checks. Have it return the original request target as plain text. Make sure that the body matches `/api/auth/magic-link/verify?token=synthetic-nginx-query&callbackURL=%2Fprofile` exactly. Make sure that neither nginx stream contains the marker. Clean up the stub and the container on exit.

## 2. Application output

- [x] 2.1 Add production-mode subprocess cases to `test/integration/http-boundaries.test.js`. Use `createApp` with a fake `auth.handler`. Capture stdout and stderr separately. Keep the synthetic query and referrer markers distinct.
  - Return 302 to `/login?error=INVALID_TOKEN` from the handler. Send a verification request and then a `/login` request with `Referer`. Assert that the handler receives the original query and that the redirect is unchanged. Assert that the log contains both request paths.
  - Throw a fixed error with no request data from the handler. Send a verification request with markers in the query and `Referer`. Assert that the response is 500. Assert that the request record contains the path and status.
  - For both cases, assert that neither marker appears in stdout or stderr. Run `npx tap --disable-coverage test/integration/http-boundaries.test.js`. Make sure that the referrer assertion fails before the fix.
- [x] 2.2 Add `req.headers.referer` to the Pino redaction paths in `src/app/app.js`. Repeat the Tap command. Make sure that both new cases and the existing cookie, authorization, and user-agent assertions pass.

## 3. Deployment and integration

- [x] 3.1 Document router redaction in `docs/heroku-setup.md` and `docs/deployment.md`. Make sure that the setup command enables `http-router-no-log-query` and that the deploy check reports its current state. Document how to use the access status and application logs after nginx HTTP error details stop.
- [x] 3.2 Run the affected tests with coverage off. Run `npm run lint` and `npm run prettier:check`. Make sure that the nginx CI job also passes before merge.
- [x] 3.3 Before production rollout, run `heroku features --app codebar-auth-production --json`. If `http-router-no-log-query` is off, get explicit approval before you enable it. Run `heroku features:enable http-router-no-log-query --app codebar-auth-production` only after approval. Read the flag again after any change. Do not deploy unless it reads `enabled: true`.
- [x] 3.4 After deployment, check the raw archive and the indexed log store with synthetic requests. Use the operator's private log access instructions.
  - Record the UTC start time. Send a verification request with an invalid synthetic token. Send a separate follow-up request with another synthetic token in `Referer`. Record the method, path, status, and request time for each request. Use the request ID where the record provides it.
  - Allow up to five minutes for the router, nginx access, and application records for both requests to arrive in each store. Search all records in the test window for both markers. Record the sources present, marker counts, and result. Do not copy full log records into shared notes.
  - Fail if either marker appears in either store. If no marker appears but you cannot identify all expected records by the deadline, mark the check inconclusive. Pass only if the expected records arrive in both stores and both counts are zero.
  - Result on 2026-12-23: pass. Both stores contained the router, nginx access, and application records for both requests. Each store had zero matches for each marker. The log store pipeline removes the router path, so the Heroku log output was also read. It showed the verification path with the query redacted.
- [x] 3.5 **Skipped, not run.** Morgan Roderick (mroderick) decided on 2026-12-23 to skip this check. The original task: Run this check only after task 3.4 passes. Follow a valid magic link with a dedicated test account. Make sure that the session and the callback redirect work. Do not copy the live URL or token into the verification record.
