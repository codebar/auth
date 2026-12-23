# Proposal

## Why

Nginx writes the full magic-link verification URL to its access log. An upstream failure can also put the URL in the error log, and anyone with log access can use an unexpired token.

## What Changes

- Keep request paths and statuses in nginx access logs. Omit query strings and `Referer` on all routes.
- Keep nginx startup diagnostics. Stop nginx HTTP error details from entering the log drain, including when the upstream is unavailable.
- Redact `Referer` in the Hono request logger. Keep the existing path-only logging and header redactions. Test both application output streams on failure.
- Require Heroku router query redaction before deploy. Use synthetic requests to check for leaks from the query string and `Referer` in both downstream log stores.
- Leave authentication, email delivery, and historical logs unchanged.

## Capabilities

### New Capabilities

- `http-log-privacy`: Keep the request query and `Referer` from exposing verification tokens in production HTTP logs. Preserve path and status diagnostics.

### Modified Capabilities

## Impact

- [codebar/auth#120](https://github.com/codebar/auth/issues/120)
- `config/nginx.conf.erb`, `src/app/app.js`, the nginx CI smoke test, and the HTTP boundary tests.
- Heroku production feature settings and deployment documentation. Nginx HTTP errors will still have an access record with a status, but will lose the separate error detail.
