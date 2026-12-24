# Proposal

## Why

Nginx limits requests by the address of the Heroku router, not by the address of the visitor. A scanner gets a separate allowance on each router address, and visitors on the same router address share one. See [codebar/auth#129](https://github.com/codebar/auth/issues/129).

## What Changes

- Key the nginx rate limit on the visitor address. Nginx reads that address from `X-Forwarded-For` and trusts only the Heroku router range and the published Cloudflare ranges.
- Keep the limit itself: 10 requests per second with a burst of 20, and a 503 for the excess.
- Write the router address to the nginx access log, as now. Visitor addresses stay out of that log.
- Pass the visitor address to the application in `X-Client-IP`. Better Auth reads the address from that header only, and session records then store it.
- Add Bats tests for the key, for forged headers, for the new header, and for the access log. Add an application test for the Better Auth limit.
- Document where the Cloudflare ranges come from and how to update them.

## Capabilities

### New Capabilities

- `edge-rate-limiting`: How the edge counts requests for each visitor and rejects the excess.
- `auth-endpoint-rate-limiting`: How the application identifies the visitor when it limits requests to the authentication endpoints.

`http-log-privacy` also gets one new requirement. The unarchived change `stop-logging-magic-link-tokens` introduces that capability, so it is not in `openspec/specs/` yet.

### Modified Capabilities

## Impact

- `config/nginx.conf.erb`, `src/auth.js`, `test/integration/`, `test/ci/nginx-edge-smoke.bats`, `.github/workflows/ci.yml` (step name only), and `docs/deployment.md`.
- The last address that nginx appends to `X-Forwarded-For` for the application changes from the router address to the visitor address. Better Auth stops reading that header, and the application request records still contain it. See [the design](design.md).
- No change to dependencies, Heroku settings, or the limits in Better Auth.
