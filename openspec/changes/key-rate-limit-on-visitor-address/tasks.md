# Tasks

**Goal:** Use the visitor address for the limits in nginx and Better Auth, and keep that address out of the nginx access log.

**References:** [Edge rate limit spec](specs/edge-rate-limiting/spec.md), [authentication endpoint spec](specs/auth-endpoint-rate-limiting/spec.md), [log privacy spec](specs/http-log-privacy/spec.md), and [design](design.md).

**Test addresses:** Use only documentation ranges for visitors (`203.0.113.0/24`, `198.51.100.0/24`, `2001:db8::/32`). Use an address from a published Cloudflare range for the Cloudflare hop.

**Delivery:** One PR. Do not push the branch before task 4.2.

## 1. Pin the current behavior

Commit this group before group 2. The template and the application do not change in this group.

- [x] 1.1 Add router helpers to `test/ci/nginx-edge-smoke.bats`. Start nginx on a Docker network at `10.213.129.0/24` with two client containers at fixed addresses. If Docker cannot create the network, fail with a message that names the subnet. Add a helper that sends 21 requests from one client with a given `X-Forwarded-For` value and counts the 502 and 503 responses. Record the network name before the containers start, and extend `teardown` to remove the containers and the network. Make sure that the three existing tests still pass and that `docker ps -a` and `docker network ls` show no leftovers.
- [x] 1.2 Add tests that assert what nginx does now. Run `bats test/ci/nginx-edge-smoke.bats` and make sure that all of them pass against the current template:
  - Two visitors, one router address: the second batch gets 503 responses.
  - One visitor, two router addresses: the second batch gets 21 responses with 502.
  - Two visitors, one Cloudflare address, one router address: the second batch gets 503 responses.
  - One visitor, two Cloudflare addresses, two router addresses: the second batch gets 21 responses with 502.
  - One visitor, two forged values, one router address, with and without a Cloudflare address at the end: the second batch gets 503 responses.
  - Access log: each record from a batch starts with the router address, and neither output stream contains a visitor address or a forged value. Include rejected requests.
- [x] 1.3 Add `test/integration/rate-limit.test.js`. Keep the environment of the parent process and set the production values from `http-boundaries.test.js` on top. Run `scripts/migrate.js` first, as part of the test. Then run `src/auth.js` with `createApp` in a subprocess that exits explicitly. Put the visitor address in `X-Client-IP` and a chain of three addresses in `X-Forwarded-For`. As one visitor, send requests to `/api/auth/ok` until the first 429, with a maximum of 150. Then send one request as a second visitor. Pin the current status of each response. Make sure that `npx tap --disable-coverage test/integration/rate-limit.test.js` passes against an empty test database.

## 2. Key the limit on the visitor address

- [x] 2.1 In `test/ci/nginx-edge-smoke.bats`, reverse the expected results of the first four tests from task 1.2. In the tests with two visitors, the second batch gets 21 responses with 502. In the tests with one visitor, the second batch gets 503 responses. Make sure that all four tests fail against the current template.
- [x] 2.2 Update `config/nginx.conf.erb` as in design decisions 1 to 4. Compare the Cloudflare ranges with the two published lists on that day, and put the source and the date in the comment. Make sure that the `nginx -t` command from `.github/workflows/ci.yml` and all Bats tests pass.
- [x] 2.3 Prove that the tests can fail. Use `NGINX_ERB` with temporary copies of the template, and do not commit the copies:
  - Without the Cloudflare ranges, both Cloudflare address tests must fail.
  - With `real_ip_recursive off`, both Cloudflare address tests must fail.
  - With `set_real_ip_from 0.0.0.0/0` added, the forged-header test must fail.
  - With `$remote_addr` in the log format, the access log test must fail.
- [x] 2.4 Update `docs/deployment.md`. State that the first field of the nginx access record is the router address. Add the steps to compare and update the Cloudflare ranges, with links to both lists. Add the rate limit to the smoke test step name in `.github/workflows/ci.yml`. Make sure that `npm run prettier:check` passes.

Commit tasks 2.1, 2.2, and 2.4 together.

## 3. Use the visitor address in Better Auth

- [ ] 3.1 Add a Bats test for `X-Client-IP`. Run a second `nginx:alpine` container in the network namespace of the first as the upstream. Give it its own config that listens on `127.0.0.1` at `PORT + 1` and returns the header value. Extend `teardown` to remove this container. Send a request through a trusted router address with forged values in `X-Client-IP` and `X-Forwarded-For`, with and without a Cloudflare address. The upstream must receive the visitor address. Make sure that the test fails, then set the header in `config/nginx.conf.erb` as in design decision 5 and make sure that it passes.
- [ ] 3.2 Update `test/integration/rate-limit.test.js` to match the [authentication endpoint spec](specs/auth-endpoint-rate-limiting/spec.md). Make sure that the test fails, then set `ipAddressHeaders` in `src/auth.js` and make sure that the full Tap suite, `npm run lint`, and `npm run fallow` pass. After the first visitor reaches the limit, assert these results:
  - The second visitor gets 200.
  - The first visitor with one different, valid address in `X-Forwarded-For` gets 429. Do not use a chain here, because Better Auth ignores a chain with any setting.
  - After an IPv6 visitor reaches the limit, another address in the same `/64` gets 429 and an address in a different `/64` gets 200.
- [ ] 3.3 Update `docs/deployment.md`. State that nginx resolves the visitor address for its own limit and for the Better Auth limits under `/api/auth/`. State that Better Auth trusts only `X-Client-IP` and that session records store the address. Make sure that `npm run prettier:check` passes.

Commit this group together.

## 4. Integration

- [ ] 4.1 Before the push, record a production baseline of the nginx limit on the public hostname and on the Heroku hostname. Record the duration and the number of accepted requests for each run. The maintainer keeps the procedure in private notes.
- [ ] 4.2 When groups 1 to 3 are complete and reviewed, push the branch and open a draft PR. Use neutral wording in the commits and the PR: describe the new behavior and the source of the visitor address. Make sure that all CI jobs pass, including "Nginx edge config" and `shellcheck`. Merge and deploy on the same day.
- [ ] 4.3 After the deploy, repeat the baseline runs. Make sure that each run stays within one allowance and that a request sent 10 seconds later returns 200. Make sure that the first field of every new nginx access record is in `10.0.0.0/8`. Record the counts only, without addresses. Report any difference privately to the maintainer.
- [ ] 4.4 After the deploy, send one request to `/api/auth/ok` on the public hostname. Make sure that the new process does not log the Better Auth warning that it could not determine a client IP. Sign in with a dedicated test account. Compare the address in the new session record with the public address of the tester, or with its `/64` prefix for IPv6. Record only if they match.

## Workflow follow-up

- Archive `stop-logging-magic-link-tokens` before this change. See the migration plan in the design.
- Run `openspec list` after the archive, and again in the primary checkout after the merge.
