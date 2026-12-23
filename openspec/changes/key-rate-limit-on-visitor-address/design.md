# Design

## Context

See [the proposal](proposal.md) for the problem and the [edge](specs/edge-rate-limiting/spec.md) and [authentication endpoint](specs/auth-endpoint-rate-limiting/spec.md) specs for the required behavior.

`limit_req_zone` in `config/nginx.conf.erb` uses `$binary_remote_addr`, which is the address that connects to nginx. In the production access records from 16 September to 23 December 2026, every connecting address is in `10.0.0.0/8`.

Two paths lead to nginx, and each proxy appends the address that connected to it:

| Path                               | `X-Forwarded-For` at nginx              |
| ---------------------------------- | --------------------------------------- |
| Visitor, Cloudflare, Heroku router | `<visitor values>, visitor, Cloudflare` |
| Visitor, Heroku router             | `<visitor values>, visitor`             |

[Cloudflare](https://developers.cloudflare.com/fundamentals/reference/http-headers/#x-forwarded-for) and [Heroku](https://devcenter.heroku.com/articles/http-routing#heroku-headers) document the append. The router records for the same period agree with the table. Requests also arrive directly at the Heroku hostname, so the second path is in use.

The realip module is not in the default nginx build. The packaged heroku-26 binary of the [Heroku buildpack](https://github.com/heroku/heroku-buildpack-nginx) and the `nginx:alpine` image in CI both have it.

## Goals / Non-Goals

**Goals:** Resolve the visitor address in one place, nginx, and use it for the limits in nginx and in Better Auth. Add no dependency.

**Non-Goals:**

- Change the rate, the burst, or the 503 status.
- Prevent direct access to the Heroku hostname.
- Remove visitor addresses from Heroku router records or application request records. Both contain `X-Forwarded-For` today. Application records will also contain `X-Client-IP`, which adds no new information.
- Change the limits or the counting window in Better Auth.

## Decisions

1. **Use the realip module at `http` scope.** Set `real_ip_header X-Forwarded-For` and `real_ip_recursive on`. [Nginx then uses the last address that is not trusted](https://nginx.org/en/docs/http/ngx_http_realip_module.html#real_ip_recursive). The existing zone key stays as it is, because the module replaces `$binary_remote_addr`. Alternative: key on `CF-Connecting-IP`. A visitor who connects directly to the Heroku hostname can set that header to any value.
2. **Trust `10.0.0.0/8` and the published Cloudflare ranges only.** The Heroku range comes from the production records above. The Cloudflare ranges come from the [IPv4](https://www.cloudflare.com/ips-v4) and [IPv6](https://www.cloudflare.com/ips-v6) lists. Do not trust the other private ranges, because no router uses them.
3. **Write the ranges in the template.** A download at startup makes each boot depend on Cloudflare. The comment above the list gives the source and the date of the copy.
4. **Log `$realip_remote_addr`.** This variable [keeps the original client address](https://nginx.org/en/docs/http/ngx_http_realip_module.html#var_realip_remote_addr), so the first field of the access record does not change.
5. **Pass the visitor address in `X-Client-IP`.** Nginx sets the header to `$remote_addr` on each proxied request, which replaces a value from the visitor. Set `advanced.ipAddress.ipAddressHeaders` to `["x-client-ip"]` in `src/auth.js`. Better Auth [recommends this setting](https://github.com/better-auth/better-auth/blob/main/docs/content/docs/concepts/rate-limit.mdx) when a proxy puts the client address in its own header. Only nginx can reach the Node port on Heroku. Alternative: list the proxies in `trustedProxies`. That needs a second copy of the Cloudflare ranges. Alternative: read `CF-Connecting-IP`. A visitor who connects directly to the Heroku hostname can forge it. Leave `proxy_set_header X-Forwarded-For` as it is, because the application records use it.
6. **Test with real router addresses.** The current smoke tests connect from `127.0.0.1`, which nginx does not trust. Trust in loopback for the tests alone would put a test setting in the production config. Use a Docker network at `10.213.129.0/24` with two client containers as the routers. These tests need no upstream: a 502 means that nginx accepted the request, and a 503 means that the limit rejected it. A full allowance accepts exactly 21 immediate requests, so a batch of 21 shows if an allowance is fresh.
7. **Test the production config of Better Auth.** The test instance in `test/helpers/` has its own config, and Better Auth limits requests only in production. Run `src/auth.js` in a subprocess with `NODE_ENV=production`, as `test/integration/http-boundaries.test.js` does for the application. Keep the environment of the parent process, because it has the `DATABASE_URL` that CI uses, and set the production values on top. The test runs `scripts/migrate.js` itself, because `pretest` does not migrate. Use `/api/auth/ok`, which needs no test data.

A prototype of decisions 1, 2, 4, and 6 ran against `nginx:alpine`. With the current template, the second visitor on one router address got 21 rejections out of 21. With the new settings, the second visitor got none, and one visitor on a second router address got 20. Forged values did not give a new allowance on either path. Two visitors on one keepalive connection had separate allowances. In a prototype of decisions 5 and 7, nginx replaced a forged `X-Client-IP`, and the application test failed without the new setting and passed with it.

## Risks / Trade-offs

- **The guarantee does not cover senders inside the Cloudflare network.** Their own address is in a trusted range. The maintainer accepts this risk for now. To close the gap, the origin must [authenticate the connection from Cloudflare](https://developers.cloudflare.com/fundamentals/reference/http-headers/#trust-visitor-ip-headers).
- **Repeated `X-Forwarded-For` lines depend on the router.** Nginx reads repeated lines in the order that the Heroku router sends them, and that order is not documented. Task 4.3 checks it in production.
- **Session records store the visitor address.** Better Auth writes the resolved address to each new session, with an IPv6 address cut to its `/64` prefix. The maintainer accepts this. `docs/deployment.md` states it.
- **An IPv6 visitor can change address inside their own network.** Nginx counts each full IPv6 address, and a network usually has a `/64` range. About 5% of production requests come from IPv6 visitors. Accept this risk and use the access records to find abuse. A key on the `/64` prefix is a possible follow-up.
- **Visitors behind one shared address share one allowance.** An office or a workshop venue can have one public address. The limit applies to that address as a whole. Better Auth also counts that address as one visitor. After the deploy, watch for 503 responses on real pages and 429 responses under `/api/auth/`.
- **The planner server shares one allowance across its sign-in calls.** The planner calls the token and userinfo endpoints from its own server, and a 503 there fails the sign-in. The access records from 16 September to 23 December 2026 show at most one request per second to each endpoint, far below the limit. Better Auth also counts these calls against the planner address. Its limits are 20 token requests and 60 userinfo requests, and the count starts again after 60 seconds without an accepted request. In the same period, the longest runs without such a pause were 8 and 8.
- **The Cloudflare ranges can become out of date.** Visitors who arrive through a new range then share the allowance of a Cloudflare address. `docs/deployment.md` tells the maintainer how to compare and update the list.
- **Heroku can change the router range.** Nginx then uses the router address as the key, which is the current behavior.

## Migration Plan

Use one PR for the whole change. Push the branch only when groups 1 to 3 are complete and reviewed, then merge and deploy on the same day. Run the baseline in task 4.1 before the push and the production checks in tasks 4.3 and 4.4 after the deploy. To roll back, use `heroku releases:rollback`. The previous release has the old key and no visitor addresses in the nginx access log.

Two changes add requirements to `http-log-privacy`. Archive `stop-logging-magic-link-tokens` first. If this change is still open then, remove the `Purpose` section from its `http-log-privacy` delta and update the Purpose in the main spec.
