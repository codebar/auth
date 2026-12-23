# Proposal

## Why

Production traffic reaches the auth app through nginx, but no test runs the real app behind nginx. As a result, the review of [#126](https://github.com/codebar/auth/pull/126) (an upgrade of `@hono/node-server`) could not verify that path.

## What Changes

- Run the OAuth flow in the CI `e2e` job through nginx to the real app. Nginx uses the config from `config/nginx.conf.erb`.
- Add an e2e test that sends the `Host` and `X-Forwarded-Proto` values from production through nginx.
- Add an e2e test that sends the user agent of the planner to the token, userinfo and JWKS endpoints. Nginx drops requests from some HTTP clients by user agent, and the planner must not be one of them.
- Make the `e2e` job fail when nginx or the app does not become ready.
- Keep the current Bats tests for scanner paths and log privacy.

The app and the nginx config do not change.

This change covers the first two items of [#128](https://github.com/codebar/auth/issues/128). The user agent test is an addition to that issue. The other five items stay open.

## Capabilities

### New Capabilities

- `ingress-request-handling`: How sign-in requests and planner requests pass through nginx to the app.

### Modified Capabilities

## Impact

- `.github/workflows/ci.yml`: the `e2e` job.
- `e2e/`: one new spec file, and a check of the magic link origin in the OAuth spec.
- `docs/development.md`: instructions for a local run through nginx.
- No new npm dependency. The job uses the `nginx:alpine` image that the `nginx-edge-config` job already uses.
