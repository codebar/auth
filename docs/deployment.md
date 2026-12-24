# Deployment

How to deploy codebar-auth to Heroku.

## Before Deploying

The Heroku router must redact request queries before this version handles traffic. Nginx access records and application request records omit the query. When the router flag is off, a router record can contain a verification token.

Check the feature state:

```bash
heroku features --app codebar-auth-production --json
```

The `http-router-no-log-query` entry must report as enabled. If it is off, get explicit approval before you enable it:

```bash
heroku features:enable http-router-no-log-query --app codebar-auth-production
```

Read the state again after the change. Do not deploy until the feature is enabled.

## Automatic Deployments

The standard workflow. Check the [deployment gate](#before-deploying) first. Every merge to `main` triggers:

1. Heroku pulls the latest code
2. Build phase installs dependencies
3. Release phase runs database migrations
4. New dynos start serving traffic

No manual intervention required.

## Manual Deployment (Emergency Only)

Use only when automatic deploys fail or during incidents requiring immediate hotfixes.

```bash
# Break-the-glass: bypass automatic deploys
git push heroku main --force
```

**Warning:** Manual deployment bypasses GitHub branch protection and CI checks. Use sparingly.

## Rollback

```bash
# Rollback to previous release
heroku releases:rollback

# Rollback to specific version
heroku releases:rollback v42
```

Keep `http-router-no-log-query` enabled after a rollback. An earlier release can restore nginx and application behavior that logs the request query or the `Referer` header. If a rollback restores a log source that exposes tokens, record the lost protection.

Correct the problem with a new release. After the new release handles traffic, repeat the synthetic production check. The check requires these records in both log stores:

- Router records
- Nginx access records
- Application request records

## Monitoring

```bash
heroku logs --tail          # View app logs
heroku ps                   # Check dyno status
heroku releases             # View deployment history
```

## Visitor Address and Rate Limits

Nginx trusts the Heroku router range and the Cloudflare ranges in `config/nginx.conf.erb`. It uses the last address in `X-Forwarded-For` that is not in these ranges as the visitor address. Two limits use this address:

- The nginx rate limit, for all requests that nginx does not block by path or user agent.
- The Better Auth rate limits, for requests to paths under `/api/auth/` and to the two discovery documents under `/.well-known/`.

Nginx sends the address to the application in `X-Client-IP` and replaces any value that the visitor sent. Better Auth trusts only this header. It also stores the address in each new session record, and it cuts an IPv6 address to its `/64` prefix.

Cloudflare publishes its ranges for [IPv4](https://www.cloudflare.com/ips-v4) and [IPv6](https://www.cloudflare.com/ips-v6). If a published range is not in the config, visitors who arrive through that range share the allowance of a Cloudflare address.

To update the ranges:

1. Compare the config with the published lists. No output means that the config is up to date.

   ```bash
   diff \
     <(sed -nE 's/^ *set_real_ip_from ([^;]+);/\1/p' config/nginx.conf.erb | grep -v '^10\.' | sort) \
     <(for v in 4 6; do curl -fsS "https://www.cloudflare.com/ips-v$v"; echo; done | grep . | sort)
   ```

2. Add or remove the `set_real_ip_from` lines that differ. Do not change the `10.0.0.0/8` line.
3. Change the copy date in the comment above the list.
4. Open a PR and make sure that the "Nginx edge config" job passes.

## HTTP Log Diagnostics

Nginx access records keep the method, path, protocol, status, and user agent. The first field is the address of the Heroku router, not the address of the visitor. The records omit the request query and the `Referer` header. Nginx sends HTTP error details to `/dev/null`. It keeps startup diagnostics on stderr.

Application request records keep the method and path. They add the response status and the response time. They omit the request query and redact `Cookie`, `Authorization`, `User-Agent`, and `Referer`.

The documented Heroku router fields do not include `Referer`. With `http-router-no-log-query` enabled, router records redact the request query.

These omissions apply to the named fields in each source. The redaction does not filter client text in other record fields.

To diagnose a failed request:

1. Read the status in the nginx access record. A 502 status can indicate that the Node upstream is unavailable.
2. Find the same path and status in the application log.
3. Use the request time and path to correlate the two records.
