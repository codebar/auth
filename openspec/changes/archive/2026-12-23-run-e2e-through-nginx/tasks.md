# Tasks

**References:** [Spec](specs/ingress-request-handling/spec.md) and [design](design.md).

**Constraints:** Do not change `src/`, `config/nginx.conf.erb` or `playwright.config.js`. For local runs, use a temporary Postgres container and not the development database.

## 1. Ingress tests

- [x] 1.1 Add `e2e/ingress.spec.js`. In a local run, skip its tests unless `E2E_THROUGH_NGINX=1`. Do not skip them when `CI` is set. Each test asserts the `Server: nginx` header and the response from the spec:
  - An authorize request with `Host: auth.codebar.io` and `X-Forwarded-Proto: https` returns 302 to a location that starts with `/login?`.
  - With the user agent `Codebar Planner/1.0`, the JWKS, token and userinfo endpoints return 200, 400 (`invalid_grant`) and 401 (`invalid_request`). Add a comment that names `lib/omniauth/strategies/codebar.rb` in `codebar/planner` as the source of the user agent.

  Verify: start the app directly on port 3001. With the variable set, all tests in the file fail on the `Server` header. Without the variable, they skip and the OAuth spec passes.

- [x] 1.2 Run nginx on port 3001 and the app on port 3002, as in the design. Verify: with the variable set, `npm run e2e` passes and no response has status 503 in the nginx log.
- [x] 1.3 Make sure that the planner tests find a filter regression. Add `Codebar` to the `$bad_bot` map in a temporary copy of the rendered config, and run the tests against it. Verify: the planner tests fail and the other tests pass. Delete the temporary copy.
- [x] 1.4 Add a section to `docs/development.md` with the commands for a local run through nginx on Linux with Docker. Nginx listens on the loopback address only. Verify: the commands work as written, a request to port 3001 from a different address fails, and `npm run prettier:check` and `npm run lint` pass.
- [x] 1.5 In `e2e/oauth-flow.spec.js`, make sure that the magic link has the public origin before the test follows it. Verify: with `CODEBAR_AUTH_URL=http://localhost:3002`, the script from the CI job fails. Without it, the script passes.

## 2. CI job

- [x] 2.1 Change the `e2e` job in `.github/workflows/ci.yml`. Render the template with `PORT=3001`, start the app with `PORT=3002` and start nginx with host networking. Run `npx playwright test --reporter=list`, because the default reporter in CI does not print test names. Verify: the `e2e` job passes on the draft PR, and its output lists the ingress tests as passed and not as skipped.
- [x] 2.2 Change the readiness loop. Send a browser user agent to `/health?type=startup` on port 3001. Limit each attempt to 2 seconds. Accept only status 200 with the `Server: nginx` header. After 30 failed attempts, print the nginx and application logs and exit with a non-zero code. Verify: run the script from the job locally without the app, and then with the app on port 3001 and no nginx. In each case, it prints the available logs and exits before Playwright starts.
- [x] 2.3 Print the nginx and application logs when the Playwright step fails. Verify: run the script from the job locally with a test that fails. It prints both logs and keeps the non-zero exit code.

## Workflow follow-up

- In the PR description, list the two items of #128 that this change completes. Do not close the issue.
- Archive the change from this worktree, then run `openspec list`. After the merge, run it again in the primary checkout.
