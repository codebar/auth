# Design

## Context

See [the proposal](proposal.md) and [the HTTP log privacy spec](specs/http-log-privacy/spec.md).

`bin/start.sh` renders `config/nginx.conf.erb` and starts nginx in front of Node. Nginx uses the [default combined format](https://nginx.org/en/docs/http/ngx_http_log_module.html#log_format). A local request with no upstream put the synthetic query value in both nginx output streams.

The installed `hono-pino` uses `c.req.path` and binds all request headers. A production-mode request logged a synthetic value from `Referer` but omitted a different value from the request query. The Heroku app's `http-router-no-log-query` flag is off.

## Goals / Non-Goals

**Goals:** Remove sensitive URL fields at the source. Keep a request record for failures. Prove that the original request still reaches the application.

**Non-Goals:** Filter arbitrary client text for token patterns. Change token generation, lifetime, or email delivery. Rewrite historical logs or change retention.

## Decisions

1. Use a named `auth_access` format on nginx stdout. Replace `$request` with `$request_method $uri $server_protocol` and remove `$http_referer`. Keep the other combined-format fields. [Nginx distinguishes `$uri` from `$request_uri`](https://nginx.org/en/docs/http/ngx_http_core_module.html#var_uri), which includes the original query. A route-specific map would leave callbacks and other queries in the log. Leave `proxy_pass` untouched so nginx forwards the original query.
2. Set `error_log /dev/null` at `http` scope and retain the main stderr destination. [Nginx supports separate error destinations by scope](https://nginx.org/en/docs/ngx_core_module.html#error_log). A higher severity can still emit request details. A route-specific destination would leave early HTTP failures and referrers on other routes outside the protection.
3. Add `req.headers.referer` to the Pino redaction list in `src/app/app.js`. A later request can carry the verification URL in `Referer`, so apply the redaction on all routes. Keep the existing request bindings and redactions. The regression test also checks stdout and stderr when the verification handler throws. The Pino request fields alone do not describe the error output.
4. Require the [Heroku router redaction flag](https://devcenter.heroku.com/articles/http-routing#query-string-redaction). The [documented router fields](https://devcenter.heroku.com/articles/http-routing#heroku-router-log-format) do not include `Referer`. The flag covers the query string only. The downstream check fails if either marker appears in a router record or elsewhere in the check window.

## Risks / Trade-offs

- **Less detail for nginx failures:** Use the access status and application logs to diagnose failures. The nginx access record still identifies the route and status when the upstream is down.
- **Limits of field redaction:** Arbitrary client text is outside this guarantee. A marker match in any record during the production check is still a failure.
- **False pass in downstream checks:** Match the test requests to the router, nginx access, and application records in both stores. If records are missing at the five-minute deadline and no marker appears, the result is inconclusive.
- **A rollback can restore the nginx leak:** Keep router redaction enabled. Prefer a forward fix. If a rollback restores a log source that exposes tokens, record the lost protection. Repeat the synthetic production check after the fix.

## Migration Plan

Check the router flag before deploy. If it is off, obtain approval before you enable it. Do not deploy until the flag reads `enabled: true`. Document the flag in the Heroku setup and deployment instructions.

Deploy the nginx and Hono changes together. Run the synthetic production check in task 3.4. If it fails or is inconclusive, stop verification and investigate. Run the dedicated-account sign-in check only after the synthetic check passes.
